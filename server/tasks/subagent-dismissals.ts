import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { tasksDismissSubagentFailureRpc, type ProviderSubagent } from "../../shared/tasks-rpc";
import { pluginDataDir } from "../plugin-data";

type Failure = z.output<typeof tasksDismissSubagentFailureRpc.input>;
const schema = z.array(tasksDismissSubagentFailureRpc.input);
// A mark cannot be needed after the provider registry expires the finished child.
const KEPT_MS = 7 * 24 * 60 * 60 * 1000;
const key = (parentAgentId: string, subagentId: string) => JSON.stringify([parentAgentId, subagentId]);
const matches = (mark: Failure, child: ProviderSubagent) => child.status === "failed"
  && mark.parentAgentId === child.parentAgentId && mark.subagentId === child.id
  && mark.createdAt === child.createdAt && mark.updatedAt === child.updatedAt;

/** Plugin-owned attention marks. Never changes provider state or clears a parent's attention. */
export function createSubagentDismissals(path = join(pluginDataDir(), "tasks-subagent-dismissals.json"), now = () => Date.now()) {
  let entries = new Map<string, Failure>();
  let revision = 0;
  let loaded: Promise<void> | null = null;
  let writes: Promise<unknown> = Promise.resolve();
  const retained = (mark: Failure) => Date.parse(mark.updatedAt) >= now() - KEPT_MS;
  const load = () => loaded ??= (async () => {
    let content: string;
    try { content = await readFile(path, "utf8"); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    entries = new Map(schema.parse(JSON.parse(content)).filter(retained).map((entry) => [key(entry.parentAgentId, entry.subagentId), entry]));
  })();

  return {
    /** Always pass a full registry read; the effective version also covers dismissal-only changes. */
    async project(snapshot: { version: string; subagents: ProviderSubagent[] | null }, since?: string) {
      await load();
      if (!snapshot.subagents) throw new Error("A full provider subagent snapshot is required.");
      const version = `${snapshot.version}:dismissals:${revision}`;
      if (since === version) return { version, subagents: null };
      const subagents = snapshot.subagents.map((child) => {
        const mark = entries.get(key(child.parentAgentId, child.id));
        return mark && matches(mark, child) ? { ...child, failureDismissed: true } : child;
      });
      return { version, subagents };
    },
    dismiss(failure: Failure, current: () => ProviderSubagent | undefined) {
      const run = writes.then(async () => {
        await load();
        // Check after earlier writes, so a stale queued request cannot acknowledge a new failure.
        const child = current();
        if (!child || !matches(failure, child) || !retained(failure)) {
          return { ok: false, error: "This subagent failure has changed. Refresh and try again." };
        }
        const id = key(failure.parentAgentId, failure.subagentId);
        const existing = entries.get(id);
        if (existing && matches(existing, child)) return { ok: true, error: null };
        const next = new Map([...entries].filter(([, entry]) => retained(entry)));
        next.set(id, failure);
        await mkdir(dirname(path), { recursive: true });
        const temp = `${path}.${process.pid}.tmp`;
        await writeFile(temp, JSON.stringify([...next.values()]));
        await rename(temp, path);
        // Only durable marks become visible. A failed write leaves both state and version untouched.
        entries = next;
        revision += 1;
        return { ok: true, error: null };
      });
      writes = run.catch(() => {});
      return run;
    },
  };
}
