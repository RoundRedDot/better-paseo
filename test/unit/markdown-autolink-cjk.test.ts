import { describe, expect, it } from "vitest";
import { lexBlock } from "../../client/components/markdown/lex";

type Inline = { type: string; raw: string; text?: string; href?: string; tokens?: Inline[] };

function inline(source: string, codex = true): Inline[] {
  const paragraph = lexBlock(source, false, codex)[0] as unknown as Inline;
  expect(paragraph.type).toBe("paragraph");
  return paragraph.tokens ?? [];
}

function links(tokens: Inline[]): Array<{ href?: string; text?: string }> {
  return tokens.flatMap((token) => [
    ...(token.type === "link" ? [{ href: token.href, text: token.text }] : []),
    ...links(token.tokens ?? []),
  ]);
}

describe("bare URLs next to CJK punctuation", () => {
  it("stops the link at a full-width comma", () => {
    const tokens = inline(
      "画布地址是 http://127.0.0.1:57142/design/6b786df661f97c0e584856b84f18c55f/，在浏览器里直接打开就能看。一共六张：",
    );
    expect(links(tokens)).toEqual([
      { href: "http://127.0.0.1:57142/design/6b786df661f97c0e584856b84f18c55f/", text: "http://127.0.0.1:57142/design/6b786df661f97c0e584856b84f18c55f/" },
    ]);
    expect(tokens.map((token) => token.raw).join("")).toContain("，在浏览器里直接打开就能看。一共六张：");
  });

  it("stops without a space before the URL too", () => {
    expect(links(inline("地址是http://a.io/x。然后"))).toEqual([{ href: "http://a.io/x", text: "http://a.io/x" }]);
  });

  it.each([
    ["full-width parentheses", "（见 https://a.io/x）", "https://a.io/x"],
    ["corner brackets", "「https://a.io/x」", "https://a.io/x"],
    ["ideographic comma", "https://a.io/x、https://b.io/y", "https://a.io/x"],
    ["curly quotes", "“https://a.io/x”", "https://a.io/x"],
    ["www links", "看 www.a.io/x，好", "http://www.a.io/x"],
    ["full-width colon", "https://a.io/x：说明", "https://a.io/x"],
  ])("cuts at %s", (_name, source, href) => {
    expect(links(inline(source))[0]?.href).toBe(href);
  });

  it("keeps markdown after the cut", () => {
    const tokens = inline("打开 https://a.io/x，**重点**看这里");
    expect(links(tokens)).toEqual([{ href: "https://a.io/x", text: "https://a.io/x" }]);
    expect(tokens.some((token) => token.type === "strong" && token.text === "重点")).toBe(true);
  });

  it("keeps CJK letters that are part of the path", () => {
    expect(links(inline("见 https://zh.wikipedia.org/wiki/中文，以及"))[0]?.href).toBe("https://zh.wikipedia.org/wiki/中文");
  });

  it("leaves URLs without CJK punctuation to GFM", () => {
    expect(links(inline("see https://a.io/x?y=1. Then"))).toEqual([{ href: "https://a.io/x?y=1", text: "https://a.io/x?y=1" }]);
    expect(links(inline("see https://a.io/x then"))[0]?.href).toBe("https://a.io/x");
  });

  it("does not link inside a link label or an explicit link target", () => {
    expect(links(inline("[https://a.io/x，标签](https://b.io/y)"))).toEqual([
      { href: "https://b.io/y", text: "https://a.io/x，标签" },
    ]);
  });

  it("applies when codex directives are off", () => {
    expect(links(inline("地址 https://a.io/x，好", false))).toEqual([{ href: "https://a.io/x", text: "https://a.io/x" }]);
  });
});
