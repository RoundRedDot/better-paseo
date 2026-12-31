import type { PaseoApi } from "@getpaseo/client";
import { Alert, Platform } from "react-native";
import { z } from "zod";
import { archiveAccount, archiveInspection, type ArchiveInspection } from "../../../shared/tasks-rpc";
import { confirmDialog } from "../../components/confirm-dialog";
import { remoteText } from "../../i18n/overlay";
import type { TasksLanguage } from "../i18n";

export interface WorkspaceOffer {
  local: PaseoApi;
  serverId: string;
  workspaceId(id: string): string | null | undefined;
}

type Agent = ReturnType<PaseoApi["agents"]["ref"]>;
type Inspect = (input: ArchiveInspection) => Promise<unknown>;
const inProgress = new Map<string, { pending: number; asked: boolean }>();

// Each sibling may still find a busy workspace. Share the decision, not the
// first inspection: only the first clear result gets to ask, even on cancel.
export function joinWorkspaceOffer(offer: WorkspaceOffer, agentId: string) {
  let workspaceId: string | null | undefined;
  try { workspaceId = offer.workspaceId(agentId); } catch { return; }
  if (!workspaceId) return;
  const key = JSON.stringify([offer.serverId, workspaceId]);
  const group = inProgress.get(key) ?? { pending: 0, asked: false };
  group.pending++;
  inProgress.set(key, group);
  return {
    workspaceId,
    claim() {
      if (group.asked) return false;
      group.asked = true;
      return true;
    },
    leave() { if (--group.pending === 0) inProgress.delete(key); },
  };
}

export function matchesHost(agent: Agent, agentId: string, serverId: string) {
  const address = agent.address;
  return agent.id === agentId && address?.agentId === agentId && address.serverId === serverId;
}

const receipt = z.strictObject({ archivedAt: z.iso.datetime() });
const success = z.object({
  workspaceId: z.string(), archivedAt: z.iso.datetime(), error: z.null(),
  warnings: z.tuple([]).optional(), canceled: z.literal(false).optional(),
  directoryLeftBehind: z.object({ path: z.string(), reason: z.string() }).optional(),
});
const cleared = z.strictObject({ status: z.literal("clear") });

// Keep timeouts around individual calls, not a workflow that could continue
// to a write after losing the race. A synchronous browser dialog blocks timers.
async function bounded<T>(run: () => Promise<T>, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(reject, ms); });
    const result = await Promise.race([run(), timeout]);
    if (Date.now() >= end) throw new Error();
    return result;
  } finally { clearTimeout(timer); }
}

function confirmWorkspace(language: TasksLanguage, id: string) {
  const zh = language === "zh";
  const title = zh ? "也归档工作区？" : remoteText(language, "actions.archiveWorkspaceTitle", "Archive workspace too?");
  const warning = zh
    ? "未发现其他未归档的智能体。归档可能删除工作树和文件并关闭终端。内部助手可能不可见，最后一次检查后新增的智能体也可能被归档。取消可保留工作区，任务仍已归档。"
    : remoteText(language, "actions.archiveWorkspaceWarning", "No other unarchived agents were found. Archiving may remove the worktree and files and close terminals. Private helpers may be invisible. Agents added after the last check could also be archived. Cancel keeps the workspace. The task stays archived.");
  const message = `${id}\n\n${warning}`;
  const confirmLabel = zh ? "归档工作区" : remoteText(language, "actions.archiveWorkspace", "Archive workspace");
  const cancelLabel = zh ? "保留工作区" : remoteText(language, "actions.keepWorkspace", "Keep workspace");
  if (Platform.OS === "web") return confirmDialog({ title, message, confirmLabel, cancelLabel, destructive: true });
  return new Promise<boolean>((resolve) => {
    const cancel = () => resolve(false);
    Alert.alert(title, message, [
      { text: cancelLabel, style: "cancel", onPress: cancel },
      { text: confirmLabel, style: "destructive", onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: cancel });
  });
}

/** Capture one active placement before archiving. Never infer it from an
 * empty lane, a cached handle, or the workspace of a detached child. */
export async function prepareWorkspaceOffer(
  offer: WorkspaceOffer, group: NonNullable<ReturnType<typeof joinWorkspaceOffer>>, agent: Agent, agentId: string, owner: string, current: () => boolean,
  inspect: Inspect, language: TasksLanguage, error: (message: string) => void,
) {
  const { local, serverId } = offer;
  const { workspaceId } = group;
  if (typeof local.workspaces?.archive !== "function") return;
  // 0.23 added agent unarchive and stopped bypassing workspace warnings.
  // A handle can cache its first server ID across a daemon change.
  const supported = (handle: Agent) => matchesHost(handle, agentId, serverId) &&
    "unarchive" in handle && typeof handle.unarchive === "function";
  const valid = () => current() && supported(agent) && supported(local.agents.ref(agentId));
  const account = async () => {
    const api = local as PaseoApi & { access: { status(): Promise<{ currentAccount: unknown }> } };
    const result = await bounded(() => api.access.status());
    return archiveAccount.parse(result.currentAccount).id;
  };
  let projectKey: string | undefined;
  const placed = async (time: string | null) => {
    if (!valid()) return false;
    const snapshot = await bounded(() => agent.refresh());
    const key = snapshot?.project?.projectKey;
    if (typeof key !== "string" || !key.trim()) return false;
    projectKey ??= key;
    return valid() && key === projectKey && snapshot?.agent.id === agentId &&
      snapshot.agent.workspaceId === workspaceId && snapshot.agent.archivedAt === time;
  };
  if (!valid()) return;
  const accountId = await account();
  const input = archiveInspection.parse({ owner, accountId, serverId, workspaceId });
  if (!await placed(null)) return;
  return async (result: unknown) => {
    const { archivedAt } = receipt.parse(result);
    const clear = async () => {
      if (!await placed(archivedAt) || !valid() || await account() !== accountId || !valid()) return false;
      const response = await bounded(() => inspect(input), 20_000);
      return valid() && cleared.safeParse(response).success && await account() === accountId && await placed(archivedAt);
    };
    if (!await clear() || !valid() || !group.claim()) return;
    const failed = () => error(language === "zh" ? "任务已归档。无法确认工作区归档结果，请在 Paseo 中检查。"
      : remoteText(language, "actions.archiveWorkspaceFailed", "Task archived. Could not confirm workspace archival. Check in Paseo."));
    let answer: Promise<boolean> | undefined;
    try {
      if (await bounded(() => answer = confirmWorkspace(language, workspaceId), 120_000) !== true) return;
    } catch {
      // A late positive answer can only notify, never resume the write.
      void answer?.then((yes) => { if (yes === true) failed(); }).catch(() => {});
      return;
    }
    try {
      if (!valid() || !await clear() || !valid()) throw new Error();
      // The public API has no atomic archive-if-empty. Never pass force or
      // retry, including when a native warning appears during this gap.
      const archived = success.parse(await bounded(() => local.workspaces.archive(workspaceId), 60_000));
      if (archived.workspaceId !== workspaceId) throw new Error();
      if (archived.directoryLeftBehind) error(language === "zh" ? "工作区已归档，但目录仍然保留。请在 Paseo 中检查。"
        : remoteText(language, "actions.archiveWorkspaceDirectory", "Workspace archived, but the directory was left behind. Check in Paseo."));
    } catch {
      failed();
    }
  };
}
