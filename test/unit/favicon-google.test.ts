import { afterEach, describe, expect, it, vi } from "vitest";
import { createFaviconLookup, googleFaviconUrl, publicHost } from "../../server/favicon";

vi.mock("react-native", async () => await import("./helpers/rn-mock"));
const cache = await import("../../client/components/favicon-cache");
afterEach(() => cache.resetFaviconCache());

const png = (status = 200, type = "image/png") => new Response(new Uint8Array([137, 80, 78, 71]), { status, headers: { "content-type": type } });

describe("Google favicon lookup on the daemon", () => {
  it("never sends an intranet, IP or single-label host", () => {
    for (const host of ["localhost", "192.0.2.10", "build-host", "wiki.corp", "printer.local", "a.example"]) {
      expect(publicHost(host)).toBe(false);
    }
    for (const host of ["notion.so", "docs.qq.com", "bytedance.larkoffice.com"]) expect(publicHost(host)).toBe(true);
    expect(googleFaviconUrl("notion.so")).toContain("url=https%3A%2F%2Fnotion.so");
  });

  it("returns the icon as a data URI, and null for Google's 404 globe", async () => {
    let now = 0;
    const fetch = vi.fn(async (url: string) => (url.includes("notion.so") ? png() : png(404)));
    const lookup = createFaviconLookup({ fetch, now: () => now });
    expect(await lookup("Notion.so")).toBe("data:image/png;base64,iVBORw==");
    expect(await lookup("missing-site.com")).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    // Cached: a found icon for a day, a miss for an hour.
    now = 59 * 60 * 1000;
    await lookup("notion.so");
    await lookup("missing-site.com");
    expect(fetch).toHaveBeenCalledTimes(2);
    now = 61 * 60 * 1000;
    await lookup("missing-site.com");
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("asks once for concurrent lookups and refuses what is not an image", async () => {
    const fetch = vi.fn(async () => png(200, "text/html"));
    const lookup = createFaviconLookup({ fetch, now: () => 0 });
    expect(await Promise.all([lookup("platform.openai.com"), lookup("platform.openai.com")])).toEqual([null, null]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("Google favicons on the client", () => {
  it("stays with the site's own favicon until it fails, and asks nothing when off", () => {
    const lookup = vi.fn(async () => "data:image/png;base64,AAAA");
    expect(cache.faviconSource("notion.so", lookup)).toBe("https://notion.so/favicon.ico");
    cache.settleFavicon("notion.so", false);
    expect(cache.faviconSource("notion.so", null)).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("asks Google once after the site's own fails, then draws its icon", async () => {
    const lookup = vi.fn(async () => "data:image/png;base64,AAAA");
    cache.settleFavicon("notion.so", false);
    expect(cache.faviconSource("notion.so", lookup)).toBeNull();
    expect(cache.faviconSource("notion.so", lookup)).toBeNull();
    await Promise.resolve();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(cache.faviconSource("notion.so", lookup)).toBe("data:image/png;base64,AAAA");
    cache.dropGoogleFavicon("notion.so");
    expect(cache.faviconSource("notion.so", lookup)).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it("keeps the globe when Google has nothing or answers with something else", async () => {
    cache.settleFavicon("a.com", false);
    cache.settleFavicon("b.com", false);
    cache.faviconSource("a.com", async () => null);
    cache.faviconSource("b.com", async () => "https://evil.example/x.png");
    await Promise.resolve();
    expect(cache.faviconSource("a.com", async () => null)).toBeNull();
    expect(cache.faviconSource("b.com", async () => null)).toBeNull();
  });
});
