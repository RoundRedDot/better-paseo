import { describe, expect, it, vi } from "vitest";
import { createLinkTitleLookup, extractTitle, pageCharset, privateAddress } from "../../server/link-title";

const html = (body: string, headers: Record<string, string> = {}, status = 200) =>
  new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", ...headers } });

function lookupWith(pages: Record<string, () => Response>, addresses: Record<string, string[]> = {}) {
  const fetch = vi.fn(async (url: string) => (pages[url] ?? (() => html("", {}, 404)))());
  const resolve = vi.fn(async (host: string) => addresses[host] ?? ["93.184.216.34"]);
  let now = 0;
  return { fetch, resolve, lookup: createLinkTitleLookup({ fetch, resolve, now: () => now }), tick: (ms: number) => { now += ms; } };
}

describe("page titles", () => {
  it("takes og:title, then twitter:title, then <title>, decoded and trimmed", () => {
    expect(extractTitle('<meta content="RRD-16848 &amp; more" property="og:title"><title>Linear</title>')).toBe("RRD-16848 & more");
    expect(extractTitle("<meta name='twitter:title' content='Tweet title'><title>x</title>")).toBe("Tweet title");
    expect(extractTitle("<title>\n  Linear  \n</title>")).toBe("Linear");
    expect(extractTitle("<title>   </title>")).toBeNull();
    expect(extractTitle("<p>no title</p>")).toBeNull();
    expect(extractTitle(`<title>${"a".repeat(300)}</title>`)).toHaveLength(200);
  });

  it("reads the declared charset from the header or the page", () => {
    expect(pageCharset("text/html; charset=GBK", new Uint8Array())).toBe("gbk");
    expect(pageCharset("text/html", new TextEncoder().encode('<meta charset="gb2312">'))).toBe("gb2312");
    expect(pageCharset(null, new Uint8Array())).toBe("utf-8");
  });

  it("knows private addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.1.1", "100.100.1.1", "::1", "fd00::1", "fe80::1", "::ffff:192.168.0.1", "0.0.0.0"]) { // privacy:allow -- synthetic private addresses the filter must refuse
      expect(privateAddress(ip)).toBe(true);
    }
    for (const ip of ["93.184.216.34", "8.8.8.8", "2606:4700::1111"]) expect(privateAddress(ip)).toBe(false);
  });
});

describe("the daemon's title lookup", () => {
  it("returns a page's title once per address, kept an hour", async () => {
    const { fetch, lookup, tick } = lookupWith({ "https://linear.app/rrd/issue/RRD-1": () => html("<title>Linear</title>") });
    expect(await lookup("https://linear.app/rrd/issue/RRD-1#comment")).toBe("Linear");
    expect(await Promise.all([lookup("https://linear.app/rrd/issue/RRD-1"), lookup("https://linear.app/rrd/issue/RRD-1")])).toEqual(["Linear", "Linear"]);
    expect(fetch).toHaveBeenCalledTimes(1);
    tick(61 * 60 * 1000);
    await lookup("https://linear.app/rrd/issue/RRD-1");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("never reads an intranet name, an IP, a private address behind a name, or another scheme", async () => {
    const { fetch, lookup } = lookupWith({}, { "sneaky.example.com": ["10.0.0.8"] }); // privacy:allow -- synthetic private address
    for (const url of ["http://localhost:3000/", "http://192.0.2.10/", "https://wiki.corp/page", "https://sneaky.example.com/", "file:///etc/hosts", "ftp://files.example.org/"]) {
      expect(await lookup(url)).toBeNull();
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("checks every redirect again and stops at a private one", async () => {
    const { fetch, lookup } = lookupWith({
      "https://short.example.org/a": () => new Response(null, { status: 302, headers: { location: "https://docs.example.org/guide" } }),
      "https://docs.example.org/guide": () => html("<title>Guide</title>"),
      "https://short.example.org/b": () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/admin" } }),
    });
    expect(await lookup("https://short.example.org/a")).toBe("Guide");
    expect(await lookup("https://short.example.org/b")).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("gives null for a page that is not HTML, failed, or has no title", async () => {
    const { lookup } = lookupWith({
      "https://cdn.example.org/a.png": () => new Response("x", { headers: { "content-type": "image/png" } }),
      "https://docs.example.org/missing": () => html("<title>Not found</title>", {}, 404),
      "https://docs.example.org/blank": () => html("<p>hi</p>"),
    });
    expect(await lookup("https://cdn.example.org/a.png")).toBeNull();
    expect(await lookup("https://docs.example.org/missing")).toBeNull();
    expect(await lookup("https://docs.example.org/blank")).toBeNull();
  });
});
