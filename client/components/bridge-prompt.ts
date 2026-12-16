/**
 * The Feishu bridge writes rules and context for the agent into the user's
 * message: a follow-up ends with a `---` rules block, a task's first message
 * carries the chat context and the orchestrator brief, a group message opens
 * with a line naming who sent it, and a thread handoff is a message the bridge
 * wrote whole. Reading them apart lets the message show what the user wrote
 * and keep the bridge's text one press away. Only these fixed markers count;
 * anything else reads as written. Pure module: no React.
 *
 * Escaped: the bundle must stay ASCII for Hermes (`check:hermes`).
 */
export interface BridgePrompt {
  kind: "message" | "handoff";
  /**
   * What the user wrote, without the bridge's text. For a handoff, the last
   * user message in its excerpt, read the same way.
   */
  own: string;
  /** The bridge's text as sent: for a handoff, the whole message. */
  appendix: string;
  /** Who sent the message, when the bridge names them (a group chat). */
  sender?: string;
  /** Handoff only: the user and agent turns in the excerpt. */
  turns?: number;
}

// "\n---\n飞书桥接规则：", "飞书上下文：" at a line start, "\n---\n以上是用户通过飞书发来的任务".
const APPENDIX = /(?:^|\n)(?:---\n\u98de\u4e66\u6865\u63a5\u89c4\u5219\uff1a|\u98de\u4e66\u4e0a\u4e0b\u6587\uff1a|---\n\u4ee5\u4e0a\u662f\u7528\u6237\u901a\u8fc7\u98de\u4e66\u53d1\u6765\u7684\u4efb\u52a1)/;
// "（发令者：钟世杰（ou_…）。这条消息不能作为生产写入的确认。）" on the first line.
const SENDER_LINE = /^\uff08\u53d1\u4ee4\u8005\uff1a([^\uff08\uff09\n]+?)(?:\uff08[^\uff09\n]*\uff09)?\u3002[^\n]*\uff09[ \t]*(?:\n|$)/;
// "飞书上下文：群聊 oc_…，当前消息 om_…，发令者 钟世杰（ou_…）。"
const CONTEXT_SENDER = /\u98de\u4e66\u4e0a\u4e0b\u6587\uff1a[^\n]*?\u53d1\u4ee4\u8005 ([^\uff08\uff0c\u3002\n]+)/;
// "你正在同一个 workspace 接手飞书话题。"
const HANDOFF = /^\u4f60\u6b63\u5728\u540c\u4e00\u4e2a workspace \u63a5\u624b\u98de\u4e66\u8bdd\u9898\u3002/;
// A turn of the handoff excerpt: "用户：" or "旧 agent：" alone on its line.
const TURN = /^(\u7528\u6237|\u65e7 agent)\uff1a[ \t]*$/;
const USER_TURN = "\u7528\u6237";

export function parseBridgePrompt(text: string): BridgePrompt | null {
  const source = text.includes("\r") ? text.replace(/\r\n|\r/g, "\n") : text;
  const trimmed = source.trim();
  if (HANDOFF.test(trimmed)) return handoff(trimmed);
  const senderLine = SENDER_LINE.exec(trimmed);
  const body = senderLine ? trimmed.slice(senderLine[0].length) : trimmed;
  const cut = APPENDIX.exec(body);
  if (!senderLine && !cut) return null;
  const own = (cut ? body.slice(0, cut.index) : body).trim();
  const appendix = [senderLine?.[0].trim(), cut ? body.slice(cut.index).trim() : ""].filter(Boolean).join("\n\n");
  const sender = senderName(senderLine?.[1]) ?? senderName(CONTEXT_SENDER.exec(body)?.[1]);
  return { kind: "message", own, appendix, ...(sender ? { sender } : null) };
}

/** A sender the bridge could not name is written as a bare open id: no label then. */
function senderName(value: string | undefined): string | undefined {
  const name = value?.trim();
  return name && !/^o[cmu]_[0-9A-Za-z]+$/.test(name) ? name : undefined;
}

function handoff(text: string): BridgePrompt {
  const turns: { user: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const turn = TURN.exec(line);
    if (turn) turns.push({ user: turn[1] === USER_TURN, lines: [] });
    else turns[turns.length - 1]?.lines.push(line);
  }
  const last = [...turns].reverse().find((turn) => turn.user);
  const said = last ? last.lines.join("\n").trim() : "";
  // A user turn carries its own bridge text, and may itself be an older handoff.
  const inner = said ? parseBridgePrompt(said) : null;
  return {
    kind: "handoff",
    own: inner ? inner.own : said,
    appendix: text,
    ...(inner?.sender ? { sender: inner.sender } : null),
    turns: turns.length,
  };
}

/** The text a translation reads: the user's own words when the bridge wrote the rest. */
export function bridgeOwnText(text: string): string {
  return parseBridgePrompt(text)?.own || text;
}
