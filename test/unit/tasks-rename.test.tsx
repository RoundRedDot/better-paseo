import React from "react";
import TestRenderer, { act, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dimensions, StyleSheet } from "react-native";

const rpc = vi.hoisted(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  return { rename: vi.fn(), generate: vi.fn(), paseo: { agents: { ref: vi.fn() } } };
});
vi.mock("react-native", async () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client", () => ({ useRpc: (contract: { name: string }) => contract.name === "tasks.title-update" ? rpc.generate : rpc.rename, usePaseo: () => rpc.paseo }));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const react = await import("react");
  const rn = await import("./helpers/rn-mock");
  return {
    TextInput: rn.TextInput,
    ScrollView: rn.ScrollView,
    Icon: (props: object) => react.createElement("Icon", props),
    Modal: Object.assign(
      (props: { open: boolean; children?: React.ReactNode }) => props.open ? react.createElement("HostModal", props, props.children) : null,
      { Content: (props: { children?: React.ReactNode }) => react.createElement("ModalContent", props, props.children) },
    ),
    copyText: vi.fn(),
    useToast: () => ({ show() {}, error() {} }),
  };
});
import "./helpers/quiet-renderer";
import { setHostApi } from "../../client/tasks/data/route-owner";
import { TaskRenameDialog } from "../../client/tasks/cards/rename-dialog";
import { CardContextMenu } from "../../client/tasks/cards/card-menu";
import { TasksTypography } from "../../client/tasks/typography";
import { cardStrings } from "../../client/tasks/cards/strings";
import { sampleCards } from "../../client/tasks/sample-cards";
import { CascadeMenu, MenuBoundsContext } from "../../client/ui/menu/cascade-menu";
import { REVEAL_TICK_MS } from "../../client/tasks/cards/title-reveal";
import { unavailableTask } from "../../shared/task-availability";
import { resetEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";
import { resetTasksLanguage } from "../../client/tasks/i18n";

const theme = {
  colors: {
    surface0: "#18181b", surface1: "#1f1f23", surface2: "#26262b", border: "#2e2e33",
    foreground: "#ededef", foregroundMuted: "#9b9ba5", accent: "#3b6fe0", accentForeground: "#ffffff",
    statusSuccess: "#1f8a5b", statusWarning: "#a36a00", statusDanger: "#d93636",
  },
};
let tree: ReactTestRenderer;
const onClose = vi.fn();
const input = () => tree.root.findByType("TextInput" as never);
const save = () => tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-rename-save");
const cancel = () => tree.root.find((node) => typeof node.type === "string" && node.props.accessibilityLabel === "Cancel");

beforeEach(() => {
  vi.useFakeTimers();
  rpc.rename.mockReset().mockResolvedValue({ ok: true, error: null });
  rpc.generate.mockReset().mockResolvedValue({ state: "done", title: "Generated title" });
  rpc.paseo.agents.ref.mockReset();
  onClose.mockReset();
});
afterEach(async () => {
  await act(async () => tree?.unmount());
  resetEnhancerPreferences();
  resetTasksLanguage();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
});

async function renderDialog(extra: Partial<React.ComponentProps<typeof TaskRenameDialog>> = {}) {
  await act(async () => {
    tree = TestRenderer.create(<TaskRenameDialog agentId="agent-a" title="Original" strings={cardStrings("en")} theme={theme} onClose={onClose} {...extra} />);
  });
}

async function reveal(expected: string) {
  for (let index = 0; index < 80 && input().props.value !== expected; index++) {
    await act(async () => { await vi.advanceTimersByTimeAsync(REVEAL_TICK_MS); });
  }
  expect(input().props.value).toBe(expected);
}

describe("task title editor", () => {
  it("uses equal host-style actions on desktop and web", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    await renderDialog({ canAutoTitle: true });
    const actions = tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-rename-actions");
    const buttons = actions.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "button");
    expect(buttons.map((button) => button.props.style.flex)).toEqual([1, 1, 1]);
    expect(buttons.map((button) => button.props.style.borderRadius)).toEqual([12, 12, 12]);
    expect(buttons.map((button) => button.props.style.minHeight)).toEqual([32, 32, 32]);
    expect(buttons.map((button) => button.props.style.backgroundColor)).toEqual([theme.colors.surface2, theme.colors.surface2, theme.colors.accent]);
  });

  it.each(["ios", "android"])("keeps mobile actions below the scrollable editor on %s", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    await renderDialog({ canAutoTitle: true });
    const content = tree.root.findByType("ModalContent" as never);
    expect(content.props.scrollable).toBe(false);
    const actions = tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-rename-actions");
    expect(actions.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "button").map((node) => node.props.accessibilityLabel)).toEqual(["Cancel", "Save", "Generate title"]);
    const scroll = tree.root.findByType("ScrollView" as never);
    expect(scroll.props.keyboardShouldPersistTaps).toBe("handled");
    expect(scroll.props.contentContainerStyle.flexGrow).toBe(1);
    expect(input().props.style.flex).toBe(1);
    expect(input().props.scrollEnabled).toBe(true);
    expect(scroll.findAll((node) => node === actions)).toHaveLength(0);
    // The sheet's footer pills: Save shares the row, filled with the accent; Cancel is a surface2 pill without a border.
    expect(save().props.style).toMatchObject({ flexGrow: 1, borderRadius: 22 });
    const cancel = actions.find((node) => typeof node.type === "string" && node.props.accessibilityLabel === "Cancel");
    expect(StyleSheet.flatten(cancel.props.style)).toMatchObject({ borderRadius: 22 });
    expect(StyleSheet.flatten(cancel.props.style).borderWidth).toBeUndefined();
    expect(StyleSheet.flatten(actions.props.style)).toMatchObject({ paddingHorizontal: 16, borderTopWidth: 1 });
  });

  it("disables an already open editor when the workspace becomes unavailable", async () => {
    await renderDialog({ canAutoTitle: true });
    await act(async () => input().props.onChangeText("New title"));
    await act(async () => tree.update(<TaskRenameDialog agentId="agent-a" title="Original" strings={cardStrings("en")} theme={theme} onClose={onClose} canAutoTitle blockedReason="Working directory missing" />));
    expect(save().props.disabled).toBe(true);
    expect(input().props.editable).toBe(false);
    const automatic = tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-rename-auto-title");
    expect(automatic.props.disabled).toBe(true);
    await act(async () => { save().props.onPress(); automatic.props.onPress(); });
    expect(rpc.rename).not.toHaveBeenCalled();
    expect(rpc.generate).not.toHaveBeenCalled();
  });

  it("keeps manual editing available when only automatic titles are unavailable", async () => {
    await renderDialog({ canAutoTitle: true, autoTitleBlockedReason: "Title model unavailable" });
    await act(async () => input().props.onChangeText("New title"));
    expect(save().props.disabled).toBe(false);
    expect(tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-rename-auto-title").props.disabled).toBe(true);
    await act(async () => save().props.onPress());
    expect(rpc.rename).toHaveBeenCalledWith({ agentId: "agent-a", title: "New title" });
  });
  it("does not restart the reveal when the final result trims streamed whitespace", async () => {
    rpc.generate.mockResolvedValueOnce({ state: "running", text: "New title\n" })
      .mockResolvedValueOnce({ state: "done", title: "New title" });
    await renderDialog({ canAutoTitle: true });
    await act(async () => tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-rename-auto-title").props.onPress());
    await reveal("New title");
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(input().props.value).toBe("New title");
    expect(save().props.disabled).toBe(false);
    expect(tree.root.findAll((node) => node.props.testID === "task-rename-title-loading")).toHaveLength(0);
  });

  it.each(["ios", "android", "web"])("types out even a complete result, using the left icon slot for loading (%s)", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    const title = "New streamed title";
    rpc.generate.mockResolvedValueOnce({ state: "done", title });
    await renderDialog({ canAutoTitle: true });
    const automatic = () => tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-rename-auto-title");
    await act(async () => automatic().props.onPress());
    expect(input().props.value).toBe("Original");
    expect((automatic().children[0] as TestRenderer.ReactTestInstance).props.testID).toBe("task-rename-title-loading");
    expect(automatic().findAllByType("Icon" as never)).toHaveLength(0);
    expect(automatic().findAllByType("Text" as never).map((node) => node.children.join("")).join("")).toBe("Generate title");
    expect(save().props.disabled).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(REVEAL_TICK_MS); });
    expect(input().props.value.length).toBeGreaterThan(0);
    expect(input().props.value.length).toBeLessThan(title.length);
    expect(title.startsWith(input().props.value)).toBe(true);
    await reveal(title);
    expect(automatic().findByType("Icon" as never).props.name).toBe("Sparkles");
    expect(automatic().findAll((node) => node.props.testID === "task-rename-title-loading")).toHaveLength(0);
    expect(save().props.disabled).toBe(false);
    expect(rpc.rename).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("replaces the old title as live chunks arrive without waiting for the polling interval", async () => {
    vi.useFakeTimers();
    let event!: (value: unknown) => void;
    const unsubscribe = vi.fn();
    rpc.paseo.agents.ref.mockReturnValue({ timeline: { subscribe: (handler: (value: unknown) => void) => {
      event = handler;
      return Object.assign(unsubscribe, { ready: Promise.resolve() });
    } } });
    rpc.generate.mockResolvedValueOnce({ state: "running", helperId: "helper" })
      .mockResolvedValueOnce({ state: "running", helperId: "helper", text: "New" })
      .mockResolvedValueOnce({ state: "running", helperId: "helper", text: "New title" })
      .mockResolvedValueOnce({ state: "done", title: "New title" });
    await renderDialog({ canAutoTitle: true });
    await act(async () => tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-rename-auto-title").props.onPress());
    expect(input().props.value).toBe("Original");
    const chunk = (text: string) => event({ agentId: "helper", event: { type: "timeline", item: { type: "assistant_message", text } } });
    await act(async () => { chunk("New"); await vi.advanceTimersByTimeAsync(0); });
    await reveal("New");
    expect(input().props.value).toBe("New");
    await act(async () => { chunk(" title"); await vi.advanceTimersByTimeAsync(0); });
    await reveal("New title");
    expect(input().props.value).toBe("New title");
    expect(rpc.rename).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it.each(["ios", "android", "web"])("streams a preview with loading and saves only on confirmation (%s)", async (platform) => {
    vi.useFakeTimers();
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    rpc.generate.mockResolvedValueOnce({ state: "running" })
      .mockResolvedValueOnce({ state: "running", text: "" })
      .mockResolvedValueOnce({ state: "running", text: "Generated " })
      .mockResolvedValueOnce({ state: "running", text: "Generated title" })
      .mockResolvedValueOnce({ state: "done", title: "Final title" });
    await renderDialog({ canAutoTitle: true });
    const automatic = () => tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-rename-auto-title");
    const press = automatic().props.onPress;
    await act(async () => { press(); press(); });
    expect(rpc.generate).toHaveBeenCalledTimes(1);
    expect(input().props.value).toBe("Original");
    expect(automatic().findAllByType("Text" as never).map((node) => node.children.join("")).join("")).toBe("Generate title");
    expect(automatic().findAllByType("Icon" as never)).toHaveLength(0);
    expect(input().props.editable).toBe(false);
    expect(save().props.disabled).toBe(true);
    expect(cancel().props.disabled).toBe(false);
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-rename-title-loading")).toHaveLength(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(rpc.rename).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(input().props.value).toBe("Original");
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await reveal("Generated");
    expect(input().props.value).toBe("Generated");
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await reveal("Generated title");
    expect(input().props.value).toBe("Generated title");
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await reveal("Final title");
    expect(input().props.value).toBe("Final title");
    expect(input().props.editable).toBe(true);
    expect(save().props.disabled).toBe(false);
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-rename-title-loading")).toHaveLength(0);
    expect(rpc.generate.mock.calls.every(([request]) => request.mode === "preview")).toBe(true);
    expect(rpc.generate.mock.calls[0]?.[0]).toMatchObject({ action: "start", language: expect.stringMatching(/^(en|zh)$/) });
    expect(rpc.generate.mock.calls.slice(1).every(([request]) => request.action === "status" && !("language" in request))).toBe(true);
    expect(rpc.rename).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => save().props.onPress());
    expect(rpc.rename).toHaveBeenCalledExactlyOnceWith({ agentId: "agent-a", title: "Final title" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(["ios", "android", "web"])("wraps the title within the editor width without clipping native intrinsic height (%s)", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    const title = "A long title that wraps over several lines on a narrow device";
    await renderDialog({ title });
    expect(input().props.value).toBe(title);
    expect(input().props.multiline).toBe(true);
    expect(input().props.scrollEnabled).toBe(platform !== "web");
    expect(input().props.style.width).toBe("100%");
    expect(input().props.style.textAlignVertical).toBe(platform === "web" ? "center" : "top");
    expect(input().props.style.includeFontPadding).toBe(false);
    expect(input().props.style.lineHeight + input().props.style.paddingVertical * 2 + input().props.style.borderWidth * 2).toBe(input().props.style.minHeight);
    if (platform !== "web") {
      expect(input().props.style.height).toBeUndefined();
      expect(input().props.onContentSizeChange).toBeUndefined();
      await act(async () => input().props.onChangeText("Short title"));
      expect(input().props.style.height).toBeUndefined();
      return;
    }
    await act(async () => input().props.onContentSizeChange({ nativeEvent: { contentSize: { width: 260, height: 108 } } }));
    expect(input().props.style.height).toBe(108);
    expect(input().props.style.textAlignVertical).toBe("center");
    await act(async () => input().props.onContentSizeChange({ nativeEvent: { contentSize: { width: 260, height: 64 } } }));
    expect(input().props.style.height).toBe(64);
    await act(async () => input().props.onContentSizeChange({ nativeEvent: { contentSize: { width: 260, height: 20 } } }));
    expect(input().props.style.height).toBe(input().props.style.minHeight);
  });

  it.each(["cancel", "dismiss"])("discards a running preview on %s without saving or restoring it on reopen", async (action) => {
    vi.useFakeTimers();
    rpc.generate.mockResolvedValueOnce({ state: "running", text: "Partial title" }).mockResolvedValueOnce({ state: "done", title: "Final title" });
    await renderDialog({ canAutoTitle: true });
    await act(async () => tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-rename-auto-title").props.onPress());
    await act(async () => action === "cancel" ? cancel().props.onPress() : tree.root.findByType("HostModal" as never).props.onOpenChange(false));
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => tree.unmount());
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(rpc.rename).not.toHaveBeenCalled();
    await renderDialog({ canAutoTitle: true });
    expect(input().props.value).toBe("Original");
    expect(save().props.disabled).toBe(true);
  });

  it("keeps generation errors inside the editor and permits retry", async () => {
    rpc.generate.mockResolvedValueOnce({ state: "error", error: "Provider failed" });
    await renderDialog({ canAutoTitle: true });
    const automatic = () => tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-rename-auto-title");
    await act(async () => automatic().props.onPress());
    expect(tree.root.find((node) => typeof node.type === "string" && node.props.accessibilityRole === "alert").children.join("")).toContain("Provider failed");
    expect(onClose).not.toHaveBeenCalled();
    expect(rpc.rename).not.toHaveBeenCalled();
    expect(automatic().props.disabled).toBe(false);
    await act(async () => automatic().props.onPress());
    await reveal("Generated title");
    expect(input().props.value).toBe("Generated title");
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "alert")).toHaveLength(0);
  });

  it.each(["en", "zh"] as const)("previews with the menu icon and keeps the editor open until save (%s)", async (language) => {
    updateEnhancerPreferences({ language });
    await renderDialog({ canAutoTitle: true, strings: cardStrings(language) });
    const button = tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-rename-auto-title");
    expect(button.props.accessibilityLabel).toBe(language === "zh" ? "生成标题" : "Generate title");
    expect(button.findAllByType("Text" as never).some((node) => node.children.join("") === cardStrings(language).generateTitle)).toBe(true);
    expect(button.findByType("Icon" as never).props.name).toBe("Sparkles");
    await act(async () => button.props.onPress());
    expect(rpc.generate).toHaveBeenCalledExactlyOnceWith({ agentId: "agent-a", action: "start", mode: "preview", language });
    expect(onClose).not.toHaveBeenCalled();
    await reveal("Generated title");
    expect(input().props.value).toBe("Generated title");
    expect(rpc.rename).not.toHaveBeenCalled();
    await act(async () => input().props.onChangeText("Edited generated title"));
    await act(async () => save().props.onPress());
    expect(rpc.rename).toHaveBeenCalledExactlyOnceWith({ agentId: "agent-a", title: "Edited generated title" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("disables automatic generation while an existing title job is running", async () => {
    await renderDialog({ canAutoTitle: true, autoTitlePending: true });
    const button = tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-rename-auto-title");
    expect(button.props.disabled).toBe(true);
    await act(async () => button.props.onPress());
    expect(rpc.generate).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("prefills the title, blocks unchanged and blank values, then saves the trimmed title", async () => {
    await renderDialog();
    expect(input().props.value).toBe("Original");
    expect(save().props.disabled).toBe(true);
    await act(async () => input().props.onChangeText("   "));
    await act(async () => input().props.onSubmitEditing());
    expect(save().props.disabled).toBe(true);
    expect(rpc.rename).not.toHaveBeenCalled();
    await act(async () => input().props.onChangeText("  Updated 中文  "));
    await act(async () => save().props.onPress());
    expect(rpc.rename).toHaveBeenCalledExactlyOnceWith({ agentId: "agent-a", title: "Updated 中文" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("cancels or dismisses without writing", async () => {
    await renderDialog();
    await act(async () => input().props.onChangeText("Draft"));
    await act(async () => cancel().props.onPress());
    expect(onClose).toHaveBeenCalledTimes(1);
    onClose.mockClear();
    await act(async () => tree.root.findByType("HostModal" as never).props.onOpenChange(false));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(rpc.rename).not.toHaveBeenCalled();
  });

  it.each(["response", "rejection"])("keeps the draft after a failed %s and permits retry", async (failure) => {
    if (failure === "response") rpc.rename.mockResolvedValueOnce({ ok: false, error: "Agent not found" });
    else rpc.rename.mockRejectedValueOnce(new Error("Disconnected"));
    await renderDialog();
    await act(async () => input().props.onChangeText("Draft"));
    await act(async () => save().props.onPress());
    expect(input().props.value).toBe("Draft");
    expect(onClose).not.toHaveBeenCalled();
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "alert")).toHaveLength(1);
    expect(save().props.disabled).toBe(false);
    await act(async () => save().props.onPress());
    expect(rpc.rename).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("prevents duplicate requests and dismissal while saving", async () => {
    let finish!: (result: { ok: boolean; error: null }) => void;
    rpc.rename.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await renderDialog({ canAutoTitle: true });
    await act(async () => input().props.onChangeText("Draft"));
    const press = save().props.onPress;
    await act(async () => { press(); press(); });
    expect(rpc.rename).toHaveBeenCalledTimes(1);
    expect(save().props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(cancel().props.disabled).toBe(true);
    expect(input().props.editable).toBe(false);
    const automatic = tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-rename-auto-title");
    expect(automatic.props.disabled).toBe(true);
    await act(async () => automatic.props.onPress());
    expect(rpc.generate).not.toHaveBeenCalled();
    await act(async () => tree.root.findByType("HostModal" as never).props.onOpenChange(false));
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => finish({ ok: true, error: null }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("task card rename entry", () => {
  const card = sampleCards(Date.parse("2026-10-20T09:00:00Z"))[0]!;
  it.each([
    ["u", "read"], ["n", "unread"], ["a", "archive"], ["t", "autoTitle"], ["o", "openParent"], ["b", "revealParent"],
  ] as const)("runs the %s row (%s) without drawing the menu", async (key, name) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    onClose.mockClear();
    const run = vi.fn();
    const subject = { ...card, lane: "done" as const, archived: undefined, subagent: undefined };
    await act(async () => {
      tree = TestRenderer.create(<CardContextMenu point={{ x: 20, y: 30 }} shortcut={key} card={subject} strings={cardStrings("en")} actions={{ children: 0, [name]: run }} theme={theme} onClose={onClose} />);
    });
    expect(run).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(tree.toJSON()).toBeNull();
    await act(async () => tree.unmount());
  });
  it("renames with R on the owning SDK without calling the local plugin", async () => {
    const host = { id: "other", label: "Other", local: false, online: true, writable: true };
    const update = vi.fn().mockResolvedValue(undefined);
    const ref = vi.fn(() => ({ update }));
    setHostApi(host, { agents: { ref } } as never);
    await act(async () => {
      tree = TestRenderer.create(<CardContextMenu point={null} shortcut="r" card={{ ...card, host }} strings={cardStrings("en")} actions={{ children: 0 }} theme={theme} onClose={onClose} />);
    });
    await act(async () => input().props.onChangeText("Remote title"));
    await act(async () => save().props.onPress());
    expect(ref).toHaveBeenCalledWith(card.id);
    expect(update).toHaveBeenCalledExactlyOnceWith({ title: "Remote title" });
    expect(rpc.rename).not.toHaveBeenCalled();
    expect(rpc.generate).not.toHaveBeenCalled();
  });
  it("stops with S, as the menu's single Stop row does", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    onClose.mockClear();
    const stop = vi.fn();
    await act(async () => {
      tree = TestRenderer.create(<CardContextMenu point={{ x: 20, y: 30 }} shortcut="s" card={card} strings={cardStrings("en")} actions={{ children: 0, stop }} theme={theme} onClose={onClose} />);
    });
    expect(stop).toHaveBeenCalledExactlyOnceWith(false);
    expect(onClose).toHaveBeenCalledOnce();
    await act(async () => tree.unmount());
  });
  it("closes at once on a key no row of this card takes", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    onClose.mockClear();
    const read = vi.fn();
    await act(async () => {
      tree = TestRenderer.create(<CardContextMenu point={{ x: 20, y: 30 }} shortcut="a" card={card} strings={cardStrings("en")} actions={{ children: 0, read }} theme={theme} onClose={onClose} />);
    });
    expect(read).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
    expect(tree.toJSON()).toBeNull();
    await act(async () => tree.unmount());
  });
  it("opens the title editor with R and keeps it open", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    onClose.mockClear();
    await act(async () => {
      tree = TestRenderer.create(<CardContextMenu point={{ x: 20, y: 30 }} shortcut="r" card={card} strings={cardStrings("en")} actions={{ children: 0 }} theme={theme} onClose={onClose} />);
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(tree.root.findAllByType(TaskRenameDialog)).toHaveLength(1);
    await act(async () => tree.unmount());
  });
  it.each([["f", "filterAgent"], ["s", "stopWithChildren"]] as const)("opens the menu on %s's submenu", async (key, row) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    onClose.mockClear();
    await act(async () => {
      tree = TestRenderer.create(<CardContextMenu point={{ x: 20, y: 30 }} shortcut={key} card={card} strings={cardStrings("en")} actions={{ children: 2, stop: vi.fn(), filters: { state: { agent: false, workspace: false, project: false }, select: vi.fn() } }} theme={theme} onClose={onClose} />);
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityLabel === cardStrings("en")[row]).length).toBeGreaterThan(0);
    await act(async () => tree.unmount());
  });
  it("dismisses the web menu on lane scroll, preserves internal scrolling, and unbinds for the editor", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const listeners = new Set<(event: { target: unknown }) => void>();
    const view = {
      addEventListener: (_type: string, listener: (event: { target: unknown }) => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: (event: { target: unknown }) => void) => listeners.delete(listener),
    };
    const doc = new EventTarget();
    const inside = {};
    const anchor = {
      ownerDocument: Object.assign(doc, { defaultView: view }),
      style: {}, setAttribute: vi.fn(), showPopover: vi.fn(), hidePopover: vi.fn(),
      matches: () => true,
      contains: (target: unknown) => target === inside,
    };
    await act(async () => {
      tree = TestRenderer.create(<CardContextMenu point={{ x: 20, y: 30 }} card={card} strings={cardStrings("en")} actions={{ children: 0 }} theme={theme} onClose={onClose} />, {
        createNodeMock: (element) => (element.props as { testID?: string }).testID === "task-card-menu-anchor" ? anchor : null,
      });
    });
    const scroll = (target: unknown) => {
      for (const listener of listeners) listener({ target });
    };
    await act(async () => scroll(inside));
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => scroll({}));
    expect(onClose).toHaveBeenCalledTimes(1);
    onClose.mockClear();
    await act(async () => tree.root.find((node) => typeof node.type === "string" && node.props.accessibilityLabel === "Edit title").props.onPress());
    await act(async () => scroll({}));
    expect(onClose).not.toHaveBeenCalled();
    expect(anchor.hidePopover).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
    await act(async () => tree.unmount());
    await act(async () => scroll({}));
    expect(onClose).not.toHaveBeenCalled();
  });
  it.each([["ios", "zh", 14], ["ios", "en", 21], ["android", "en", 14], ["android", "zh", 21]] as const)("sizes the %s tablet menu for %s at UI size %i", async (platform, language, ui) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    const scaledTheme = { ...theme, typography: { fontSize: { ui } } };
    await act(async () => {
      tree = TestRenderer.create(<TasksTypography theme={scaledTheme}><CardContextMenu point={{ x: 100, y: 100 }} card={card} strings={cardStrings(language)} actions={{ children: 0 }} theme={scaledTheme} onClose={onClose} /></TasksTypography>, {
        createNodeMock: (element) => (element.props as { testID?: string }).testID === "task-card-menu-stage" ? { measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => callback(0, 0, 300, 720) } : null,
      });
    });
    const host = (id: string) => tree.root.find((node) => typeof node.type === "string" && node.props.testID === id);
    await act(async () => host("task-card-menu-stage").props.onLayout());
    const frame = host("task-card-menu-popover").props.style;
    expect(frame.width).toBe(Math.min(Math.round(240 * Math.max(1, ui / 14)), 284));
    expect(frame.left).toBeGreaterThanOrEqual(8);
    expect(frame.left + frame.width).toBeLessThanOrEqual(292);
  });
  it.each(["ios", "android"])("keeps the tablet menu below the host header and scrolls within a short board (%s)", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    vi.spyOn(Dimensions, "get").mockReturnValue({ width: 744, height: 720, scale: 2, fontScale: 1 });
    const bounds = { current: { measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => callback(0, 150, 744, 300) } } as unknown as React.RefObject<import("react-native").View>;
    await act(async () => {
      tree = TestRenderer.create(<MenuBoundsContext.Provider value={bounds}><CardContextMenu point={{ x: 400, y: 300 }} card={card} strings={cardStrings("en")} actions={{ children: 2, stop: vi.fn(), filters: { state: { agent: false, workspace: false, project: false }, select: vi.fn() } }} theme={theme} onClose={onClose} /></MenuBoundsContext.Provider>, {
        createNodeMock: (element) => (element.props as { testID?: string }).testID === "task-card-menu-stage" ? { measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => callback(0, 0, 744, 720) } : null,
      });
    });
    const host = (id: string) => tree.root.find((node) => typeof node.type === "string" && node.props.testID === id);
    await act(async () => host("task-card-menu-stage").props.onLayout());
    expect(host("task-card-menu-popover").props.style.top).toBe(158);
    expect(tree.root.findByType(CascadeMenu).props.maxHeight).toBe(284);
    expect(host("menu-panel").props.style.flat().find((style: { maxHeight?: number }) => style?.maxHeight === 284)).toBeDefined();
  });
  it.each([["android", 560, 720], ["ios", 1376, 1032]] as const)("keeps the %s tablet menu still when the overlay's first layout has the wrong height", async (platform, first, real) => {
    // The overlay first lays out at the screen size the platform guesses (Android: less the
    // system bars; iOS: the device orientation's), then at its real size a layout later.
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    vi.spyOn(Dimensions, "get").mockReturnValue({ width: 1376, height: real, scale: 2, fontScale: 1 });
    const bounds = { current: { measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => callback(280, 60, 1096, real - 60) } } as unknown as React.RefObject<import("react-native").View>;
    let stage: { width: number; height: number } = { width: real === 720 ? 1376 : 1032, height: first };
    await act(async () => {
      tree = TestRenderer.create(<MenuBoundsContext.Provider value={bounds}><CardContextMenu point={{ x: 900, y: real - 470 }} card={card} strings={cardStrings("en")} actions={{ children: 2, stop: vi.fn(), filters: { state: { agent: false, workspace: false, project: false }, select: vi.fn() } }} theme={theme} onClose={onClose} /></MenuBoundsContext.Provider>, {
        createNodeMock: (element) => (element.props as { testID?: string }).testID === "task-card-menu-stage" ? { measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => callback(0, 0, stage.width, stage.height) } : null,
      });
    });
    const host = (id: string) => tree.root.find((node) => typeof node.type === "string" && node.props.testID === id);
    await act(async () => host("task-card-menu-stage").props.onLayout());
    const shown = { ...host("task-card-menu-popover").props.style };
    expect(shown.opacity).toBe(1);
    // Below the touch, as the board has room for it.
    expect(shown.top).toBe(real - 470 + 6);
    stage = { width: 1376, height: real };
    await act(async () => host("task-card-menu-stage").props.onLayout());
    await act(async () => tree.root.findByType("Modal" as never).props.onShow());
    expect(host("task-card-menu-popover").props.style).toEqual(shown);
  });
  it.each([
    ["ios", 540, 720, 24, 60],
    ["ios", 540, 720, 270, 300],
    ["ios", 744, 1133, 24, 1020],
    ["ios", 744, 1133, 620, 60],
    ["ios", 744, 1133, 620, 1020],
    ["ios", 1133, 744, 1000, 620],
    ["android", 540, 720, 420, 620],
  ] as const)("anchors the %s tablet menu inside a %i x %i overlay", async (platform, width, height, x, y) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    vi.spyOn(Dimensions, "get").mockReturnValue({ width, height, scale: 2, fontScale: 1 });
    const stop = vi.fn();
    const select = vi.fn();
    await act(async () => {
      tree = TestRenderer.create(<CardContextMenu point={{ x: x + 20, y: y + 40 }} card={card} strings={cardStrings("en")} actions={{ children: 2, stop, filters: { state: { agent: false, workspace: false, project: false }, select } }} theme={theme} onClose={onClose} />, {
        createNodeMock: (element) => (element.props as { testID?: string }).testID === "task-card-menu-stage"
          ? { measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => callback(20, 40, width, height) }
          : null,
      });
    });
    const host = (id: string) => tree.root.find((node) => typeof node.type === "string" && node.props.testID === id);
    expect(tree.root.findAllByType("HostModal" as never)).toHaveLength(0);
    expect(tree.root.findByType("Modal" as never).props.transparent).toBe(true);
    await act(async () => host("task-card-menu-stage").props.onLayout());
    const frame = host("task-card-menu-popover").props.style;
    expect(frame.opacity).toBe(1);
    expect(frame.width).toBe(240);
    expect(frame.left).toBe(Math.max(8, Math.min(x + 6 + 240 <= width - 8 ? x + 6 : x - 240 - 6, width - 240 - 8)));
    expect(frame.top).toBeGreaterThanOrEqual(8);
    expect(frame.top + 420).toBeLessThanOrEqual(height - 8);
    expect(frame.top).toBe(Math.max(8, Math.min(y + 6 + 420 <= height - 8 ? y + 6 : y - 420 - 6, height - 420 - 8)));
    const menu = tree.root.findByType(CascadeMenu);
    expect(menu.props.sections.flatMap((section: { items: { minHeight: number; submenu?: unknown }[] }) => section.items).every((item: { minHeight: number; submenu?: unknown }) => item.minHeight === 44 && !item.submenu)).toBe(true);
    const row = (label: string) => tree.root.find((node) => typeof node.type === "string" && node.props.accessibilityLabel === label);
    await act(async () => row(cardStrings("en").stopWithChildren).props.onPress());
    expect(stop).toHaveBeenCalledExactlyOnceWith(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => row(cardStrings("en").filterAgent).props.onPress());
    expect(select).toHaveBeenCalledExactlyOnceWith("agent");
    await act(async () => host("task-card-menu-backdrop").props.onPress());
    expect(onClose).toHaveBeenCalledTimes(3);
    await act(async () => tree.root.findByType("Modal" as never).props.onRequestClose());
    expect(onClose).toHaveBeenCalledTimes(4);
  });

  it.each(["touch", "pointer", "tablet"])("starts automatic title generation from the %s menu and closes it", async (kind) => {
    const autoTitle = vi.fn();
    (globalThis as { __rnMockOS?: string }).__rnMockOS = kind === "pointer" ? "web" : "ios";
    await act(async () => {
      tree = TestRenderer.create(<CardContextMenu point={kind === "touch" ? null : { x: 20, y: 30 }} card={card} strings={cardStrings("zh")} actions={{ children: 0, autoTitle }} theme={theme} onClose={onClose} />);
    });
    if (kind === "touch") {
      await act(async () => tree.root.find((node) => typeof node.type === "string" && node.props.accessibilityLabel === "自动更新标题").props.onPress());
    } else {
      const menu = tree.root.findByType(CascadeMenu);
      const items = menu.props.sections.flatMap((section: { items: Array<{ key: string }> }) => section.items);
      const index = items.findIndex((item: { key: string }) => item.key === "auto-title");
      await act(async () => tree.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "menuitem")[index]!.props.onPress());
    }
    expect(autoTitle).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("disables the automatic action while a title request is pending", async () => {
    await act(async () => {
      tree = TestRenderer.create(<CardContextMenu point={null} card={card} strings={cardStrings("zh")} actions={{ children: 0, autoTitle: vi.fn(), autoTitlePending: true }} theme={theme} onClose={onClose} />);
    });
    expect(tree.root.find((node) => typeof node.type === "string" && node.props.accessibilityLabel === "正在更新标题…").props.disabled).toBe(true);
  });

  it.each(["ios", "android", "web"])("offers automatic titles and editor previews on archived cards (%s)", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    const autoTitle = vi.fn();
    await act(async () => {
      tree = TestRenderer.create(<CardContextMenu point={platform === "web" ? { x: 20, y: 30 } : null} card={{ ...card, lane: "archived" }} strings={cardStrings("zh")} actions={{ children: 0, autoTitle }} theme={theme} onClose={onClose} />);
    });
    if (platform === "web") {
      const items = tree.root.findByType(CascadeMenu).props.sections.flatMap((section: { items: Array<{ key: string; disabled?: boolean }> }) => section.items);
      const index = items.findIndex((item: { key: string }) => item.key === "auto-title");
      expect(index).toBeGreaterThanOrEqual(0);
      expect(items[index].disabled).toBeFalsy();
      await act(async () => tree.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "menuitem")[index]!.props.onPress());
    } else {
      const automatic = tree.root.find((node) => typeof node.type === "string" && node.props.accessibilityLabel === "自动更新标题");
      expect(automatic.props.disabled).toBeFalsy();
      await act(async () => automatic.props.onPress());
    }
    expect(autoTitle).toHaveBeenCalledTimes(1);
    onClose.mockClear();
    if (platform === "web") {
      const items = tree.root.findByType(CascadeMenu).props.sections.flatMap((section: { items: Array<{ key: string }> }) => section.items);
      const index = items.findIndex((item: { key: string }) => item.key === "rename");
      await act(async () => tree.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "menuitem")[index]!.props.onPress());
    } else {
      await act(async () => tree.root.find((node) => typeof node.type === "string" && node.props.accessibilityLabel === "修改标题").props.onPress());
    }
    await act(async () => tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-rename-auto-title").props.onPress());
    await reveal("Generated title");
    expect(rpc.generate).toHaveBeenCalledWith({ agentId: card.id, action: "start", mode: "preview", language: expect.stringMatching(/^(en|zh)$/) });
    expect(rpc.rename).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
  it.each(["touch", "pointer", "tablet"])("replaces the %s menu with an editor without closing its owner", async (kind) => {
    const autoTitle = vi.fn();
    (globalThis as { __rnMockOS?: string }).__rnMockOS = kind === "pointer" ? "web" : "ios";
    await act(async () => {
      tree = TestRenderer.create(<CardContextMenu point={kind === "touch" ? null : { x: 20, y: 30 }} card={card} strings={cardStrings("zh")} actions={{ children: 0, autoTitle }} theme={theme} onClose={onClose} />);
    });
    if (kind === "touch") {
      await act(async () => tree.root.find((node) => typeof node.type === "string" && node.props.accessibilityLabel === "修改标题").props.onPress());
    } else {
      const menu = tree.root.findByType(CascadeMenu);
      const items = menu.props.sections.flatMap((section: { items: Array<{ key: string }> }) => section.items);
      const index = items.findIndex((item: { key: string }) => item.key === "rename");
      const rows = tree.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "menuitem");
      await act(async () => rows[index]!.props.onPress());
    }
    expect(tree.root.findByType(TaskRenameDialog).props.agentId).toBe(card.id);
    expect(input().props.value).toBe(card.title);
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-rename-auto-title").props.onPress());
    expect(autoTitle).not.toHaveBeenCalled();
    expect(rpc.generate).toHaveBeenCalledWith({ agentId: card.id, action: "start", mode: "preview", language: expect.stringMatching(/^(en|zh)$/) });
    await reveal("Generated title");
    expect(input().props.value).toBe("Generated title");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps an editor opened before the workspace went away guarded, while a new menu hides the row", async () => {
    const element = (subject: typeof card, key = "menu") => <CardContextMenu key={key} point={null} card={subject} strings={cardStrings("en")} actions={{ children: 0, autoTitle: vi.fn() }} theme={theme} onClose={onClose} />;
    await act(async () => { tree = TestRenderer.create(element(card)); });
    await act(async () => tree.root.find((node) => typeof node.type === "string" && node.props.accessibilityLabel === "Edit title").props.onPress());
    await act(async () => input().props.onChangeText("New title"));
    expect(save().props.disabled).toBe(false);
    const gone = { ...card, availability: unavailableTask({ code: "workspace_unavailable", detail: "/removed/worktree" }) };
    await act(async () => tree.update(element(gone)));
    expect(tree.root.findByType(TaskRenameDialog).props.blockedReason).toBe("Workspace unavailable\n/removed/worktree");
    expect(save().props.disabled).toBe(true);
    await act(async () => save().props.onPress());
    expect(rpc.rename).not.toHaveBeenCalled();
    await act(async () => tree.update(element(gone, "fresh")));
    expect(tree.root.findAll((node) => node.props.accessibilityLabel === "Edit title" || node.props.accessibilityLabel === "Automatically update title")).toHaveLength(0);
  });

  it("does not offer editing for a provider's read-only subagent", async () => {
    await act(async () => {
      tree = TestRenderer.create(<CardContextMenu point={null} card={{ ...card, subagent: { type: null, subtitle: null } }} strings={cardStrings("en")} actions={{ children: 0 }} theme={theme} onClose={onClose} />);
    });
    expect(tree.root.findAll((node) => node.props.accessibilityLabel === "Edit title")).toHaveLength(0);
  });
});
