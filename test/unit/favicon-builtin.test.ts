import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILTIN_FAVICON_ICONS, BUILTIN_FAVICON_SITES } from "../../client/components/favicon-builtin-data";
import { builtinFavicon } from "../../client/components/favicon-builtin";

vi.mock("react-native", async () => await import("./helpers/rn-mock"));
const cache = await import("../../client/components/favicon-cache");
afterEach(() => { cache.resetFaviconCache(); vi.restoreAllMocks(); });

const isIcon = (uri: string | null) => typeof uri === "string" && uri.startsWith("data:image/png;base64,");

describe("shipped favicons", () => {
  it("match a listed domain, its www. and m. names, and the names under a `*` domain", () => {
    for (const site of [
      "https://app.notion.com", "https://www.notion.so", "notion.so",
      "https://github.com", "https://docs.github.com", "https://raw.githubusercontent.com",
      "https://en.wikipedia.org", "https://www.youtube.com", "https://m.youtube.com", "youtube.com",
      "https://platform.openai.com", "https://docs.anthropic.com", "https://code.claude.com",
      "https://applink.feishu.cn", "https://acme.feishu.cn", "https://acme.atlassian.net",
      "https://api-docs.deepseek.com", "https://dev.mysql.com", "https://manual.nssurge.com",
      "https://help.aliyun.com", "https://github.com:443", "HTTPS://GitHub.com",
    ]) expect(isIcon(builtinFavicon(site)), site).toBe(true);
  });

  it("leave other names under a domain listed without `*` to their own favicon", () => {
    // google.com is listed alone: Gmail, Docs and Drive keep their own icons.
    for (const site of ["https://mail.google.com", "https://docs.google.com", "https://music.youtube.com",
      "https://example.org", "https://notgithub.com", "https://github.com.example.org", ""]) {
      expect(builtinFavicon(site), site).toBeNull();
    }
    // A name listed on its own wins over its parent domain's rule.
    expect(builtinFavicon("https://gemini.google.com")).not.toBe(builtinFavicon("https://google.com"));
  });

  it("are always loaded: drawn without asking the site, a prefetch or Google", () => {
    const lookup = vi.fn(async () => ({ dataUri: null, retry: false }));
    const site = "https://app.notion.com";
    cache.settleFavicon(site, false);
    expect(cache.faviconFailed(site)).toBe(false);
    expect(cache.faviconLoaded(site)).toBe(true);
    expect(cache.faviconSource(site, lookup)).toBe(builtinFavicon(site));
    expect(cache.knownFavicon(site, false)).toBe(builtinFavicon(site));
    expect(cache.siteFaviconUrl("app.notion.com")).toBe(builtinFavicon(site));
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe("the generated favicon data", () => {
  const rules = BUILTIN_FAVICON_SITES.split(" ");

  it("holds a small PNG for every rule, each listed in scripts/builtin-favicons.txt", () => {
    const listed = new Map<string, string>();
    const list = readFileSync(path.join(__dirname, "../../scripts/builtin-favicons.txt"), "utf8");
    for (const raw of list.split("\n")) {
      const line = raw.replace(/#.*/, "").trim();
      if (!line) continue;
      // `<domain> [flag] [icon source]`: the source may follow the domain directly.
      const [domain, second = ""] = line.split(/\s+/);
      listed.set(domain!, second === "*" || second === "-" ? second : "");
    }
    const used = new Set<number>();
    for (const rule of rules) {
      const [, prefix, domain, icon] = /^(\*\.|=)?([a-z0-9.-]+):(\d+)$/.exec(rule) ?? [];
      expect(domain, rule).toBeDefined();
      expect(listed.get(domain!), rule).toBe(prefix === "*." ? "*" : prefix === "=" ? "-" : "");
      expect(Number(icon)).toBeLessThan(BUILTIN_FAVICON_ICONS.length);
      used.add(Number(icon));
    }
    expect(used.size).toBe(BUILTIN_FAVICON_ICONS.length);
    for (const data of BUILTIN_FAVICON_ICONS) {
      const png = Buffer.from(data, "base64");
      expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
      // IHDR width and height.
      expect(png.readUInt32BE(16)).toBeLessThanOrEqual(32);
      expect(png.readUInt32BE(20)).toBeLessThanOrEqual(32);
    }
  });

  it("stays within its size budget: every byte of it is sent with the plugin on each reconnect", () => {
    const bytes = BUILTIN_FAVICON_ICONS.reduce((sum, data) => sum + data.length, 0) + BUILTIN_FAVICON_SITES.length;
    expect(bytes).toBeLessThan(130 * 1024);
  });
});
