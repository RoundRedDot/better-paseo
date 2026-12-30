import { afterEach, describe, expect, it, vi } from "vitest";
import { createFaviconLookup, createSiteIconLookup, googleFaviconUrl, publicHost } from "../../server/favicon";

vi.mock("react-native", async () => await import("./helpers/rn-mock"));
const cache = await import("../../client/components/favicon-cache");
afterEach(() => { cache.resetFaviconCache(); vi.restoreAllMocks(); });

const png = (status = 200, type = "image/png", truncated = false) =>
  ({ status, headers: { "content-type": type }, body: Buffer.from([137, 80, 78, 71]), truncated });
const found = (dataUri: string) => ({ dataUri, retry: false });
const none = { dataUri: null, retry: false };
const retry = { dataUri: null, retry: true };

describe("Google favicon lookup on the daemon", () => {
  it("never sends an intranet, IP or single-label host", () => {
    for (const host of ["localhost", "192.0.2.10", "build-host", "wiki.corp", "printer.local", "a.example"]) {
      expect(publicHost(host)).toBe(false);
    }
    for (const host of ["wiki.example.org", "docs.qq.com", "bytedance.larkoffice.com"]) expect(publicHost(host)).toBe(true);
    expect(googleFaviconUrl("wiki.example.org")).toContain("url=https%3A%2F%2Fwiki.example.org");
  });

  it("returns the icon as a data URI, and none for Google's 404 globe, each cached", async () => {
    let now = 0;
    const fetch = vi.fn(async (url: URL) => (url.href.includes("wiki.example.org") ? png() : png(404)));
    const lookup = createFaviconLookup({ get: fetch, verdict: async () => "public", now: () => now });
    expect(await lookup("Wiki.example.org")).toEqual(found("data:image/png;base64,iVBORw=="));
    expect(await lookup("missing-site.com")).toEqual(none);
    expect(fetch).toHaveBeenCalledTimes(2);
    // Cached: a found icon for a day, a miss for an hour.
    now = 59 * 60 * 1000;
    await lookup("wiki.example.org");
    await lookup("missing-site.com");
    expect(fetch).toHaveBeenCalledTimes(2);
    now = 61 * 60 * 1000;
    await lookup("missing-site.com");
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("asks once for concurrent lookups and refuses what is not an image or ran past the size cap", async () => {
    const fetch = vi.fn(async () => png(200, "text/html"));
    const lookup = createFaviconLookup({ get: fetch, verdict: async () => "public", now: () => 0 });
    expect(await Promise.all([lookup("platform.openai.com"), lookup("platform.openai.com")])).toEqual([none, none]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const big = createFaviconLookup({ get: async () => png(200, "image/png", true), verdict: async () => "public", now: () => 0 });
    expect(await big("huge.example.org")).toEqual(none);
  });

  it("never sends Google a name that resolves privately or behind a fake-IP proxy", async () => {
    const fetch = vi.fn(async () => png());
    const lookup = createFaviconLookup({ get: fetch, verdict: async () => "private", now: () => 0 });
    expect(await lookup("wiki.acme-corp.com")).toEqual(none);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("answers retry, and remembers nothing, when the resolver or the network had no answer", async () => {
    const verdicts = ["unknown", "public"] as const;
    let call = 0;
    const fetch = vi.fn(async () => png());
    const lookup = createFaviconLookup({ get: fetch, verdict: async () => verdicts[call++]!, now: () => 0 });
    expect(await lookup("busy.example.org")).toEqual(retry);
    expect(fetch).not.toHaveBeenCalled();
    // Asked again: the busy answer was not cached as "no icon".
    expect(await lookup("busy.example.org")).toEqual(found("data:image/png;base64,iVBORw=="));
    const down = createFaviconLookup({
      get: async () => { throw Object.assign(new Error("reset"), { code: "ECONNRESET" }); }, verdict: async () => "public", now: () => 0,
    });
    expect(await down("flaky.example.org")).toEqual(retry);
  });
});

describe("Google favicons on the client", () => {
  it("stays with the site's own favicon until it fails, and asks nothing when off", () => {
    const lookup = vi.fn(async () => found("data:image/png;base64,AAAA"));
    expect(cache.faviconSource("wiki.example.org", lookup)).toBe("https://wiki.example.org/favicon.ico");
    cache.settleFavicon("wiki.example.org", false);
    expect(cache.faviconSource("wiki.example.org", null)).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("asks Google once after the site's own fails, then draws its icon", async () => {
    const lookup = vi.fn(async () => found("data:image/png;base64,AAAA"));
    cache.settleFavicon("wiki.example.org", false);
    expect(cache.faviconSource("wiki.example.org", lookup)).toBeNull();
    expect(cache.faviconSource("wiki.example.org", lookup)).toBeNull();
    await Promise.resolve();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(cache.faviconSource("wiki.example.org", lookup)).toBe("data:image/png;base64,AAAA");
    cache.dropGoogleFavicon("wiki.example.org", "data:image/png;base64,AAAA");
    expect(cache.faviconSource("wiki.example.org", lookup)).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it("keeps the globe when Google has nothing or answers with something else", async () => {
    cache.settleFavicon("a.com", false);
    cache.settleFavicon("b.com", false);
    cache.faviconSource("a.com", async () => none);
    cache.faviconSource("b.com", async () => found("https://evil.example/x.png"));
    await Promise.resolve();
    expect(cache.faviconSource("a.com", async () => none)).toBeNull();
    expect(cache.faviconSource("b.com", async () => none)).toBeNull();
  });
});

describe("Google answers in the client cache", () => {
  it("asks Google again ten minutes after it had nothing, and half a minute after no answer", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(5_000_000);
    const nothing = vi.fn(async () => none);
    cache.settleFavicon("quiet.example.org", false);
    cache.faviconSource("quiet.example.org", nothing);
    await Promise.resolve(); await Promise.resolve();
    cache.faviconSource("quiet.example.org", nothing);
    expect(nothing).toHaveBeenCalledTimes(1);
    const busy = vi.fn(async () => retry);
    cache.settleFavicon("busy.example.org", false);
    cache.faviconSource("busy.example.org", busy);
    await Promise.resolve(); await Promise.resolve();
    now.mockReturnValue(5_000_000 + 31 * 1000);
    cache.faviconSource("busy.example.org", busy);
    expect(busy).toHaveBeenCalledTimes(2);
    cache.faviconSource("quiet.example.org", nothing);
    expect(nothing).toHaveBeenCalledTimes(1);
    now.mockReturnValue(5_000_000 + 10 * 60 * 1000 + 1);
    // The site's own failure has expired too, so it is tried first again.
    expect(cache.faviconSource("quiet.example.org", nothing)).toBe("https://quiet.example.org/favicon.ico");
    cache.settleFavicon("quiet.example.org", false);
    cache.faviconSource("quiet.example.org", nothing);
    expect(nothing).toHaveBeenCalledTimes(2);
  });

  it("lets only the latest request for a site answer, after it was evicted and asked again", async () => {
    const answers: Array<(value: { dataUri: string | null; retry: boolean }) => void> = [];
    const lookup = () => new Promise<{ dataUri: string | null; retry: boolean }>((resolve) => answers.push(resolve));
    cache.settleFavicon("https://first.example.org", false);
    cache.faviconSource("https://first.example.org", lookup);
    // 512 more sites push the first one out while its answer is pending...
    for (let i = 0; i < 512; i += 1) {
      cache.settleFavicon(`https://s${i}.example.org`, false);
      cache.faviconSource(`https://s${i}.example.org`, lookup);
    }
    // ...and it is asked again: a second request.
    cache.settleFavicon("https://first.example.org", false);
    cache.faviconSource("https://first.example.org", lookup);
    const second = answers.length - 1;
    answers[0]!(found("data:image/png;base64,OLD"));
    await Promise.resolve(); await Promise.resolve();
    expect(cache.knownFavicon("https://first.example.org", true)).toBeNull();
    answers[second]!(found("data:image/png;base64,NEW"));
    await Promise.resolve(); await Promise.resolve();
    expect(cache.knownFavicon("https://first.example.org", true)).toBe("data:image/png;base64,NEW");
  });

  it("drops an icon only for a load error of the icon it still holds, even after it was evicted", async () => {
    cache.settleFavicon("held.example.org", false);
    cache.faviconSource("held.example.org", async () => found("data:image/png;base64,KEEP"));
    await Promise.resolve(); await Promise.resolve();
    cache.dropGoogleFavicon("held.example.org", "data:image/png;base64,OTHER");
    expect(cache.knownFavicon("held.example.org", true)).toBe("data:image/png;base64,KEEP");
    // Evict it with 512 other sites, then the old image reports its error late.
    for (let i = 0; i < 512; i += 1) {
      cache.settleFavicon(`e${i}.example.org`, false);
      cache.faviconSource(`e${i}.example.org`, async () => none);
    }
    await Promise.resolve(); await Promise.resolve();
    cache.dropGoogleFavicon("held.example.org", "data:image/png;base64,KEEP");
    // Nothing was put back: failing again asks Google afresh and gets the new icon.
    cache.settleFavicon("held.example.org", false);
    const fresh = vi.fn(async () => found("data:image/png;base64,NEW"));
    cache.faviconSource("held.example.org", fresh);
    await Promise.resolve(); await Promise.resolve();
    expect(fresh).toHaveBeenCalledTimes(1);
    expect(cache.knownFavicon("held.example.org", true)).toBe("data:image/png;base64,NEW");
  });
});

describe("Google itself busy or unreachable", () => {
  it("retries instead of caching no icon", async () => {
    const replies: Array<() => Promise<ReturnType<typeof png>>> = [
      async () => png(429), async () => png(503),
      async () => { throw Object.assign(new Error("Google not found"), { code: "ENOTFOUND" }); },
      async () => png(),
    ];
    const fetch = vi.fn(() => replies.shift()!());
    const lookup = createFaviconLookup({ get: fetch, verdict: async () => "public", now: () => 0 });
    expect(await lookup("wiki.example.org")).toEqual(retry);
    expect(await lookup("wiki.example.org")).toEqual(retry);
    expect(await lookup("wiki.example.org")).toEqual(retry);
    expect(await lookup("wiki.example.org")).toEqual(found("data:image/png;base64,iVBORw=="));
  });
});

describe("retry timers", () => {
  it("cancels a site's retry timer when its record is evicted", async () => {
    vi.useFakeTimers();
    try {
      cache.settleFavicon("https://wait.example.org", false);
      cache.faviconSource("https://wait.example.org", async () => retry);
      await Promise.resolve(); await Promise.resolve();
      expect(vi.getTimerCount()).toBe(1);
      for (let i = 0; i < 512; i += 1) {
        cache.settleFavicon(`https://t${i}.example.org`, false);
        cache.faviconSource(`https://t${i}.example.org`, async () => none);
      }
      await Promise.resolve(); await Promise.resolve();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the name Google is asked", () => {
  it("is the link's full host name, the one the daemon checks", async () => {
    const lookup = vi.fn(async () => none);
    cache.settleFavicon("https://www.company-example.com", false);
    cache.faviconSource("https://www.company-example.com", lookup);
    expect(lookup).toHaveBeenCalledWith("www.company-example.com");
  });
});

describe("a block that links many sites", () => {
  it("is told once for answers arriving one by one close together, and reads them all", async () => {
    vi.useFakeTimers();
    try {
      const { act, create } = await import("react-test-renderer");
      const React = await import("react");
      const sites = Array.from({ length: 200 }, (_, i) => `https://m${i}.example.org`);
      const seen: string[] = [];
      function Probe() { seen.push(cache.useFaviconSites(sites)); return null; }
      let tree!: ReturnType<typeof create>;
      await act(async () => { tree = create(React.createElement(Probe)); });
      const before = seen.length;
      // Each answer in a task of its own, as image loads finish.
      for (const site of sites) await act(async () => { cache.settleFavicon(site, true); });
      // The first answer straight away, the other 199 together once the wait is over.
      expect(seen.length - before).toBe(1);
      await act(async () => { vi.advanceTimersByTime(60); });
      expect(seen.length - before).toBe(2);
      expect(sites.every((site) => cache.faviconLoaded(site))).toBe(true);
      await act(async () => { tree.unmount(); });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a block's favicon state between render and subscription", () => {
  it("is not missed when an answer lands after the render read it", async () => {
    const { act, create } = await import("react-test-renderer");
    const React = await import("react");
    const sites = ["https://gap.example.org"];
    const seen: string[] = [];
    let answered = false;
    function Probe() {
      seen.push(cache.useFaviconSites(sites));
      // The answer comes while this render is being committed, before React subscribes.
      if (!answered) { answered = true; cache.settleFavicon(sites[0]!, true); }
      return null;
    }
    let tree!: ReturnType<typeof create>;
    await act(async () => { tree = create(React.createElement(Probe)); });
    expect(new Set(seen).size).toBe(2);
    await act(async () => { tree.unmount(); });
  });

  it("re-reads only the site that answered", async () => {
    const { act, create } = await import("react-test-renderer");
    const React = await import("react");
    const sites = Array.from({ length: 50 }, (_, i) => `https://r${i}.example.org`);
    function Probe() { cache.useFaviconSites(sites); return null; }
    let tree!: ReturnType<typeof create>;
    await act(async () => { tree = create(React.createElement(Probe)); });
    // Every site's state starts with a Set lookup: fifty re-read would show as fifty or more.
    const reads = vi.spyOn(Set.prototype, "has");
    try {
      await act(async () => { cache.settleFavicon(sites[7]!, true); });
      // One site's state, not fifty.
      expect(reads.mock.calls.length).toBeLessThan(25);
    } finally {
      reads.mockRestore();
      await act(async () => { tree.unmount(); });
    }
  });
});

describe("sites on screen and the cache limit", () => {
  it("keeps what a mounted block shows, however many sites it links, and forgets the rest", async () => {
    const { act, create } = await import("react-test-renderer");
    const React = await import("react");
    const sites = Array.from({ length: 600 }, (_, i) => `https://w${i}.example.org`);
    let renders = 0;
    function Probe() { renders += 1; cache.useFaviconSites(sites); return null; }
    let tree!: ReturnType<typeof create>;
    await act(async () => { tree = create(React.createElement(Probe)); });
    for (const site of sites) await act(async () => { cache.settleFavicon(site, true); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
    // All 600 stay known: none is pushed out to be asked for, and pushed out, again.
    expect(sites.every((site) => cache.faviconLoaded(site))).toBe(true);
    const settled = renders;
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
    expect(renders).toBe(settled);
    // Sites nobody watches still make room.
    for (let i = 0; i < 600; i += 1) cache.settleFavicon(`https://u${i}.example.org`, true);
    expect(cache.faviconLoaded("https://u0.example.org")).toBe(false);
    expect(cache.faviconLoaded("https://u599.example.org")).toBe(true);
    await act(async () => { tree.unmount(); });
    // Once off screen they are ordinary again, and room is made as they go.
    const kept = [...sites, ...Array.from({ length: 600 }, (_, i) => `https://u${i}.example.org`)].filter((site) => cache.faviconLoaded(site));
    expect(kept.length).toBeLessThanOrEqual(512);
  });
});

describe("homepage icons", () => {
  const page = (href: string) => ({
    ...png(200, "text/html"), body: Buffer.from(`<link rel="icon" href="${href}">`),
  });

  it("shares a 3.5 second deadline between the homepage and its icon and retries after expiry", async () => {
    let now = 0;
    const get = vi.fn(async (url: URL) => {
      if (url.pathname !== "/") return png();
      now += 3_500;
      return page("/site.png");
    });
    const lookup = createSiteIconLookup(get, () => now);
    expect(await lookup("www.example.org")).toEqual(retry);
    expect(await lookup("www.example.org")).toEqual(retry);
    expect(get.mock.calls.map(([url]) => url.pathname)).toEqual(["/", "/"]);
  });

  it("shares a homepage and CDN request across simultaneous links and later reads", async () => {
    const get = vi.fn(async (url: URL) => url.pathname === "/" ? page("https://cdn.example.org/site.png") : png());
    const lookup = createSiteIconLookup(get);
    const read = () => lookup("www.example.org");
    const answers = await Promise.all([read(), read(), read(), read()]);
    expect(answers).toEqual(Array(4).fill(found("data:image/png;base64,iVBORw==")));
    expect(await read()).toEqual(answers[0]);
    expect(get.mock.calls.map(([url]) => url.href)).toEqual(["https://www.example.org/", "https://cdn.example.org/site.png"]);
  });

  it("does not request private destinations, repeat the failed icon, or accept partial images", async () => {
    for (const href of ["https://127.0.0.1/i", "https://intranet.local/i", "/favicon.ico"]) {
      const get = vi.fn(async () => page(href));
      expect(await createSiteIconLookup(get)("www.example.org")).toEqual(none);
      expect(get).toHaveBeenCalledTimes(1);
    }
    const lookup = createSiteIconLookup(async (url) => url.pathname === "/" ? page("/logo.png") : png(200, "image/png", true));
    expect(await lookup("www.example.org")).toEqual(none);
  });

  it("keeps site icons with Google disabled but hides earlier Google results", async () => {
    const site = "https://www.example.org";
    cache.settleFavicon(site, false);
    cache.faviconSource(site, async () => found("data:image/png;base64,OLD"));
    await Promise.resolve();
    const off = Object.assign(async () => ({ ...found("data:image/png;base64,NEW"), fromSite: true }), { googleAllowed: false });
    expect(cache.faviconSource(site, off)).toBeNull();
    await Promise.resolve();
    expect(cache.knownFavicon(site, false)).toBe("data:image/png;base64,NEW");
  });
});
