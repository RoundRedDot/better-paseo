import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({ copyText: vi.fn(async () => true), useToast: () => ({ show: vi.fn(), error: vi.fn() }), Icon: () => null }));
vi.mock("@getpaseo/plugin/client", () => ({ usePaseo: () => null, useRpc: () => vi.fn() }));

const { replyBlockMenu, replyBlockCopy } = await import("../../client/components/reply-block-menu");
const { TRANSLATE_ICON, SHOW_ORIGINAL_ICON } = await import("../../client/translation/ui");
type State = import("../../client/translation/inline").InlineTranslationState;
type View = NonNullable<State["view"]>;

const actions = () => ({ copy: vi.fn(), quote: vi.fn(() => true), quoteFallback: vi.fn(), quoted: vi.fn(), quoteImagesFailed: vi.fn() });
const state = (active: boolean, view: Partial<View> | null): State => ({ active, view: view as View | null, toggle: vi.fn() });
const menu = (input: Partial<Parameters<typeof replyBlockMenu>[0]> = {}) => replyBlockMenu({
  language: "zh", canQuote: true, selection: null, markdown: "这些 **grok** 进程都是 `daemon` 的子进程。", codexDirectives: false,
  translation: state(false, null), iconColor: "#737373", actions: actions(), ...input,
});
const rows = (sections: ReturnType<typeof replyBlockMenu>) => sections.flatMap((section) => section.items);
const row = (sections: ReturnType<typeof replyBlockMenu>, key: string) => {
  const item = rows(sections).find((entry) => entry.key === key)!;
  return { ...item, run: () => item.onSelect?.() };
};

describe("reply block menu", () => {
  it("offers Copy and Quote, then Translate, in the settings language and the timeline menu's icons", () => {
    const zh = menu();
    expect(zh.map((section) => section.items.map((item) => item.label))).toEqual([["复制", "引用"], ["翻译"]]);
    expect(rows(zh).map((item) => item.icon ?? "leading")).toEqual(["Copy", "TextQuote", "leading"]);
    expect((row(zh, "block-menu-translate").leading as { props: { icon: unknown } }).props.icon).toBe(TRANSLATE_ICON);
    expect(rows(menu({ language: "en" })).map((item) => item.label)).toEqual(["Copy", "Quote", "Translate"]);
  });

  it("omits Quote and its shortcut for selections and images in task details", () => {
    const selection = { text: "selected", quote: () => true, translate: vi.fn() };
    expect(rows(menu({ canQuote: false, selection })).map((item) => item.shortcut)).toEqual(["C", "T"]);
    expect(rows(menu({ canQuote: false, quoteImages: async () => true, translation: null })).map((item) => item.shortcut)).toEqual(["C"]);
  });

  it("copies the block's visible text and quotes the same text as it is", () => {
    const calls = actions();
    const opened = menu({ actions: calls, markdown: "- 第一项 **加粗** [链接](https://example.com)\n- 第二项" });
    row(opened, "block-menu-copy").run();
    expect(calls.copy).toHaveBeenCalledWith("第一项 加粗 链接\n第二项");
    row(opened, "block-menu-quote").run();
    expect(calls.quote).toHaveBeenCalledWith("第一项 加粗 链接\n第二项");
    expect(calls.quoted).toHaveBeenCalled();
  });

  it("copies and quotes a code block's code alone, without its fence", () => {
    expect(replyBlockCopy("```sh\nnpm test\nnpm run build\n```", false)).toEqual({ text: "npm test\nnpm run build" });
  });

  it("copies instead when no composer takes the quote", () => {
    const calls = { ...actions(), quote: vi.fn(() => false) };
    row(menu({ actions: calls }), "block-menu-quote").run();
    expect(calls.quoted).not.toHaveBeenCalled();
    expect(calls.quoteFallback).toHaveBeenCalledWith("这些 grok 进程都是 daemon 的子进程。");
  });

  it("shares the translate button's state: Translate, Translating, Show original, Retry", () => {
    const idle = state(false, null);
    const translate = (translation: State) => row(menu({ translation }), "block-menu-translate");
    translate(idle).run();
    expect(idle.toggle).toHaveBeenCalledTimes(1);
    expect(translate(state(true, { status: "running" } as Partial<View>))).toMatchObject({ label: "翻译中…", disabled: true });
    const done = state(true, { status: "done", result: { translation: "x" } } as unknown as Partial<View>);
    expect(translate(done)).toMatchObject({ label: "显示原文" });
    expect((translate(done).leading as { props: { icon: unknown } }).props.icon).toBe(SHOW_ORIGINAL_ICON);
    translate(done).run();
    expect(done.toggle).toHaveBeenCalled();
    expect(translate(state(true, { status: "error", error: "boom" } as Partial<View>))).toMatchObject({ label: "重试", icon: "RotateCw" });
  });

  it("gives each row a menu key: C copies, Q quotes, T translates, over a block and over a selection", async () => {
    const { menuKeyReducer, MENU_FOCUS } = await import("../../client/ui/menu/menu-model");
    const shortcuts = (sections: ReturnType<typeof replyBlockMenu>) => rows(sections).map((item) => item.shortcut);
    expect(shortcuts(menu())).toEqual(["C", "Q", "T"]);
    const done = state(true, { status: "done", result: { translation: "x" } } as unknown as Partial<View>);
    expect(shortcuts(menu({ translation: done }))).toEqual(["C", "Q", "T"]);
    expect(shortcuts(menu({ translation: state(true, { status: "error", error: "boom" } as Partial<View>) }))).toEqual(["C", "Q", "T"]);
    const selection = { text: "进程", quote: () => true, translate: () => undefined };
    expect(shortcuts(menu({ selection }))).toEqual(["C", "Q", "T"]);
    // The key chooses its row from the menu as it opens, with no row highlighted.
    const top = rows(menu());
    expect(menuKeyReducer(MENU_FOCUS, "q", top, null).effect).toEqual({ type: "select", level: 0, index: 1 });
    expect(menuKeyReducer(MENU_FOCUS, "t", top, null).effect).toEqual({ type: "select", level: 0, index: 2 });
    // Translating: the row is off, and so is its key.
    const loading = rows(menu({ translation: state(true, { status: "running" } as Partial<View>) }));
    expect(menuKeyReducer(MENU_FOCUS, "t", loading, null).effect).toBeNull();
  });

  it("leaves Translate out where the block's translate button is not offered", () => {
    expect(rows(menu({ translation: null })).map((item) => item.key)).toEqual(["block-menu-copy", "block-menu-quote"]);
  });

  it("quotes an image block by attaching its images instead of writing its label", async () => {
    const calls = actions();
    const attach = vi.fn(async () => true);
    const opened = menu({ actions: calls, translation: null, quoteImages: attach, markdown: "![shot](/tmp/shot.png)" });
    expect(rows(opened).map((item) => item.key)).toEqual(["block-menu-copy", "block-menu-quote"]);
    row(opened, "block-menu-quote").run();
    await Promise.resolve(); await Promise.resolve();
    expect(attach).toHaveBeenCalledTimes(1);
    expect(calls.quote).not.toHaveBeenCalled();
    expect(calls.quoted).toHaveBeenCalled();

    const failed = actions();
    row(menu({ actions: failed, translation: null, quoteImages: async () => false, markdown: "![shot](/tmp/shot.png)" }), "block-menu-quote").run();
    await Promise.resolve(); await Promise.resolve();
    expect(failed.quoteImagesFailed).toHaveBeenCalled();
    expect(failed.quoted).not.toHaveBeenCalled();
    expect(failed.quoteFallback).not.toHaveBeenCalled();
  });

  it("has nothing for a block with no text", () => {
    expect(rows(menu({ markdown: "   " }))).toEqual([]);
  });

  it("acts on a selection under the click, as the selection bar does", () => {
    const calls = actions();
    const translate = vi.fn();
    const quote = vi.fn(() => true);
    const opened = menu({ actions: calls, selection: { text: "grok 进程", quote, translate } });
    expect(opened.map((section) => section.items.map((item) => item.label))).toEqual([["复制选中", "引用选中"], ["翻译选中"]]);
    row(opened, "block-menu-copy").run();
    expect(calls.copy).toHaveBeenCalledWith("grok 进程");
    row(opened, "block-menu-quote").run();
    expect(quote).toHaveBeenCalled();
    expect(calls.quoted).toHaveBeenCalled();
    row(opened, "block-menu-translate").run();
    expect(translate).toHaveBeenCalled();
    // Without a composer or translation the rows go, not the menu.
    expect(rows(menu({ selection: { text: "x", quote: null, translate: null } })).map((item) => item.key)).toEqual(["block-menu-copy"]);
  });
});
