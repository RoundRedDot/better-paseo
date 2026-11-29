import { describe, expect, it, vi } from "vitest";
import type { PaseoApi } from "@getpaseo/client";
import type { TaskCard } from "../../client/tasks/model";
import {
  canReplyToCard,
  createReplyDialogStore,
  planTaskSend,
  sendBlockingIssue,
  sendTaskMessage,
} from "../../client/tasks/actions/send-message";

function card(overrides: Partial<TaskCard> = {}): TaskCard {
  return {
    id: "agent-1",
    title: "Test task",
    lane: "done",
    status: "done",
    provider: "claude",
    providerLabel: "Claude",
    providerMark: "claude",
    model: null,
    modelLabel: null,
    thinkingLabel: null,
    modeLabel: null,
    location: {
      projectId: null,
      projectKey: null,
      projectName: null,
      projectIcon: null,
      workspaceId: null,
      workspaceName: null,
      workspaceTitle: null,
      workspaceKind: null,
      branch: null,
      git: null,
      folder: null,
      folderName: null,
      cwd: "/tmp/repo",
      pullRequest: null,
    },
    labels: [],
    timing: {
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      turnStartedAt: null,
      attentionAt: null,
      lastUserMessageAt: null,
      lastTurnMs: null,
      lastTurnEndedAt: null,
    },
    context: null,
    usage: null,
    error: null,
    permission: null,
    parent: null,
    children: [],
    openTab: false,
    stoppable: false,
    ...overrides,
  };
}

describe("tasks direct send plan", () => {
  it("disables direct reply for archived tasks and provider subagents", () => {
    const archived = card({ lane: "archived", status: "archived", archived: "agent" });
    const subagent = card({ subagent: { subtitle: "Explore" } });
    expect(canReplyToCard(archived)).toBe(false);
    expect(canReplyToCard(subagent)).toBe(false);
    expect(planTaskSend(archived)).toEqual({ kind: "unavailable", reason: "archived" });
    expect(planTaskSend(subagent)).toEqual({ kind: "unavailable", reason: "subagent" });
  });

  it("sends directly to idle, closed, and failed tasks with contextual notes", () => {
    expect(planTaskSend(card({ lane: "done", status: "done" }))).toEqual({
      kind: "send",
      note: null,
      options: undefined,
    });
    expect(planTaskSend(card({ lane: "done", status: "done", closed: true }))).toEqual({
      kind: "send",
      note: "closed",
      options: undefined,
    });
    expect(planTaskSend(card({ lane: "review", status: "failed" }))).toEqual({
      kind: "send",
      note: "failed",
      options: undefined,
    });
  });

  it("steers into running turns for steerable providers", () => {
    for (const provider of ["claude", "codex", "pi", "opencode", "omp"]) {
      expect(planTaskSend(card({ lane: "running", status: "running", provider }))).toEqual({
        kind: "steer",
        note: "steer",
        options: { activeTurnBehavior: "steer" },
      });
    }
  });

  it("does not treat waitingOnSubtasks as an active own turn", () => {
    expect(
      planTaskSend(card({ lane: "running", status: "running", provider: "gemini", waitingOnSubtasks: true })),
    ).toEqual({
      kind: "send",
      note: null,
      options: undefined,
    });
  });

  it("requires confirmation before interrupting non-steerable providers", () => {
    expect(planTaskSend(card({ lane: "running", status: "running", provider: "gemini" }))).toEqual({
      kind: "confirm",
      reason: "interrupt",
      options: undefined,
    });
  });

  it("requires confirmation when a permission or question is pending", () => {
    const waitingSteerable = card({
      lane: "needs_input",
      status: "needs_input",
      provider: "claude",
      permission: { requestId: "req-1", kind: "tool", title: "Run command", summary: "rm -rf tmp", actions: [], remaining: 0 },
    });
    expect(planTaskSend(waitingSteerable)).toEqual({
      kind: "confirm",
      reason: "pendingPermissionSteer",
      options: { activeTurnBehavior: "steer" },
    });

    const waitingNonSteerable = card({
      lane: "needs_input",
      status: "needs_input",
      provider: "gemini",
      permission: { requestId: "req-2", kind: "tool", title: "Run command", summary: null, actions: [], remaining: 0 },
    });
    expect(planTaskSend(waitingNonSteerable)).toEqual({
      kind: "confirm",
      reason: "pendingPermissionInterrupt",
      options: undefined,
    });
  });

  it("only blocks upfront on host_unavailable or agent_missing", () => {
    expect(sendBlockingIssue(card({ availability: { issue: { code: "checking", detail: null }, blocked: {} } }))).toBeNull();
    expect(sendBlockingIssue(card({ availability: { issue: { code: "directory_missing", detail: null }, blocked: {} } }))).toBeNull();
    expect(sendBlockingIssue(card({ availability: { issue: { code: "host_unavailable", detail: "offline" }, blocked: {} } }))).toEqual({
      code: "host_unavailable",
      detail: "offline",
    });
    expect(sendBlockingIssue(card({ availability: { issue: { code: "agent_missing", detail: null }, blocked: {} } }))).toEqual({
      code: "agent_missing",
      detail: null,
    });
  });
});

describe("sendTaskMessage and replyDialogStore", () => {
  it("trims text and forwards activeTurnBehavior and messageId to paseo.agents.ref(id).send", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const paseo = { agents: { ref: vi.fn(() => ({ send })) } } as unknown as PaseoApi;

    await sendTaskMessage(paseo, "agent-42", "  follow up  ", { activeTurnBehavior: "steer", messageId: "msg-1" });
    expect(paseo.agents.ref).toHaveBeenCalledWith("agent-42");
    expect(send).toHaveBeenCalledWith("follow up", { messageId: "msg-1", activeTurnBehavior: "steer" });

    send.mockClear();
    await sendTaskMessage(paseo, "agent-42", "   ");
    expect(send).not.toHaveBeenCalled();
  });

  it("persists drafts and blocks close/switch while pending", () => {
    const store = createReplyDialogStore();
    const listener = vi.fn();
    const unsub = store.subscribe(listener);

    store.open("agent-1");
    expect(store.get()).toEqual({ agentId: "agent-1" });

    store.setDraft("agent-1", "draft text");
    expect(store.draft("agent-1")).toBe("draft text");

    store.setPending("agent-1", true);
    store.close();
    expect(store.get()).toEqual({ agentId: "agent-1" });
    store.open("agent-2");
    expect(store.get()).toEqual({ agentId: "agent-1" });

    store.setPending("agent-1", false);
    store.close();
    expect(store.get()).toBeNull();
    expect(store.draft("agent-1")).toBe("draft text");

    store.clearDraft("agent-1");
    expect(store.draft("agent-1")).toBe("");
    expect(listener).toHaveBeenCalled();
    unsub();
  });
});
