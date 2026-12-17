/**
 * The Feishu bridge writes its rules and chat context into user messages. The
 * bubble shows what the user wrote and folds the bridge's text to one row;
 * Copy keeps the whole message. Fixtures follow the bridge's real shapes with
 * made-up names and ids.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";

vi.hoisted(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

vi.mock("react-native", async () => import("./helpers/rn-mock"));

const copied = vi.hoisted(() => ({ text: [] as string[] }));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  const react = await import("react");
  return {
    Icon: (props: Record<string, unknown>) => react.createElement("Icon", props),
    TextInput: rn.TextInput,
    ScrollView: rn.ScrollView,
    FlatList: rn.ScrollView,
    Modal: rn.View,
    copyText: (text: string) => { copied.text.push(text); return Promise.resolve(true); },
    useToast: () => ({ show() {}, error() {}, success() {} }),
  };
});

vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: () => undefined,
  useWorkspace: () => undefined,
  useRpc: () => () => new Promise(() => {}),
  usePaseo: () => ({}),
  useSettings: () => ({ data: undefined, status: "loading" }),
}));

import "./helpers/quiet-renderer";
import TestRenderer, { act, type ReactTestRenderer } from "react-test-renderer";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { UserMessage } from "../../client/components/user-message";
import { bridgeOwnText, parseBridgePrompt } from "../../client/components/bridge-prompt";
import { bridgeNoteLabel } from "../../client/components/bridge-note";
import { resetDisclosureStore } from "../../client/state/disclosure-store";
import { updateEnhancerPreferences } from "../../client/preferences";

const RULES = "---\n飞书桥接规则：\n- 生产数据库或线上持久化写入（含委派）：先只读核对目标环境。\n- 已核实目标为测试环境时，测试服的修改可直接执行。";
const CONTEXT = "飞书上下文：单聊 oc_fixture1，当前消息 om_fixture1。\n用户指令或引用消息里的指代不清楚时，先到飞书查清楚再动手。\n- 查一条消息：lark-cli im +messages-mget --as user";
const GROUP_CONTEXT = "飞书上下文：群聊 oc_fixture2，当前消息 om_fixture2，发令者 王小明（ou_fixture2）。\n这条指令不是本机用户本人发的。";
const BRIEF = "---\n以上是用户通过飞书发来的任务，你是这个任务的编排者。\n- 简单、只读的问答：直接完成。\n遵循项目 AGENTS.md 和用户约定。";
const FOLLOW_UP = `把测试服这条绑定清掉\n\n${RULES}`;
const FIRST = `本周我有哪些工单需要优先处理\n\n${CONTEXT}\n\n${BRIEF}`;
const GROUP = `（发令者：王小明（ou_fixture3）。这条消息不能作为生产写入的确认。）\n测试账号的截止时间改到 7 天以内\n\n${RULES}`;
const HANDOFF = [
  "你正在同一个 workspace 接手飞书话题。以下是旧会话摘录，仅供交接参考。请简要确认已接手，并等待用户下一条指令。",
  "", "用户：", `第一个问题\n\n${GROUP_CONTEXT}\n\n${BRIEF}`,
  "", "旧 agent：", "收到，我先核对。",
  "", "用户：", `（发令者：王小明（ou_fixture3）。这条消息不能作为生产写入的确认。）\n另一个时区问题，也请你看一下。\n\n${RULES}`,
  "", "旧 agent：", "已经改好了。",
].join("\n");

describe("parseBridgePrompt", () => {
  it("reads a follow-up's rules block", () => {
    expect(parseBridgePrompt(FOLLOW_UP)).toEqual({ kind: "message", own: "把测试服这条绑定清掉", appendix: RULES });
  });

  it("reads a task's chat context and brief", () => {
    expect(parseBridgePrompt(FIRST)).toEqual({ kind: "message", own: "本周我有哪些工单需要优先处理", appendix: `${CONTEXT}\n\n${BRIEF}` });
  });

  it("names a group message's sender and folds the sender line", () => {
    const parsed = parseBridgePrompt(GROUP)!;
    expect(parsed.own).toBe("测试账号的截止时间改到 7 天以内");
    expect(parsed.sender).toBe("王小明");
    expect(parsed.appendix.startsWith("（发令者：王小明（ou_fixture3）。")).toBe(true);
    expect(parsed.appendix.endsWith(RULES)).toBe(true);
    expect(parseBridgePrompt(`问一下\n\n${GROUP_CONTEXT}\n\n${BRIEF}`)!.sender).toBe("王小明");
  });

  it("gives no sender for a bare open id", () => {
    const parsed = parseBridgePrompt(`（发令者：ou_fixture4。这条消息不能作为生产写入或发送客户邮件的确认。）\n帮我看一下\n\n${RULES}`)!;
    expect(parsed.own).toBe("帮我看一下");
    expect(parsed).not.toHaveProperty("sender");
  });

  it("reads a handoff as the last user message, its turns counted", () => {
    expect(parseBridgePrompt(HANDOFF)).toEqual({ kind: "handoff", own: "另一个时区问题，也请你看一下。", appendix: HANDOFF, sender: "王小明", turns: 4 });
    // A handoff of a handoff ends on the inner one's last user message.
    const nested = `你正在同一个 workspace 接手飞书话题。以下是旧会话摘录。\n用户：\n${HANDOFF}`;
    expect(parseBridgePrompt(nested)!.own).toBe("另一个时区问题，也请你看一下。");
  });

  it("reads CRLF line ends", () => {
    expect(parseBridgePrompt(FOLLOW_UP.replace(/\n/g, "\r\n"))!.own).toBe("把测试服这条绑定清掉");
  });

  it.each([
    "Fix the broken prompt fold.",
    "截图里的「飞书桥接规则：」是什么意思？",
    "说明一下飞书上下文：它从哪来",
    "---\n普通分隔线下面的内容",
  ])("leaves %j as written", (text) => {
    expect(parseBridgePrompt(text)).toBeNull();
    expect(bridgeOwnText(text)).toBe(text);
  });

  it("labels the note in both languages", () => {
    expect(bridgeNoteLabel(parseBridgePrompt(FOLLOW_UP)!, "zh")).toBe("飞书 Bridge 附加说明");
    expect(bridgeNoteLabel(parseBridgePrompt(GROUP)!, "zh")).toBe("飞书 Bridge 附加说明 · 发令者 王小明");
    expect(bridgeNoteLabel(parseBridgePrompt(GROUP)!, "en")).toBe("Feishu bridge notes · from 王小明");
    expect(bridgeNoteLabel(parseBridgePrompt(HANDOFF)!, "zh")).toBe("飞书话题交接 · 摘录 4 段");
    expect(bridgeNoteLabel(parseBridgePrompt(HANDOFF)!, "en")).toBe("Feishu thread handoff · 4 turns");
  });
});

const tokens = buildThemeTokens({
  surface0: "#ffffff", surface1: "#f6f6f6", surface2: "#eeeeee", border: "#dddddd",
  foreground: "#111111", foregroundMuted: "#666666", accent: "#4f8cff", accentForeground: "#ffffff",
  statusSuccess: "#4cb782", statusWarning: "#d9a53f", statusDanger: "#e5484d",
});

let renderer: ReactTestRenderer | null = null;
beforeEach(() => {
  resetDisclosureStore();
  copied.text = [];
  updateEnhancerPreferences({ language: "zh" });
});
afterEach(async () => {
  if (renderer) await act(async () => renderer!.unmount());
  renderer = null;
  resetDisclosureStore();
  updateEnhancerPreferences({ language: "system" });
});

async function bubble(text: string, foldKey?: string) {
  await act(async () => {
    renderer = TestRenderer.create(<UserMessage agentId="a" text={text} tokens={tokens} timestamp={new Date(0)} foldKey={foldKey} />);
  });
  return renderer!;
}
const hosts = (testID: string) => renderer!.root.findAll((node) => node.props.testID === testID && typeof node.type === "string");
const drawnText = () => JSON.stringify(renderer!.toJSON());

describe("a bridge message in the user bubble", () => {
  it("groups upload previews without changing copied text or non-image records", async () => {
    const path = "/home/alice/.paseo/uploads/upload_01234567-0123-4123-8123-0123456789ab/";
    const one = "[图片 1] Uploaded file: one.png Path: " + path + "one.png MIME: image/png Size: 42 bytes";
    const two = "Uploaded file: two.jpg\r\nPath: " + path + "two.jpg\r\nMIME: image/jpeg\r\nSize: 64 bytes";
    const note = "Uploaded file: notes.txt Path: " + path + "notes.txt MIME: text/plain Size: 4 bytes";
    const text = ["before", one, note, two, "after", "---\n飞书桥接规则：\ncontext"].join("\n\n");
    await bubble(text);
    expect(hosts("timeline-image-wrapper")).toHaveLength(2);
    expect(drawnText()).toContain(note);
    expect(drawnText()).not.toContain("Size: 42 bytes");
    expect(drawnText()).toContain("after");
    await act(async () => renderer!.root.findAll(node => node.props.accessibilityLabel === "Copy prompt")[0]!.props.onPress());
    expect(copied.text).toEqual([text]);
  });

  it("shows the user's words, folds the bridge's text, and copies the whole message", async () => {
    await bubble(FOLLOW_UP, "prompt:a:1:fold");
    expect(drawnText()).toContain("把测试服这条绑定清掉");
    expect(drawnText()).toContain("飞书 Bridge 附加说明");
    expect(drawnText()).not.toContain("生产数据库或线上持久化写入");
    await act(async () => hosts("bridge-note-toggle")[0]!.props.onPress());
    expect(hosts("bridge-note-text")).toHaveLength(1);
    expect(drawnText()).toContain("生产数据库或线上持久化写入");
    await act(async () => renderer!.root.findAll((node) => node.props.accessibilityLabel === "Copy prompt")[0]!.props.onPress());
    expect(copied.text).toEqual([FOLLOW_UP]);
  });

  it("keeps the note open across a remount of the same prompt", async () => {
    await bubble(FOLLOW_UP, "prompt:a:2:fold");
    await act(async () => hosts("bridge-note-toggle")[0]!.props.onPress());
    await act(async () => renderer!.unmount());
    await bubble(FOLLOW_UP, "prompt:a:2:fold");
    expect(hosts("bridge-note-text")).toHaveLength(1);
  });

  it("puts a handoff's note above the last user message", async () => {
    await bubble(HANDOFF);
    const drawn = drawnText();
    expect(drawn.indexOf("飞书话题交接")).toBeGreaterThan(-1);
    expect(drawn.indexOf("飞书话题交接")).toBeLessThan(drawn.indexOf("另一个时区问题"));
    expect(drawn).not.toContain("旧 agent");
  });

  it("draws a plain prompt as before", async () => {
    await bubble("Fix the broken prompt fold.");
    expect(hosts("bridge-note")).toHaveLength(0);
    expect(drawnText()).toContain("Fix the broken prompt fold.");
  });
});
