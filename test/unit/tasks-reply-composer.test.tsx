(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import TestRenderer, { act, type ReactTestInstance } from "react-test-renderer";
import type { PluginTheme } from "@getpaseo/plugin";
import type { TaskCard } from "../../client/tasks/model";
import "./helpers/quiet-renderer";

const { confirmDialogMock, toastShowMock, toastErrorMock } = vi.hoisted(() => ({
  confirmDialogMock: vi.fn(async () => true),
  toastShowMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("react-native", async () => {
  const rn = await import("./helpers/rn-mock");
  return {
    ...rn,
    Platform: { ...rn.Platform, OS: "web" },
  };
});

vi.mock("@getpaseo/plugin/client/ui", () => {
  const Modal = ({ children, open, onOpenChange }: { children: React.ReactNode; open?: boolean; onOpenChange?(open: boolean): void }) =>
    open ? React.createElement("Modal", { onOpenChange }, children) : null;
  Modal.Content = ({ children }: { children: React.ReactNode }) => React.createElement("ModalContent", null, children);
  return {
    Icon: ({ name }: { name: string }) => React.createElement("Icon", { name }),
    Modal,
    TextInput: (props: Record<string, unknown>) => React.createElement("TextInput", props),
    useToast: () => ({ show: toastShowMock, error: toastErrorMock }),
  };
});

vi.mock("../../client/components/confirm-dialog", () => ({
  confirmDialog: confirmDialogMock,
}));

import { createReplyDialogStore } from "../../client/tasks/actions/send-message";
import { TaskReplyComposer, TaskReplyDialog } from "../../client/tasks/cards/reply-composer";

const THEME = {
  isDark: false,
  colors: {
    surface0: "#ffffff",
    surface1: "#f5f5f5",
    surface2: "#eaeaea",
    foreground: "#111111",
    foregroundMuted: "#666666",
    border: "#dddddd",
    accent: "#2563eb",
    accentForeground: "#ffffff",
    statusInfo: "#2563eb",
    statusSuccess: "#16a34a",
    statusWarning: "#d97706",
    statusDanger: "#dc2626",
  },
} as unknown as PluginTheme;

function makeCard(overrides: Partial<TaskCard> = {}): TaskCard {
  return {
    id: "agent-1",
    title: "Refactor auth",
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

function findByTestId(root: ReactTestInstance, testID: string): ReactTestInstance {
  return root.find((node) => node.props?.testID === testID);
}

describe("TaskReplyComposer and TaskReplyDialog", () => {
  beforeEach(() => {
    confirmDialogMock.mockReset();
    confirmDialogMock.mockResolvedValue(true);
    toastShowMock.mockReset();
    toastErrorMock.mockReset();
  });

  it("sends on Enter, ignores Shift+Enter and IME composition, and routes notification via onNotify", async () => {
    const store = createReplyDialogStore();
    const send = vi.fn().mockResolvedValue(undefined);
    const onNotify = vi.fn();
    const card = makeCard();

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <TaskReplyComposer
          card={card}
          store={store}
          send={send}
          onNotify={onNotify}
          theme={THEME}
          language="en"
          variant="inline"
        />,
      );
    });

    const input = findByTestId(renderer.root, "task-reply-input");
    await act(async () => {
      input.props.onChangeText("follow up");
    });

    // Shift+Enter and IME composition must not send.
    await act(async () => {
      input.props.onKeyPress({ nativeEvent: { key: "Enter", shiftKey: true }, preventDefault: vi.fn() });
      input.props.onKeyPress({ nativeEvent: { key: "Enter", isComposing: true }, preventDefault: vi.fn() });
    });
    expect(send).not.toHaveBeenCalled();

    // Plain Enter sends, clears draft, and calls onNotify instead of host toast.
    const preventDefault = vi.fn();
    await act(async () => {
      input.props.onKeyPress({ nativeEvent: { key: "Enter" }, preventDefault });
      await Promise.resolve();
    });
    expect(preventDefault).toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith(card, "follow up", undefined);
    expect(store.draft(card.id)).toBe("");
    expect(onNotify).toHaveBeenCalledWith("Message sent");
    expect(toastShowMock).not.toHaveBeenCalled();
  });

  it("asks for confirmation before interrupting a non-steerable running turn and respects cancel", async () => {
    const store = createReplyDialogStore();
    const send = vi.fn().mockResolvedValue(undefined);
    const card = makeCard({ lane: "running", status: "running", provider: "gemini" });
    confirmDialogMock.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <TaskReplyComposer
          card={card}
          store={store}
          send={send}
          theme={THEME}
          language="en"
          variant="inline"
        />,
      );
    });

    await act(async () => {
      findByTestId(renderer.root, "task-reply-input").props.onChangeText("please switch");
    });

    // Cancelled confirmation does not send.
    await act(async () => {
      await findByTestId(renderer.root, "task-reply-send").props.onPress();
    });
    expect(send).not.toHaveBeenCalled();
    expect(store.draft(card.id)).toBe("please switch");

    // Accepted confirmation sends and clears draft.
    await act(async () => {
      await findByTestId(renderer.root, "task-reply-send").props.onPress();
    });
    expect(send).toHaveBeenCalledWith(card, "please switch", undefined);
    expect(store.draft(card.id)).toBe("");
  });

  it("disables input and shows availability issue when host is unavailable", async () => {
    const store = createReplyDialogStore();
    const send = vi.fn();
    const card = makeCard({
      availability: { issue: { code: "host_unavailable", detail: "daemon down" }, blocked: {} },
    });

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <TaskReplyComposer
          card={card}
          store={store}
          send={send}
          theme={THEME}
          language="en"
          variant="inline"
        />,
      );
    });

    expect(findByTestId(renderer.root, "task-reply-input").props.editable).toBe(false);
    expect(findByTestId(renderer.root, "task-reply-send").props.disabled).toBe(true);
    expect(findByTestId(renderer.root, "task-reply-hint")).toBeTruthy();
  });

  it("keeps TaskReplyDialog open while send is in-flight", async () => {
    const store = createReplyDialogStore();
    const card = makeCard();
    let resolveSend!: () => void;
    const send = vi.fn(() => new Promise<void>((resolve) => { resolveSend = resolve; }));

    store.open(card.id);
    store.setDraft(card.id, "hello");

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <TaskReplyDialog
          store={store}
          cardById={(id) => (id === card.id ? card : undefined)}
          send={send}
          theme={THEME}
          language="en"
        />,
      );
    });

    await act(async () => {
      findByTestId(renderer.root, "task-reply-send").props.onPress();
    });

    // Attempting to close the modal while pending must be ignored.
    const modal = renderer.root.find((node) => (node.type as unknown) === "Modal");
    await act(async () => {
      modal.props.onOpenChange(false);
    });
    expect(store.get()).toEqual({ agentId: card.id });

    // Once send completes, the modal closes automatically.
    await act(async () => {
      resolveSend();
      await Promise.resolve();
    });
    expect(store.get()).toBeNull();
  });

  it("preserves draft, shows inline error, and keeps dialog open when send fails", async () => {
    const store = createReplyDialogStore();
    const card = makeCard();
    const send = vi.fn().mockRejectedValue(new Error("daemon disconnected"));

    store.open(card.id);
    store.setDraft(card.id, "keep this draft");

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <TaskReplyDialog
          store={store}
          cardById={(id) => (id === card.id ? card : undefined)}
          send={send}
          theme={THEME}
          language="en"
        />,
      );
    });

    await act(async () => {
      await findByTestId(renderer.root, "task-reply-send").props.onPress();
    });

    expect(store.draft(card.id)).toBe("keep this draft");
    expect(store.isPending(card.id)).toBe(false);
    expect(store.get()).toEqual({ agentId: card.id });
    expect(findByTestId(renderer.root, "task-reply-error").props.children).toContain("daemon disconnected");
  });

  it("aborts sending if the selected card changes while confirmation is open", async () => {
    const store = createReplyDialogStore();
    const cardA = makeCard({ id: "agent-a", lane: "running", status: "running", provider: "gemini" });
    const cardB = makeCard({ id: "agent-b", lane: "done", status: "done", provider: "claude" });
    let resolveConfirm!: (value: boolean) => void;
    confirmDialogMock.mockImplementationOnce(() => new Promise<boolean>((resolve) => { resolveConfirm = resolve; }));
    const send = vi.fn().mockResolvedValue(undefined);
    store.setDraft(cardA.id, "for card A");

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <TaskReplyComposer card={cardA} store={store} send={send} theme={THEME} language="en" variant="inline" />,
      );
    });

    let pendingSubmit!: Promise<void>;
    await act(async () => {
      pendingSubmit = findByTestId(renderer.root, "task-reply-send").props.onPress();
    });

    // Switch inline composer to card B before confirmation resolves.
    await act(async () => {
      renderer.update(
        <TaskReplyComposer card={cardB} store={store} send={send} theme={THEME} language="en" variant="inline" />,
      );
    });

    await act(async () => {
      resolveConfirm(true);
      await pendingSubmit;
    });

    expect(send).not.toHaveBeenCalled();
    expect(store.draft(cardA.id)).toBe("for card A");
  });

  it("allows sending on card B while card A is in-flight and isolates card A errors", async () => {
    const store = createReplyDialogStore();
    const cardA = makeCard({ id: "agent-a" });
    const cardB = makeCard({ id: "agent-b" });
    let rejectA!: (reason?: unknown) => void;
    const send = vi.fn((target: TaskCard) =>
      target.id === cardA.id
        ? new Promise<void>((_resolve, reject) => { rejectA = reject; })
        : Promise.resolve(),
    );
    store.setDraft(cardA.id, "msg A");
    store.setDraft(cardB.id, "msg B");

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <TaskReplyComposer card={cardA} store={store} send={send} theme={THEME} language="en" variant="inline" />,
      );
    });

    let pendingA!: Promise<void>;
    await act(async () => {
      pendingA = findByTestId(renderer.root, "task-reply-send").props.onPress();
    });
    expect(store.isPending(cardA.id)).toBe(true);

    // Switch to card B while card A is still sending; card B must send immediately.
    await act(async () => {
      renderer.update(
        <TaskReplyComposer card={cardB} store={store} send={send} theme={THEME} language="en" variant="inline" />,
      );
    });
    await act(async () => {
      await findByTestId(renderer.root, "task-reply-send").props.onPress();
    });
    expect(send).toHaveBeenCalledWith(cardB, "msg B", undefined);
    expect(store.draft(cardB.id)).toBe("");

    // Card A's failure must keep card A's draft and not display an error on card B.
    await act(async () => {
      rejectA(new Error("card A failed"));
      await pendingA;
    });
    expect(store.draft(cardA.id)).toBe("msg A");
    expect(store.isPending(cardA.id)).toBe(false);
    expect(renderer.root.findAll((node) => node.props?.testID === "task-reply-error")).toHaveLength(0);
  });
});
