import { describe, expect, it } from "vitest";
import { createLimiter, createSafeGet, OVERLOADED, privateAddress, publicOnlyLookup, resolvesPublic } from "../../server/safe-fetch";

// privacy:allow -- every address in this file is a synthetic test value for the private-range filter
describe("private addresses", () => {
  it("knows private, reserved and loopback addresses in every spelling", () => {
    for (const ip of [
      "127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.1.1", "100.100.1.1", "0.0.0.0", "224.0.0.1", // privacy:allow -- synthetic
      "::1", "::", "fd00::1", "fe80::1", "ff02::1",
      "::ffff:192.168.0.1", "::ffff:c0a8:1", "::ffff:7f00:1", "::7f00:1", "0:0:0:0:0:ffff:7f00:0001", // privacy:allow -- synthetic
      "not-an-ip",
    ]) expect(privateAddress(ip), ip).toBe(true);
  });

  it("lets public addresses through, and fake-IP proxy answers too", () => {
    for (const ip of ["93.184.216.34", "8.8.8.8", "2606:4700::1111", "::ffff:8.8.8.8", "198.18.0.7"]) expect(privateAddress(ip), ip).toBe(false);
  });
});

describe("the connection's own lookup", () => {
  const call = (lookup: ReturnType<typeof publicOnlyLookup>, host: string) => new Promise<{ error?: { code?: string }; address?: unknown }>((resolve) => {
    (lookup as unknown as (h: string, o: object, cb: (e: { code?: string } | null, a?: unknown) => void) => void)(host, {}, (error, address) => resolve(error ? { error } : { address }));
  });

  it("hands the connection the address it checked, and refuses a name with any private address", async () => {
    const lookup = publicOnlyLookup(async (host) => host === "ok.example.org"
      ? [{ address: "93.184.216.34", family: 4 }]
      : [{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.8", family: 4 }]); // privacy:allow -- synthetic
    expect(await call(lookup, "ok.example.org")).toEqual({ address: "93.184.216.34" });
    expect((await call(lookup, "mixed.example.org")).error?.code).toBe("EPRIVATE");
  });

  it("refuses a name that turns private between a check and the connection (DNS rebinding)", async () => {
    let answers = 0;
    const resolve = async () => (answers++ === 0 ? [{ address: "93.184.216.34", family: 4 }] : [{ address: "127.0.0.1", family: 4 }]); // privacy:allow -- synthetic
    expect(await resolvesPublic("rebind.example.org", resolve)).toBe(true);
    await expect(createSafeGet(resolve)(new URL("http://rebind.example.org/"), { timeoutMs: 2000, maxBytes: 1024 })).rejects.toThrow(/private/);
  });
});

describe("the limiter", () => {
  it("runs at most N at once and turns tasks away past the queue", async () => {
    const limit = createLimiter(2, 1);
    let running = 0;
    let peak = 0;
    const release: Array<() => void> = [];
    const task = () => new Promise<string>((resolve) => {
      running += 1;
      peak = Math.max(peak, running);
      release.push(() => { running -= 1; resolve("done"); });
    });
    const results = [limit(task), limit(task), limit(task), limit(task)];
    await Promise.resolve();
    expect(await results[3]).toBe(OVERLOADED);
    while (release.length) { release.shift()!(); await new Promise((r) => setTimeout(r, 0)); }
    expect(await Promise.all(results.slice(0, 3))).toEqual(["done", "done", "done"]);
    expect(peak).toBe(2);
  });

  it("hands a finished slot to the waiting task, not to one that arrives in between", async () => {
    const limit = createLimiter(1, 4);
    const order: string[] = [];
    let finishFirst!: () => void;
    const firstTask = new Promise<void>((resolve) => { finishFirst = resolve; }).then(() => { order.push("first"); });
    const first = limit(() => firstTask);
    const waiting = limit(async () => { order.push("waiting"); });
    let late: Promise<unknown> | undefined;
    // Registered after the limiter's own wait on the same promise: it runs
    // right after the limiter releases the first slot, before the waiting
    // task wakes. A caller arriving here must queue behind "waiting".
    void firstTask.then(() => { late = limit(async () => { order.push("late"); }); });
    finishFirst();
    await first;
    await waiting;
    await late;
    expect(order).toEqual(["first", "waiting", "late"]);
  });
});


describe("what may be named to a third party", () => {
  it("keeps a name behind a fake-IP proxy (IPv4 or mapped), private, or an IP from Google, and says when it cannot tell", async () => {
    const { thirdPartyVerdict } = await import("../../server/safe-fetch");
    const answer = (address: string, family = 4) => async () => [{ address, family }];
    expect(await thirdPartyVerdict("notion.so", answer("208.103.161.1"))).toBe("public");
    expect(await thirdPartyVerdict("wiki.acme-corp.com", answer("198.18.4.20"))).toBe("private");
    expect(await thirdPartyVerdict("wiki.acme-corp.com", answer("::ffff:198.18.4.20", 6))).toBe("private");
    expect(await thirdPartyVerdict("wiki.acme-corp.com", answer("::ffff:c612:414", 6))).toBe("private");
    expect(await thirdPartyVerdict("wiki.acme-corp.com", answer("10.2.3.4"))).toBe("private"); // privacy:allow -- synthetic
    expect(await thirdPartyVerdict("93.184.216.34")).toBe("private");
    expect(await thirdPartyVerdict("gone.example.org", async () => { throw Object.assign(new Error("nx"), { code: "ENOTFOUND" }); })).toBe("private");
    expect(await thirdPartyVerdict("slow.example.org", async () => { throw Object.assign(new Error("busy"), { code: "EBUSY" }); })).toBe("unknown");
  });
});

describe("safeGet against a real server", () => {
  async function serve(handler: (request: import("node:http").IncomingMessage, response: import("node:http").ServerResponse) => void) {
    const { createServer } = await import("node:http");
    const closed: string[] = [];
    const server = createServer((request, response) => {
      request.socket.on("close", () => closed.push(request.url ?? ""));
      handler(request, response);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    // The test server is on loopback: let this one address through, and only for these requests.
    const get = createSafeGet(async () => [{ address: "127.0.0.1", family: 4 }], () => false); // privacy:allow -- loopback test server
    const stop = () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
    return { get, base: `http://test.example.org:${port}`, closed, stop };
  }

  it("ends a redirect at its headers, never waiting for a slow body", async () => {
    const { get, base, stop } = await serve((request, response) => {
      response.writeHead(302, { location: "/next", "content-type": "text/html" });
      response.write("slow body that never ends");
    });
    const started = Date.now();
    const answer = await get(new URL(`${base}/a`), { timeoutMs: 3000, maxBytes: 1024, wantBody: (status) => status === 200 });
    expect(answer.status).toBe(302);
    expect(answer.headers.location).toBe("/next");
    expect(answer.body.length).toBe(0);
    expect(Date.now() - started).toBeLessThan(1000);
    await stop();
  });

  it("keeps at most the cap of a long body and drops the connection", async () => {
    const { get, base, closed, stop } = await serve((request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      const chunk = Buffer.alloc(16 * 1024, 97);
      const timer = setInterval(() => { if (!response.write(chunk)) return; }, 1);
      response.on("close", () => clearInterval(timer));
    });
    const answer = await get(new URL(`${base}/big`), { timeoutMs: 3000, maxBytes: 1000 });
    expect(answer.truncated).toBe(true);
    expect(answer.body.length).toBe(1000);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(closed).toContain("/big");
    await stop();
  });

  it("gives up at the deadline", async () => {
    const { get, base, stop } = await serve(() => { /* never answers */ });
    await expect(get(new URL(`${base}/hang`), { timeoutMs: 200, maxBytes: 1024 })).rejects.toMatchObject({ name: expect.stringMatching(/Abort|Timeout/) });
    await stop();
  });
});
