vi.mock("../../client/state/home-directory", () => ({ useHomeDirectory: () => undefined }));
import React from "react";
import TestRenderer, { act, type ReactTestInstance } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Animated, Dimensions, StyleSheet } from "react-native";
import "./helpers/quiet-renderer";

const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("../../client/ui/use-reduced-motion", () => ({ useReducedMotion: () => motion.reduced, getReducedMotion: () => motion.reduced }));

vi.mock("react-native", async () => {
  const rn = await import("./helpers/rn-mock");
  return {
    ...rn,
    ScrollView: (props: React.ComponentProps<typeof rn.ScrollView>) => <rn.ScrollView {...props}>
      {React.Children.map(props.children, (child, index) => {
        if (!(props.stickyHeaderIndices as number[] | undefined)?.includes(index) || !React.isValidElement<{ style?: unknown }>(child)) return child;
        // Native ScrollViewStickyHeader transfers the direct child's style to its wrapper.
        return <rn.View style={child.props.style}>{React.cloneElement(child, { style: { flex: 1 } })}</rn.View>;
      })}
    </rn.ScrollView>,
  };
});
const family = vi.hoisted(() => vi.fn(async () => ({ codex: false })));
vi.mock("@getpaseo/plugin/client", async () => {
  const paseo = {};
  return { ...await import("./helpers/sample-layout"), useRpc: (rpc?: { name?: string }) => rpc?.name === "provider.family" ? family : vi.fn(), usePaseo: () => paseo };
});
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("react-native");
  return { Icon: () => null, ScrollView: (props: React.ComponentProps<typeof rn.ScrollView>) => <rn.ScrollView {...props} />, copyText: vi.fn(), useToast: () => ({ show() {}, error() {} }) };
});
vi.mock("../../client/components/markdown/markdown-view", () => ({
  MarkdownView: (props: { imagePaths?: readonly string[] }) => (
    <PathContext.Consumer>{(paths) => <span data-cwd={paths.cwd} data-paths={paths} data-image-paths={props.imagePaths} />}</PathContext.Consumer>
  ),
}));
import { PathContext } from "../../client/ui/path-text";

import { chatTarget } from "../../client/tasks/cards/detail-chat";
import { TaskDetailCards, type TaskDetailCardsProps } from "../../client/tasks/cards/detail-cards";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { taskTokens } from "../../client/tasks/cards/tokens";
import { permissionButtons } from "../../client/tasks/actions";
import { useLastMessage } from "../../client/tasks/data/last-message";
import { resetSectionChoices } from "../../client/tasks/cards/detail-collapse";
import { BOARD_STRINGS } from "../../client/tasks/board/strings";
import { cardStrings } from "../../client/tasks/cards/strings";
import { previewSampleCards } from "../../client/tasks/sample-cards";
import { asExitPlan } from "./helpers/plan-request";
import { MarkdownView } from "../../client/components/markdown/markdown-view";
import { SelectionTranslationScope } from "../../client/translation/ui";
import { InlineTranslation } from "../../client/translation/inline";
import { publishTranslationSettings, resetTranslationSettingsStoreForTests } from "../../client/translation/settings-store";
import { TasksTypography, TasksTypographyScale, HOST_FONT } from "../../client/tasks/typography";
import { variantMetrics } from "../../client/components/markdown/render/styles";
import { measureHostTree } from "./helpers/yoga-host-layout";

const NOW = Date.parse("2026-10-20T09:00:00Z");
const THEME = { colors: {
  surface0: "#ffffff", surface1: "#f7f7f8", surface2: "#efeff1", border: "#e2e2e6",
  foreground: "#1b1b1f", foregroundMuted: "#6b6b75", accent: "#3b6fe0", accentForeground: "#ffffff",
  statusSuccess: "#1f8a5b", statusWarning: "#a36a00", statusDanger: "#d93636",
} };
const ORDER = ["detail-header", "detail-location", "detail-prompt", "detail-message", "detail-subtasks", "detail-usage", "detail-activity"];
let renderer: TestRenderer.ReactTestRenderer | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetSectionChoices();
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  motion.reduced = false;
  resetTranslationSettingsStoreForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function props(children: boolean): TaskDetailCardsProps {
  const card = previewSampleCards(NOW).find((card) => card.id === "sample-running")!;
  return {
    card: children ? card : { ...card, children: [] }, theme: THEME, now: NOW,
    language: "en", strings: BOARD_STRINGS.en.sidebar, columns: true, touch: true,
    firstPrompt: { prompt: { state: "none" }, load() {} },
    lastMessage: { prompt: { state: "none" }, load() {} },
  };
}
function host(root: ReactTestInstance, id: string) {
  return root.find((node) => typeof node.type === "string" && node.props.testID === id);
}
function texts(root: ReactTestInstance): string[] {
  return root.findAll((node) => (node.type as unknown) === "Text").flatMap((node) => node.children.filter((child): child is string => typeof child === "string"));
}
function order(root: ReactTestInstance) {
  return root.findAll((node) => typeof node.type === "string" && ORDER.includes(node.props.testID)).map((node) => node.props.testID);
}

describe("details columns", () => {
  it("resolves all sidebar messages against the selected task directory", async () => {
    const base = props(false);
    const message = (text: string) => ({ prompt: { state: "ready" as const, text }, load() {} });
    for (const cwd of ["/workspace/first", "/workspace/second"]) {
      const details = <TaskDetailCards {...base} tabs card={{ ...base.card, id: cwd, location: { ...base.card.location, cwd } }}
        firstPrompt={message("First")} humanMessage={message("Follow-up")} lastMessage={message("Reply")} />;
      await act(async () => { if (renderer) renderer.update(details); else renderer = TestRenderer.create(details); });
      for (const section of ["detail-prompt", "detail-human", "detail-message"]) {
        expect(host(renderer!.root, section).findByType("span").props["data-cwd"]).toBe(cwd);
      }
    }
  });

  it("keeps the selected host on mentions in the latest human message and assistant reply", async () => {
    const base = props(false);
    const message = (text: string) => ({ prompt: { state: "ready" as const, text }, load() {} });
    const mention = '<at id="ou_test">Alice</at>';
    await act(async () => {
      renderer = TestRenderer.create(<TaskDetailCards {...base} tabs
        card={{ ...base.card, host: { id: "host-a", label: "A", online: true, local: false } }}
        firstPrompt={message("First")} humanMessage={message(mention + " request")} lastMessage={message(mention + " reply")} />);
    });
    for (const id of ["detail-human", "detail-message"]) {
      const section = host(renderer!.root, id);
      expect(section.findByType(MarkdownView).props.text).toContain(mention);
      expect(section.findByType("span").props["data-paths"]).toMatchObject({ foreign: true, remoteHostId: "host-a" });
    }
  });

  it.each([false, true])("uses the selected local session and ordered image batch only for replies (touch: %s)", async (touch) => {
    const base = props(false);
    const message = (text: string) => ({ prompt: { state: "ready" as const, text }, load() {} });
    const first = "![Image](file:///tmp/first%20shot.png)";
    const second = "![Image](file:///tmp/second.png)";
    const view = (id: string, text: string, remote = false) => <TaskDetailCards {...base} tabs touch={touch}
      card={{ ...base.card, id, provider: "codex", host: { id: "test", label: "test", online: true, local: !remote } }}
      firstPrompt={message(first)} humanMessage={message("Follow-up")} lastMessage={message(text)} />;
    const span = (section = "detail-message") => host(renderer!.root, section).findByType("span");
    const paths = (section = "detail-message") => span(section).props["data-paths"];
    const imagePaths = (section = "detail-message") => span(section).props["data-image-paths"];
    await act(async () => { renderer = TestRenderer.create(view("one", first + "\n\n" + second)); });
    expect(paths()).toMatchObject({ agentId: "one", imageBatch: ["/tmp/first shot.png", "/tmp/second.png"] });
    expect(imagePaths()).toEqual(["/tmp/first shot.png", "/tmp/second.png"]);
    expect(imagePaths("detail-prompt")).toEqual(["/tmp/first shot.png"]);
    expect(paths("detail-prompt").agentId).toBeUndefined();
    await act(async () => renderer!.update(view("two", second + "\n\n" + first)));
    expect(paths()).toMatchObject({ agentId: "two", imageBatch: ["/tmp/second.png", "/tmp/first shot.png"] });
    expect(imagePaths()).toEqual(["/tmp/second.png", "/tmp/first shot.png"]);
    await act(async () => renderer!.update(view("two", first, true)));
    expect(paths()).toMatchObject({ foreign: true, remoteHostId: "test", agentId: "two", imageBatch: ["/tmp/first shot.png"] });
    expect(imagePaths()).toEqual(["/tmp/first shot.png"]);
  });


  it.each([{ tabs: true, columns: false }, { tabs: false, columns: true }, { tabs: false, columns: false }])("shows and updates the plan in details ($tabs, $columns)", async (layout) => {
    const todo = { completed: 1, total: 2, items: [{ text: "First step", completed: true }, { text: "A long second step", status: "in_progress" }] };
    const base = { ...props(false), ...layout, todo, initialTab: "info" as const };
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...base} />); });
    const plan = host(renderer!.root, "detail-plan");
    expect(texts(plan)).toEqual(expect.arrayContaining(["Plan steps", "1/2 tasks", "First step", "A long second step"]));
    expect(host(plan, "todo-row-completed")).toBeDefined();
    expect(host(plan, "todo-row-in_progress")).toBeDefined();
    const heading = plan.find((node) => node.props.accessibilityLabel === "Collapse Plan steps");
    await act(async () => heading.props.onPress());
    expect(plan.find((node) => node.props.accessibilityLabel === "Expand Plan steps")).toBeDefined();
    await act(async () => heading.props.onPress());
    await act(async () => renderer!.update(<TaskDetailCards {...base} todo={{ ...todo, completed: 2, items: todo.items.map((item) => ({ ...item, completed: true })) }} />));
    expect(texts(host(renderer!.root, "detail-plan"))).toContain("2/2 tasks");
    await act(async () => renderer!.update(<TaskDetailCards {...base} todo={null} />));
    expect(renderer!.root.findAll((node) => node.props.testID === "detail-plan")).toHaveLength(0);
  });

  it("matches the translation button's icon and hover feedback to copy", async () => {
    const message = { prompt: { state: "ready" as const, text: "Reply" }, load() {} };
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...props(false)} lastMessage={message} translationAgentId="session-1" columns={false} tabs />); });
    const translate = host(renderer!.root, "detail-message-translate");
    const copy = host(renderer!.root, "detail-message-copy");
    await act(async () => { translate.props.onHoverIn({}); copy.props.onHoverIn({}); });
    const translateFill = host(renderer!.root, "detail-message-translate-fill");
    const copyFill = host(renderer!.root, "detail-message-copy-fill");
    expect(translateFill.props.style).toEqual(copyFill.props.style);
    expect(translateFill.props.style).toMatchObject({ width: 24, height: 24, borderRadius: 6 });
    expect(translateFill.findByType(Icon).props.size).toBe(copyFill.findByType(Icon).props.size);
    expect(translate.props.style).toEqual(copy.props.style);
    expect(translate.props.style).toMatchObject({ width: 28, height: 28 });
    await act(async () => translate.props.onPress({ stopPropagation() {} }));
    expect(host(translateFill, "detail-message-translate-spinner")).toBeDefined();
    expect(renderer!.root.findAll((node) => node.props.testID === "inline-translation-status")).toHaveLength(0);
  });

  it("opens a closed section when its message is translated, where the result and errors show", async () => {
    const message = { prompt: { state: "ready" as const, text: "Reply" }, load() {} };
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...props(false)} lastMessage={message} translationAgentId="session-1" columns={false} tabs />); });
    const expanded = () => host(renderer!.root, "detail-message-heading").props.accessibilityState.expanded;
    if (expanded()) await act(async () => host(renderer!.root, "detail-message-heading").props.onPress({}));
    expect(expanded()).toBe(false);
    await act(async () => host(renderer!.root, "detail-message-translate").props.onPress({ stopPropagation() {} }));
    expect(expanded()).toBe(true);
    // A later press on the active translation (Retry, Show original) leaves the section as the reader set it.
    await act(async () => host(renderer!.root, "detail-message-heading").props.onPress({}));
    expect(expanded()).toBe(false);
    await act(async () => host(renderer!.root, "detail-message-translate").props.onPress({ stopPropagation() {} }));
    expect(expanded()).toBe(false);
  });

  it.each(["en", "zh"] as const)("places %s message times beside their titles and keeps actions at the right", async (language) => {
    const message = { prompt: { state: "ready" as const, text: "Message", timestamp: new Date(NOW - 60_000).toISOString() }, load() {} };
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...props(false)} language={language} firstPrompt={message} humanMessage={{ ...message, prompt: { ...message.prompt, text: "Follow-up" } }} lastMessage={message} translationAgentId="session-1" columns={false} tabs />); });
    for (const id of ["detail-prompt", "detail-human", "detail-message"]) {
      const heading = host(renderer!.root, `${id}-heading`);
      const title = host(renderer!.root, `${id}-heading-title`);
      const time = host(renderer!.root, `${id}-heading-time`);
      const copy = host(renderer!.root, `${id}-copy`);
      expect(texts(time).join("")).toMatch(/^· /);
      for (const width of [240, 320, 600]) {
        const frames = measureHostTree(heading, { width });
        const titleFrame = frames.get(title)!;
        const timeFrame = frames.get(time)!;
        const copyFrame = frames.get(copy)!;
        // The icon starts on the section text's edge (the row's 6 padding, as the body's), 4 before the title.
        const iconFrame = frames.get(host(renderer!.root, `${id}-heading-icon`))!;
        expect(iconFrame.left).toBeCloseTo(6, 0);
        expect(titleFrame.left - iconFrame.left).toBeCloseTo(18, 0);
        expect(timeFrame.left - (titleFrame.left + titleFrame.width)).toBeCloseTo(6, 0);
        expect(copyFrame.left).toBeGreaterThanOrEqual(timeFrame.left + timeFrame.width);
        expect(copyFrame.left + copyFrame.width).toBeCloseTo(width - 28, 0);
      }
    }
  });

  it("scopes first, human and reply text to the real session, keeping previews unscoped", async () => {
    const base = props(false);
    const messages = {
      firstPrompt: { prompt: { state: "ready" as const, text: "First" }, load() {} },
      humanMessage: { prompt: { state: "ready" as const, text: "Follow-up" }, load() {} },
      lastMessage: { prompt: { state: "ready" as const, text: "Reply" }, load() {} },
    };
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...base} {...messages} columns={false} tabs />); });
    expect(renderer!.root.findAllByType(SelectionTranslationScope)).toHaveLength(0);
    await act(async () => { renderer!.update(<TaskDetailCards {...base} {...messages} translationAgentId="session-1" columns={false} tabs />); });
    const scopes = renderer!.root.findAllByType(SelectionTranslationScope);
    expect(scopes.map((scope) => ({ agentId: scope.props.agentId, kind: scope.props.kind }))).toEqual([
      { agentId: "session-1", kind: "user_message" },
      { agentId: "session-1", kind: "user_message" },
      { agentId: "session-1", kind: "assistant_message" },
    ]);
    expect(scopes[0]!.props.streaming).toBe(false);
    expect(scopes[1]!.props.streaming).toBe(false);
    const buttons = renderer!.root.findAllByType(InlineTranslation);
    expect(buttons.map((node) => [node.props.agentId, node.props.kind, node.props.text])).toEqual([
      ["session-1", "user_message", "First"],
      ["session-1", "user_message", "Follow-up"],
      ["session-1", "assistant_message", "Reply"],
    ]);
  });

  it("translates only the user's words of a Feishu bridge message", async () => {
    const base = props(false);
    const bridged = "把绑定清掉\n\n---\n飞书桥接规则：\n- 生产写入先只读核对。";
    const messages = {
      firstPrompt: { prompt: { state: "ready" as const, text: bridged }, load() {} },
      lastMessage: { prompt: { state: "ready" as const, text: "[完成] 好的" }, load() {} },
    };
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...base} {...messages} translationAgentId="session-1" columns={false} tabs />); });
    expect(renderer!.root.findAllByType(InlineTranslation).map((node) => node.props.text)).toEqual(["把绑定清掉", "[完成] 好的"]);
  });

  it.each([["zh", "基本信息", "消息"], ["en", "Info", "Messages"]] as const)("keeps %s tab labels unchanged when search matches both pages", async (language, info, messages) => {
    const base = props(false);
    await act(async () => {
      renderer = TestRenderer.create(<TaskDetailCards {...base} card={{ ...base.card, location: { ...base.card.location, branch: "needle" } }} language={language} columns={false} tabs searchQuery="needle" firstPrompt={{ prompt: { state: "ready", text: "needle" }, load() {} }} />);
    });
    for (const [id, label] of [["info", info], ["messages", messages]]) {
      const text = host(renderer!.root, `detail-tab-${id}`).find((node) => (node.type as unknown) === "Text");
      expect(text.props.children).toBe(label);
    }
  });
  it.each([
    { os: "android", touch: true, scrollHeader: true, corner: "detail-sheet-toggle" },
    { os: "ios", touch: true, scrollHeader: true, corner: "detail-sheet-toggle" },
    { os: "web", touch: false, scrollHeader: false, corner: "detail-close" },
  ] as const)("puts the $os corner control on the card corner's diagonal", async ({ os, touch, scrollHeader, corner }) => {
    vi.stubGlobal("__rnMockOS", os);
    await act(async () => {
      renderer = TestRenderer.create(<TaskDetailCards {...props(false)} touch={touch} columns={false} tabs scrollHeader={scrollHeader} onMenu={() => {}} onClose={touch ? undefined : () => {}} sheetToggle={touch ? { full: false, label: "Expand", onPress() {} } : undefined} />);
    });
    const card = host(renderer!.root, "detail-cards");
    const frames = measureHostTree(card, { width: 560 });
    const box = frames.get(card)!;
    const control = frames.get(host(renderer!.root, corner))!;
    const right = box.left + box.width - (control.left + control.width / 2);
    const top = control.top + control.height / 2 - box.top;
    expect(Math.abs(right - top)).toBeLessThan(0.6);
    // The menu beside it keeps its place against it.
    const menu = frames.get(host(renderer!.root, "detail-menu"))!;
    expect(menu.top + menu.height / 2).toBeCloseTo(control.top + control.height / 2, 1);
    expect(control.left - (menu.left + menu.width)).toBeCloseTo(0, 1);
  });
  it.each(["ios", "android", "web"].flatMap((os) => [false, true].map((sheet) => ({ os, sheet }))))("sizes detail action bar spacing for $os sheet=$sheet", async ({ os, sheet }) => {
    vi.stubGlobal("__rnMockOS", os);
    await act(async () => {
      renderer = TestRenderer.create(<TaskDetailCards {...props(false)} columns={false} tabs scrollHeader onOpen={() => {}} sheetToggle={sheet ? { full: false, label: "Expand", onPress() {} } : undefined} />);
    });
    expect(StyleSheet.flatten(host(renderer!.root, "detail-action-bar").props.style).paddingTop).toBe((os === "android" && sheet ? 6 : 10) + (os === "web" ? 0 : 4));
    expect(StyleSheet.flatten(host(renderer!.root, "detail-action-bar-frame").props.style).paddingBottom).toBe(os === "android" && sheet ? 6 : 10);
    // A tablet sidebar's buttons start on its text's 16 line; a tablet sheet keeps the phone sheet's.
    expect(StyleSheet.flatten(host(renderer!.root, "detail-action-bar").props.style).paddingHorizontal).toBe(sheet ? 8 : 16);
    expect(StyleSheet.flatten(host(renderer!.root, "detail-bar-open").props.style).height).toBe(os === "web" ? 34 : 36);
  });
  it.each(["ios", "android", "web"])("keeps the status toolbar above the scrolling header and sticky tabs on %s", async (os) => {
    vi.stubGlobal("__rnMockOS", os);
    const onMenu = vi.fn();
    const onClose = vi.fn();
    const toggle = vi.fn();
    await act(async () => {
      renderer = TestRenderer.create(<TaskDetailCards {...props(false)} columns={false} tabs scrollHeader onMenu={onMenu} onClose={onClose} sheetToggle={{ full: false, label: "Expand", onPress: toggle }} />, {
        createNodeMock: (element) => (element.props as { collapsable?: boolean }).collapsable === false ? { measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => callback(10, 20, 30, 40) } : null,
      });
    });
    const root = renderer!.root;
    const scroll = host(root, "detail-tab-short-scroll");
    const toolbar = host(root, "detail-status-row");
    expect(scroll.findAll((node) => node === toolbar)).toHaveLength(0);
    const order = host(root, "detail-cards").findAll((node) => typeof node.type === "string" && (node.props.testID === "detail-status-row" || node.props.testID === "detail-tab-short-scroll"));
    expect(order).toEqual([toolbar, scroll]);
    expect(scroll.props.stickyHeaderIndices).toEqual([1]);
    await act(async () => {
      scroll.props.onScroll({ nativeEvent: { contentOffset: { y: 500 } } });
      host(root, "detail-sheet-toggle").props.onPress();
      host(root, "detail-menu").props.onPress();
      host(root, "detail-close").props.onPress();
    });
    expect(toggle).toHaveBeenCalledOnce();
    expect(onMenu).toHaveBeenCalledWith({ x: 40, y: 60 });
    expect(onClose).toHaveBeenCalledOnce();
  });
  it.each([false, true])("shows a read-only pending question with selection marks (multiSelect: %s)", async (multiSelect) => {
    const base = props(false);
    const card = { ...base.card, lane: "needs_input" as const, permission: {
      requestId: "q", kind: "question" as const, title: "Question", summary: "Keep the timer?", actions: [], remaining: 0,
      questions: [{ question: "Keep the timer?", multiSelect, options: [{ label: "Keep", description: "Shows elapsed time" }, { label: "Remove", description: "Matches iOS" }] }],
    } };
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...base} card={card} columns={false} tabs scrollHeader />); });
    const messages = host(renderer!.root, "detail-tab-messages-content");
    const question = host(messages, "detail-pending-questions");
    const text = question.findAll((node) => (node.type as unknown) === "Text").map((node) => node.props.children);
    expect(text).toEqual(expect.arrayContaining(["Keep the timer?", "Keep", "Shows elapsed time", "Remove", "Matches iOS"]));
    const questionText = question.find((node) => (node.type as unknown) === "Text" && node.props.children === "Keep the timer?");
    expect(StyleSheet.flatten(questionText.props.style).fontSize).toBe(HOST_FONT.base);
    expect(StyleSheet.flatten(host(question, "detail-pending-question").props.style)).toMatchObject({ borderWidth: 1, backgroundColor: THEME.colors.surface1 });
    const options = question.findAll((node) => typeof node.type === "string" && node.props.testID === "detail-pending-option");
    expect(options).toHaveLength(2);
    for (const option of options) {
      expect(option.findByType(Icon).props.name).toBe(multiSelect ? "Square" : "Circle");
      expect(option.props.onPress).toBeUndefined();
    }
  });
  it("uses larger detail tabs on desktop", async () => {
    await act(async () => {
      renderer = TestRenderer.create(<TaskDetailCards {...props(false)} touch={false} columns={false} tabs />);
    });
    for (const id of ["info", "messages"]) {
      const button = host(renderer!.root, `detail-tab-${id}`);
      // 28 inside the 2-point track: the whole control stays 32 tall.
      expect(StyleSheet.flatten(button.props.style).height).toBe(28);
      expect(StyleSheet.flatten(button.find((node) => (node.type as unknown) === "Text").props.style).fontSize).toBe(HOST_FONT.base);
    }
  });

  it.each(["ios", "android", "web"])("shows a bottom shadow only while the compact tabs are pinned on %s", async (os) => {
    vi.stubGlobal("__rnMockOS", os);
    await act(async () => {
      renderer = TestRenderer.create(<TaskDetailCards {...props(false)} columns={false} tabs scrollHeader />);
    });
    const root = renderer!.root;
    const shadow = () => StyleSheet.flatten(host(root, "detail-tabs").props.style).boxShadow;
    expect(root.findByType(ScrollView).props.testID).toBe("detail-tab-short-scroll");
    const scroll = (y: number) => host(root, "detail-tab-short-scroll").props.onScroll({ nativeEvent: { contentOffset: { y } } });
    expect(shadow()).toBeUndefined();
    for (const id of ["info", "messages"]) {
      const button = host(root, `detail-tab-${id}`);
      expect(StyleSheet.flatten(button.props.style).height).toBe(30);
      expect(StyleSheet.flatten(button.find((node) => (node.type as unknown) === "Text").props.style).fontSize).toBe(HOST_FONT.sm);
    }
    await act(async () => host(root, "detail-tab-anchor").props.onLayout({ nativeEvent: { layout: { y: 200, height: 46 } } }));
    await act(async () => scroll(199));
    expect(shadow()).toBeUndefined();
    await act(async () => scroll(200));
    expect(shadow()).toContain("0px 5px 8px -4px");
    await act(async () => host(root, "detail-tab-info").props.onPress());
    await act(async () => scroll(0));
    expect(shadow()).toBeDefined();
    await act(async () => host(root, "detail-tab-info-content").props.onLayout());
    expect(shadow()).toBeDefined();
    await act(async () => scroll(150));
    expect(shadow()).toBeUndefined();
    await act(async () => scroll(250));
    await act(async () => renderer!.update(<TaskDetailCards {...props(false)} card={{ ...props(false).card, id: "another-task" }} columns={false} tabs scrollHeader />));
    expect(shadow()).toBeUndefined();
  });

  it.each(["ios", "android", "web"])("shows the same bottom shadow while a fixed tab's page is scrolled on %s", async (os) => {
    vi.stubGlobal("__rnMockOS", os);
    await act(async () => {
      renderer = TestRenderer.create(<TaskDetailCards {...props(false)} columns={false} tabs />);
    });
    const root = renderer!.root;
    const shadow = () => StyleSheet.flatten(host(root, "detail-tabs").props.style).boxShadow;
    const anchor = () => StyleSheet.flatten(host(root, "detail-tab-anchor").props.style ?? {});
    const scroll = (id: "info" | "messages", y: number) => host(root, `detail-tab-${id}-scroll`).props.onScroll({ nativeEvent: { contentOffset: { y } } });
    expect(shadow()).toBeUndefined();
    expect(anchor().zIndex).toBeUndefined();
    await act(async () => scroll("messages", 12));
    expect(shadow()).toContain("0px 5px 8px -4px");
    expect(anchor().zIndex).toBe(1);
    // The page that is hidden keeps its offset, and does not change the shadow on screen.
    await act(async () => scroll("info", 0));
    expect(shadow()).toContain("0px 5px 8px -4px");
    await act(async () => scroll("info", 40));
    await act(async () => host(root, "detail-tab-info").props.onPress());
    expect(shadow()).toContain("0px 5px 8px -4px");
    await act(async () => scroll("info", 0));
    expect(shadow()).toBeUndefined();
    expect(anchor().zIndex).toBeUndefined();
    await act(async () => host(root, "detail-tab-messages").props.onPress());
    expect(shadow()).toContain("0px 5px 8px -4px");
    await act(async () => renderer!.update(<TaskDetailCards {...props(false)} card={{ ...props(false).card, id: "another-task" }} columns={false} tabs />));
    expect(shadow()).toBeUndefined();
  });

  it.each(["ios", "android", "web"])("casts the tab shadow upward from the action bar while a fixed page runs under it on %s", async (os) => {
    vi.stubGlobal("__rnMockOS", os);
    await act(async () => {
      renderer = TestRenderer.create(<TaskDetailCards {...props(false)} columns={false} tabs onOpen={() => {}} />);
    });
    const root = renderer!.root;
    const shadow = () => StyleSheet.flatten(host(root, "detail-action-bar").props.style).boxShadow;
    const messages = host(root, "detail-tab-messages-scroll");
    const info = host(root, "detail-tab-info-scroll");
    expect(shadow()).toBeUndefined();
    await act(async () => {
      messages.props.onLayout({ nativeEvent: { layout: { height: 200 } } });
      messages.props.onContentSizeChange(100, 800);
    });
    expect(shadow()).toContain("0px -5px 8px -4px");
    await act(async () => messages.props.onScroll({ nativeEvent: { contentOffset: { y: 600 }, layoutMeasurement: { height: 200 }, contentSize: { height: 800 } } }));
    expect(shadow()).toBeUndefined();
    await act(async () => messages.props.onScroll({ nativeEvent: { contentOffset: { y: 20 }, layoutMeasurement: { height: 200 }, contentSize: { height: 800 } } }));
    expect(shadow()).toContain("0px -5px 8px -4px");
    await act(async () => {
      info.props.onLayout({ nativeEvent: { layout: { height: 200 } } });
      info.props.onContentSizeChange(100, 100);
      host(root, "detail-tab-info").props.onPress();
    });
    expect(shadow()).toBeUndefined();
    await act(async () => host(root, "detail-tab-messages").props.onPress());
    expect(shadow()).toContain("0px -5px 8px -4px");
  });

  it.each(["ios", "android", "web"])("casts the same upward shadow from the sticky sidebar's action bar on %s", async (os) => {
    vi.stubGlobal("__rnMockOS", os);
    await act(async () => {
      renderer = TestRenderer.create(<TaskDetailCards {...props(false)} columns={false} tabs scrollHeader onOpen={() => {}} />);
    });
    const root = renderer!.root;
    const shadow = () => StyleSheet.flatten(host(root, "detail-action-bar").props.style).boxShadow;
    const scroll = host(root, "detail-tab-short-scroll");
    expect(shadow()).toBeUndefined();
    await act(async () => {
      scroll.props.onLayout({ nativeEvent: { layout: { height: 400 } } });
      scroll.props.onContentSizeChange(100, 900);
    });
    expect(shadow()).toContain("0px -5px 8px -4px");
    await act(async () => scroll.props.onScroll({ nativeEvent: { contentOffset: { y: 500 }, layoutMeasurement: { height: 400 }, contentSize: { height: 900 } } }));
    expect(shadow()).toBeUndefined();
  });

  it("reports that edge for the phone sheet, whose bar lives outside the card", async () => {
    const onScrollEdge = vi.fn();
    await act(async () => {
      renderer = TestRenderer.create(<TaskDetailCards {...props(true)} columns={false} tabs scrollHeader actions={false} onScrollEdge={onScrollEdge} />);
    });
    expect(renderer!.root.findAll((node) => node.props.testID === "detail-action-bar")).toHaveLength(0);
    expect(onScrollEdge).toHaveBeenCalledWith(false);
    const scroll = host(renderer!.root, "detail-tab-short-scroll");
    await act(async () => {
      scroll.props.onLayout({ nativeEvent: { layout: { height: 300 } } });
      scroll.props.onContentSizeChange(100, 800);
    });
    expect(onScrollEdge).toHaveBeenLastCalledWith(true);
    await act(async () => scroll.props.onScroll({ nativeEvent: { contentOffset: { y: 500 }, layoutMeasurement: { height: 300 }, contentSize: { height: 800 } } }));
    expect(onScrollEdge).toHaveBeenLastCalledWith(false);
  });

  it.each([
    { os: "ios", offset: 0, target: 0 },
    { os: "ios", offset: 85, target: 85 },
    { os: "ios", offset: 320, target: 200 },
    { os: "android", offset: 320, target: 200 },
    { os: "web", offset: 320, target: 200 },
  ])("keeps the header's scroll position when switching to a shorter tab: %j", async ({ os, offset, target }) => {
    vi.stubGlobal("__rnMockOS", os);
    const scrollTo = vi.fn();
    await act(async () => {
      renderer = TestRenderer.create(<TaskDetailCards {...props(false)} columns={false} tabs scrollHeader />,
        { createNodeMock: (element) => element.type === "ScrollView" ? { scrollTo } : null });
    });
    const root = renderer!.root;
    const scroll = host(root, "detail-tab-short-scroll");
    await act(async () => {
      scroll.props.onLayout({ nativeEvent: { layout: { height: 500 } } });
      host(root, "detail-tab-anchor").props.onLayout({ nativeEvent: { layout: { y: 200, height: 44 } } });
    });
    await act(async () => {
      scroll.props.onScroll({ nativeEvent: { contentOffset: { y: offset } } });
      host(root, "detail-tab-info").props.onPress();
    });
    const info = host(root, "detail-tab-info-content");
    expect(StyleSheet.flatten(info.props.style).minHeight).toBe(456);
    await act(async () => {
      scroll.props.onScroll({ nativeEvent: { contentOffset: { y: 0 } } });
      info.props.onLayout();
    });
    expect(scrollTo).toHaveBeenLastCalledWith({ y: target, animated: false });
    await act(async () => {
      scroll.props.onScroll({ nativeEvent: { contentOffset: { y: target + 30 } } });
      host(root, "detail-tab-messages").props.onPress();
    });
    await act(async () => host(root, "detail-tab-messages-content").props.onLayout());
    expect(scrollTo).toHaveBeenLastCalledWith({ y: Math.max(offset, Math.min(target + 30, 200)), animated: false });
    await act(async () => host(root, "detail-tab-info").props.onPress());
    await act(async () => info.props.onLayout());
    expect(scrollTo).toHaveBeenLastCalledWith({ y: target + 30, animated: false });
    scrollTo.mockClear();
    await act(async () => scroll.props.onLayout({ nativeEvent: { layout: { height: 700 } } }));
    expect(StyleSheet.flatten(info.props.style).minHeight).toBe(656);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it.each(["ios", "android", "web"])("scrolls the header under sticky tabs and restores each tab's reading position on %s", async (os) => {
    vi.stubGlobal("__rnMockOS", os);
    const scrollTo = vi.fn();
    await act(async () => {
      renderer = TestRenderer.create(<TaskDetailCards {...props(true)} columns={false} tabs scrollHeader onOpen={() => {}}
        firstPrompt={{ prompt: { state: "ready", text: "Long prompt. ".repeat(80) }, load() {} }} />,
      { createNodeMock: (element) => element.type === "ScrollView" ? { scrollTo } : null });
    });
    const root = renderer!.root;
    const scroll = host(root, "detail-tab-short-scroll");
    const messages = host(root, "detail-tab-messages-content");
    const info = host(root, "detail-tab-info-content");
    expect(scroll.props.stickyHeaderIndices).toEqual([1]);
    expect((scroll.children[0] as ReactTestInstance).findAll((node) => typeof node.type === "string" && node.props.testID === "detail-header")).toHaveLength(1);
    expect((scroll.children[1] as ReactTestInstance).findAll((node) => typeof node.type === "string" && node.props.testID === "detail-tabs")).toHaveLength(1);
    expect(StyleSheet.flatten(host(root, "detail-tabs").props.style).backgroundColor).toBe(taskTokens(THEME).card.background);
    const tabs = host(root, "detail-tabs");
    expect(StyleSheet.flatten(tabs.props.style)).toMatchObject({ flexDirection: "row" });
    expect(host(root, "detail-tab-track").children.map((child) => (child as ReactTestInstance).find((node) => typeof node.type === "string" && node.props.accessibilityRole === "tab").props.testID)).toEqual(["detail-tab-info", "detail-tab-messages"]);
    expect(scroll.findAll((node) => node.props.testID === "detail-action-bar")).toHaveLength(0);
    const bar = host(root, "detail-action-bar");
    const read = (y: number) => scroll.props.onScroll({ nativeEvent: { contentOffset: { y } } });
    await act(async () => {
      read(320);
      host(root, "detail-tab-info").props.onPress();
    });
    expect(host(root, "detail-tab-messages-content")).toBe(messages);
    expect(StyleSheet.flatten(messages.props.style).display).toBe("none");
    await act(async () => {
      // Native resizing can report a clamped offset before the new page's layout.
      read(0);
      messages.props.onLayout();
      info.props.onLayout();
    });
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });
    await act(async () => {
      read(85);
      host(root, "detail-tab-messages").props.onPress();
    });
    await act(async () => messages.props.onLayout());
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 320, animated: false });
    expect(host(root, "detail-prompt-text").props.style).toMatchObject({ overflow: os === "web" ? "hidden" : "scroll" });
    expect(host(root, "detail-action-bar")).toBe(bar);
    scrollTo.mockClear();
    await act(async () => {
      read(400);
      messages.props.onLayout();
      host(root, "detail-tab-messages").props.onPress();
    });
    expect(scrollTo).not.toHaveBeenCalled();
    await act(async () => host(root, "detail-tab-info").props.onPress());
    await act(async () => info.props.onLayout());
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 85, animated: false });
  });

  it("keeps the summary without a chat shortcut when the board host is unknown", async () => {
    const base = props(true);
    const chat = { host: chatTarget(base.card, undefined), preview: false, setPreview: vi.fn() };
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...base} columns={false} tabs chat={chat} />); });
    const root = renderer!.root;
    expect(host(root, "detail-tab-messages")).toBeDefined();
    expect(root.findAllByProps({ testID: "detail-chat-open" })).toHaveLength(0);
  });

  it.each([false, true])("keeps the opening sidebar at the message end until the reader scrolls (scrollHeader=%s)", async (scrollHeader) => {
    vi.useFakeTimers();
    const settle = () => vi.advanceTimersByTime(600);
    const scrollToEnd = vi.fn();
    const view = (id: string, loading = false) => (
      <TaskDetailCards key={id} {...props(false)} tabs columns={false} startAtMessageEnd scrollHeader={scrollHeader}
        lastMessage={{ prompt: loading ? { state: "loading" } : { state: "ready", text: "Reply" }, load() {} }} />
    );
    await act(async () => {
      renderer = TestRenderer.create(view("a", true), {
        createNodeMock: (element) => element.type === "ScrollView" ? { scrollToEnd } : null,
      });
    });
    const body = () => host(renderer!.root, scrollHeader ? "detail-tab-short-scroll" : "detail-tab-messages-scroll");
    const resize = (height: number) => body().props.onContentSizeChange(300, height);
    const layout = () => body().props.onLayout({ nativeEvent: { layout: { height: 400 } } });
    await act(async () => { layout(); resize(150); settle(); });
    expect(scrollToEnd).not.toHaveBeenCalled();
    await act(async () => renderer!.update(view("a")));
    await act(async () => { resize(900); });
    expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });
    await act(async () => body().props.onScroll({ nativeEvent: { contentOffset: { y: 500 }, contentSize: { height: 956 } } }));
    // Folding the first prompt clamps the offset before the reply finishes growing.
    await act(async () => body().props.onScroll({ nativeEvent: { contentOffset: { y: 450 }, contentSize: { height: 850 } } }));
    await act(async () => { vi.advanceTimersByTime(200); resize(956); });
    expect(scrollToEnd).toHaveBeenCalledTimes(2);
    scrollToEnd.mockClear();
    await act(async () => body().props.onScroll({ nativeEvent: { contentOffset: { y: 120 } } }));
    await act(async () => { resize(1100); settle(); });
    expect(scrollToEnd).not.toHaveBeenCalled();
    await act(async () => renderer!.update(view("b")));
    await act(async () => { resize(800); layout(); settle(); resize(900); });
    expect(scrollToEnd).toHaveBeenCalledTimes(1);
    await act(async () => renderer!.update(view("c")));
    await act(async () => { layout(); resize(200); settle(); });
    expect(scrollToEnd).toHaveBeenCalledTimes(1);
    await act(async () => renderer!.update(view("d", true)));
    await act(async () => {
      layout();
      resize(800);
      body().props.onScroll({ nativeEvent: { contentOffset: { y: 100 } } });
    });
    await act(async () => renderer!.update(view("d")));
    await act(async () => { resize(1200); settle(); });
    expect(scrollToEnd).toHaveBeenCalledTimes(1);
  });

  it("keeps the shared header and actions outside independently mounted tab scrollers", async () => {
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...props(true)} columns={false} tabs />); });
    const root = renderer!.root;
    const info = host(root, "detail-tab-info-scroll");
    const messages = host(root, "detail-tab-messages-scroll");
    // Info mounts on its first visit, on touch too: the card opens with Messages alone.
    expect(order(info)).toEqual([]);
    expect(order(messages)).toEqual(["detail-prompt", "detail-message"]);
    expect(host(root, "detail-tab-messages").props.accessibilityState.selected).toBe(true);
    // A segmented track: only the picked tab is filled, and its fill differs from the card on both themes.
    expect(StyleSheet.flatten(host(root, "detail-tab-track").props.style)).toMatchObject({ borderRadius: 999, borderColor: taskTokens(THEME).card.pillBorder });
    expect(StyleSheet.flatten(host(root, "detail-tab-messages").props.style)).toMatchObject({ borderRadius: 999, backgroundColor: taskTokens(THEME).card.segmentOn });
    expect(StyleSheet.flatten(host(root, "detail-tab-info").props.style)).toMatchObject({ borderRadius: 999, backgroundColor: "transparent" });
    for (const isDark of [false, true]) {
      // On a dark theme the card is surface2 itself, which the picked tab used to be filled with.
      const card = taskTokens({ colors: { ...THEME.colors, surface0: isDark ? "#18181b" : "#ffffff", surface2: isDark ? "#27272a" : "#f4f4f5", foreground: isDark ? "#fafafa" : "#09090b" } } as typeof THEME).card;
      expect(card.segmentOn).not.toBe(card.background);
    }
    expect(host(root, "detail-header")).toBeDefined();
    await act(async () => host(root, "detail-tab-info").props.onPress());
    expect(host(root, "detail-tab-info").props.accessibilityState.selected).toBe(true);
    expect(host(root, "detail-tab-info-scroll")).toBe(info);
    expect(order(info)).toEqual(["detail-location", "detail-subtasks", "detail-usage", "detail-activity"]);
    // Once visited, Info stays mounted behind Messages.
    await act(async () => host(root, "detail-tab-messages").props.onPress());
    expect(order(info)).toEqual(["detail-location", "detail-subtasks", "detail-usage", "detail-activity"]);
  });
  it("shows expanded sections and keeps archive before open in the shared footer", async () => {
    const card = previewSampleCards(NOW).find((item) => item.id === "sample-done")!;
    const onOpen = vi.fn();
    const archive = { pending: () => false, press: vi.fn() };
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...props(false)} card={card} columns={false} tabs onOpen={onOpen} archive={archive} />); });
    const root = renderer!.root;
    const bar = host(root, "detail-action-bar");
    const buttons = bar.findAll((node) => typeof node.type === "string" && ["detail-bar-archive", "detail-bar-open"].includes(node.props.testID));
    expect(buttons.map((node) => node.props.testID)).toEqual(["detail-bar-archive", "detail-bar-open"]);
    expect(StyleSheet.flatten(buttons[0]!.props.style).borderColor).toBe(taskTokens(THEME).card.archiveBorder);
    expect(host(root, "detail-header").findAll((node) => node.props.testID === "detail-actions")).toHaveLength(0);
    await act(async () => host(root, "detail-tab-info").props.onPress());
    for (const id of ["detail-prompt", "detail-message", "detail-location", "detail-usage", "detail-activity"]) {
      const heading = host(root, id).find((node) => typeof node.type === "string" && typeof node.props.accessibilityState?.expanded === "boolean");
      expect(heading.props.accessibilityState.expanded).toBe(true);
    }
    await act(async () => buttons[0]!.props.onPress());
    await act(async () => buttons[1]!.props.onPress());
    expect(archive.press).toHaveBeenCalledWith(card.id);
    expect(onOpen).toHaveBeenCalledWith(card.id);
    await act(async () => host(root, "detail-tab-info").props.onPress());
    expect(host(root, "detail-action-bar")).toBe(bar);
    const markUnread = { pending: () => false, press: vi.fn() };
    await act(async () => { renderer!.update(<TaskDetailCards {...props(false)} card={card} columns={false} tabs onOpen={onOpen} archive={archive} markUnread={markUnread} />); });
    const withUnread = host(renderer!.root, "detail-action-bar").findAll((node) => typeof node.type === "string" && ["detail-bar-unread", "detail-bar-archive", "detail-bar-open"].includes(node.props.testID));
    expect(withUnread.map((node) => node.props.testID)).toEqual(["detail-bar-unread", "detail-bar-archive", "detail-bar-open"]);
    await act(async () => withUnread[0]!.props.onPress());
    expect(markUnread.press).toHaveBeenCalledWith(card);
  });
  // Every request kind, a real ExitPlanMode among them, answers in its section
  // as a tool permission does, with Stop (and Open, but beside "Answer") above it.
  it.each(["plan", "plan-resume", "mode", "other"] as const)("answers a %s request in its section and keeps Stop on the controls row above it", async (kind) => {
    const input = previewSampleCards(NOW).find((item) => item.id === "sample-input")!;
    const card = kind === "plan" || kind === "plan-resume" ? asExitPlan(input, { resume: kind === "plan-resume" }) : { ...input, permission: { ...input.permission!, kind, actions: [] } };
    const stop = vi.fn();
    const onPermission = vi.fn();
    const buttons = permissionButtons(card.permission!, "en", true);
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...props(false)} card={card} columns={false} tabs onOpen={() => {}} stop={{ phase: "idle", onPress: stop }} permissionButtons={buttons} onPermission={onPermission} />); });
    const root = renderer!.root;
    expect(root.findAll((node) => node.props.testID === "detail-action-bar")).toHaveLength(0);
    expect(host(root, "detail-question-section").props.style).toMatchObject({ borderTopWidth: 0.5 });
    const answers = host(host(root, "detail-question-section"), "detail-permission-actions").findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "button");
    expect(answers.map((node) => node.props.accessibilityLabel)).toEqual({
      plan: ["Reject", "Implement"], "plan-resume": ["Reject", "Implement", "Implement with Bypass"], mode: ["Allow", "Deny"], other: ["Answer"],
    }[kind]);
    // A plan reads as one, not as the tool that asks for it.
    if (kind !== "mode" && kind !== "other") expect(texts(host(root, "detail-permission"))).toContain("Plan");
    if (kind !== "mode" && kind !== "other") expect(texts(host(root, "detail-permission"))).not.toContain("ExitPlanMode");
    const controls = host(root, "detail-question-controls");
    expect(controls.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "button").map((node) => node.props.testID)).toEqual(kind === "other" ? ["detail-bar-stop"] : ["detail-bar-stop", "detail-bar-open"]);
    for (const [index, answer] of answers.entries()) {
      await act(async () => answer.props.onPress());
      expect(onPermission).toHaveBeenLastCalledWith(buttons[index]);
    }
    await act(async () => host(controls, "detail-bar-stop").props.onPress());
    expect(stop).toHaveBeenCalledOnce();
  });
  it("answers a tool permission in its section and keeps Stop on the controls row above it", async () => {
    const card = previewSampleCards(NOW).find((item) => item.id === "sample-input")!;
    const stop = vi.fn();
    const onPermission = vi.fn();
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...props(false)} card={card} columns={false} tabs onOpen={() => {}} stop={{ phase: "idle", onPress: stop }} permissionButtons={permissionButtons(card.permission!, "en")} onPermission={onPermission} />); });
    const root = renderer!.root;
    // As a question's: Allow and Deny under the request, no bottom bar.
    const answers = host(root, "detail-permission-actions").findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "button");
    expect(answers.map((node) => node.props.accessibilityLabel)).toEqual(["Allow", "Deny"]);
    expect(root.findAll((node) => node.props.testID === "detail-action-bar")).toHaveLength(0);
    expect(host(root, "detail-question-section").props.style).toMatchObject({ borderTopWidth: 0.5 });
    await act(async () => answers[1]!.props.onPress());
    expect(onPermission).toHaveBeenCalledWith(expect.objectContaining({ kind: "respond", action: expect.objectContaining({ behavior: "deny" }) }));
    await act(async () => host(host(root, "detail-question-controls"), "detail-bar-stop").props.onPress());
    expect(stop).toHaveBeenCalledOnce();
  });
  it("shows all three messages and remembers a manually collapsed section", async () => {
    const detailProps = { ...props(false), columns: false, humanMessage: { prompt: { state: "ready" as const, text: "Follow-up" }, load() {} } };
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...detailProps} tabs />); });
    const heading = () => host(renderer!.root, "detail-human").find((node) => typeof node.type === "string" && typeof node.props.accessibilityState?.expanded === "boolean");
    expect(heading().props.accessibilityState.expanded).toBe(true);
    await act(async () => heading().props.onPress());
    expect(heading().props.accessibilityState.expanded).toBe(false);
    await act(async () => renderer!.unmount());
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...detailProps} tabs />); });
    expect(heading().props.accessibilityState.expanded).toBe(false);
  });
  it("folds the first prompt and opens the sent message and reply while streaming chunks", async () => {
    const first = "First prompt. ".repeat(80);
    const human = "Latest request. ".repeat(40);
    const reply = "Live reply. ".repeat(80);
    let emit: (event: unknown) => void = () => {};
    const refetch = vi.fn(async () => ({
      error: null, epoch: "epoch", entries: [{ timestamp: "2026-10-20T09:00:00Z", seqStart: 1, seqEnd: 1, turnId: "turn", item: { type: "assistant_message", text: reply, messageId: "message" } }],
      endCursor: { epoch: "epoch", seq: 1 }, window: { nextSeq: 2 },
    }));
    const subscribe = (handler: (event: unknown) => void) => { emit = handler; return Object.assign(() => {}, { ready: Promise.resolve() }); };
    const api = { agents: { ref: () => ({ timeline: { refetch, subscribe } }) } };
    function LiveDetails() {
      const lastMessage = useLastMessage(api as never, "running", "v1", true, true);
      return <TaskDetailCards {...props(false)} columns={false} tabs firstPrompt={{ prompt: { state: "ready", text: first }, load() {} }} humanMessage={{ prompt: { state: "ready", text: human, position: { epoch: "epoch", seq: 0 } }, load() {} }} lastMessage={lastMessage} />;
    }
    await act(async () => { renderer = TestRenderer.create(<LiveDetails />); });
    expect(host(renderer!.root, "detail-prompt-text").props.style).toMatchObject({ overflow: "scroll" });
    for (const id of ["detail-prompt", "detail-human", "detail-message"]) {
      await act(async () => host(renderer!.root, `${id}-measure`).props.onLayout({ nativeEvent: { layout: { height: 1000 } } }));
    }
    expect(host(renderer!.root, "detail-prompt-more").props.accessibilityState.expanded).toBe(false);
    for (const id of ["detail-human", "detail-message"]) {
      expect(host(renderer!.root, `${id}-text`).props.style).toBeNull();
      expect(host(renderer!.root, `${id}-more`).props.accessibilityState.expanded).toBe(true);
    }
    const markdown = () => host(renderer!.root, "detail-message-text").findByType(MarkdownView);
    expect(markdown().props).toMatchObject({ text: reply.trim(), streaming: true });
    await act(async () => emit({ epoch: "epoch", seq: 2, timestamp: "2026-10-20T09:00:01Z", event: { type: "timeline", turnId: "turn", item: { type: "assistant_message", text: "More output", messageId: "message" } } }));
    expect(markdown().props.text).toBe(`${reply}More output`);
    expect(host(renderer!.root, "detail-message-text").props.style).toBeNull();
    expect(refetch).toHaveBeenCalledOnce();
    await act(async () => host(renderer!.root, "detail-message-more").props.onPress());
    expect(host(renderer!.root, "detail-message-text").props.style).toMatchObject({ overflow: "scroll" });
  });
  it("keeps usage above activity and both expanded for failed tasks", async () => {
    const card = previewSampleCards(NOW).find((item) => item.id === "sample-failed")!;
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...props(false)} card={card} columns={false} tabs />); });
    await act(async () => host(renderer!.root, "detail-tab-info").props.onPress());
    const info = host(renderer!.root, "detail-tab-info-scroll");
    expect(order(info)).toEqual(["detail-location", "detail-usage", "detail-activity"]);
    expect(host(info, "detail-usage").find((node) => typeof node.type === "string" && typeof node.props.accessibilityState?.expanded === "boolean").props.accessibilityState.expanded).toBe(true);
  });
  it.each(["web", "ios", "android"])("keeps properties above subtasks in separate scrollers on %s", async (os) => {
    vi.stubGlobal("__rnMockOS", os);
    for (const children of [true, false]) {
      await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...props(children)} />); });
      const root = renderer!.root;
      const left = host(root, "detail-column-head");
      const right = host(root, "detail-column-sections");
      expect(order(left)).toEqual(["detail-header", "detail-location", ...(children ? ["detail-subtasks"] : [])]);
      expect(order(right)).toEqual(["detail-prompt", "detail-message", "detail-usage", "detail-activity"]);
      expect(root.findAll((node) => (node.type as unknown) === "ScrollView")).toEqual([left, right]);
      for (const scroll of [left, right]) {
        expect(scroll.props.style).toMatchObject({ flex: 1 });
        expect(scroll.props.showsVerticalScrollIndicator).toBe(true);
        if (os === "web") expect(scroll.props.dataSet).toEqual({ bcdetails: "inset" });
        else expect(scroll.props.scrollIndicatorInsets).toEqual({ bottom: 8 });
      }
      await act(async () => renderer!.unmount());
      renderer = undefined;
    }
  });

  it("preserves single-column order and section choices when the sheet narrows", async () => {
    const detailProps = props(true);
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...detailProps} />); });
    const heading = () => host(renderer!.root, "detail-location").find((node) => typeof node.type === "string" && typeof node.props.accessibilityState?.expanded === "boolean");
    await act(async () => heading().props.onPress());
    expect(heading().props.accessibilityState.expanded).toBe(false);
    await act(async () => renderer!.update(<TaskDetailCards {...detailProps} columns={false} />));
    expect(order(renderer!.root)).toEqual(ORDER);
    expect(heading().props.accessibilityState.expanded).toBe(false);
    expect(renderer!.root.findAll((node) => (node.type as unknown) === "ScrollView")).toHaveLength(0);
  });
});

describe("detail message typography", () => {
  it.each(["detail-prompt", "detail-human", "detail-message"])("animates and interrupts the measured height for %s", async (id) => {
    const message = (text: string) => ({ prompt: { state: "ready" as const, text: text.repeat(80) }, load() {} });
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...props(false)} columns={false}
      firstPrompt={message("First prompt. ")} humanMessage={message("Follow-up. ")} lastMessage={message("Latest reply. ")} />); });
    const body = host(renderer!.root, `${id}-text`);
    const measure = body.find((node) => typeof node.type === "string" && typeof node.props.onLayout === "function");
    await act(async () => measure.props.onLayout({ nativeEvent: { layout: { height: 1000 } } }));
    const stop = vi.fn();
    const start = vi.fn();
    const timing = vi.spyOn(Animated, "timing").mockReturnValue({ start, stop, reset() {} } as never);
    await act(async () => host(renderer!.root, `${id}-more`).props.onPress());
    expect(timing).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ toValue: 1, duration: 180, useNativeDriver: false }));
    await act(async () => host(renderer!.root, `${id}-more`).props.onPress());
    expect(stop).toHaveBeenCalledOnce();
    expect(timing).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ toValue: 0, duration: 140, useNativeDriver: false }));
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("switches immediately under reduced motion", async () => {
    motion.reduced = true;
    const message = { prompt: { state: "ready" as const, text: "Long message. ".repeat(80) }, load() {} };
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...props(false)} columns={false} firstPrompt={message} />); });
    const body = host(renderer!.root, "detail-prompt-text");
    const measure = body.find((node) => typeof node.type === "string" && typeof node.props.onLayout === "function");
    await act(async () => measure.props.onLayout({ nativeEvent: { layout: { height: 1000 } } }));
    const timing = vi.spyOn(Animated, "timing");
    await act(async () => host(renderer!.root, "detail-prompt-more").props.onPress());
    expect(body.props.style).toBeNull();
    expect(timing).not.toHaveBeenCalled();
  });

  it.each([
    ["soft breaks", Array(11).fill("line").join("\n")],
    ["wrapped text", "word ".repeat(90)],
    ["long source", "word ".repeat(125)],
  ])("updates all three folds after layout changes for %s", async (_name, text) => {
    motion.reduced = true;
    const message = (timestamp: string) => ({ prompt: { state: "ready" as const, text, timestamp }, load() {} });
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...props(false)} columns={false}
      firstPrompt={message("2026-10-20T08:00:00Z")} humanMessage={message("2026-10-20T08:01:00Z")} lastMessage={message("2026-10-20T08:02:00Z")} />); });
    for (const id of ["detail-prompt", "detail-human", "detail-message"]) {
      const root = renderer!.root;
      const body = host(root, `${id}-text`);
      const line = variantMetrics("document", body.findByType(MarkdownView).props.size, true).bodyLineHeight;
      const measure = (lines: number) => act(async () => host(root, `${id}-measure`).props.onLayout({ nativeEvent: { layout: { height: lines * line } } }));
      const toggle = () => act(async () => host(root, `${id}-more`).props.onPress());
      for (const lines of [2, 10, 14, 9]) {
        await measure(lines);
        if (lines <= 10) {
          expect(body.props.style).toBeNull();
          expect(root.findAllByProps({ testID: `${id}-more` })).toHaveLength(0);
          expect(root.findAllByProps({ testID: `${id}-fade` })).toHaveLength(0);
          continue;
        }
        expect(texts(host(root, `${id}-more`))).toEqual(["Show all"]);
        expect(body.props.style.maxHeight).toBe(10 * line);
        await toggle();
        expect(body.props.style).toBeNull();
        await toggle();
        expect(body.props.style.maxHeight).toBe(10 * line);
      }
    }
  });

  it.each(["web", "ios", "android"])("follows Paseo's body size for all three messages on %s", async (os) => {
    motion.reduced = true;
    vi.stubGlobal("__rnMockOS", os);
    const message = (text: string) => ({ prompt: { state: "ready" as const, text: text.repeat(80) }, load() {} });
    const detailProps: TaskDetailCardsProps = {
      ...props(false), touch: os !== "web", columns: false,
      firstPrompt: message("First prompt. "),
      humanMessage: message("Follow-up. "),
      lastMessage: message("Latest reply. "),
    };
    for (const [ui, content, factor] of [[14, 15, 1], [14, 16, 1], [18, 16, 1], [18, 20, 1], [18, 20, 0.9]] as const) {
      const theme = { ...THEME, typography: { fontSize: { ui, content } } };
      const size = Math.round(content * 0.9 * factor);
      await act(async () => {
        renderer = TestRenderer.create(<TasksTypography theme={theme}><TasksTypographyScale factor={factor}><TaskDetailCards {...detailProps} theme={theme} /></TasksTypographyScale></TasksTypography>);
      });
      for (const id of ["detail-prompt", "detail-human", "detail-message"]) {
        const section = host(renderer!.root, id);
        expect(section.findByType(MarkdownView).props.size).toBe(size);
        expect(section.findByType(MarkdownView).props).toMatchObject({ variant: "document", compact: detailProps.touch });
        expect(host(section, `${id}-text`).props.style).toMatchObject({ maxHeight: 10 * variantMetrics("document", size, detailProps.touch).bodyLineHeight });
        await act(async () => host(section, `${id}-measure`).props.onLayout({ nativeEvent: { layout: { height: 1000 } } }));
        const more = host(section, `${id}-more`);
        expect(more.findByType(Icon).props.name).toBe("ChevronsDown");
        expect(more.props.accessibilityState.expanded).toBe(false);
        expect(StyleSheet.flatten(more.find((node) => (node.type as unknown) === "Text").props.style).fontSize).toBe(Math.round(HOST_FONT.sm * ui / HOST_FONT.base * factor));
        await act(async () => more.props.onPress());
        expect(more.findByType(Icon).props.name).toBe("ChevronsUp");
        expect(more.props.accessibilityState.expanded).toBe(true);
        expect(host(section, `${id}-text`).props.style).toBeNull();
        expect(section.findByType(MarkdownView).props.size).toBe(size);
      }
      await act(async () => renderer!.unmount());
      renderer = undefined;
    }
  });

  it.each([[390, 844, 16], [844, 390, 20]])("uses the conversation size in the Android phone sheet at %ix%i with content %i", async (width, height, content) => {
    vi.stubGlobal("__rnMockOS", "android");
    vi.spyOn(Dimensions, "get").mockReturnValue({ width, height, scale: 2, fontScale: 1 });
    const theme = { ...THEME, typography: { fontSize: { ui: 14, content } } };
    const message = (text: string) => ({ prompt: { state: "ready" as const, text }, load() {} });
    await act(async () => {
      renderer = TestRenderer.create(<TaskDetailCards {...props(false)} theme={theme} columns={false} touch compact tabs scrollHeader sheetEdge
        firstPrompt={message("# Title\n\nFirst paragraph")} humanMessage={message("Follow-up")} lastMessage={message("Reply")} />);
    });
    for (const id of ["detail-prompt", "detail-human", "detail-message"]) {
      expect(host(renderer!.root, id).findByType(MarkdownView).props.size).toBe(content);
    }
    expect(host(renderer!.root, "detail-prompt-text").props.style).toMatchObject({
      maxHeight: 10 * variantMetrics("document", content, true).bodyLineHeight,
    });
  });

  it.each([
    ["android", 1200, 800, true, true, 1],
    ["ios", 800, 1200, true, true, 1],
    ["android", 844, 390, true, true, 0.9],
    ["ios", 1200, 800, true, false, 0.9],
    ["web", 1200, 800, false, true, 0.9],
  ] as const)("sizes %s messages at %ix%i with touch=%s tabs=%s", async (os, width, height, touch, tabs, scale) => {
    vi.stubGlobal("__rnMockOS", os);
    vi.spyOn(Dimensions, "get").mockReturnValue({ width, height, scale: 2, fontScale: 1 });
    const message = (text: string) => ({ prompt: { state: "ready" as const, text }, load() {} });
    const theme = { ...THEME, typography: { fontSize: { ui: 14, content: 20 } } };
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...props(false)} theme={theme} touch={touch} tabs={tabs} columns={false}
      firstPrompt={message("First")} humanMessage={message("Follow-up")} lastMessage={message("Reply")} />); });
    for (const id of ["detail-prompt", "detail-human", "detail-message"]) {
      expect(host(renderer!.root, id).findByType(MarkdownView).props.size).toBe(Math.round(20 * scale));
    }
  });

  it.each(["codex", "claude", "antigravity"])("enables directives for %s latest replies only", async (provider) => {
    const detailProps = props(false);
    const message = { prompt: { state: "ready" as const, text: '::browser-complete{title="Done"}' }, load() {} };
    const human = { prompt: { state: "ready" as const, text: "Follow-up" }, load() {} };
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...detailProps} card={{ ...detailProps.card, provider }} columns={false}
      firstPrompt={message} humanMessage={human} lastMessage={message} />); });
    expect(host(renderer!.root, "detail-message").findByType(MarkdownView).props).toMatchObject({ codexDirectives: provider === "codex", assistantReply: true });
    expect(host(renderer!.root, "detail-prompt").findByType(MarkdownView).props).toMatchObject({ codexDirectives: false, assistantReply: false });
    expect(host(renderer!.root, "detail-human").findByType(MarkdownView).props).toMatchObject({ codexDirectives: false, assistantReply: false });
  });
});

describe("detail message times", () => {
  function heading(root: ReactTestInstance, id: string) {
    return host(root, id).find((node) => typeof node.type === "string" && typeof node.props.accessibilityState?.expanded === "boolean");
  }
  function messageHeading(root: ReactTestInstance, id: string) {
    return host(root, `${id}-heading`);
  }
  function labels(root: ReactTestInstance) {
    return root.findAll((node) => (node.type as unknown) === "Text").map((node) => node.props.children);
  }

  it.each(["web", "ios", "android"])("shows each message's local time beside its title, including when folded, on %s", async (os) => {
    vi.stubGlobal("__rnMockOS", os);
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    const first = new Date(NOW);
    first.setHours(8, 13, 7, 0);
    const last = new Date(first);
    last.setDate(last.getDate() - 1);
    last.setHours(21, 47, 52, 0);
    const day = (date: Date) => `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    for (const language of ["zh", "en"] as const) {
      for (const columns of [false, true]) {
        resetSectionChoices();
        const detailProps: TaskDetailCardsProps = {
          ...props(true), language, strings: BOARD_STRINGS[language].sidebar, columns, touch: os !== "web",
          firstPrompt: { prompt: { state: "ready", text: "First prompt", timestamp: first.toISOString() }, load() {} },
          lastMessage: { prompt: { state: "ready", text: "Last reply", timestamp: last.toISOString() }, load() {} },
        };
        await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...detailProps} />); });
        const root = renderer!.root;
        const words = cardStrings(language).details;
        for (const [id, title, time, fullTime] of [
          ["detail-prompt", words.prompt, "08:13", `${day(first)} 08:13:07`],
          ["detail-message", words.message, `${last.getMonth() + 1}/${last.getDate()} 21:47`, `${day(last)} 21:47:52`],
        ] as const) {
          expect(labels(messageHeading(root, id))).toEqual([title, `· ${time}`]);
          const stamp = messageHeading(root, id).findAll((node) => (node.type as unknown) === "Text")[1]!;
          expect(stamp.props.numberOfLines).toBe(1);
          expect(stamp.props.dataSet?.bctip).toBe(os === "web" ? fullTime : undefined);
          expect(stamp.props.onPress).toBeUndefined();
          expect(heading(root, id).props.dataSet?.bctip).toBe(os === "web" ? words.collapse(title) : undefined);
          expect(StyleSheet.flatten(stamp.props.style)).toMatchObject({ flexShrink: 1, fontVariant: ["tabular-nums"] });
          await act(async () => heading(root, id).props.onPress());
          expect(heading(root, id).props.accessibilityState.expanded).toBe(false);
          expect(labels(messageHeading(root, id))).toEqual([title, `· ${time}`]);
          const foldedStamp = messageHeading(root, id).findAll((node) => (node.type as unknown) === "Text")[1]!;
          expect(foldedStamp.props.dataSet?.bctip).toBe(os === "web" ? fullTime : undefined);
          expect(heading(root, id).props.dataSet?.bctip).toBe(os === "web" ? words.expand(title) : undefined);
        }
        await act(async () => renderer!.unmount());
        renderer = undefined;
      }
    }
  });

  it("leaves missing, invalid and unloaded message times blank instead of using the task's times", async () => {
    const detailProps = props(true);
    for (const timestamp of [undefined, "", "invalid"]) {
      await act(async () => {
        renderer = TestRenderer.create(<TaskDetailCards {...detailProps}
          firstPrompt={{ prompt: { state: "ready", text: "No time", timestamp }, load() {} }}
          lastMessage={{ prompt: { state: "ready", text: "No time", timestamp }, load() {} }} />);
      });
      for (const id of ["detail-prompt", "detail-message"]) expect(labels(messageHeading(renderer!.root, id))).toHaveLength(1);
      await act(async () => renderer!.unmount());
    }
    for (const state of ["idle", "loading", "none", "error"] as const) {
      await act(async () => {
        renderer = TestRenderer.create(<TaskDetailCards {...detailProps}
          firstPrompt={{ prompt: { state }, load() {} }} lastMessage={{ prompt: { state }, load() {} }} />);
      });
      for (const id of ["detail-prompt", "detail-message"]) expect(labels(messageHeading(renderer!.root, id))).toHaveLength(1);
      await act(async () => renderer!.unmount());
    }
    renderer = undefined;
  });

  it("toggles plan section translation action state cleanly when translation flips off and on", async () => {
    publishTranslationSettings({ enabled: false }, "plan-off");
    const detailProps: TaskDetailCardsProps = {
      ...props(false),
      columns: false,
      translationAgentId: "agent-plan-1",
      todo: {
        source: "plan",
        total: 1,
        completed: 0,
        items: [{ id: "1", text: "Check plan translation", status: "pending" }],
      },
    };
    await act(async () => { renderer = TestRenderer.create(<TaskDetailCards {...detailProps} />); });
    const plan = () => host(renderer!.root, "detail-plan");
    const planHeading = () => plan().find((node) => typeof node.type === "string" && typeof node.props.accessibilityState?.expanded === "boolean");
    expect(plan().findAll((node) => typeof node.type === "string" && node.props.testID === "detail-plan-translate")).toHaveLength(0);
    expect(planHeading().props.children.at(-1)).toBeNull();

    await act(async () => { publishTranslationSettings({ enabled: true }, "plan-on"); });
    expect(plan().findAll((node) => typeof node.type === "string" && node.props.testID === "detail-plan-translate")).toHaveLength(1);
    expect(planHeading().props.children.at(-1)).not.toBeNull();
  });
});
