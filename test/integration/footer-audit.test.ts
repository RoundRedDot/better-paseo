/**
 * Where the host's turn footer (Paseo 0.17.5+) hangs below each reply footer,
 * per provider, on a daemon given by `BP_FOOTER_AUDIT_HOST` (a private copy of
 * real data: see `test/integration/README.md`). Skipped without it.
 *
 * For every completed turn the plugin draws a footer for, it reports what the
 * host lays out right after the reply: nothing of its turn (the host footer is
 * right under the reply, which pulls it up) or the item kinds that keep it
 * further down. A kept item the plugin draws as nothing leaves a blank gap.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, listAllAgents, type Connection } from "./helpers/real-daemon";
import { completedTurnFooters, hostFooterUnderReply, type Entry } from "../../client/state/turn-duration";
import { hostDropsItem } from "../../client/tools/host-dropped";
import type { TimelineLevel } from "../../client/preferences";

const host = process.env.BP_FOOTER_AUDIT_HOST;
const PER_PROVIDER = Number(process.env.BP_FOOTER_AUDIT_AGENTS ?? 40);
const LEVELS: TimelineLevel[] = ["simple", "standard", "detailed"];
/** Comma-separated providers to audit; all of them by default. */
const ONLY = process.env.BP_FOOTER_AUDIT_PROVIDERS?.split(",").filter(Boolean);

function kindOf(entry: Entry): string {
  const item = entry.item as { type: string; name?: string; status?: string; detail?: { type?: string } };
  if (item.type === "tool_call") return `tool_call:${item.name}:${item.status}:${item.detail?.type ?? "?"}`;
  return item.type;
}

describe.skipIf(!host)("reply footer audit on a copy of real data", () => {
  let connection: Connection;

  beforeAll(async () => { connection = await connect(host!); }, 60_000);
  afterAll(async () => { await connection?.close(); });

  it("lists what follows each footered reply in the host's list, per provider and level", async () => {
    const agents = (await listAllAgents(connection.api, { includeArchived: true, includeBackground: true }))
      .filter((agent) => agent.status !== "running" && agent.status !== "initializing");
    const byProvider = new Map<string, typeof agents>();
    for (const agent of agents) {
      const provider = agent.provider.split("/")[0]!;
      if (ONLY && !ONLY.includes(provider)) continue;
      const list = byProvider.get(provider) ?? [];
      list.push(agent);
      byProvider.set(provider, list);
    }
    const report: Record<string, Record<string, unknown>> = {};
    for (const [provider, list] of byProvider) {
      const picked = list.sort((a, b) => Date.parse(String(b.updatedAt)) - Date.parse(String(a.updatedAt))).slice(0, PER_PROVIDER);
      const tally: Record<string, Record<string, number>> = {};
      const examples: Record<string, string> = {};
      let read = 0;
      for (const agent of picked) {
        let entries: Entry[];
        try {
          const page = await connection.api.agents.ref(agent.id).timeline.refetch({ direction: "tail", projection: "projected", limit: 200 } as never);
          entries = (page as { entries: Entry[] }).entries;
        } catch { continue; }
        read++;
        for (const level of LEVELS) {
          const preferences = { chatEnabled: true, timelineLevel: level, assistantMarkdown: true };
          const dropped = (entry: Entry) => hostDropsItem(entry.item, preferences);
          const footers = completedTurnFooters(entries, false, null, { dropped });
          for (const footer of footers) {
            const index = entries.findIndex((entry) => entry.item.type === "assistant_message" &&
              (entry.item as { text: string }).text === footer.text && Date.parse(entry.timestamp) === footer.at);
            if (index < 0) continue;
            expect(footer.endsTurn).toBe(hostFooterUnderReply(entries, index, dropped));
            let next = index + 1;
            while (next < entries.length && dropped(entries[next]!)) next++;
            const key = footer.endsTurn ? (next >= entries.length ? "pull:newest" : `pull:then ${kindOf(entries[next]!)}`) : `keep:${kindOf(entries[next]!)}`;
            const bucket = tally[level] ??= {};
            bucket[key] = (bucket[key] ?? 0) + 1;
            examples[`${level}|${key}`] ??= `${agent.id} @ ${footer.at}`;
          }
        }
      }
      report[provider] = { agents: picked.length, read, tally, examples };
    }
    console.log(JSON.stringify(report, null, 2));
  }, 1_800_000);
});
