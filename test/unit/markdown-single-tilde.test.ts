import { describe, expect, it } from "vitest";
import { lexBlock } from "../../client/components/markdown/lex";
import { nativeBlockSource } from "../../client/components/markdown/render/native-prose-source";

type Inline = { type: string; raw: string; text?: string; tokens?: Inline[] };

function inline(source: string, codex = true): Inline[] {
  const paragraph = lexBlock(source, false, codex)[0] as unknown as Inline;
  expect(paragraph.type).toBe("paragraph");
  return paragraph.tokens ?? [];
}

function collectByType(tokens: readonly Inline[], type: string): Inline[] {
  return tokens.flatMap((token) => [
    ...(token.type === type ? [token] : []),
    ...collectByType(token.tokens ?? [], type),
  ]);
}

function plainText(tokens: readonly Inline[]): string {
  return tokens.map((token) => (token.tokens ? plainText(token.tokens) : token.text ?? token.raw)).join("");
}

describe("single-tilde numeric ranges vs explicit strikethrough (#101)", () => {
  it("preserves both tildes in the reported Korean bold numeric-range sentence", () => {
    const source = "**약 170~235ms에서 4~8ms로** 줄었습니다.";
    const tokens = inline(source);
    expect(collectByType(tokens, "del")).toEqual([]);
    const strong = collectByType(tokens, "strong");
    expect(strong).toHaveLength(1);
    expect(plainText(strong[0]!.tokens ?? [])).toBe("약 170~235ms에서 4~8ms로");
    expect(plainText(tokens)).toBe("약 170~235ms에서 4~8ms로 줄었습니다.");

    // Native prose re-emission also keeps both tildes escaped rather than turning into ~~...~~.
    const native = nativeBlockSource(lexBlock(source));
    expect(native.markdown).toBe("**약 170\\~235ms에서 4\\~8ms로** 줄었습니다\\.");
  });

  it("preserves two plain numeric ranges in one paragraph and works with codex directives off", () => {
    for (const codex of [true, false]) {
      const tokens = inline("10~20 and 30~40", codex);
      expect(collectByType(tokens, "del")).toEqual([]);
      expect(plainText(tokens)).toBe("10~20 and 30~40");
    }
  });

  it("keeps explicit double-tilde strikethrough, including ranges inside it", () => {
    const basic = inline("~~deleted text~~");
    const delBasic = collectByType(basic, "del");
    expect(delBasic).toHaveLength(1);
    expect(plainText(delBasic[0]!.tokens ?? [])).toBe("deleted text");

    const nested = inline("~~약 170~235ms에서 4~8ms로~~");
    const delNested = collectByType(nested, "del");
    expect(delNested).toHaveLength(1);
    expect(plainText(delNested[0]!.tokens ?? [])).toBe("약 170~235ms에서 4~8ms로");
  });

  it("keeps inline code spans containing single or double tildes untouched", () => {
    const tokens = inline("Use `170~235ms에서 4~8ms` and `~~not deleted~~` literally.");
    expect(collectByType(tokens, "del")).toEqual([]);
    const codes = collectByType(tokens, "codespan");
    expect(codes.map((token) => token.text)).toEqual(["170~235ms에서 4~8ms", "~~not deleted~~"]);
  });

  it("does not swallow single-tilde prose like ~40ms ... ~80ms into strikethrough", () => {
    const tokens = inline("Latency dropped from ~40ms to ~8ms.");
    expect(collectByType(tokens, "del")).toEqual([]);
    expect(plainText(tokens)).toBe("Latency dropped from ~40ms to ~8ms.");
  });
});
