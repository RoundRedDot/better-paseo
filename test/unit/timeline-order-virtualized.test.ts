/**
 * The native timeline is virtualized: the item below a row unmounts once it
 * scrolls about two screens away. Judged by the mounted items alone, the row
 * at the edge of the window then had nothing below it, so it flipped its
 * bottom gap, redrew and changed height every time the list mounted or
 * unmounted its neighbour, and the list re-laid out every row after it.
 */
import { describe, expect, it } from "vitest";
import { hasEntryAfter, nextEntryIsRow, registerTimelineEntry } from "../../client/timeline-order";

// Module state: every test uses its own agent.
let agents = 0;
const nextAgent = () => `virtualized-${++agents}`;
const T = 1_800_000_000_000;

describe("something below a row the list scrolled away from", () => {
  it("stays below after the complete item under the row unmounts", () => {
    const agent = nextAgent();
    const forgetThought = registerTimelineEntry(agent, T, "thought", "thought-1");
    const forgetTool = registerTimelineEntry(agent, T + 1000, "tool", "call-1", undefined, "call-1");
    expect(hasEntryAfter(agent, T, "thought", "thought-1")).toBe(true);
    forgetTool();
    expect(hasEntryAfter(agent, T, "thought", "thought-1")).toBe(true);
    forgetThought();
  });

  it("is nothing below the newest item", () => {
    const agent = nextAgent();
    const forget = registerTimelineEntry(agent, T, "thought", "thought-1");
    expect(hasEntryAfter(agent, T, "thought", "thought-1")).toBe(false);
    forget();
  });

  it("does not count an item that unmounted while it was still streaming", () => {
    const agent = nextAgent();
    const forgetThought = registerTimelineEntry(agent, T, "thought", "thought-1");
    const forgetStreaming = registerTimelineEntry(agent, T + 1000, "tool");
    forgetStreaming();
    expect(hasEntryAfter(agent, T, "thought", "thought-1")).toBe(false);
    forgetThought();
  });

  it("does not count a later copy of the row's own call", () => {
    const agent = nextAgent();
    const forgetRow = registerTimelineEntry(agent, T, "tool", "call-1", undefined, "call-1");
    const forgetCopy = registerTimelineEntry(agent, T + 1000, "tool", "call-1", undefined, "call-1");
    forgetCopy();
    expect(hasEntryAfter(agent, T, "tool", "call-1", "call-1")).toBe(false);
    forgetRow();
  });

  it("learns afresh once the chat leaves the screen", () => {
    const agent = nextAgent();
    const forgetThought = registerTimelineEntry(agent, T, "thought", "thought-1");
    const forgetTool = registerTimelineEntry(agent, T + 1000, "tool", "call-1", undefined, "call-1");
    forgetTool();
    forgetThought();
    const again = registerTimelineEntry(agent, T, "thought", "thought-1");
    expect(hasEntryAfter(agent, T, "thought", "thought-1")).toBe(false);
    again();
  });
});

describe("the row after a reply the list scrolled away from", () => {
  it("stays a row after the complete tool under the reply unmounts", () => {
    const agent = nextAgent();
    const forgetReply = registerTimelineEntry(agent, T, "reply", "reply:a");
    const forgetTool = registerTimelineEntry(agent, T + 1000, "tool", "call-1", undefined, "call-1");
    expect(nextEntryIsRow(agent, T, "reply")).toBe(true);
    forgetTool();
    expect(nextEntryIsRow(agent, T, "reply")).toBe(true);
    forgetReply();
  });

  it("is not a row when the complete item after the reply was a prompt", () => {
    const agent = nextAgent();
    const forgetReply = registerTimelineEntry(agent, T, "reply", "reply:a");
    const forgetPrompt = registerTimelineEntry(agent, T + 1000, "prompt", "prompt:b");
    const forgetTool = registerTimelineEntry(agent, T + 2000, "tool", "call-1", undefined, "call-1");
    forgetTool();
    forgetPrompt();
    expect(nextEntryIsRow(agent, T, "reply")).toBe(false);
    forgetReply();
  });

  it("prefers a mounted item that comes before the remembered one", () => {
    const agent = nextAgent();
    const forgetReply = registerTimelineEntry(agent, T, "reply", "reply:a");
    const forgetTool = registerTimelineEntry(agent, T + 2000, "tool", "call-1", undefined, "call-1");
    forgetTool();
    const forgetPrompt = registerTimelineEntry(agent, T + 1000, "prompt");
    expect(nextEntryIsRow(agent, T, "reply")).toBe(false);
    forgetPrompt();
    forgetReply();
  });

  it("does not remember a row that unmounted while it was still streaming", () => {
    const agent = nextAgent();
    const forgetReply = registerTimelineEntry(agent, T, "reply", "reply:a");
    const forgetStreaming = registerTimelineEntry(agent, T + 1000, "tool");
    forgetStreaming();
    expect(nextEntryIsRow(agent, T, "reply")).toBe(false);
    forgetReply();
  });
});

