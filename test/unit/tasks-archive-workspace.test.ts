import type { PaseoApi } from "@getpaseo/client";
import React from "react";
import TestRenderer, { act, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";
import { useArchiveControl, type ArchiveControl } from "../../client/tasks/actions";
import { invalidateBoardAccess, setBoardAccess } from "../../client/tasks/board/access";

const mocks = vi.hoisted(() => ({ inspect: vi.fn(), alert: vi.fn(), platform: { OS: "web" }, error: vi.fn() }));
vi.mock("react-native", () => ({ Platform: mocks.platform, Alert: { alert: mocks.alert } }));
vi.mock("@getpaseo/plugin/client", () => ({ useRpc: () => mocks.inspect }));
vi.mock("@getpaseo/plugin/client/ui", () => ({ useToast: () => ({ error: mocks.error }) }));
vi.mock("../../client/tasks/i18n", () => ({ useTasksLanguage: () => "en" }));

const token = "b".repeat(64);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const owner = () => setBoardAccess("owner", null, true, token);
const archivedAt = "2026-10-23T00:00:00.000Z";
let renderer: ReactTestRenderer;
afterEach(async () => {
  await act(async () => renderer.unmount());
  setBoardAccess("owner");
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  mocks.platform.OS = "web";
});

async function fixture(enabled = true) {
  owner();
  const account = { id: "alice", service: false, permissions: ["workspace.read", "workspace.write", "workspace.manage", "daemon.manage", "access.manage"] };
  const status = vi.fn(async () => ({ currentAccount: account }));
  const agent = { id: "a", workspaceId: "wks_a", archivedAt: null as string | null };
  const project = { projectKey: "project" };
  const refresh = vi.fn(async () => ({ agent: { ...agent }, project: project as typeof project | null }));
  const archive = vi.fn(async () => { agent.archivedAt = archivedAt; return { archivedAt }; });
  const address = { serverId: "local", agentId: "a" };
  const workspace = vi.fn().mockResolvedValue({ workspaceId: "wks_a", archivedAt, error: null });
  const unarchive = vi.fn();
  const detach = vi.fn(async () => {});
  const sibling = { ...agent, id: "b" };
  const archiveSibling = vi.fn(async () => { sibling.archivedAt = archivedAt; return { archivedAt }; });
  const ref = vi.fn((id: string) => ({
    id, address: { ...address, agentId: id }, unarchive: unarchive as unknown, detach,
    refresh: id === "a" ? refresh : async () => ({ agent: { ...sibling }, project }),
    archive: id === "a" ? archive : archiveSibling,
  }));
  const list = vi.fn(async () => ({
    entries: [{ agent: { id: "b", labels: { "paseo.parent-agent-id": "a" } } }], pageInfo: { hasMore: false },
  }));
  const api = { access: { status }, agents: { ref, list }, workspaces: { archive: workspace } } as unknown as PaseoApi;
  const confirm = vi.fn(() => true);
  const workspaceId = vi.fn(() => "wks_a");
  vi.stubGlobal("confirm", confirm);
  mocks.inspect.mockReset().mockResolvedValue({ status: "clear" });
  mocks.alert.mockReset();
  mocks.error.mockReset();
  let control!: ArchiveControl;
  function Probe({ serverId }: { serverId: string }) {
    control = useArchiveControl({ paseo: api, workspace: enabled ? { serverId, local: api, workspaceId } : undefined });
    return null;
  }
  const render = (serverId: string) => React.createElement(Probe, { serverId });
  await act(async () => { renderer = TestRenderer.create(render("local")); });
  const press = async (target = api, scope?: "self" | "tree", id = "a") => act(async () => control.press(id, scope, target, () => true));
  return { press, render, account, agent, address, archive, workspace, refresh, status, confirm, api,
    project, ref, unarchive, detach, archiveSibling, control, workspaceId };
}

it("defaults to agent-only", async () => {
  const f = await fixture(false);
  await f.press();
  expect(f.archive).toHaveBeenCalledOnce();
  expect(f.refresh).not.toHaveBeenCalled();
  expect(mocks.inspect).not.toHaveBeenCalled();
});

it.each([false, true])("preserves native tree confirmation after unmount with workspace offers %s", async (enabled) => {
  mocks.platform.OS = "ios";
  const f = await fixture(enabled);
  await f.press(f.api, "tree");
  const [, confirm] = mocks.alert.mock.calls[0]![2];
  await act(async () => renderer.unmount());
  await act(async () => confirm.onPress());
  expect(f.archiveSibling).toHaveBeenCalledOnce();
  expect(f.archive).toHaveBeenCalledOnce();
  expect(mocks.inspect).not.toHaveBeenCalled();
  expect(f.workspace).not.toHaveBeenCalled();
});

it("checks twice and asks separately before one non-force archive", async () => {
  const f = await fixture();
  await f.press();
  expect(f.archive).toHaveBeenCalledOnce();
  expect(mocks.inspect).toHaveBeenCalledTimes(2);
  expect(mocks.inspect).toHaveBeenCalledWith({ owner: token, serverId: "local", accountId: "alice", workspaceId: "wks_a" });
  expect(f.confirm).toHaveBeenCalledWith(expect.stringMatching(/wks_a.*[\s\S]*helpers/));
  expect(f.archive.mock.invocationCallOrder[0]).toBeLessThan(mocks.inspect.mock.invocationCallOrder[0]!);
  expect(f.confirm.mock.invocationCallOrder[0]).toBeLessThan(mocks.inspect.mock.invocationCallOrder[1]!);
  expect(f.workspace.mock.calls).toEqual([["wks_a"]]);
});

it("does not act on a late inspection or disclose a host error", async () => {
  vi.useFakeTimers();
  const f = await fixture();
  let release!: (value: unknown) => void;
  mocks.inspect.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
  await f.press();
  expect(mocks.inspect).toHaveBeenCalledOnce();
  await act(async () => vi.advanceTimersByTimeAsync(21_000).then(() => {}));
  await act(async () => release({ status: "clear" }));
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.workspace).not.toHaveBeenCalled();
});

it("never retries a failed write or discloses host diagnostics", async () => {
  const f = await fixture();
  f.workspace.mockRejectedValueOnce(new Error("/private/path"));
  await f.press();
  expect(f.workspace.mock.calls).toEqual([["wks_a"]]);
  expect(mocks.error).toHaveBeenCalledOnce();
  expect(JSON.stringify(mocks.error.mock.calls)).not.toContain("/private");
});

it.each(["remote", "stale", "service", "collaborator", "legacy", "agent error", "wrong address", "already archived", "moved", "warning"])("does not ask: %s", async (reason) => {
  const f = await fixture();
  if (reason === "stale") invalidateBoardAccess();
  if (reason === "service") f.account.service = true;
  if (reason === "collaborator") setBoardAccess("write");
  if (reason === "legacy") setBoardAccess("owner");
  if (reason === "agent error") f.archive.mockRejectedValueOnce(new Error("/private/path"));
  if (reason === "wrong address") f.address.serverId = "remote";
  if (reason === "already archived") f.agent.archivedAt = archivedAt;
  if (reason === "moved") f.agent.workspaceId = "wks_b";
  if (reason === "warning") mocks.inspect.mockResolvedValueOnce({ status: "blocked" });
  await f.press(reason === "remote" ? { ...f.api } : f.api);
  expect(f.archive).toHaveBeenCalledTimes(reason === "wrong address" ? 0 : 1);
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.workspace).not.toHaveBeenCalled();
  expect(JSON.stringify(mocks.error.mock.calls)).not.toContain("/private");
});

it.each(["cancel", "role", "account", "agent", "warning", "invalidated", "permission", "expired"])("keeps the workspace after %s", async (reason) => {
  const f = await fixture();
  f.confirm.mockImplementation(() => {
    if (reason === "role") { setBoardAccess("write"); owner(); }
    if (reason === "invalidated") { invalidateBoardAccess(); owner(); }
    if (reason === "account") f.account.id = "changed";
    if (reason === "permission") f.account.permissions = [];
    if (reason === "agent") f.agent.workspaceId = "wks_b";
    if (reason === "warning") mocks.inspect.mockResolvedValueOnce({ status: "blocked" });
    if (reason === "expired") vi.spyOn(Date, "now").mockReturnValueOnce(Date.now() + 300_000);
    return reason !== "cancel";
  });
  await f.press();
  expect(f.confirm).toHaveBeenCalledOnce();
  expect(f.workspace).not.toHaveBeenCalled();
  expect(mocks.error).toHaveBeenCalledTimes(reason === "cancel" ? 0 : 1);
});

it.each(["dismiss", "cancel", "host", "invalidate during inspection"])("native consent fails closed on %s", async (reason) => {
  mocks.platform.OS = "ios";
  const f = await fixture();
  await f.press();
  expect(mocks.alert).toHaveBeenCalledOnce();
  const [, , buttons, options] = mocks.alert.mock.calls[0]!;
  if (reason === "dismiss") options.onDismiss();
  if (reason === "cancel") buttons[0].onPress();
  if (reason === "host") {
    await act(async () => renderer.update(f.render("other")));
    await act(async () => renderer.update(f.render("local")));
  }
  if (reason === "invalidate during inspection") mocks.inspect.mockImplementationOnce(async () => { invalidateBoardAccess(); return { status: "clear" }; });
  await act(async () => buttons[1].onPress());
  expect(f.workspace).not.toHaveBeenCalled();
  expect(mocks.error).toHaveBeenCalledTimes(reason === "dismiss" || reason === "cancel" ? 0 : 1);
});

it.each(["pinned", "fresh"])("requires the 0.23 client floor on the %s handle, never calls unarchive", async (which) => {
  const f = await fixture();
  const ref = f.ref.getMockImplementation()!;
  if (which === "pinned") f.ref.mockReturnValueOnce({ ...ref("a"), unarchive: undefined });
  else f.confirm.mockImplementation(() => {
    f.ref.mockImplementation((id) => ({ ...ref(id), unarchive: true }));
    return true;
  });
  await f.press();
  expect(f.archive).toHaveBeenCalledOnce();
  expect(f.confirm).toHaveBeenCalledTimes(which === "pinned" ? 0 : 1);
  expect(f.unarchive).not.toHaveBeenCalled();
  expect(f.workspace).not.toHaveBeenCalled();
});

it.each(["access", "unmount", "expiry"])("keeps the requested agent archive when preparation loses %s", async (reason) => {
  vi.useFakeTimers();
  const f = await fixture();
  let release!: () => void;
  f.status.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ currentAccount: f.account }); }));
  await f.press();
  if (reason === "access") invalidateBoardAccess();
  if (reason === "unmount") await act(async () => renderer.unmount());
  if (reason === "expiry") vi.setSystemTime(Date.now() + 121_000);
  await act(async () => release());
  expect(f.archive).toHaveBeenCalledOnce();
  expect(f.confirm).not.toHaveBeenCalled();
  expect(mocks.error).not.toHaveBeenCalled();
});

it.each(["self", "tree"] as const)("finishes %s after the child operation outlives the offer", async (scope) => {
  vi.useFakeTimers();
  const f = await fixture();
  if (scope === "self") f.detach.mockImplementationOnce(async () => invalidateBoardAccess());
  else f.archiveSibling.mockImplementationOnce(async () => { vi.setSystemTime(Date.now() + 121_000); return { archivedAt }; });
  await f.press(f.api, scope);
  expect(f.detach).toHaveBeenCalledTimes(scope === "self" ? 1 : 0);
  expect(f.archiveSibling).toHaveBeenCalledTimes(scope === "tree" ? 1 : 0);
  expect(f.archive).toHaveBeenCalledOnce();
  expect(mocks.inspect).not.toHaveBeenCalled();
  expect(mocks.error).not.toHaveBeenCalled();
});

it("still checks the tree target when the initial confirmation closes", async () => {
  const f = await fixture();
  let onBoard = true;
  f.confirm.mockImplementation(() => { onBoard = false; return true; });
  await act(async () => f.control.press("a", "tree", f.api, () => onBoard));
  expect(f.archiveSibling).not.toHaveBeenCalled();
  expect(f.archive).not.toHaveBeenCalled();
});

it("keeps agent archive independent of a failed optional card lookup", async () => {
  const f = await fixture();
  f.workspaceId.mockImplementationOnce(() => { throw new Error("private diagnostic"); });
  await f.press();
  expect(f.archive).toHaveBeenCalledOnce();
  expect(mocks.inspect).not.toHaveBeenCalled();
  expect(mocks.error).not.toHaveBeenCalled();
});

it("does not archive children on a replacement daemon even if access also changed during tree confirmation", async () => {
  const f = await fixture();
  f.confirm.mockImplementation(() => {
    invalidateBoardAccess();
    f.address.serverId = "other";
    return true;
  });
  await f.press(f.api, "tree");
  expect(f.archiveSibling).not.toHaveBeenCalled();
  expect(f.archive).not.toHaveBeenCalled();
  expect(mocks.error).toHaveBeenCalledOnce();
});

it.each(["before agent", "before prompt", "after confirmation", "wrong agent"])("rejects a fresh handle mismatch %s on the same API", async (when) => {
  const f = await fixture();
  const change = () => { f.address.serverId = "other"; return { status: "clear" }; };
  if (when === "before agent") f.refresh.mockImplementationOnce(async () => {
    change();
    return { agent: f.agent, project: f.project };
  });
  if (when === "before prompt") mocks.inspect.mockImplementationOnce(change);
  if (when === "after confirmation") mocks.inspect.mockResolvedValueOnce({ status: "clear" }).mockImplementationOnce(change);
  if (when === "wrong agent") f.confirm.mockImplementation(() => {
    const ref = f.ref.getMockImplementation()!;
    f.ref.mockImplementation((id) => ({ ...ref(id), address: { ...f.address, agentId: "other" } }));
    return true;
  });
  await f.press();
  expect(f.archive).toHaveBeenCalledTimes(when === "before agent" ? 0 : 1);
  expect(f.confirm).toHaveBeenCalledTimes(when === "after confirmation" || when === "wrong agent" ? 1 : 0);
  expect(f.workspace).not.toHaveBeenCalled();
});

it.each(["initial", "after archive", "final"])("requires project placement at %s refresh", async (phase) => {
  const f = await fixture();
  const orphan = () => f.refresh.mockResolvedValueOnce({ agent: { ...f.agent }, project: null });
  if (phase === "initial") orphan();
  if (phase === "after archive") f.archive.mockImplementationOnce(async () => {
    f.agent.archivedAt = archivedAt;
    orphan();
    return { archivedAt };
  });
  if (phase === "final") f.confirm.mockImplementation(() => { orphan(); return true; });
  await f.press();
  expect(f.archive).toHaveBeenCalledOnce();
  expect(f.confirm).toHaveBeenCalledTimes(phase === "final" ? 1 : 0);
  expect(f.workspace).not.toHaveBeenCalled();
});

it.each(["directory", "malformed directory", "warnings", "canceled", "wrong workspace"])("reports a final %s result without details or retries", async (result) => {
  const f = await fixture();
  const directoryLeftBehind = { path: "/private/path", reason: "private reason" };
  f.workspace.mockResolvedValueOnce({
    workspaceId: result === "wrong workspace" ? "wks_b" : "wks_a", archivedAt, error: null,
    directoryLeftBehind: result === "directory" ? directoryLeftBehind : result === "malformed directory" ? { path: "/private" } : undefined,
    warnings: result === "warnings" ? ["private warning"] : [], canceled: result === "canceled",
  });
  await f.press();
  expect(f.workspace.mock.calls).toEqual([["wks_a"]]);
  expect(mocks.error).toHaveBeenCalledOnce();
  expect(mocks.error).toHaveBeenCalledWith(expect.stringMatching(result === "directory" ? /workspace archived.*directory.*left behind/i : /could not confirm/i));
  expect(JSON.stringify(mocks.error.mock.calls)).not.toContain("private");
});

it("notifies only on eventual positive consent to an expired native prompt", async () => {
  vi.useFakeTimers();
  mocks.platform.OS = "ios";
  const f = await fixture();
  await f.press();
  await act(async () => { await vi.advanceTimersByTimeAsync(121_000); });
  expect(mocks.error).not.toHaveBeenCalled();
  await act(async () => mocks.alert.mock.calls[0]![2][1].onPress());
  expect(mocks.error).toHaveBeenCalledOnce();
  expect(f.workspace).not.toHaveBeenCalled();
});

it("allows a later sibling to find an empty workspace while an older busy response is pending", async () => {
  const f = await fixture();
  let release!: (value: unknown) => void;
  mocks.inspect.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
  await f.press();
  await f.press(f.api, undefined, "b");
  await act(async () => release({ status: "blocked" }));
  expect(f.confirm).toHaveBeenCalledOnce();
  expect(f.workspace.mock.calls).toEqual([["wks_a"]]);
});

it("does not ask again when a slower overlapping sibling finishes after cancellation", async () => {
  const f = await fixture();
  let release!: () => void;
  f.status.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ currentAccount: f.account }); }));
  f.confirm.mockReturnValue(false);
  await f.press();
  await f.press(f.api, undefined, "b");
  await act(async () => release());
  expect(f.archive).toHaveBeenCalledOnce();
  expect(f.archiveSibling).toHaveBeenCalledOnce();
  expect(f.confirm).toHaveBeenCalledOnce();
  expect(f.workspace).not.toHaveBeenCalled();
});
