import { describe, expect, it, vi } from "vitest";
import { createLinkTitleLookup, extractIcon, extractTitle, pageCharset, privateAddress } from "../../server/link-title";

type Page = { status?: number; headers?: Record<string, string>; body?: string };
const html = (body: string, headers: Record<string, string> = {}, status = 200): Page =>
  ({ status, headers: { "content-type": "text/html; charset=utf-8", ...headers }, body });

/**
 * How parsing time grows from a page of n units to one of 4n: about 4 times
 * for a linear scan, about 16 for a quadratic one. A ratio, the best of three
 * runs each, so a loaded machine slows both sizes alike. The larger page under
 * 20 ms counts as linear whatever the ratio: such small times are mostly noise
 * when the suite runs in parallel, and a quadratic case here takes far longer
 * (about 80 ms for the one at 40k tags).
 */
function growth(make: (n: number) => string, n: number): number {
  const best = (page: string) => {
    let fastest = Infinity;
    for (let run = 0; run < 3; run += 1) {
      const started = performance.now();
      extractTitle(page);
      fastest = Math.min(fastest, performance.now() - started);
    }
    return fastest;
  };
  extractTitle(make(1));
  const small = best(make(n));
  const large = best(make(4 * n));
  return large < 20 ? 1 : large / Math.max(small, 0.05);
}

const bodiesRead: string[] = [];
function lookupWith(pages: Record<string, () => Page>) {
  bodiesRead.length = 0;
  const get = vi.fn(async (url: URL, options: { wantBody?(status: number, headers: Record<string, string>): boolean }) => {
    const page = (pages[url.href] ?? (() => html("", {}, 404)))();
    const status = page.status ?? 200;
    const headers = page.headers ?? {};
    const read = options.wantBody ? options.wantBody(status, headers) : true;
    if (read) bodiesRead.push(url.href);
    return { status, headers, body: Buffer.from(read ? page.body ?? "" : ""), truncated: false };
  });
  let now = 0;
  const raw = createLinkTitleLookup({ get, now: () => now });
  return { get, raw, lookup: async (url: string) => (await raw(url)).title, tick: (ms: number) => { now += ms; } };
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
    const { get, lookup, tick } = lookupWith({ "https://linear.app/rrd/issue/RRD-1": () => html("<title>Linear</title>") });
    expect(await lookup("https://linear.app/rrd/issue/RRD-1#comment")).toBe("Linear");
    expect(await Promise.all([lookup("https://linear.app/rrd/issue/RRD-1"), lookup("https://linear.app/rrd/issue/RRD-1")])).toEqual(["Linear", "Linear"]);
    expect(get).toHaveBeenCalledTimes(1);
    tick(61 * 60 * 1000);
    await lookup("https://linear.app/rrd/issue/RRD-1");
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("never asks for an intranet name, an IP, credentials or another scheme", async () => {
    const { get, lookup } = lookupWith({});
    for (const url of ["http://localhost:3000/", "http://192.0.2.10/", "https://wiki.corp/page", "https://user:pw@docs.example.org/", "file:///etc/hosts", "ftp://files.example.org/"]) {
      expect(await lookup(url)).toBeNull();
    }
    expect(get).not.toHaveBeenCalled();
  });

  it("checks every redirect again and stops at a private one", async () => {
    const { get, lookup } = lookupWith({
      "https://short.example.org/a": () => ({ status: 302, headers: { location: "https://docs.example.org/guide" } }),
      "https://docs.example.org/guide": () => html("<title>Guide</title>"),
      "https://short.example.org/b": () => ({ status: 302, headers: { location: "http://127.0.0.1/admin" } }),
    });
    expect(await lookup("https://short.example.org/a")).toBe("Guide");
    // The redirect is decided from its headers; only the page itself is read.
    expect(bodiesRead).toEqual(["https://docs.example.org/guide"]);
    expect(await lookup("https://short.example.org/b")).toBeNull();
    expect(get).toHaveBeenCalledTimes(3);
  });

  it("gives null for a page that is not HTML, failed, or has no title", async () => {
    const { lookup } = lookupWith({
      "https://cdn.example.org/a.png": () => ({ headers: { "content-type": "image/png" }, body: "x" }),
      "https://docs.example.org/missing": () => html("<title>Not found</title>", {}, 404),
      "https://docs.example.org/blank": () => html("<p>hi</p>"),
    });
    expect(await lookup("https://cdn.example.org/a.png")).toBeNull();
    expect(await lookup("https://docs.example.org/missing")).toBeNull();
    expect(await lookup("https://docs.example.org/blank")).toBeNull();
  });

  it("does not remember a page it turned away while busy", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const get = vi.fn(async (url: URL) => {
      await gate;
      return { status: 200, headers: { "content-type": "text/html" }, body: Buffer.from(`<title>${url.pathname}</title>`), truncated: false };
    });
    const lookup = createLinkTitleLookup({ get, now: () => 0 });
    const urls = Array.from({ length: 40 }, (_, i) => `https://docs.example.org/p${i}`);
    const answers = urls.map((url) => lookup(url));
    release();
    const titles = await Promise.all(answers);
    const turnedAway = urls.filter((_, i) => titles[i]!.retry);
    expect(turnedAway.length).toBeGreaterThan(0);
    expect(titles.filter((answer) => answer.retry).every((answer) => answer.title === null)).toBe(true);
    // Asked again later, a page turned away is read, not answered from a "no title" cache.
    expect(await lookup(turnedAway[0]!)).toMatchObject({ title: new URL(turnedAway[0]!).pathname, retry: false });
  });

  it("answers retry, and remembers nothing, when the network failed; a private address is a plain no", async () => {
    let fail = true;
    const get = vi.fn(async () => {
      if (fail) throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
      return { status: 200, headers: { "content-type": "text/html" }, body: Buffer.from("<title>Up</title>"), truncated: false };
    });
    const lookup = createLinkTitleLookup({ get, now: () => 0 });
    expect(await lookup("https://slow.example.org/")).toEqual({ title: null, retry: true });
    fail = false;
    expect(await lookup("https://slow.example.org/")).toMatchObject({ title: "Up", retry: false });
    const refused = createLinkTitleLookup({ get: async () => { throw Object.assign(new Error("refused"), { code: "EPRIVATE" }); }, now: () => 0 });
    expect(await refused("https://inside.example.org/")).toMatchObject({ title: null, retry: false });
  });
});

describe("answers that are not about the page", () => {
  it("retries a page that was busy or down, or ran out of time between redirects, and caches none of it", async () => {
    let now = 0;
    const statuses = [503, 429, 408, 200];
    const get = vi.fn(async (url: URL) => {
      if (url.pathname === "/slow") { now += 5_000; return { status: 302, headers: { location: "/next" }, body: Buffer.alloc(0), truncated: false }; }
      const status = statuses.shift()!;
      return { status, headers: { "content-type": "text/html" }, body: Buffer.from("<title>Back</title>"), truncated: false };
    });
    const lookup = createLinkTitleLookup({ get, now: () => now });
    for (let i = 0; i < 3; i += 1) expect(await lookup("https://busy.example.org/")).toEqual({ title: null, retry: true });
    expect(await lookup("https://busy.example.org/")).toMatchObject({ title: "Back", retry: false });
    expect(await lookup("https://redirects.example.org/slow")).toEqual({ title: null, retry: true });
  });
});

describe("pages built to be slow to parse", () => {
  it("reads a page of unclosed tags in linear time", () => {
    expect(extractTitle("<meta property".repeat(18_000) + "<title".repeat(10_000))).toBeNull();
    expect(growth((n) => "<meta property".repeat(n) + "<title".repeat(n), 4_000)).toBeLessThan(8);
  });

  it("still reads ordinary tags, attribute order and quotes aside", () => {
    expect(extractTitle(`<meta content='Single' name="twitter:title"><metadata x><title>T</title>`)).toBe("Single");
    expect(extractTitle(`<meta name="description" content="x"><title lang="en">Plain &amp; simple</title>`)).toBe("Plain & simple");
    expect(extractTitle(`<titles>no</titles><title>Yes</title>`)).toBe("Yes");
  });
});

describe("more pages built to be slow, and offsets kept", () => {
  it("scans once for many unclosed tags that share one far closing bracket", () => {
    // Measured on 42k tags: about 90 ms with a scan per tag, 2 ms with one scan.
    expect(growth((n) => "<meta ".repeat(n) + ">", 10_000)).toBeLessThan(8);
  });

  it("keeps the title whole after text whose lower case is longer", () => {
    expect(extractTitle("<p>İİİİ</p><title>Başlık</title>")).toBe("Başlık");
  });
});

describe("quotes in tags", () => {
  it("reads a title that holds a >", () => {
    expect(extractTitle(`<meta property="og:title" content="v2 > v1"><title>Fallback</title>`)).toBe("v2 > v1");
    expect(extractTitle(`<meta name='twitter:title' content='a > b'>`)).toBe("a > b");
  });

  it("stays linear on many tags with an unclosed quote", () => {
    expect(extractTitle(`<meta content="`.repeat(16_000))).toBeNull();
    expect(growth((n) => `<meta content="`.repeat(n), 4_000)).toBeLessThan(8);
  });
});

describe("comments and cache ages", () => {
  it("skips a <meta inside an HTML comment", () => {
    expect(extractTitle(`<!-- <meta content=' --> <meta property="og:title" content="Real"><title>Fallback</title>`)).toBe("Real");
    expect(extractTitle(`<!-- <meta property="og:title" content="Hidden"> --><title>Shown</title>`)).toBe("Shown");
  });

  it("says how much longer a cached answer stays good", async () => {
    let now = 0;
    const get = vi.fn(async () => ({ status: 200, headers: { "content-type": "text/html" }, body: Buffer.from("<p>none</p>"), truncated: false }));
    const lookup = createLinkTitleLookup({ get, now: () => now });
    expect(await lookup("https://quiet.example.org/")).toEqual({ title: null, retry: false, maxAgeMs: 10 * 60 * 1000 });
    now = 9 * 60 * 1000;
    expect(await lookup("https://quiet.example.org/")).toEqual({ title: null, retry: false, maxAgeMs: 60 * 1000 });
  });
});

describe("one pass, as a browser reads it", () => {
  it("does not take a comment marker inside an attribute for a comment", () => {
    expect(extractTitle(`<meta name="description" content="see <!-- here"><meta property="og:title" content="Real">`)).toBe("Real");
  });

  it("does not read <meta or <title written inside a script or style", () => {
    expect(extractTitle(`<script>var s = '<meta property="og:title" content="Fake">'; var t = "<title>Fake</title>";</script><title>Real</title>`)).toBe("Real");
    expect(extractTitle(`<style>/* <meta property="og:title" content="Fake"> */</style><meta property="og:title" content="Real">`)).toBe("Real");
  });

  it("stays linear on unclosed comments, scripts and long tags", () => {
    const pages: Array<(n: number) => string> = [
      (n) => "<!--".repeat(n), (n) => "<script>".repeat(n), (n) => `<a href="${"x".repeat(4 * n)}`, (n) => "<".repeat(4 * n),
      (n) => "<p>a</p>".repeat(n),
    ];
    for (const make of pages) {
      expect(extractTitle(make(15_000))).toBeNull();
      expect(growth(make, 7_000)).toBeLessThan(8);
    }
  });
});

describe("tags known by their whole name", () => {
  it("does not take <meta-data> for <meta>, or </script-loader> for </script>", () => {
    expect(extractTitle(`<meta-data property="og:title" content="Fake"><title>Real</title>`)).toBe("Real");
    expect(extractTitle(`<script>a("</script-loader>"); var x = '<title>Fake</title>';</script><title>Real</title>`)).toBe("Real");
  });

  it("reads on after a tag that closes itself", () => {
    expect(extractTitle(`<script src="app.js" /><meta property="og:title" content="Real">`)).toBe("Real");
  });

  it("keeps quotes across a tag longer than the cap", () => {
    expect(extractTitle(`<a title="${"x".repeat(3000)} <!-- ">link</a><meta property="og:title" content="Real">`)).toBe("Real");
  });

  it("reads unquoted values, and only a whole attribute name", () => {
    expect(extractTitle(`<meta property=og:title content=Real><title>Fallback</title>`)).toBe("Real");
    expect(extractTitle(`<meta data-name="og:title" content="Fake"><title>Real</title>`)).toBe("Real");
  });

  it("stays linear on long names and names closed many times over", () => {
    const pages: Array<(n: number) => string> = [
      (n) => `<${"a".repeat(4 * n)}`, (n) => "<script>" + "</scripts".repeat(n), (n) => `<a title="${"x".repeat(3000)}">`.repeat(n / 100 | 0 || 1),
    ];
    for (const make of pages) {
      expect(extractTitle(make(15_000))).toBeNull();
      expect(growth(make, 7_000)).toBeLessThan(8);
    }
  });
});

describe("attributes read one at a time", () => {
  it("does not take text inside a value for an attribute", () => {
    expect(extractTitle(`<meta data-config='property="og:title" content="Fake"'><title>Real</title>`)).toBe("Real");
  });

  it("still skips the text of a script whose opening tag is long", () => {
    expect(extractTitle(`<script data-config="${"x".repeat(3000)}">\`<meta property="og:title" content="Fake">\`</script><title>Real</title>`)).toBe("Real");
  });

  it("does not close a tag on a / that ends an unquoted value", () => {
    expect(extractTitle(`<script data-base=https://cdn.example/assets/>var t = "<title>Fake</title>";</script><title>Real</title>`)).toBe("Real");
  });

  it("stays linear on many attributes and values", () => {
    const pages: Array<(n: number) => string> = [
      (n) => `<meta ${"a ".repeat(4 * n)}>`, (n) => `<meta ${"a=b ".repeat(n)}`, (n) => `<meta a='${"x".repeat(4 * n)}`, (n) => "<meta /".repeat(n),
    ];
    for (const make of pages) {
      expect(extractTitle(make(15_000))).toBeNull();
      expect(growth(make, 7_000)).toBeLessThan(8);
    }
  });
});

describe("the charset a page declares", () => {
  it("is a real charset attribute or http-equiv, not the words in some other attribute", () => {
    const page = (html: string) => new TextEncoder().encode(html);
    expect(pageCharset(null, page(`<meta name="description" content="Migration from charset=windows-1252 to UTF-8"><meta charset="utf-8">`))).toBe("utf-8");
    expect(pageCharset(null, page(`<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=GBK">`))).toBe("gbk");
    expect(pageCharset(null, page(`<!-- <meta charset="big5"> --><meta charset=shift_jis>`))).toBe("shift_jis");
  });

  it("still reads a <meta> just under the cap, and stays linear on long ones", () => {
    expect(extractTitle(`<meta property="og:title" content="Real" data-x="${"x".repeat(1900)}">`)).toBe("Real");
    expect(extractTitle(`<meta property="og:title" content="Fake" data-x="${"x".repeat(3000)}"><title>Real</title>`)).toBe("Real");
    expect(growth((n) => `<meta ${"a=b ".repeat(n)}>`, 7_000)).toBeLessThan(8);
  });
});

describe("markup that is only text", () => {
  it("takes no charset from a <meta> written inside a script", () => {
    const page = new TextEncoder().encode(`<script type="text/html"><meta charset="windows-1252"></script><meta charset="utf-8"><title>中文标题</title>`);
    expect(pageCharset(null, page)).toBe("utf-8");
  });

  it("reads no <meta> shown inside a textarea", () => {
    expect(extractTitle(`<title>Open Graph 指南</title><textarea><meta property="og:title" content="示例商品"></textarea>`)).toBe("Open Graph 指南");
  });

  it("copies no attribute that runs past the cap", () => {
    const slice = vi.spyOn(String.prototype, "slice");
    try {
      extractTitle(`<meta data-config="${"x".repeat(200_000)}" property="og:title" content="Big">`);
      // The value alone is exactly 200 000 characters; the page itself is longer.
      expect(slice.mock.results.some((result) => (result.value as string).length === 200_000)).toBe(false);
    } finally {
      slice.mockRestore();
    }
  });
});

describe("the 2 KB cap at its edge", () => {
  it("copies no value of a <meta> that ends up over the cap", () => {
    const slice = vi.spyOn(String.prototype, "slice");
    try {
      expect(extractTitle(`<meta data-config="${"y".repeat(2030)}" property="og:title" content="Big"><title>Real</title>`)).toBe("Real");
      expect(slice.mock.results.some((result) => (result.value as string).length === 2030)).toBe(false);
    } finally {
      slice.mockRestore();
    }
  });
});

describe("a title inside an inline svg", () => {
  it("is the drawing's, not the page's", () => {
    expect(extractTitle(`<svg><title>公司标志</title><path d="M0"/></svg><p>no title</p>`)).toBeNull();
    expect(extractTitle(`<svg><svg><title>Inner</title></svg><title>Logo</title></svg><title>页面标题</title>`)).toBe("页面标题");
    expect(extractTitle(`<svg/><title>After a self-closed svg</title>`)).toBe("After a self-closed svg");
  });
});

describe("the 2 KB cap, counted with both brackets", () => {
  const meta = (length: number) => {
    const shell = `<meta property="og:title" content="T" data-x="">`;
    return shell.replace(`data-x=""`, `data-x="${"z".repeat(length - shell.length)}"`);
  };
  it("reads a <meta> of 2048 characters and none of 2049", () => {
    expect(meta(2048)).toHaveLength(2048);
    expect(extractTitle(meta(2048))).toBe("T");
    expect(extractTitle(meta(2049))).toBeNull();
  });
});

describe("CDATA inside an svg", () => {
  it("closes no svg with a </svg> written in it", () => {
    expect(extractTitle(`<svg><desc><![CDATA[结束标签是 </svg>]]></desc><title>示意图</title></svg><p>none</p>`)).toBeNull();
  });
});

describe("a page sent compressed", () => {
  it("is read through gzip and br, asked for as plain bytes", async () => {
    const { gzipSync, brotliCompressSync } = await import("node:zlib");
    const html = Buffer.from("<html><head><title>压缩页面</title></head></html>");
    const sent: Array<Record<string, string> | undefined> = [];
    const replies = [gzipSync(html), brotliCompressSync(html)];
    const encodings = ["gzip", "br"];
    const get = vi.fn(async (_url: URL, options: { headers?: Record<string, string> }) => {
      sent.push(options.headers);
      const i = sent.length - 1;
      return { status: 200, headers: { "content-type": "text/html; charset=utf-8", "content-encoding": encodings[i]! }, body: replies[i]!, truncated: false };
    });
    const lookup = createLinkTitleLookup({ get, now: () => 0 });
    expect((await lookup("https://gz.example.org/")).title).toBe("压缩页面");
    expect((await lookup("https://br.example.org/")).title).toBe("压缩页面");
    expect(sent[0]?.["accept-encoding"]).toBe("identity");
  });

  it("reads as far as a truncated gzip download goes", async () => {
    const { gzipSync } = await import("node:zlib");
    const whole = gzipSync(Buffer.from(`<title>Early</title>${"<p>x</p>".repeat(50_000)}`));
    const get = vi.fn(async () => ({ status: 200, headers: { "content-type": "text/html", "content-encoding": "gzip" }, body: whole.subarray(0, 200), truncated: true }));
    expect((await createLinkTitleLookup({ get, now: () => 0 })("https://cut.example.org/")).title).toBe("Early");
  });
});

describe("script inside an svg", () => {
  it("holds CDATA whose </svg> closes nothing", () => {
    expect(extractTitle(`<svg><script><![CDATA[ s = "</script></svg>"; ]]></script><title>Figure</title></svg><p>none</p>`)).toBeNull();
  });
});

it("reads a real icon link, skipping markup inside comments, scripts and SVG", () => {
  const page = new URL("https://www.example.org/");
  const fake = '<link rel="icon" href="/wrong">';
  expect(extractIcon(`<!--${fake}--><script>${fake}</script><svg>${fake}</svg>
    <link rel="apple-touch-icon" href="/apple"><LINK href="logo.png?a=1&amp;b=2" REL="shortcut ICON">`, page)?.href)
    .toBe("https://www.example.org/logo.png?a=1&b=2");
});
