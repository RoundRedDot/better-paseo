import React from "react";
import TestRenderer, { act, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";

vi.hoisted(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
const translateRpc = vi.hoisted(() => vi.fn());
const familyRpc = vi.hoisted(() => vi.fn(async () => ({ codex: false })));
const clipboard = vi.hoisted(() => ({ copyText: vi.fn(async (_text: string) => {}), show: vi.fn() }));
const providerHost = vi.hoisted(() => ({}));
const modalRenders = vi.hoisted(() => ({ count: 0 }));
const keyboard = vi.hoisted(() => ({ hide: undefined as (() => void) | undefined, show: undefined as (() => void) | undefined, blur: vi.fn(), scrollToEnd: vi.fn() }));
vi.mock("react-native", async () => {
  const rn = await import("./helpers/rn-mock");
  return { ...rn, Keyboard: { addListener: (event: string, callback: () => void) => {
    const key = event === "keyboardDidHide" ? "hide" : "show";
    keyboard[key] = callback;
    return { remove: () => { keyboard[key] = undefined; } };
  } } };
});
vi.mock("@getpaseo/plugin/client", () => ({
  useWorkspaceLayout: () => ({ open: vi.fn() }),
  useSettings: () => ({ status: "loading" }),
  usePaseo: () => providerHost,
  useRpc: (rpc?: { name?: string }) => rpc?.name === "provider.family" ? familyRpc : translateRpc,
}));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  const Input = React.forwardRef((_props: Record<string, unknown>, ref) => {
    React.useImperativeHandle(ref, () => ({ blur: keyboard.blur }));
    return React.createElement(rn.TextInput, _props);
  });
  const Scroll = React.forwardRef((props: Record<string, unknown>, ref) => {
    React.useImperativeHandle(ref, () => ({ scrollToEnd: keyboard.scrollToEnd }));
    return React.createElement(rn.ScrollView, props);
  });
  return { TextInput: Input, ScrollView: Scroll, useToast: () => ({ show: clipboard.show, error: vi.fn() }), copyText: clipboard.copyText,
    Icon: (props: object) => React.createElement("Icon", props),
    Modal: Object.assign((props: { children?: React.ReactNode }) => React.createElement("HostModal", props, props.children),
      { Content: (props: { children?: React.ReactNode }) => { modalRenders.count++; return React.createElement("ModalContent", props, props.children); } }) };
});
import { TaskInlineQuestions, TaskQuestionDialog } from "../../client/tasks/cards/question-dialog";
import { createQuestionDialogStore, questionDialogStore, questionRequestKey } from "../../client/tasks/actions/question-dialog";
import { submitQuestion } from "../../client/tasks/actions/submit-question";
import { setHostApi } from "../../client/tasks/data/route-owner";
import { parseTaskQuestions, questionAnswers, questionDraftSupported, questionFormSupported, EMPTY_QUESTION_DRAFT } from "../../client/tasks/question-form";
import { permissionButtons, respondToPermission } from "../../client/tasks/actions";
import { previewSampleCards } from "../../client/tasks/sample-cards";
import { createFakePaseo } from "./helpers/fake-paseo";
import type { TaskCard, TaskHost } from "../../client/tasks/model";
import { agentPillColors, hostPillColors, neutralPillColors } from "../../client/tasks/cards/brand-mark";
import { taskTokens } from "../../client/tasks/cards/tokens";
import { DEFAULT_HOST_BADGE } from "../../client/tasks/board/host-badges";
import { InlineTranslation } from "../../client/translation/inline";
import { SelectionTranslationScope } from "../../client/translation/ui";
import { MarkdownView } from "../../client/components/markdown/markdown-view";
import { DEFAULT_TIMELINE_TRANSLATION_SETTINGS, publishTranslationSettings, resetTranslationSettingsStoreForTests } from "../../client/translation/settings-store";

const theme = { colors: { surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc", foreground: "#111", foregroundMuted: "#666", accent: "#36c", accentForeground: "#fff", statusWarning: "#960", statusDanger: "#c33", statusSuccess: "#393" } };
const question = { header: "Original header", question: "Full question\nSecond line", options: [{ label: "Keep, unchanged", description: "Full explanation", preview: "Preview\nSecond line" }, { label: "Reject" }], multiSelect: false, isOther: true };
function card(input = { questions: [question] }): TaskCard {
  return { ...previewSampleCards(Date.now())[0]!, id: "asking", lane: "needs_input", provider: "claude", title: "Task context",
    permission: { requestId: "original-request", kind: "question", name: "AskUserQuestion", title: "Question", summary: question.question, actions: [], remaining: 0, questions: parseTaskQuestions(input) } };
}
let tree: ReactTestRenderer | undefined;
afterEach(async () => { if (tree) await act(async () => tree!.unmount()); tree = undefined; delete (globalThis as { __rnMockOS?: string }).__rnMockOS; });
const host = (id: string) => tree!.root.find((node) => typeof node.type === "string" && node.props.testID === id);

describe("task question form protocol", () => {
  it("reads OMP-shaped permissions without a tool name whitelist and preserves input constraints", () => {
    expect(parseTaskQuestions({ questions: [{ header: "Response", question: "Optional comment", options: [], allowEmpty: true, placeholder: "optional", isSecret: true }] })).toEqual([
      { header: "Response", question: "Optional comment", options: [], multiSelect: false, allowOther: false, allowEmpty: true, placeholder: "optional", isSecret: true },
    ]);
    expect(parseTaskQuestions({ questions: [{ ...question, options: [null] }] })).toBeUndefined();
  });
  it("uses original headers, option text and click order; single custom replaces and multi custom appends", () => {
    const questions = parseTaskQuestions({ questions: [question, { ...question, header: "Multi", multiSelect: true }] })!;
    expect(questionAnswers(questions, EMPTY_QUESTION_DRAFT)).toBeUndefined();
    expect(questionAnswers(questions, { selections: { 0: [0], 1: [1, 0] }, texts: { 0: " Custom ", 1: " Extra " } })).toEqual({ "Original header": "Custom", Multi: "Reject, Keep, unchanged, Extra" });
  });
  it("submits optional free text as an explicit empty answer and requires nonempty mandatory text", () => {
    const optional = parseTaskQuestions({ questions: [{ header: "Response", question: "Comment", options: [], allowEmpty: true }] })!;
    expect(questionAnswers(optional, EMPTY_QUESTION_DRAFT)).toEqual({ Response: "" });
    expect(questionAnswers([{ ...optional[0]!, allowEmpty: false }], EMPTY_QUESTION_DRAFT)).toBeUndefined();
  });
  it("rejects duplicate headers and ambiguous Codex sync multi-selects without restricting async or Claude", () => {
    const questions = parseTaskQuestions({ questions: [{ ...question, multiSelect: true }] })!;
    expect(questionFormSupported(questions, "codex", "request_user_input")).toBe(false);
    expect(questionFormSupported(questions, "codex", "request_user_input_async")).toBe(true);
    expect(questionFormSupported(questions, "claude")).toBe(true);
    expect(questionFormSupported([...questions, ...questions], "claude")).toBe(false);
    const supported = [{ ...questions[0]!, options: [{ label: "A" }, { label: "B" }] }];
    expect(questionFormSupported(supported, "codex", "request_user_input")).toBe(true);
    expect(questionDraftSupported(supported, { selections: {}, texts: { 0: "custom answer" } }, "codex", "request_user_input")).toBe(true);
    expect(questionDraftSupported(supported, { selections: {}, texts: { 0: "a,b" } }, "codex", "request_user_input")).toBe(false);
  });
  it("keeps direct two-option answers and adds a dialog entry even for requests without structured questions", () => {
    const simple = card({ questions: [{ ...question, options: [{ label: "允许" }, { label: "拒绝" }] }] });
    expect(permissionButtons(simple.permission!, "zh", true).map((b) => [b.label, b.kind])).toEqual([["允许", "respond"], ["拒绝", "respond"], ["查看问题", "question"]]);
    expect(permissionButtons({ ...simple.permission!, questions: undefined }, "en", true).map((b) => b.kind)).toEqual(["question"]);
  });
});

describe("task question dialog", () => {
  async function mount(current = card(), store = createQuestionDialogStore(), send?: (state: NonNullable<ReturnType<typeof store.get>>) => Promise<void>) {
    const fake = createFakePaseo();
    const submit = send ?? (async (state) => {
      await respondToPermission(fake.paseo, current.id, { key: "form", label: "", variant: "secondary", kind: "respond", action: { behavior: "allow", id: null }, answers: questionAnswers(state.permission.questions!, state.draft) }, state.permission.requestId);
    });
    const render = () => <TaskQuestionDialog store={store} cardById={() => current} submit={submit} theme={theme} language="zh" />;
    await act(async () => { store.open(current); tree = TestRenderer.create(render()); });
    return { store, fake, update: async (next: TaskCard) => { current = next; await act(async () => tree!.update(render())); } };
  }
  it("disables an open question and refuses a pending answer after a remote write downgrade", async () => {
    const peer = { id: "studio", label: "Studio", local: false, online: true, writable: true };
    const current = { ...card(), host: peer };
    const { store, fake, update } = await mount(current);
    await act(async () => host("task-question-option-0-0").props.onPress());
    expect(host("task-question-submit").props.disabled).toBe(false);
    const latest = { ...current, host: { ...peer, writable: false } };
    await update(latest);
    expect(host("task-question-submit").props.disabled).toBe(true);
    await expect(submitQuestion(fake.paseo, store.get()!, "en", () => latest, async () => undefined)).rejects.toThrow("read-only");
  });

  it("shows a filled check for selected single choices and keeps multi choices square", async () => {
    await mount(card({ questions: [question, { ...question, header: "Multi", multiSelect: true }] }));
    expect(host("task-question-option-0-0").findAllByType("Icon" as never).map((node) => node.props.name)).toContain("Circle");
    await act(async () => host("task-question-option-0-0").props.onPress());
    const mark = host("task-question-option-0-0").findByProps({ testID: "question-selected-mark" });
    expect(mark.props.style.backgroundColor).toBe(theme.colors.accent);
    expect(mark.findByType("Icon" as never).props).toMatchObject({ name: "Check", color: theme.colors.accentForeground });
    await act(async () => host("task-question-tab-1").props.onPress());
    await act(async () => host("task-question-option-1-0").props.onPress());
    expect(host("task-question-option-1-0").findAllByType("Icon" as never).map((node) => node.props.name)).toContain("SquareCheck");
  });
  it("separates card navigation from question tabs and preserves each card draft", async () => {
    const first = card({ questions: [question, { ...question, header: "Second" }] });
    const second = { ...card(), id: "another", title: "Another task", permission: { ...card().permission!, requestId: "another-request" } };
    const cards = [first, second];
    const store = createQuestionDialogStore();
    const send = vi.fn(async () => {});
    await act(async () => { store.open(first); tree = TestRenderer.create(<TaskQuestionDialog store={store} cards={cards} cardById={(id) => cards.find((item) => item.id === id)} submit={send} theme={theme} language="zh" />); });
    expect(host("task-question-card-pager")).toBeDefined();
    expect(host("task-question-tab-1")).toBeDefined();
    await act(async () => host("task-question-option-0-0").props.onPress());
    await act(async () => host("task-question-next-card").props.onPress());
    expect(store.get()?.agentId).toBe("another");
    await act(async () => host("task-question-previous-card").props.onPress());
    expect(store.get()?.draft.selections[0]).toEqual([0]);
    await act(async () => host("task-question-tab-1").props.onPress());
    await act(async () => host("task-question-option-1-1").props.onPress());
    await act(async () => host("task-question-submit").props.onPress());
    expect(send).toHaveBeenCalledOnce();
    expect(store.get()?.agentId).toBe("another");
  });
  it("keeps the modal portal stable through consecutive text changes", async () => {
    const current = card({ questions: [{ ...question, options: [] }] });
    const { store, fake } = await mount(current);
    const renders = modalRenders.count;
    await act(async () => host("task-question-input-0").props.onChangeText("你"));
    expect(host("task-question-input-0").props.value).toBe("你");
    await act(async () => host("task-question-input-0").props.onChangeText("你好"));
    expect(host("task-question-input-0").props.value).toBe("你好");
    expect(modalRenders.count).toBe(renders);
    expect(store.get()?.draft.texts[0]).toBe("你好");
    await act(async () => host("task-question-submit").props.onPress());
    expect(fake.permissionResponses[0]?.response).toEqual({ behavior: "allow", updatedInput: { answers: { "Original header": "你好" } } });
  });
  it.each(["web", "ios", "android"])("highlights only the focused answer input on %s", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    await mount(card({ questions: [question, { ...question, header: "Second" }] }));
    const input = () => host("task-question-input-0");
    expect(input().props.style.at(-1).borderColor).toBe(theme.colors.border);
    const renders = modalRenders.count;
    await act(async () => input().props.onFocus());
    expect(input().props.style.at(-1).borderColor).toBe(theme.colors.foregroundMuted);
    await act(async () => input().props.onChangeText("Hello"));
    expect(input().props.value).toBe("Hello");
    expect(input().props.style.at(-1).borderColor).toBe(theme.colors.foregroundMuted);
    expect(modalRenders.count).toBe(renders);
    await act(async () => input().props.onBlur());
    expect(input().props.style.at(-1).borderColor).toBe(theme.colors.border);
    await act(async () => host("task-question-tab-1").props.onPress());
    expect(host("task-question-input-1").props.style.at(-1).borderColor).toBe(theme.colors.border);
  });
  it("shows the host placeholder in the muted color instead of as answer text", async () => {
    await mount(card({ questions: [{ ...question, placeholder: "Optional free-form answer to: Full question" } as typeof question] }));
    const input = host("task-question-input-0");
    expect(input.props.value).toBe("");
    expect(input.props.placeholder).toBe("Optional free-form answer to: Full question");
    expect(input.props.placeholderTextColor).toBe(theme.colors.foregroundMuted);
  });
  it.each(["web", "ios", "android"])("resizes the answer field by dragging its corner handle on %s", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    await mount();
    const height = () => Object.assign({}, ...host("task-question-input-0").props.style.filter(Boolean)).height as number | undefined;
    const handle = () => host("task-question-input-0-resize");
    expect(height()).toBeUndefined();
    await act(async () => host("task-question-input-0").props.onLayout({ nativeEvent: { layout: { height: 60 } } }));
    expect(handle().props.onStartShouldSetResponder()).toBe(true);
    expect(handle().props.onResponderTerminationRequest()).toBe(false);
    await act(async () => handle().props.onResponderGrant({ nativeEvent: { pageY: 100 } }));
    await act(async () => handle().props.onResponderMove({ nativeEvent: { pageY: 180 } }));
    expect(height()).toBe(140);
    await act(async () => handle().props.onResponderMove({ nativeEvent: { pageY: -500 } }));
    expect(height()).toBeGreaterThanOrEqual(44);
    expect(height()).toBeLessThan(60);
    await act(async () => handle().props.onResponderRelease());
    await act(async () => handle().props.onAccessibilityAction({ nativeEvent: { actionName: "increment" } }));
    expect(height()).toBeGreaterThanOrEqual(84);
    expect(host("task-question-input-0").props.style.at(-1).borderColor).toBe(theme.colors.border);
  });
  it.each(["ios", "android"])("blurs the answer and clears its highlight when the keyboard hides on %s", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    keyboard.blur.mockClear();
    await mount();
    await act(async () => host("task-question-input-0").props.onFocus());
    await act(async () => host("task-question-input-0").props.onChangeText("Draft"));
    expect(keyboard.hide).toBeTypeOf("function");
    await act(async () => keyboard.hide!());
    expect(keyboard.blur).toHaveBeenCalledOnce();
    expect(keyboard.hide).toBeUndefined();
    expect(host("task-question-input-0").props.style.at(-1).borderColor).toBe(theme.colors.border);
    expect(host("task-question-input-0").props.value).toBe("Draft");
  });
  it.each(["ios", "android"])("reveals the focused answer after the keyboard and viewport change on %s", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    keyboard.scrollToEnd.mockClear();
    await mount(card({ questions: [question, { ...question, header: "Second" }] }));
    const scroller = () => tree!.root.findAllByType("ScrollView" as never).find((node) => node.props.keyboardShouldPersistTaps === "handled")!;
    await act(async () => scroller().props.onLayout());
    expect(keyboard.scrollToEnd).not.toHaveBeenCalled();
    await act(async () => host("task-question-input-0").props.onFocus());
    expect(keyboard.scrollToEnd).toHaveBeenCalledWith({ animated: true });
    keyboard.scrollToEnd.mockClear();
    await act(async () => scroller().props.onLayout());
    await act(async () => keyboard.show!());
    expect(keyboard.scrollToEnd).toHaveBeenCalledTimes(2);
    await act(async () => host("task-question-tab-1").props.onPress());
    keyboard.scrollToEnd.mockClear();
    await act(async () => scroller().props.onLayout());
    expect(keyboard.scrollToEnd).not.toHaveBeenCalled();
  });
  it.each(["web", "ios", "android"])("expands long previews without selecting the option on %s", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    const preview = "First\nSecond\nThird\nFourth\nFifth\nLast";
    const current = card({ questions: [{ ...question, options: [{ label: "Long", description: "", preview }, { label: "Short", description: "", preview: "Short preview" }] }] });
    const { store } = await mount(current);
    const stopPropagation = vi.fn();
    const previewText = () => tree!.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-question-preview")[0]!;
    expect(tree!.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-question-preview-toggle")).toHaveLength(1);
    expect(previewText().props.numberOfLines).toBe(4);
    await act(async () => host("task-question-preview-toggle").props.onPress({ stopPropagation }));
    expect(stopPropagation).toHaveBeenCalledOnce();
    expect(store.get()?.draft.selections).toEqual({});
    expect(previewText().props.numberOfLines).toBeUndefined();
    expect(JSON.stringify(tree!.toJSON())).toContain("Last");
    await act(async () => host("task-question-preview-toggle").props.onPress({ stopPropagation }));
    expect(previewText().props.numberOfLines).toBe(4);
    await act(async () => host("task-question-option-0-0").props.onPress());
    expect(store.get()?.draft.selections[0]).toEqual([0]);
  });
  it.each(["web", "ios", "android"])("renders full content and context with separately scrollable content and fixed actions on %s", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    await mount();
    const rendered = JSON.stringify(tree!.toJSON());
    for (const text of [question.question, question.options[0]!.description, question.options[0]!.preview, "Task context"]) expect(rendered).toContain(JSON.stringify(text).slice(1, -1));
    expect(host("task-question-submit").props.disabled).toBe(true);
    const modal = tree!.root.findByType("ModalContent" as never);
    expect(modal.props.scrollable).toBe(false);
    const scroll = tree!.root.findAllByType("ScrollView" as never).find((node) => node.props.keyboardShouldPersistTaps === "handled")!;
    expect(scroll.props.contentContainerStyle).toMatchObject({ paddingTop: 16 });
    expect(scroll.findAll((node) => node === host("task-question-actions"))).toHaveLength(0);
    expect(scroll.findAll((node) => node === host("task-question-field"))).toHaveLength(1);
  });
  it("places the answer count before the cancel and next buttons", async () => {
    await mount(card({ questions: [question, { ...question, header: "Second" }] }));
    const actions = host("task-question-actions");
    const children = actions.children.filter((child) => typeof child !== "string");
    expect(children.map((child) => child.props.testID)).toEqual(["task-question-answer-count", "task-question-close", "task-question-submit"]);
    expect(host("task-question-close").props.style).toMatchObject({ marginLeft: "auto", minWidth: 100 });
    expect(host("task-question-submit").props.style.flexGrow).toBeUndefined();
  });
  it.each(["web", "ios", "android"])("cycles through unanswered questions and submits only after all are answered on %s", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    const current = card({ questions: [question, { ...question, header: "Second", question: "Second question", options: [] }] });
    const { store, fake } = await mount(current);
    expect(JSON.stringify(tree!.toJSON())).toContain("下一个");
    await act(async () => host("task-question-submit").props.onPress());
    expect(host("task-question-input-1").props.value).toBe("");
    await act(async () => host("task-question-input-1").props.onChangeText("Second answer"));
    await act(async () => host("task-question-submit").props.onPress());
    expect(host("task-question-option-0-1")).toBeDefined();
    expect(store.get()?.draft.texts[1]).toBe("Second answer");
    await act(async () => host("task-question-option-0-1").props.onPress());
    expect(JSON.stringify(tree!.toJSON())).toContain("提交答案");
    await act(async () => host("task-question-submit").props.onPress());
    expect(fake.permissionResponses).toEqual([{ agentId: "asking", requestId: "original-request", response: { behavior: "allow", updatedInput: { answers: { "Original header": "Reject", Second: "Second answer" } } } }]);
  });
  it("ends the compact tab row with the answer count instead of a second pager and keeps question drafts while switching", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
    const current = card({ questions: [question, { ...question, header: "Second" }] });
    const second = { ...card(), id: "another", title: "Another task", permission: { ...card().permission!, requestId: "another-request" } };
    const store = createQuestionDialogStore();
    await act(async () => { store.open(current); tree = TestRenderer.create(<TaskQuestionDialog store={store} cards={[current, second]} cardById={(id) => [current, second].find((item) => item.id === id)} submit={async () => {}} theme={theme} language="zh" compact />); });
    expect(host("task-question-card-pager")).toBeDefined();
    expect(tree!.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-question-pager")).toHaveLength(0);
    // Compact 32 pt task pager aligned to the sheet's content line (inset 7 for 36/18), 2 pt above the task card.
    expect(host("task-question-card-pager").props.style).toMatchObject({ minHeight: 32, paddingHorizontal: 7 });
    expect(host("task-question-card-pager").props.style.paddingTop).toBeUndefined();
    expect(host("task-question-card-pager").props.style.paddingBottom).toBeUndefined();
    const scroll = tree!.root.findAll((node) => node.props.keyboardShouldPersistTaps === "handled")[0]!;
    expect(scroll.props.contentContainerStyle).toMatchObject({ paddingTop: 2 });

    const count = host("task-question-answer-count");
    // The count shares its row with the tabs: the nearest host view above it holds the tablist too.
    let row = count.parent;
    while (row && typeof row.type !== "string") row = row.parent;
    expect(row!.props.style).toMatchObject({ flexDirection: "row" });
    expect(row!.findAll((node) => node.props.accessibilityRole === "tablist")).not.toHaveLength(0);
    expect(host("task-question-actions").findAll((node) => node.props.testID === "task-question-answer-count")).toHaveLength(0);
    expect(JSON.stringify(count.props.children)).toContain("已回答 0 / 2");
    await act(async () => host("task-question-input-0").props.onChangeText("First"));
    await act(async () => host("task-question-tab-1").props.onPress());
    expect(host("task-question-input-1")).toBeDefined();
    expect(JSON.stringify(host("task-question-answer-count").props.children)).toContain("已回答 1 / 2");
    // Better Paseo's segmented track, not an underlined tab strip: outlined pill, the picked tab filled, a check on the answered one.
    const tokens = taskTokens(theme as never);
    expect(host("task-question-tabs").props.style).toMatchObject({ borderRadius: 999, borderColor: tokens.card.pillBorder });
    const tabStyle = (i: number) => { const style = host(`task-question-tab-${i}`).props.style; return Object.assign({}, ...[typeof style === "function" ? style({ pressed: false }) : style].flat(4).filter(Boolean)) as Record<string, unknown>; };
    expect(tabStyle(1)).toMatchObject({ backgroundColor: tokens.card.segmentOn, borderRadius: 999 });
    expect(tabStyle(1).borderBottomWidth).toBeUndefined();
    expect(tabStyle(0).backgroundColor).toBe("transparent");
    expect(host("task-question-tab-0").findAllByType("Icon" as never).map((node) => node.props.name)).toEqual(["Check"]);
    expect(host("task-question-tab-1").findAllByType("Icon" as never)).toHaveLength(0);
    await act(async () => host("task-question-tab-0").props.onPress());
    expect(host("task-question-input-0").props.value).toBe("First");
  });
  it("opens the task from the context without showing the session ID", async () => {
    const current = card();
    const store = createQuestionDialogStore();
    const onOpen = vi.fn();
    await act(async () => { store.open(current); tree = TestRenderer.create(<TaskQuestionDialog store={store} cardById={() => current} submit={async () => {}} theme={theme} language="zh" onOpen={onOpen} />); });
    expect(JSON.stringify(tree!.toJSON())).not.toContain(current.id);
    await act(async () => host("task-question-open").props.onPress());
    expect(onOpen).toHaveBeenCalledWith(current.id);
  });
  describe("host pill", () => {
    const hosted = (host: TaskHost) => ({ ...card(), host });
    const studio = (badge?: TaskHost["badge"], online = true): TaskHost => ({ id: "srv-studio", label: "Studio", local: false, online, badge });
    const pill = () => tree!.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-question-host");
    const flat = (node: { props: { style?: unknown } }) => Object.assign({}, ...[node.props.style].flat(4).filter(Boolean)) as Record<string, unknown>;
    it("shows the host's colour, icon and name beside the agent and branch pills", async () => {
      await mount(hosted(studio({ color: "sky", glyph: "Laptop", display: "name" })));
      const [found] = pill();
      expect(found).toBeDefined();
      const colors = hostPillColors(taskTokens(theme as never), "sky")!;
      expect(flat(found!).backgroundColor).toBe(colors.background);
      const icon = found!.findByType("Icon" as never);
      expect(icon.props).toMatchObject({ name: "Laptop", color: colors.icon });
      expect(JSON.stringify(found!.findAllByType("Text" as never).map((node) => node.props.children))).toContain("Studio");
      expect(host("task-question-context").findAll((node) => typeof node.type === "string" && node.props.testID === "task-question-host")).toHaveLength(1);
    });
    it("draws the icon alone for an icon-only badge and nothing for a hidden one", async () => {
      await mount(hosted(studio({ color: "none", glyph: "Server", display: "icon" })));
      expect(pill()).toHaveLength(1);
      expect(JSON.stringify(pill()[0]!.findAllByType("Text" as never).map((node) => node.props.children))).not.toContain("Studio");
      expect(pill()[0]!.props.accessibilityLabel).toBe("Studio");
      await act(async () => tree!.unmount()); tree = undefined;
      await mount(hosted(studio({ color: "sky", glyph: "Server", display: "hidden" })));
      expect(pill()).toHaveLength(0);
    });
    it("draws an uncoloured host as the neutral pill, with the default badge when it has none", async () => {
      await mount(hosted(studio(undefined)));
      const neutral = neutralPillColors(taskTokens(theme as never));
      expect(flat(pill()[0]!).backgroundColor).toBe(neutral.background);
      expect(pill()[0]!.findByType("Icon" as never).props.name).toBe(DEFAULT_HOST_BADGE.glyph);
    });
    it("outlines an offline host in muted text with the offline word", async () => {
      await mount(hosted(studio({ color: "sky", glyph: "Laptop", display: "icon" }, false)));
      const style = flat(pill()[0]!);
      expect(style.backgroundColor).toBe("transparent");
      expect(style.borderWidth).toBeGreaterThan(0);
      expect(JSON.stringify(pill()[0]!.findAllByType("Text" as never).map((node) => node.props.children))).toContain("离线");
      expect(pill()[0]!.findByType("Icon" as never).props.color).toBe(taskTokens(theme as never).foregroundMuted);
    });
    it("gives the host, model and branch pills the board card's hover tips on the web", async () => {
      (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
      const current = { ...hosted({ ...studio({ color: "sky", glyph: "Laptop", display: "icon" }), activeConnection: { type: "relay", address: null } }), providerLabel: "Claude", modelLabel: "Opus", thinkingLabel: "High" };
      current.location = { ...current.location, branch: "feat/pill", git: { dirty: true, ahead: 2, behind: null } };
      await mount(current);
      const tip = (id: string) => (host(id).props.dataSet as { bctip?: string } | undefined)?.bctip;
      expect(tip("task-question-host")).toBe("主机：Studio\n连接类型：中继");
      expect(tip("task-question-model")).toBe("模型：Claude Opus\n思考强度：High");
      expect(tip("task-question-branch")).toBe("分支：feat/pill\n有未提交改动\n领先 2 个提交");
    });
    it("names an offline host in its tip", async () => {
      (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
      await mount(hosted(studio({ color: "sky", glyph: "Laptop", display: "name" }, false)));
      expect((host("task-question-host").props.dataSet as { bctip?: string }).bctip).toBe("主机：Studio · 离线");
    });
    it("lifts each pill under the pointer and copies what it shows on a press, as the board card's pills do", async () => {
      (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
      const current = { ...hosted(studio({ color: "sky", glyph: "Laptop", display: "name" })), providerLabel: "Claude", modelLabel: "Opus" };
      current.location = { ...current.location, branch: "feat/pill" };
      await mount(current);
      const pills = host("task-question-context").findAll((node) =>
        typeof node.type === "string" && /^task-question-(host|model|branch)$/.test(node.props.testID),
      );
      expect(pills.map((node) => node.props.testID)).toEqual(["task-question-host", "task-question-model", "task-question-branch"]);
      const tokens = taskTokens(theme as never);
      for (const [id, text] of [["task-question-host", "Studio"], ["task-question-model", "Opus"], ["task-question-branch", "feat/pill"]] as const) {
        expect(flat(host(id)).boxShadow ?? "").not.toContain(tokens.card.buttonShadowHover);
        await act(async () => host(id).props.onHoverIn());
        expect(flat(host(id)).boxShadow).toContain(tokens.card.buttonShadowHover);
        await act(async () => host(id).props.onHoverOut());
        expect(flat(host(id)).boxShadow ?? "").not.toContain(tokens.card.buttonShadowHover);
        clipboard.copyText.mockClear();
        await act(async () => host(id).props.onPress());
        expect(clipboard.copyText).toHaveBeenLastCalledWith(text);
      }
    });
    it("steps an offline host pill's outline up under the pointer", async () => {
      (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
      await mount(hosted(studio({ color: "sky", glyph: "Laptop", display: "name" }, false)));
      const tokens = taskTokens(theme as never);
      expect(flat(host("task-question-host")).borderColor).toBe(tokens.card.pillBorder);
      await act(async () => host("task-question-host").props.onHoverIn());
      expect(flat(host("task-question-host")).borderColor).toBe(tokens.borderStrong);
      expect(flat(host("task-question-host")).backgroundColor).toBe("transparent");
    });
    it("shows no host pill for a card without a host", async () => {
      await mount();
      expect(pill()).toHaveLength(0);
    });
    it("tints the dialog's model pill with the agent's brand colour and keeps monochrome agents neutral", async () => {
      const tokens = taskTokens(theme as never);
      for (const provider of ["omp", "pi", "claude", "kiro", "codex", "copilot"]) {
        await mount({ ...card(), provider });
        const expected = agentPillColors(tokens, provider);
        expect(flat(host("task-question-model")).backgroundColor).toBe(expected.background);
        const label = host("task-question-model").findByType("Text" as never);
        expect(flat(label).color).toBe(expected.text);
        await act(async () => tree!.unmount());
        tree = undefined;
      }
    });
  });
  it("closes after submitting an answer and prevents resubmission before snapshots catch up", async () => {
    const { store, fake } = await mount();
    await act(async () => host("task-question-option-0-1").props.onPress());
    await act(async () => host("task-question-submit").props.onPress());
    expect(fake.permissionResponses).toEqual([{ agentId: "asking", requestId: "original-request", response: { behavior: "allow", updatedInput: { answers: { "Original header": "Reject" } } } }]);
    expect(store.get()).toBeNull();
    expect(tree!.root.findAllByType("HostModal" as never)).toHaveLength(0);
    await act(async () => { store.open(card()); });
    expect(store.get()).toBeNull();
    expect(fake.permissionResponses).toHaveLength(1);
    const replacement = { ...card(), permission: { ...card().permission!, requestId: "new-request" } };
    await act(async () => { store.open(replacement); });
    expect(store.get()?.permission.requestId).toBe("new-request");
  });
  it("keeps custom drafts on close and remount, without dismissing the permission", async () => {
    const { store, fake } = await mount();
    await act(async () => host("task-question-input-0").props.onChangeText("Custom text"));
    await act(async () => host("task-question-close").props.onPress());
    expect(fake.permissionResponses).toEqual([]);
    await act(async () => { tree!.unmount(); });
    await mount(card(), store);
    expect(host("task-question-input-0").props.value).toBe("Custom text");
  });
  it("retains draft and error after failure, blocks double clicks, then permits retry", async () => {
    let reject!: (error: Error) => void;
    const send = vi.fn().mockImplementationOnce(() => new Promise<void>((_, fail) => { reject = fail; })).mockResolvedValue(undefined);
    const { store } = await mount(card(), undefined, send);
    await act(async () => host("task-question-input-0").props.onChangeText("Retry me"));
    await act(async () => { host("task-question-submit").props.onPress(); host("task-question-submit").props.onPress(); });
    expect(send).toHaveBeenCalledTimes(1);
    expect(host("task-question-input-0").props.editable).toBe(false);
    await act(async () => { reject(new Error("offline")); await Promise.resolve(); });
    expect(store.get()).not.toBeNull();
    expect(store.get()?.draft.texts[0]).toBe("Retry me");
    expect(JSON.stringify(tree!.toJSON())).toContain("offline");
    await act(async () => host("task-question-submit").props.onPress());
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("disables an old request and opens a replacement with a clean draft", async () => {
    const mounted = await mount();
    await act(async () => host("task-question-option-0-0").props.onPress());
    const replacement = { ...card(), permission: { ...card().permission!, requestId: "new-request" } };
    await mounted.update(replacement);
    expect(host("task-question-submit").props.disabled).toBe(true);
    await act(async () => { mounted.store.close(); mounted.store.open(replacement); });
    expect(mounted.store.get()?.draft).toEqual(EMPTY_QUESTION_DRAFT);
    expect(mounted.fake.permissionResponses).toEqual([]);
  });
  it("masks secret input, preserves optional empty answers, and scopes dialog stores to clients", async () => {
    const secret = card({ questions: [{ ...question, options: [], isSecret: true, allowEmpty: true } as typeof question] });
    await mount(secret);
    expect(host("task-question-input-0").props.secureTextEntry).toBe(true);
    expect(host("task-question-input-0").props.multiline).toBe(false);
    expect(tree!.root.findAllByProps({ testID: "task-question-input-0-resize" })).toHaveLength(0);
    expect(host("task-question-submit").props.disabled).toBe(false);
    const first = createFakePaseo().paseo;
    expect(questionDialogStore(first)).toBe(questionDialogStore(first));
    expect(questionDialogStore(first)).not.toBe(questionDialogStore(createFakePaseo().paseo));
  });
});


describe("inline task questions", () => {
  it("shares drafts with the dialog and submits multi-select and text answers", async () => {
    const current = card({ questions: [{ ...question, multiSelect: true }, { ...question, header: "Second", options: [] }] });
    const store = createQuestionDialogStore();
    const send = vi.fn(async (_state: import("../../client/tasks/actions/question-dialog").QuestionDialogState) => {});
    const unsubscribe = store.subscribe(() => {});
    await act(async () => { tree = TestRenderer.create(<TaskInlineQuestions source={store} card={current} submit={send} theme={theme} language="zh" />); });
    expect(tree!.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-question-context")).toHaveLength(0);
    await act(async () => host("task-question-option-0-0").props.onPress());
    await act(async () => host("task-question-option-0-1").props.onPress());
    await act(async () => host("task-question-input-0").props.onChangeText("Extra"));
    await act(async () => store.open(current));
    expect(store.get()?.draft.selections[0]).toEqual([0, 1]);
    expect(store.get()?.draft.texts[0]).toBe("Extra");
    await act(async () => host("task-question-tab-1").props.onPress());
    await act(async () => host("task-question-input-1").props.onChangeText("Hello"));
    expect(store.get()?.draft.texts[1]).toBe("Hello");
    await act(async () => host("task-question-submit").props.onPress());
    expect(questionAnswers(send.mock.calls[0]![0].permission.questions!, send.mock.calls[0]![0].draft)).toEqual({ "Original header": "Keep, unchanged, Reject, Extra", Second: "Hello" });
    expect(store.get()).toBeNull();
    unsubscribe();
  });
  it("keeps the directory of another host's question, opened or reached after an answer, and none for the board's own", async () => {
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    const first = { ...card(), id: "a", host: studio, location: { ...card().location, cwd: "/srv/a" } };
    const second = { ...card(), id: "b", host: studio, location: { ...card().location, cwd: "/srv/b" } };
    const own = { ...card(), id: "c" };
    const store = createQuestionDialogStore();
    await act(async () => { store.open(first); });
    expect(store.get()).toMatchObject({ agentId: "a", cwd: "/srv/a" });
    // Answering moves on to the next question: it keeps that task's own directory.
    await act(async () => { await store.submit(async () => {}, [first, second]); });
    expect(store.get()).toMatchObject({ agentId: "b", cwd: "/srv/b" });
    store.close();
    const ownStore = createQuestionDialogStore();
    await act(async () => { ownStore.open(own); });
    expect(ownStore.get()?.cwd).toBeUndefined();

    // L1 (Round 8): Exact `questionRequestKey` auto-advance + fresh `latestCards` callback:
    // list is `[realX, taskY, subAX, taskZ]` where `realX` and `subAX` share `id: "x"`.
    // Answering `subAX` while `taskZ` is still open advances to `taskZ` (NOT `taskY`!),
    // and if `taskZ` closed during the async `send`, `latestCards` drops `taskZ` so it does NOT open a closed question!
    const realX: TaskCard = { ...card(), id: "x" };
    const taskY: TaskCard = { ...card(), id: "y" };
    const subAX: TaskCard = { ...card(), id: "x", subagent: { subtitle: "Explore" }, parent: { id: "parent-A", title: "Parent A", missing: false, archived: false } };
    const taskZ: TaskCard = { ...card(), id: "z" };
    let liveList: readonly TaskCard[] = [realX, taskY, subAX, taskZ];
    const navStore = createQuestionDialogStore();
    await act(async () => { navStore.open(subAX); });
    await act(async () => { await navStore.submit(async () => {}, () => liveList); });
    expect(navStore.get()?.agentId).toBe("z");
    // Now reopen on a fresh store where `taskZ` disappears mid-submit: falls back to remaining live card (`realX`), never closed `taskZ`!
    const navStore2 = createQuestionDialogStore();
    liveList = [realX, subAX, taskZ];
    await act(async () => { navStore2.open(subAX); });
    await act(async () => {
      await navStore2.submit(async () => {
        liveList = [realX];
      }, () => liveList);
    });
    expect(navStore2.get()?.agentId).toBe("x");
    expect(navStore2.get()?.subagentParentId).toBeNull();

    // M2 (Round 9): Two `fork()` peers submitting different questions simultaneously:
    // Surface 1 (`peerB`) starts submitting `questionB` (holding `sendB`).
    // Surface 2 (`peerA`) submits `questionA` and succeeds, auto-advancing to `questionB` in `[questionA, questionB]`:
    // `peerA`'s auto-advanced state MUST preserve `pending: true` (`shared.pending.has(keyB)`), AND a duplicate
    // `peerA.submit(...)` call MUST be rejected at entry without invoking `send` a second time!
    const questionA: TaskCard = { ...card(), id: "qa" };
    const questionB: TaskCard = { ...card(), id: "qb" };
    const rootStore = createQuestionDialogStore();
    const peerA = rootStore.fork();
    const peerB = rootStore.fork();
    const unsubA = peerA.subscribe(() => {});
    const unsubB = peerB.subscribe(() => {});
    let finishSendB!: () => void;
    const sendB = vi.fn(() => new Promise<void>((resolve) => { finishSendB = resolve; }));
    await act(async () => {
      peerB.open(questionB);
      peerA.open(questionA);
    });
    const inFlightB = peerB.submit(sendB, [questionA, questionB]);
    expect(peerB.get()?.pending).toBe(true);
    await act(async () => {
      await peerA.submit(async () => {}, [questionA, questionB]);
    });
    // `peerA` auto-advanced onto `questionB`, which MUST stay locked (`pending: true`)!
    expect(peerA.get()).toMatchObject({ agentId: "qb", pending: true });
    const duplicateSendB = vi.fn(async () => {});
    await act(async () => {
      await peerA.submit(duplicateSendB, [questionA, questionB]);
    });
    expect(duplicateSendB).not.toHaveBeenCalled();
    expect(sendB).toHaveBeenCalledTimes(1);
    await act(async () => {
      finishSendB();
      await inFlightB;
    });
    expect(peerB.get()).toBeNull();
    expect(peerA.get()).toBeNull();
    unsubA();
    unsubB();
  });

  it("blocks a second surface while an answer is being submitted", async () => {
    const current = card();
    const store = createQuestionDialogStore();
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => { finish = resolve; });
    await act(async () => { store.open(current); });
    const sending = store.submit(() => waiting);
    await act(async () => { tree = TestRenderer.create(<TaskInlineQuestions source={store} card={current} submit={async () => {}} theme={theme} language="zh" />); });
    expect(host("task-question-option-0-0").props.disabled).toBe(true);
    await act(async () => { finish(); await sending; });
    expect(tree!.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-question-submit")).toHaveLength(0);
  });
  it("displays submission errors, resets drafts, and replaces a changed request", async () => {
    const first = card();
    const store = createQuestionDialogStore();
    const send = vi.fn(async () => { throw new Error("offline"); });
    const render = (current: TaskCard) => <TaskInlineQuestions source={store} card={current} submit={send} theme={theme} language="zh" />;
    await act(async () => { tree = TestRenderer.create(render(first)); });
    await act(async () => host("task-question-option-0-1").props.onPress());
    await act(async () => host("task-question-submit").props.onPress());
    expect(JSON.stringify(tree!.toJSON())).toContain("offline");
    await act(async () => host("task-question-close").props.onPress());
    expect(host("task-question-submit").props.disabled).toBe(true);
    const next = { ...first, permission: { ...first.permission!, requestId: "new-request" } };
    await act(async () => tree!.update(render(next)));
    expect(host("task-question-submit").props.disabled).toBe(true);
    expect(JSON.stringify(tree!.toJSON())).not.toContain("offline");
  });
});

describe("agent note above the question", () => {
  const plan = "需要处理两项：公共 DNS 的引导路径。\n\n建议按以下方案修改：\n- `clash.yaml`";
  const asked = (): TaskCard => ({ ...card(), provider: "codex",
    permission: { ...card().permission!, requestId: "permission-call_a1", name: "request_user_input_async", callId: "call_a1" } });
  const rows = [
    { timestamp: "2026-11-13T08:50:40Z", item: { type: "user_message", text: "优化下审查发现的问题" } },
    { timestamp: "2026-11-13T08:51:57Z", item: { type: "assistant_message", text: `\n\n---\n\n${plan}` } },
    { timestamp: "2026-11-13T08:51:59Z", item: { type: "tool_call", name: "request_user_input_async", callId: "call_a1" } },
    { timestamp: "2026-11-13T08:52:09Z", item: { type: "assistant_message", text: "等待方案确认。" } },
  ];
  function timeline(pages: unknown[]) {
    const refetch = vi.fn(async () => {
      const next = pages.shift();
      if (next instanceof Error) throw next;
      return next;
    });
    return { refetch, paseo: { agents: { ref: () => ({ timeline: { refetch } }) } } };
  }
  const shown = () => JSON.stringify(tree!.toJSON());
  async function open(paseo: unknown) {
    const store = createQuestionDialogStore();
    const current = asked();
    await act(async () => { store.open(current); tree = TestRenderer.create(<TaskQuestionDialog store={store} paseo={paseo as never} cardById={() => current} submit={vi.fn(async () => {})} theme={theme} language="zh" />); });
  }

  it.each(["codex", "claude", "antigravity"])("renders the question note using the %s timeline rules", async (provider) => {
    const directive = '::browser-complete{title="Finished"}';
    const entries = [rows[0], { item: { type: "assistant_message", text: directive } }, rows[2]];
    const { paseo } = timeline([{ error: null, entries }]);
    const current = { ...asked(), provider };
    const store = createQuestionDialogStore();
    await act(async () => { store.open(current); tree = TestRenderer.create(<TaskQuestionDialog store={store} paseo={paseo as never} cardById={() => current} submit={vi.fn(async () => {})} theme={theme} language="zh" />); });
    expect(shown()).toContain("Finished");
    expect(tree!.root.findByType(MarkdownView).props).toMatchObject({ text: directive, codexDirectives: provider === "codex", assistantReply: true });
    expect(shown()).not.toContain("::browser-complete");
  });

  it("shows what the agent wrote before an async question, not the reply after it", async () => {
    const { refetch, paseo } = timeline([{ error: null, entries: rows }]);
    const store = createQuestionDialogStore();
    const current = asked();
    await act(async () => { store.open(current); tree = TestRenderer.create(<TaskQuestionDialog store={store} paseo={paseo as never} cardById={() => current} submit={vi.fn(async () => {})} theme={theme} language="zh" />); });
    await act(async () => { await vi.waitFor(() => expect(refetch).toHaveBeenCalledOnce()); });
    expect(host("task-question-note")).toBeDefined();
    expect(shown()).toContain("Agent 说明");
    expect(shown()).toContain("需要处理两项");
    expect(shown()).not.toContain("等待方案确认");
    expect(shown()).not.toContain("---");
    const [translate] = tree!.root.findAllByType(InlineTranslation).filter((node) => node.props.kind === "assistant_message");
    expect(translate!.props).toMatchObject({ agentId: current.id, kind: "assistant_message" });
    expect(translate!.props.text).toContain("需要处理两项");
    const translateButton = host("task-question-note-translate");
    const copyButton = host("task-question-note-copy");
    await act(async () => { translateButton.props.onHoverIn(); copyButton.props.onHoverIn(); });
    expect(host("task-question-note-translate-fill").props.style).toEqual(host("task-question-note-copy-fill").props.style);
    expect(host("task-question-note-copy-fill").props.style).toMatchObject({ width: 24, height: 24, borderRadius: 6 });
    expect(copyButton.props.style).toEqual(translateButton.props.style);
    expect(host("task-question-note-actions").props.style).toMatchObject({ flexDirection: "row", alignItems: "center" });
    expect(copyButton.props.style).toMatchObject({ width: 28, height: 28 });
    expect(tree!.root.findByType(SelectionTranslationScope).props).toMatchObject({ agentId: current.id, kind: "assistant_message" });
    // The note sits between the task and the question.
    const order = ["task-question-context", "task-question-note", "task-question-field"].map((id) => shown().indexOf(`"testID":"${id}"`));
    expect(order[0]).toBeGreaterThanOrEqual(0);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("translates the note in place and restores the original without disturbing the answer", async () => {
    translateRpc.mockReset().mockResolvedValue({ state: "done", translation: "Translated note", targetLanguageCode: "zh-CN", origin: "https://api.example.test", model: "model" });
    try {
      const { paseo } = timeline([{ error: null, entries: rows }]);
      const store = createQuestionDialogStore();
      const current = asked();
      await act(async () => { store.open(current); tree = TestRenderer.create(<TaskQuestionDialog store={store} paseo={paseo as never} cardById={() => current} submit={vi.fn(async () => {})} theme={theme} language="zh" />); });
      await act(async () => { await publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true, mode: "openai", endpoint: "https://api.example.test/v1", endpointModel: "model" }, "question-note"); });
      await act(async () => host("task-question-option-0-0").props.onPress());
      await act(async () => host("task-question-note-translate").props.onPress({ stopPropagation() {} }));
      await vi.waitFor(() => expect(shown()).toContain("Translated note"));
      expect(shown()).not.toContain("需要处理两项");
      expect(tree!.root.findAllByType("HostModal" as never)).toHaveLength(1);
      expect(store.get()?.draft.selections[0]).toEqual([0]);
      await act(async () => host("task-question-note-translate").props.onPress({ stopPropagation() {} }));
      expect(shown()).toContain("需要处理两项");
      expect(shown()).not.toContain("Translated note");
      expect(translateRpc).toHaveBeenCalledOnce();
    } finally {
      await act(async () => resetTranslationSettingsStoreForTests());
    }
  });

  it("keeps reading another host's note from that host once its card has left the board", async () => {
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    const local = timeline([{ error: null, entries: rows }, { error: null, entries: rows }]);
    const remote = timeline([{ error: null, entries: rows }, { error: null, entries: rows }, { error: null, entries: rows }]);
    setHostApi(studio, remote.paseo as never);
    const store = createQuestionDialogStore();
    const current = { ...asked(), host: studio };
    let shownCard: TaskCard | undefined = current;
    const element = () => <TaskQuestionDialog store={store} paseo={local.paseo as never} cardById={() => shownCard} submit={vi.fn(async () => {})} theme={theme} language="zh" />;
    await act(async () => { store.open(current); tree = TestRenderer.create(element()); });
    await act(async () => { await vi.waitFor(() => expect(remote.refetch).toHaveBeenCalled()); });
    // Archived elsewhere: the card leaves the board while the dialog stays open.
    shownCard = undefined;
    await act(async () => { tree!.update(element()); });
    await act(async () => { for (let index = 0; index < 8; index += 1) await Promise.resolve(); });
    expect(local.refetch).not.toHaveBeenCalled();
  });

  it("resolves the note's relative links against the task's directory, taken when the question opened", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    try {
      const studio = { id: "studio", label: "Studio", local: false, online: true };
      const entries = [rows[0], { timestamp: "2026-11-13T08:51:57Z", item: { type: "assistant_message", text: "See [the log](./logs/run.txt)." } }, rows[2]];
      const remote = timeline([{ error: null, entries }]);
      setHostApi(studio, remote.paseo as never);
      const store = createQuestionDialogStore();
      const current = { ...asked(), host: studio };
      let shownCard: TaskCard | undefined = current;
      const element = () => <TaskQuestionDialog store={store} paseo={timeline([]).paseo as never} cardById={() => shownCard} submit={vi.fn(async () => {})} theme={theme} language="zh" />;
      await act(async () => { store.open(current); tree = TestRenderer.create(element()); });
      await act(async () => { await vi.waitFor(() => expect(remote.refetch).toHaveBeenCalled()); });
      // The card leaves the board; the dialog keeps the directory it opened with.
      shownCard = undefined;
      await act(async () => { tree!.update(element()); });
      const link = tree!.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "link");
      expect(link.map((node) => node.props.accessibilityLabel)).toContain(`${current.location.cwd}/logs/run.txt`);
    } finally {
      delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
    }
  });

  it("loads a temporary image in the compact dialog using the asking agent's original note", async () => {
    const path = "/tmp/example/small.png";
    const timestamp = "2026-11-13T08:51:57Z";
    const entries = [rows[0], { timestamp, item: { type: "assistant_message", text: "![preview](" + path + ")\n\nChoose a draft." } }, rows[2]];
    const { paseo } = timeline([{ error: null, entries }]);
    const current = asked();
    const store = createQuestionDialogStore();
    translateRpc.mockResolvedValueOnce({ dataUri: "data:image/png;base64,AA==", width: 1, height: 1, error: null });
    await act(async () => {
      store.open(current);
      tree = TestRenderer.create(<TaskQuestionDialog store={store} paseo={paseo as never} cardById={() => current} submit={vi.fn(async () => {})} theme={theme} language="zh" compact />);
    });
    expect(shown()).toContain("data:image/png;base64,AA==");
    expect(translateRpc).toHaveBeenCalledWith({
      path, cwd: current.location.cwd, agentId: current.id, imageBatch: [path], imageReplyAt: Date.parse(timestamp),
    });
  });

  it("reads none of another host's note images on this machine", async () => {
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    const note = "![result](/repo/result.png)";
    const entries = [rows[0], { timestamp: "2026-11-13T08:51:57Z", item: { type: "assistant_message", text: note } }, rows[2]];
    const remote = timeline([{ error: null, entries }]);
    setHostApi(studio, remote.paseo as never);
    translateRpc.mockClear();
    const store = createQuestionDialogStore();
    const current = { ...asked(), host: studio };
    await act(async () => { store.open(current); tree = TestRenderer.create(<TaskQuestionDialog store={store} paseo={timeline([]).paseo as never} cardById={() => current} submit={vi.fn(async () => {})} theme={theme} language="zh" />); });
    await act(async () => { await vi.waitFor(() => expect(remote.refetch).toHaveBeenCalled()); });
    await act(async () => { for (let index = 0; index < 8; index += 1) await Promise.resolve(); });
    expect(host("task-question-note")).toBeDefined();
    // Every RPC of this plugin's server answers through this mock: none is asked for a path of Studio's.
    expect(translateRpc.mock.calls.filter(([input]) => typeof (input as { path?: unknown } | undefined)?.path === "string")).toEqual([]);
  });

  it("opens another host's question task on that host", async () => {
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    const remote = timeline([{ error: null, entries: rows }, { error: null, entries: rows }]);
    setHostApi(studio, remote.paseo as never);
    const store = createQuestionDialogStore();
    const opened = { ...asked(), host: studio };
    const onOpen = vi.fn();
    await act(async () => { store.open(opened); tree = TestRenderer.create(<TaskQuestionDialog store={store} paseo={remote.paseo as never} cardById={() => opened} submit={vi.fn(async () => {})} theme={theme} language="zh" onOpen={onOpen} />); });
    await act(async () => host("task-question-open").props.onPress());
    expect(onOpen).toHaveBeenCalledWith(opened.id, studio);
  });

  it("takes no title, translation or Open from a same-id card of another host", async () => {
    translateRpc.mockReset();
    try {
      const studio = { id: "studio", label: "Studio", local: false, online: true };
      const remote = timeline([{ error: null, entries: rows }, { error: null, entries: rows }]);
      setHostApi(studio, remote.paseo as never);
      const local = timeline([{ error: null, entries: rows }]);
      const store = createQuestionDialogStore();
      const opened = { ...asked(), host: studio };
      const ownCopy = { ...asked(), title: "This host's copy", host: { id: "own", label: "This Mac", local: true, online: true } };
      const onOpen = vi.fn();
      await act(async () => { store.open(opened); tree = TestRenderer.create(<TaskQuestionDialog store={store} paseo={local.paseo as never} cardById={() => ownCopy} submit={vi.fn(async () => {})} theme={theme} language="zh" onOpen={onOpen} />); });
      await act(async () => { await publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true, mode: "openai", endpoint: "https://api.example.test/v1", endpointModel: "model" }, "question-same-id"); });
      expect(shown()).not.toContain("This host's copy");
      expect(tree!.root.findAll((node) => node.props.testID === "task-question-open")).toHaveLength(0);
      expect(tree!.root.findAll((node) => node.props.testID === "task-question-translate")).toHaveLength(0);
      for (const node of tree!.root.findAllByType(InlineTranslation)) expect(node.props.agentId).toBeUndefined();
      expect(local.refetch).not.toHaveBeenCalled();
      expect(host("task-question-submit").props.disabled).toBe(true);
    } finally {
      await act(async () => resetTranslationSettingsStoreForTests());
    }
  });

  it("refuses an answer opened for another host's question once a same-id card of this host shows instead", async () => {
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    const remoteCard = { ...asked(), host: studio };
    const store = createQuestionDialogStore();
    store.open(remoteCard);
    const state = store.get()!;
    expect(state.host).toBe(studio);
    // The board's own copy of that agent (a restored backup): the same id, request and questions.
    const ownCopy = { ...asked(), host: { id: "own", label: "This Mac", local: true, online: true } };
    expect(questionRequestKey(ownCopy)).not.toBe(state.key);
    const respond = vi.fn(async () => {});
    const paseo = { agents: { ref: () => ({ respondToPermission: respond }) } };
    const answered = { ...state, draft: { selections: { 0: [0] }, texts: {} } };
    await expect(submitQuestion(paseo as never, answered, "en", () => ownCopy, async () => undefined)).rejects.toThrow("changed");
    expect(respond).not.toHaveBeenCalled();
  });

  it("answers through the API of the question's card on screen once the check answers", async () => {
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    const store = createQuestionDialogStore();
    store.open({ ...asked(), host: studio });
    const answered = { ...store.get()!, draft: { selections: { 0: [0] }, texts: {} } };
    const before = vi.fn(async () => {});
    const after = vi.fn(async () => {});
    const api = (respond: () => Promise<void>) => ({ agents: { ref: () => ({ respondToPermission: respond }) } }) as never;
    // The host reconnected while the check ran: its card now reads through a new API.
    const back = { ...asked(), host: { ...studio } };
    await submitQuestion(api(before), answered, "en", () => back, async () => undefined, () => api(after));
    expect(before).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("offers no translation for another host's question: this plugin's server does not know its agent", async () => {
    translateRpc.mockReset();
    try {
      const { paseo } = timeline([{ error: null, entries: rows }]);
      const store = createQuestionDialogStore();
      const current = { ...asked(), host: { id: "studio", label: "Studio", local: false, online: true } };
      await act(async () => { store.open(current); tree = TestRenderer.create(<TaskQuestionDialog store={store} paseo={paseo as never} cardById={() => current} submit={vi.fn(async () => {})} theme={theme} language="zh" />); });
      await act(async () => { await publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true, mode: "openai", endpoint: "https://api.example.test/v1", endpointModel: "model" }, "question-remote"); });
      await vi.waitFor(() => expect(shown()).toContain("需要处理两项"));
      expect(tree!.root.findAll((node) => node.props.testID === "task-question-translate")).toHaveLength(0);
      for (const node of tree!.root.findAllByType(InlineTranslation)) expect(node.props.agentId).toBeUndefined();
      expect(translateRpc).not.toHaveBeenCalled();
    } finally {
      await act(async () => resetTranslationSettingsStoreForTests());
    }
  });

  it("translates the question, its header and every option, then restores them, while answers keep the original labels", async () => {
    translateRpc.mockReset().mockImplementation(async (input: { text: string; sourceKind: string; agentId: string }) => ({ state: "done", translation: `T(${input.text})`, targetLanguageCode: "zh-CN", origin: "https://api.example.test", model: "model" }));
    try {
      const store = createQuestionDialogStore();
      const current = asked();
      const send = vi.fn(async (_state: import("../../client/tasks/actions/question-dialog").QuestionDialogState) => {});
      await act(async () => { store.open(current); tree = TestRenderer.create(<TaskQuestionDialog store={store} cardById={() => current} submit={send} theme={theme} language="zh" />); });
      await act(async () => { await publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true, mode: "openai", endpoint: "https://api.example.test/v1", endpointModel: "model" }, "question-fields"); });
      expect(translateRpc).not.toHaveBeenCalled();
      await act(async () => host("task-question-translate").props.onPress({ stopPropagation() {} }));
      const q = current.permission!.questions![0]!;
      const originals = [q.header, q.question, ...q.options.flatMap((option) => [option.label, option.description ?? ""])].filter(Boolean);
      await vi.waitFor(() => originals.forEach((text) => expect(shown()).toContain(JSON.stringify(`T(${text})`).slice(1, -1))));
      expect(translateRpc).toHaveBeenCalledTimes(originals.length);
      expect(translateRpc.mock.calls.map(([input]) => [input.sourceKind, input.agentId])).toEqual(originals.map(() => ["tool_output", current.id]));
      await act(async () => host("task-question-option-0-0").props.onPress());
      expect(host("task-question-option-0-0").props.accessibilityLabel).toBe(q.options[0]!.label);
      await act(async () => host("task-question-translate").props.onPress({ stopPropagation() {} }));
      expect(shown()).not.toContain("T(");
      expect(shown()).toContain(q.options[0]!.label);
      await act(async () => host("task-question-translate").props.onPress({ stopPropagation() {} }));
      expect(shown()).toContain("T(");
      expect(translateRpc).toHaveBeenCalledTimes(originals.length);
      await act(async () => host("task-question-submit").props.onPress());
      expect(questionAnswers(send.mock.calls[0]![0].permission.questions!, send.mock.calls[0]![0].draft)).toEqual({ [q.header!]: q.options[0]!.label });
    } finally {
      await act(async () => resetTranslationSettingsStoreForTests());
    }
  });

  it("shows placeholder lines while reading, nothing when the agent wrote nothing, and a retry after a failure", async () => {
    let release!: (page: unknown) => void;
    const slow = timeline([]);
    slow.refetch.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }) as never);
    await open(slow.paseo);
    expect(host("task-question-note-loading")).toBeDefined();
    await act(async () => { release({ error: null, entries: rows.slice(0, 1).concat(rows.slice(2, 3)) }); });
    expect(tree!.root.findAll((node) => typeof node.type === "string" && String(node.props.testID ?? "").startsWith("task-question-note"))).toHaveLength(0);
    await act(async () => tree!.unmount());

    const failing = timeline([new Error("offline"), { error: null, entries: rows }]);
    await open(failing.paseo);
    expect(host("task-question-note-error")).toBeDefined();
    expect(shown()).toContain("没能读取 Agent 说明");
    await act(async () => { host("task-question-note-retry").props.onPress(); });
    expect(failing.refetch).toHaveBeenCalledTimes(2);
    expect(shown()).toContain("需要处理两项");
  });

  it("leaves the note out without a timeline, and in the details shows only the note it is given", async () => {
    await open(undefined);
    expect(tree!.root.findAll((node) => node.props.testID === "task-question-note")).toHaveLength(0);
    await act(async () => tree!.unmount());
    const source = createQuestionDialogStore();
    const current = asked();
    const read = { context: { state: "ready" as const, text: plan, timestamp: "2026-11-13T08:51:57Z" }, retry: vi.fn() };
    await act(async () => { tree = TestRenderer.create(<TaskInlineQuestions card={current} source={source} submit={vi.fn(async () => {})} theme={theme} language="zh" context={read} />); });
    expect(shown()).toContain("需要处理两项");
    await act(async () => tree!.update(<TaskInlineQuestions card={current} source={source} submit={vi.fn(async () => {})} theme={theme} language="zh" context={null} />));
    expect(tree!.root.findAll((node) => node.props.testID === "task-question-note")).toHaveLength(0);
  });

  it("passes imagePaths to question note MarkdownView so images render without the card header", async () => {
    const source = createQuestionDialogStore();
    const current = asked();
    const read = { context: { state: "ready" as const, text: "![shot](file:///tmp/question-shot.webp)", timestamp: "2026-11-13T08:51:57Z" }, retry: vi.fn() };
    await act(async () => { tree = TestRenderer.create(<TaskInlineQuestions card={current} source={source} submit={vi.fn(async () => {})} theme={theme} language="zh" context={read} />); });
    const note = host("task-question-note");
    expect(note.findByType(MarkdownView).props.imagePaths).toEqual(["/tmp/question-shot.webp"]);
    expect(note.findAll((node) => node.props.testID === "timeline-image-wrapper").length).toBeGreaterThan(0);
  });
});
