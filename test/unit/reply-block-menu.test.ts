import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({ copyText: vi.fn(async () => true), useToast: () => ({ show: vi.fn(), error: vi.fn() }) }));
vi.mock("@getpaseo/plugin/client", () => ({ usePaseo: () => null, useRpc: () => vi.fn() }));

const { replyBlockMenu, replyBlockCopy } = await import("../../client/components/reply-block-menu");
const { placeBlockMenu, nextMenuRow } = await import("../../client/components/block-menu");
type State = import("../../client/translation/inline").InlineTranslationState;
type View = NonNullable<State["view"]>;

const actions = () => ({ copy: vi.fn(), quote: vi.fn(() => true), quoteFallback: vi.fn(), quoted: vi.fn() });
const state = (active: boolean, view: Partial<View> | null): State => ({ active, view: view as View | null, toggle: vi.fn() });
const menu = (input: Partial<Parameters<typeof replyBlockMenu>[0]> = {}) => replyBlockMenu({
  language: "zh", selection: null, markdown: "这些 **grok** 进程都是 `daemon` 的子进程。", codexDirectives: false,
  translation: state(false, null), actions: actions(), ...input,
});

describe("reply block menu", () => {
  it("offers Copy, Quote and Translate for the whole block, in the settings language", () => {
    const zh = menu();
    expect(zh?.target).toBe("block");
    expect(zh?.items.map((item) => item.label)).toEqual(["复制", "引用", "翻译"]);
    expect(menu({ language: "en" })?.items.map((item) => item.label)).toEqual(["Copy", "Quote", "Translate"]);
  });

  it("copies the block's visible text and quotes it as a blockquote", () => {
    const calls = actions();
    const opened = menu({ actions: calls, markdown: "- 第一项 **加粗** [链接](https://example.com)\n- 第二项" });
    opened!.items[0]!.run();
    expect(calls.copy).toHaveBeenCalledWith("第一项 加粗 链接\n第二项");
    opened!.items[1]!.run();
    expect(calls.quote).toHaveBeenCalledWith("> 第一项 加粗 链接\n> 第二项\n\n");
    expect(calls.quoted).toHaveBeenCalled();
  });

  it("quotes a code block as a fence and copies its code alone", () => {
    expect(replyBlockCopy("```sh\nnpm test\nnpm run build\n```", false)).toEqual({
      text: "npm test\nnpm run build", quote: "```\nnpm test\nnpm run build\n```\n\n",
    });
  });

  it("copies instead when no composer takes the quote", () => {
    const calls = { ...actions(), quote: vi.fn(() => false) };
    menu({ actions: calls })!.items[1]!.run();
    expect(calls.quoted).not.toHaveBeenCalled();
    expect(calls.quoteFallback).toHaveBeenCalledWith("这些 grok 进程都是 daemon 的子进程。");
  });

  it("shares the translate button's state: Translate, Translating, Show original, Retry", () => {
    const idle = state(false, null);
    const row = (translation: State) => menu({ translation })!.items.find((item) => item.id === "block-menu-translate")!;
    row(idle).run();
    expect(idle.toggle).toHaveBeenCalledTimes(1);
    expect(row(state(true, { status: "running" } as Partial<View>))).toMatchObject({ label: "翻译中…", disabled: true });
    const done = state(true, { status: "done", result: { translation: "x" } } as unknown as Partial<View>);
    expect(row(done)).toMatchObject({ label: "显示原文", icon: "original" });
    row(done).run();
    expect(done.toggle).toHaveBeenCalled();
    expect(row(state(true, { status: "error", error: "boom" } as Partial<View>))).toMatchObject({ label: "重试", icon: "retry" });
  });

  it("leaves Translate out where the block's translate button is not offered", () => {
    expect(menu({ translation: null })?.items.map((item) => item.id)).toEqual(["block-menu-copy", "block-menu-quote"]);
  });

  it("opens no menu on a block with no text", () => {
    expect(menu({ markdown: "   " })).toBeNull();
  });

  it("acts on a selection under the click, as the selection bar does", () => {
    const calls = actions();
    const translate = vi.fn();
    const quote = vi.fn(() => true);
    const opened = menu({ actions: calls, selection: { text: "grok 进程", quote, translate } });
    expect(opened?.target).toBe("selection");
    expect(opened?.items.map((item) => item.label)).toEqual(["复制选中", "引用选中", "翻译选中"]);
    opened!.items[0]!.run();
    expect(calls.copy).toHaveBeenCalledWith("grok 进程");
    opened!.items[1]!.run();
    expect(quote).toHaveBeenCalled();
    expect(calls.quoted).toHaveBeenCalled();
    opened!.items[2]!.run();
    expect(translate).toHaveBeenCalled();
    // Without a composer or translation the rows go, not the menu.
    expect(menu({ selection: { text: "x", quote: null, translate: null } })?.items.map((item) => item.id)).toEqual(["block-menu-copy"]);
  });
});

describe("block menu geometry and keys", () => {
  const viewport = { width: 1000, height: 800 };
  const size = { width: 200, height: 120 };
  it("opens at the click, pulled in from the right edge and flipped up near the bottom", () => {
    expect(placeBlockMenu({ x: 100, y: 100 }, size, viewport)).toEqual({ left: 100, top: 100 });
    expect(placeBlockMenu({ x: 950, y: 100 }, size, viewport)).toEqual({ left: 792, top: 100 });
    expect(placeBlockMenu({ x: 100, y: 750 }, size, viewport)).toEqual({ left: 100, top: 630 });
    // Taller than the room above and below: kept on screen.
    expect(placeBlockMenu({ x: 100, y: 60 }, { width: 200, height: 790 }, viewport)).toEqual({ left: 100, top: 8 });
  });

  it("moves between enabled rows and wraps", () => {
    const rows = [{}, { disabled: true }, {}];
    expect(nextMenuRow(rows, -1, 1)).toBe(0);
    expect(nextMenuRow(rows, 0, 1)).toBe(2);
    expect(nextMenuRow(rows, 2, 1)).toBe(0);
    expect(nextMenuRow(rows, 0, -1)).toBe(2);
    expect(nextMenuRow([{ disabled: true }], -1, 1)).toBe(-1);
  });
});
