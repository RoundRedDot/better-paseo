import { describe, expect, it } from "vitest";
import type { ToolCallTimelineItem } from "@getpaseo/protocol/agent-types";
import { transformToolCallAt } from "../../client/tools/transform";
import { isPassThroughTool, parsePassThroughTools } from "../../client/tools/pass-through";
import { DEFAULT_PREFERENCES, parsePreferences, type EnhancerPreferences } from "../../client/preferences";

function call(name: string): ToolCallTimelineItem {
  return {
    type: "tool_call",
    name,
    callId: name,
    status: "completed",
    error: null,
    detail: { type: "unknown", input: { path: "/tmp/clip.mp4" }, output: null },
  } as ToolCallTimelineItem;
}

const transform = (name: string, preferences: EnhancerPreferences) =>
  transformToolCallAt({ item: call(name), phase: "complete" }, preferences);

describe("tools left to other plugins", () => {
  it("splits the setting on commas and new lines and drops blanks", () => {
    expect(parsePassThroughTools("")).toEqual([]);
    expect(parsePassThroughTools(" a , b\nc,,\n ")).toEqual(["a", "b", "c"]);
  });

  it("matches a full tool name, or every tool of a named MCP server", () => {
    const entries = ["mcp__paseo_video__show_video", "cards"];
    expect(isPassThroughTool("mcp__paseo_video__show_video", entries)).toBe(true);
    expect(isPassThroughTool("mcp__cards__render", entries)).toBe(true);
    expect(isPassThroughTool("cards.render", entries)).toBe(true);
    expect(isPassThroughTool("mcp__paseo_video__gif", entries)).toBe(false);
    // A server name is not a prefix match on another server's name.
    expect(isPassThroughTool("mcp__cardsmith__render", entries)).toBe(false);
    expect(isPassThroughTool("Bash", entries)).toBe(false);
  });

  it("leaves a listed tool untransformed, so the next plugin's transformer runs", () => {
    const preferences = { ...DEFAULT_PREFERENCES, passThroughTools: "paseo_video" };
    expect(transform("mcp__paseo_video__show_video", preferences)).toBeUndefined();
    // Any result, a row or the level's empty list, claims the call.
    expect(transform("mcp__other__tool", preferences)).toBeDefined();
  });

  it("lets a listed tool through even where the timeline level would hide it", () => {
    const simple = { ...DEFAULT_PREFERENCES, timelineLevel: "simple" as const };
    expect(transform("mcp__paseo_video__show_video", simple)?.items).toEqual([]);
    expect(transform("mcp__paseo_video__show_video", { ...simple, passThroughTools: "paseo_video" })).toBeUndefined();
  });

  it("claims every tool by default", () => {
    expect(DEFAULT_PREFERENCES.passThroughTools).toBe("");
    expect(parsePreferences({}).passThroughTools).toBe("");
    expect(parsePreferences({ passThroughTools: 3 }).passThroughTools).toBe("");
    expect(parsePreferences({ passThroughTools: "  paseo_video  " }).passThroughTools).toBe("paseo_video");
    expect(transform("mcp__paseo_video__show_video", DEFAULT_PREFERENCES)).toBeDefined();
    expect(transform("mcp__paseo_video__show_video", { ...DEFAULT_PREFERENCES, timelineLevel: "detailed" })?.items).toHaveLength(1);
  });
});
