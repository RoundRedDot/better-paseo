import { describe, expect, it } from "vitest";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import { isSplitTodoCopy } from "../../client/tools/host-dropped";

const todo = (...done: boolean[]): AgentTimelineItem => ({
  type: "todo",
  items: done.map((completed, index) => ({ text: `Task ${index + 1}`, completed })),
});
const reply: AgentTimelineItem = { type: "assistant_message", text: "ok" };
const nextPass = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("copies of a split todo update", () => {
  it("keeps the first item of an update and drops the copies after it in one pass", async () => {
    await nextPass();
    // Paseo's three items for "added A, B and C", then two for "completed A, started B".
    expect([todo(false, false, false), todo(false, false, false), todo(false, false, false), todo(true, false, false), todo(true, false, false)]
      .map(isSplitTodoCopy)).toEqual([false, true, true, false, true]);
  });

  it("keeps a todo after any other item", async () => {
    await nextPass();
    expect([todo(true), reply, todo(true)].map(isSplitTodoCopy)).toEqual([false, false, false]);
  });

  it("starts each pass afresh, so a projection again keeps the update", async () => {
    await nextPass();
    expect([todo(false), todo(false)].map(isSplitTodoCopy)).toEqual([false, true]);
    await Promise.resolve();
    expect([todo(false), todo(false)].map(isSplitTodoCopy)).toEqual([false, true]);
  });
});
