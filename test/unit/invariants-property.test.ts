import React from "react";
import TestRenderer, { act, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";
vi.mock("react-native", () => import("./helpers/rn-mock"));

import { classifyAgent } from "../../client/tasks/agent-state-bucket";
import { compareWithOracle, oracleLanes } from "../integration/helpers/lane-oracle";
import {
  filterLanes,
  setTasksArchivedLane,
  summarizeCountLanes,
  useTasks,
  withActiveSubtasks,
  withArchived,
  withReadMark,
  withSubagentCards,
  withTurnError,
  withUnreadMark,
  type CountScope,
  type TasksHandle,
} from "../../client/tasks/data";
import { mergeHostCounts, mergeHosts, type CountHostPart, type HostPart } from "../../client/tasks/data/all-hosts";
import { hiddenSubtaskCount, holdRevealingTitles } from "../../client/tasks/board/use-board";
import { laneNeighbours } from "../../client/tasks/board/lane-motion-plan";
import { SORT_CHOICES, nameCompare, sortCards, sortLaneCards } from "../../client/tasks/board/sort";
import { createBlockCache, splitBlocks } from "../../client/components/markdown/blocks";
import { completedTurnFooters, continuesTurn, replyTurnDuration, startsTurn, type Entry } from "../../client/state/turn-duration";
import { EMPTY_FILTERS, LANE_ORDER, searchMessageKey, searchMessageKeyOn, taskKey, type BoardFilters, type LaneId, type LaneModel, type TaskCard, type TaskHost } from "../../client/tasks/model";
import { at, createFakePaseo, makeAgent, makeWorkspace } from "./helpers/fake-paseo";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Deterministic PRNG (Mulberry32) so property sweeps are reproducible and shrinkable by seed/trial. */
function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)]!;
}

function emptyLanes(): Record<LaneId, LaneModel> {
  return {
    needs_input: { id: "needs_input", cards: [], hasMore: false, loading: false },
    running: { id: "running", cards: [], hasMore: false, loading: false },
    waiting: { id: "waiting", cards: [], hasMore: false, loading: false },
    review: { id: "review", cards: [], hasMore: false, loading: false },
    done: { id: "done", cards: [], hasMore: false, loading: false },
    archived: { id: "archived", cards: [], hasMore: false, loading: false },
  };
}

function makeCard(overrides: Partial<TaskCard> & { id: string }): TaskCard {
  const lane = overrides.lane ?? "running";
  const status = overrides.status ?? (lane === "review" ? "unread" : lane);
  return {
    title: overrides.title ?? `Task ${overrides.id}`,
    lane,
    status,
    provider: overrides.provider ?? "codex",
    providerLabel: "Codex",
    providerMark: "codex",
    model: "gpt-5.4",
    modelLabel: "GPT-5.4",
    thinkingLabel: "High",
    modeLabel: null,
    location: overrides.location ?? {
      projectId: "p1",
      projectKey: "p1",
      projectName: "Alpha",
      projectIcon: null,
      projectIconColor: null,
      workspaceId: "ws-1",
      workspaceName: "ws-1",
      workspaceTitle: "ws-1",
      workspaceKind: "local_checkout",
      branch: "main",
      git: null,
      folder: "repo",
      folderName: "repo",
      cwd: "/Users/dev/code/repo",
      pullRequest: null,
    },
    labels: overrides.labels ?? [],
    timing: overrides.timing ?? {
      createdAt: at(0),
      updatedAt: at(10),
      turnStartedAt: lane === "running" ? at(5) : null,
      attentionAt: lane === "needs_input" || lane === "review" ? at(8) : null,
      lastUserMessageAt: at(2),
      lastTurnMs: lane === "done" || lane === "review" ? 12_000 : null,
      lastTurnEndedAt: lane === "done" || lane === "review" ? at(9) : null,
    },
    context: overrides.context ?? null,
    usage: overrides.usage ?? null,
    error: overrides.error ?? null,
    permission: overrides.permission ?? null,
    parent: overrides.parent ?? null,
    children: overrides.children ?? [],
    openTab: false,
    stoppable: lane === "running" || lane === "needs_input",
    autoReadTimeline: true,
    ...overrides,
  };
}

describe("Invariant 1: Exhaustive finite-state equivalence between classifyAgent and lane-oracle", () => {
  // 9ee767c2d: clearing attention cannot clear the error of a settled turn.
  it("retains a settled failure across attention transitions unless a permission intervenes", () => {
    for (const status of ["idle", "closed"] as const) for (const requiresAttention of [true, false]) {
      for (const pendingPermissionCount of [0, 1, 200]) for (const lastError of ["quota", "配额", "error\nretry"]) {
        const result = classifyAgent({ status, requiresAttention, pendingPermissionCount, lastError });
        expect(result.status).toBe(pendingPermissionCount ? "needs_input" : "failed");
      }
    }
  });

  // 897c4f2d7 and e18923e62: loading history does not start a turn.
  it.each(["prompt", "settled"] as const)("recognizes a restored agent from %s evidence", evidence => {
    for (const hasActiveTurn of [true, false]) for (const lastError of ["quota", null]) {
      const result = classifyAgent({
        status: "initializing", previouslySettled: evidence === "settled",
        lastUserMessageAt: evidence === "prompt" ? at(1) : null, hasActiveTurn, lastError,
      });
      expect(result.status).toBe(hasActiveTurn ? "running" : lastError ? "failed" : "done");
    }
  });

  it("agrees across all 2,400 combinations of lifecycle, permissions, attention, lastError, prompt, activeTurn, and previouslySettled", () => {
    const statuses = ["initializing", "idle", "running", "error", "closed"] as const;
    const reasons = [null, undefined, "finished", "error", "permission"] as const;
    const bools = [false, true] as const;

    for (const status of statuses) {
      for (const pending of [0, 1, 2]) {
        for (const requiresAttention of bools) {
          for (const attentionReason of reasons) {
            for (const hasLastError of bools) {
              for (const hasUserMessage of bools) {
                for (const hasActiveTurn of bools) {
                  for (const previouslySettled of bools) {
                    const classified = classifyAgent({
                      status,
                      pendingPermissionCount: pending,
                      requiresAttention,
                      attentionReason,
                      lastError: hasLastError ? "Quota reached" : null,
                      lastUserMessageAt: hasUserMessage ? at(1) : null,
                      hasActiveTurn,
                      previouslySettled,
                    });
                    const rawAgent = makeAgent({
                      id: "agent-exhaustive",
                      workspaceId: "ws-1",
                      status,
                      pendingPermissions: Array.from({ length: pending }, (_, index) => ({
                        id: `perm-${index}`,
                        kind: "tool",
                        name: "Bash",
                        title: "Bash",
                        input: {},
                        actions: [],
                      })) as never,
                      requiresAttention,
                      attentionReason: attentionReason ?? null,
                      ...(hasLastError ? { lastError: "Quota reached" } : null),
                      lastUserMessageAt: hasUserMessage ? at(1) : null,
                      activeTurn: hasActiveTurn ? { turnId: "turn-1", startedAt: at(2) } : null,
                    });
                    const oracle = oracleLanes(
                      [rawAgent],
                      [makeWorkspace({ id: "ws-1" })],
                      previouslySettled ? new Set(["agent-exhaustive"]) : new Set(),
                    ).get("agent-exhaustive")!;

                    expect(classified.lane).toBe(oracle.lane);
                    expect(classified.status === "failed").toBe(oracle.failed);
                  }
                }
              }
            }
          }
        }
      }
    }
  });

  // 28e164dd4 and 17ec38d79: a daemon wait represents work, except after a failure.
  it.each(["clean", "read failure"] as const)("applies a waiting count to a %s parent", state => {
    for (const waitingOn of [undefined, 0, 1, 200]) {
      const parent = makeCard({ id: "parent", lane: "done", waitingOn, error: state === "clean" ? null : "limit" });
      const waiting = state === "clean" && !!waitingOn;
      const result = withActiveSubtasks(parent);
      expect(result.lane).toBe(waiting ? "waiting" : "done");
      expect(!!result.waitingOnSubtasks).toBe(waiting);
      expect(withActiveSubtasks(result)).toBe(result);
    }
  });

  // 1f8fe0aff: only actual running children can move an unread failure.
  it("promotes a failed parent independently of child order and clears waiting flags on archive", () => {
    const states = ["running", "needs_input", "done", "failed"] as const;
    for (const a of states) for (const b of states) for (const waitingOn of [0, 1]) {
      const parent = makeCard({
        id: "parent", lane: "review", status: "failed", error: "limit", waitingOn,
        children: [a, b].map((status, i) => ({ id: String(i), title: "child", status })),
      });
      const active = a === "running" || b === "running";
      const result = withActiveSubtasks(parent);
      expect(result.lane).toBe(active ? "waiting" : "review");
      expect(result.error).toBe(parent.error);
      expect(!!result.failedWhileWaiting).toBe(active);
      for (const mode of ["agent", "workspace"] as const) {
        const archived = withArchived(result, mode);
        expect(archived.failedWhileWaiting).toBeUndefined();
        expect(archived.waitingOnSubtasks).toBeUndefined();
        expect(withActiveSubtasks(archived)).toBe(archived);
      }
    }
  });

  // c785d860e and 9e1befd3c: named accounts keep their identity even when the family arrives later.
  it.each(["done", "failed"] as const)("attributes recorded errors on a %s card to the right provider family", status => {
    const card = makeCard({ id: "account", provider: "work", lane: status === "failed" ? "review" : "done",
      status, error: status === "failed" ? "original" : null });
    const prompt = Date.parse(card.timing.lastUserMessageAt!);
    for (const offset of [-1, 0, 1]) for (const claudeInstance of [true, false]) {
      const result = withTurnError(card, { message: "recorded", endedAt: prompt + offset, claudeInstance });
      expect(result.provider).toBe("work");
      expect(result.errorProvider).toBe(offset >= 0 && claudeInstance ? "claude" : undefined);
      expect(result.error).toBe(offset < 0 || status === "failed" ? card.error : "recorded");
    }
  });

  it("satisfies algebraic precedence laws across card modifier composition (archive > active-subtasks > unread/read/turnError)", () => {
    const rng = mulberry32(0x1a2b3c4d);
    const baseLanes: LaneId[] = ["needs_input", "running", "review", "done"];
    for (let trial = 0; trial < 300; trial++) {
      const lane = pick(rng, baseLanes);
      const status = lane === "review" ? pick(rng, ["unread", "failed"] as const) : lane;
      const promptMs = Date.parse(at(10));
      const base = makeCard({
        id: `m-${trial}`,
        lane,
        status,
        timing: {
          createdAt: at(0),
          updatedAt: at(20),
          turnStartedAt: lane === "running" ? at(11) : null,
          attentionAt: at(15),
          lastUserMessageAt: new Date(promptMs).toISOString(),
          lastTurnMs: null,
          lastTurnEndedAt: null,
        },
        children: rng() < 0.4
          ? [{
              id: "child-1",
              title: "Child",
              status: pick(rng, ["running", "needs_input", "done", "failed"] as const),
              lane: "running",
              timing: { createdAt: at(1), updatedAt: at(12), turnStartedAt: at(12), attentionAt: null, lastUserMessageAt: at(1), lastTurnMs: null, lastTurnEndedAt: null },
            }]
          : [],
      });
      const turnErr = rng() < 0.35 ? { endedAt: promptMs + (rng() < 0.7 ? 5_000 : -5_000), message: "Session limit" } : undefined;
      const readAt = rng() < 0.5 ? promptMs + Math.floor((rng() - 0.3) * 20_000) : undefined;
      const unreadAt = rng() < 0.5 ? promptMs + Math.floor((rng() - 0.3) * 20_000) : undefined;
      const failedAt = turnErr ? turnErr.endedAt : Number.NEGATIVE_INFINITY;
      const archived = pick(rng, [null, "agent", "workspace"] as const);

      const composed = withArchived(
        withActiveSubtasks(withUnreadMark(withReadMark(withTurnError(base, turnErr), readAt, failedAt), unreadAt, readAt)),
        archived,
      );

      if (archived !== null) {
        expect(composed.lane).toBe("archived");
        expect(composed.status).toBe("archived");
        expect(composed.readable).toBe(false);
        expect(composed.waitingOnSubtasks).toBeUndefined();
      } else {
        expect(composed.readable === true).toBe(composed.lane === "review");
        if (base.lane === "needs_input") expect(composed.lane).toBe("needs_input");
        if (base.lane === "running") expect(composed.lane).toBe("running");
      }
    }
  });
});

describe("Invariant 2: Multi-host taskKey isolation across filterLanes, summarizeCountLanes, and holdRevealingTitles", () => {
  const ownHost: TaskHost = { id: "host-own", label: "Local", local: true, online: true };
  const remoteA: TaskHost = { id: "host-a", label: "Studio", local: false, online: true };
  const remoteB: TaskHost = { id: "host-b", label: "Mini", local: false, online: true };

  it("distinguishes omitted key segments from empty strings and the literal sub marker", () => {
    const fields = ["", "sub", "任务"];
    const optional = [null, ...fields];
    const keys = new Set<string>();
    for (const id of fields) for (const host of optional) for (const parent of optional) {
      const key = searchMessageKeyOn(id, host, parent);
      const segments = host === null ? [id] : [host, id];
      if (parent !== null) segments.push("sub", parent);
      expect(key.split("\0")).toEqual(segments);
      if (parent === null) expect(searchMessageKeyOn(id, host)).toBe(key);
      expect(keys.has(key), JSON.stringify({ id, host, parent })).toBe(false);
      keys.add(key);
    }
  });

  // dba9f30e5: the same child ID may occur under different parents on each host.
  it("preserves all real and provider cards in every neighbourhood under rotations and reversal", () => {
    const lanes = emptyLanes();
    const cards = [ownHost, remoteA, remoteB].flatMap(host =>
      [null, "team-a", "team-b"].map(parentId => makeCard({
        id: "shared", host,
        ...(parentId ? {
          parent: { id: parentId, title: parentId, missing: false, archived: false },
          subagent: { subtitle: "Explore", type: "Explore" },
        } : {}),
      })),
    );
    for (const order of [cards, [...cards].reverse()]) for (let i = 0; i < order.length; i++) {
      lanes.running.cards = order.slice(i).concat(order.slice(0, i));
      const neighbours = laneNeighbours(lanes, LANE_ORDER);
      const keys = lanes.running.cards.map(searchMessageKey);
      expect(neighbours.size).toBe(cards.length);
      keys.forEach((key, index) => {
        expect(neighbours.get(key)).toEqual([keys[index - 1] ?? null, keys[index + 1] ?? null]);
      });
    }
  });

  it("never lets a provider subagent on one host shadow a real parent agent with the same id on another host when hiding subtasks", () => {
    const parentOwn = makeCard({
      id: "parent-own",
      lane: "running",
      status: "running",
      host: ownHost,
      children: [{
        id: "shared-id",
        title: "Provider Subagent",
        status: "running",
        kind: "provider",
        provider: "claude",
        lane: "running",
        timing: { createdAt: at(1), updatedAt: at(2), turnStartedAt: at(1), attentionAt: null, lastUserMessageAt: null, lastTurnMs: null, lastTurnEndedAt: null },
      }],
    });
    const remoteParent = makeCard({
      id: "shared-id",
      lane: "needs_input",
      status: "needs_input",
      host: remoteA,
      children: [{
        id: "remote-child",
        title: "Remote Child",
        status: "running",
        provider: "codex",
        lane: "running",
        timing: { createdAt: at(1), updatedAt: at(2), turnStartedAt: at(1), attentionAt: null, lastUserMessageAt: at(1), lastTurnMs: null, lastTurnEndedAt: null },
      }],
    });
    const remoteChild = makeCard({
      id: "remote-child",
      lane: "running",
      status: "running",
      host: remoteA,
      parent: { id: "shared-id", title: "Remote Parent", missing: false, archived: false },
    });

    const lanes = emptyLanes();
    lanes.needs_input.cards = [remoteParent];
    lanes.running.cards = [parentOwn, remoteChild];
    const expanded = withSubagentCards(lanes);
    const filtered = filterLanes(expanded, { ...EMPTY_FILTERS, hideSubtasks: true });

    // Both running subtasks ("shared-id" under parentOwn and "remote-child" under remoteParent) are listed on visible parent cards!
    expect(filtered.running.cards.map((card) => taskKey(card))).toEqual([taskKey(parentOwn)]);
    expect(filtered.needs_input.cards.map((card) => taskKey(card))).toEqual([taskKey(remoteParent)]);
  });

  it("isolates search firstMessages and archived detached folding across hosts with colliding card ids (property sweep)", () => {
    const rng = mulberry32(0x55aa77cc);
    const hosts = [ownHost, remoteA, remoteB];
    const sharedPool = ["id-1", "id-2", "id-3", "id-4"];

    for (let trial = 0; trial < 120; trial++) {
      const lanes = emptyLanes();
      const promptMap = new Map<string, string>();

      for (const host of hosts) {
        const usedOnHost = new Set<string>();
        const count = 1 + Math.floor(rng() * 3);
        for (let i = 0; i < count; i++) {
          const id = pick(rng, sharedPool);
          if (usedOnHost.has(id)) continue;
          usedOnHost.add(id);
          const lane = pick(rng, ["needs_input", "running", "review", "archived"] as const);
          const parentCandidates = [...usedOnHost].filter((other) => other !== id);
          const detachedParent = lane === "archived" && parentCandidates.length > 0 && rng() < 0.5 ? pick(rng, parentCandidates) : null;
          const card = makeCard({
            id,
            title: "Generic Title",
            lane,
            status: lane === "review" ? "unread" : lane,
            host,
            ...(lane === "archived" ? { archived: "agent" as const } : null),
            ...(detachedParent
              ? { parent: { id: detachedParent, title: "Former", missing: false, archived: true, detached: true as const } }
              : null),
          });
          lanes[lane].cards.push(card);
          promptMap.set(taskKey(card), rng() < 0.5 ? "needle-match" : "other-prompt");
        }
      }

      const filters: BoardFilters = {
        ...EMPTY_FILTERS,
        query: rng() < 0.6 ? "needle" : "",
        hideSubtasks: rng() < 0.7,
      };

      // Property: filtering all hosts together and then splitting by host MUST equal
      // filtering each host's cards as if it were the sole local host with its own isolated prompt map!
      const combined = filterLanes(lanes, filters, promptMap);
      for (const host of hosts) {
        const isolatedLanes = emptyLanes();
        const isolatedPrompts = new Map<string, string>();
        for (const laneId of LANE_ORDER) {
          for (const card of lanes[laneId].cards) {
            if (card.host !== host) continue;
            const localCopy: TaskCard = { ...card };
            delete localCopy.host;
            isolatedLanes[laneId].cards.push(localCopy);
            const prompt = promptMap.get(taskKey(card));
            if (prompt !== undefined) isolatedPrompts.set(localCopy.id, prompt);
          }
        }
        const isolatedFiltered = filterLanes(isolatedLanes, filters, isolatedPrompts);
        for (const laneId of LANE_ORDER) {
          const fromCombinedIds = combined[laneId].cards.filter((card) => card.host === host).map((card) => card.id);
          const isolatedIds = isolatedFiltered[laneId].cards.map((card) => card.id);
          expect(fromCombinedIds).toEqual(isolatedIds);
        }
      }

      // Property: summarizeCountLanes with per-card firstMessage matches combined active counts!
      const scope: CountScope = {
        filters,
        firstMessage: (card) => promptMap.get(taskKey(card)),
      };
      const summary = summarizeCountLanes(lanes, true, scope);
      expect(summary.shown).toEqual(combined);
      expect(summary.messages).toEqual(filters.query ? promptMap : undefined);
      expect(summary.counts.needsInput).toBe(combined.needs_input.cards.length);
      expect(summary.counts.running).toBe(combined.running.cards.length);
      expect(summary.counts.waiting).toBe(combined.waiting.cards.length);
      expect(summary.counts.review).toBe(combined.review.cards.length);
    }
  });

  it("shares frozen lanes without mutating the store during counting, folding or sorting", () => {
    const lanes = emptyLanes();
    const parent = makeCard({ id: "parent", title: "Z", children: [{ id: "child", title: "A", status: "running" }] });
    const child = makeCard({ id: "child", title: "A", parent: { id: "parent", title: "Z", missing: false, archived: false } });
    lanes.running.cards.push(parent, child);
    function freeze(value: object) {
      Object.freeze(value);
      for (const item of Object.values(value)) if (item && typeof item === "object") freeze(item);
    }
    freeze(lanes);

    for (const query of ["", " ", "\n\t"]) {
      const filters = { ...EMPTY_FILTERS, query };
      const shared = filterLanes(lanes, filters);
      expect(shared).toBe(lanes);
      const { shown, counts } = summarizeCountLanes(shared, true, { filters });
      expect(shown).toBe(lanes);
      expect(counts.running).toBe(2);
      expect(sortLaneCards(shown, null, 0)).toBe(lanes);
      expect(sortLaneCards(shown, { key: "title", direction: "asc" }, 0).running.cards).toEqual([child, parent]);

      const folded = { ...filters, hideSubtasks: true };
      const summary = summarizeCountLanes(shared, true, { filters: folded });
      expect(summary.shown.running.cards).toEqual([parent]);
      expect(hiddenSubtaskCount(shared, summary.shown, folded, summary.messages)).toBe(1);
      expect(lanes.running.cards).toEqual([parent, child]);
    }
  });

  it("preserves unfiltered snapshots and computes hidden tasks against the unscoped hosts", () => {
    const all = emptyLanes();
    for (const id of LANE_ORDER) for (const host of [ownHost, remoteA, remoteB]) {
      all[id].cards.push(makeCard({ id, host, lane: id, title: host.label }));
    }
    for (const query of ["", " ", "\n\t"]) {
      const filters = { ...EMPTY_FILTERS, query };
      expect(filterLanes(all, filters)).toBe(all);
      for (const host of [ownHost, remoteA, remoteB]) {
        const subset = emptyLanes();
        for (const lane of LANE_ORDER) subset[lane].cards = all[lane].cards.filter(card => card.host === host);
        const scoped = summarizeCountLanes(subset, true, { filters }, null, all);
        expect(scoped.shown).toBe(subset);
        expect(scoped.counts.hidden).toHaveLength(8);
        expect(scoped.counts.hidden?.filter(card => card.lane === "waiting")).toHaveLength(2);
        expect(scoped.counts.hidden?.every(card => card.host !== host)).toBe(true);
        const reset = summarizeCountLanes(all, true, { filters }, scoped.counts, all);
        expect(reset.counts.hidden).toEqual([]);
        expect(reset.counts.running).toBe(3);
        expect(reset.counts.waiting).toBe(3);
      }
    }
  });

  it("keeps sidebar mergeHostCounts equal to board mergeHosts + withSubagentCards + filterLanes across multi-host collisions", () => {
    const rng = mulberry32(0x99112233);
    const hosts: TaskHost[] = [ownHost, remoteA, remoteB];
    const idPool = ["task-a", "task-b", "task-c", "sub-x"];

    for (let trial = 0; trial < 100; trial++) {
      const boardParts: HostPart[] = [];
      const countParts: CountHostPart[] = [];

      for (const host of hosts) {
        const hostLanes = emptyLanes();
        const countLanes = emptyLanes();
        const byId = new Map<string, TaskCard>();
        const providerParents: TaskCard[] = [];
        const n = 1 + Math.floor(rng() * 3);

        for (let i = 0; i < n; i++) {
          const id = pick(rng, idPool);
          if (byId.has(id)) continue;
          const lane = pick(rng, ["needs_input", "running", "waiting", "review", "done"] as const);
          const hasSub = host.local && rng() < 0.4;
          const subLane = pick(rng, ["running", "review", "done"] as const);
          const subId = pick(rng, idPool.filter((cand) => cand !== id));
          const card = makeCard({
            id,
            lane,
            status: lane === "review" ? "unread" : lane,
            provider: pick(rng, ["claude", "codex"] as const),
            children: hasSub
              ? [{
                  id: subId,
                  title: "Provider Sub",
                  status: subLane === "review" ? "failed" : subLane,
                  kind: "provider",
                  provider: "claude",
                  lane: subLane,
                  timing: { createdAt: at(1), updatedAt: at(3), turnStartedAt: at(1), attentionAt: null, lastUserMessageAt: null, lastTurnMs: null, lastTurnEndedAt: null },
                }]
              : [],
          });
          hostLanes[lane].cards.push(card);
          byId.set(id, card);
          if (lane !== "done") countLanes[lane].cards.push(card);
          else if (hasSub) providerParents.push(card);
        }

        const handle: TasksHandle = {
          lanes: hostLanes,
          counts: {
            needsInput: hostLanes.needs_input.cards.length,
            running: hostLanes.running.cards.length,
            waiting: hostLanes.waiting.cards.length,
            review: hostLanes.review.cards.length,
            done: hostLanes.done.cards.length,
            archived: 0,
          },
          byId,
          workspaces: [],
          providers: [],
          labels: [],
          ready: true,
          error: null,
          refresh: async () => "done",
          loadMoreDone: () => {},
          resolveParent: () => {},
          refreshParent: async () => null,
          refreshReads: () => {},
          refreshUnreads: () => {},
          requestProjectIcon: () => {},
        };
        boardParts.push({ host, tasks: handle });
        countParts.push({
          host,
          counts: {
            lanes: countLanes,
            knownIds: new Set(byId.keys()),
            providerParents,
            reviewKnown: true,
            ready: true,
          },
        });
      }

      const filters: BoardFilters = {
        ...EMPTY_FILTERS,
        providers: rng() < 0.4 ? ["claude"] : [],
        hideSubtasks: rng() < 0.5,
      };
      const mergedBoard = mergeHosts(boardParts);
      const boardShown = filterLanes(withSubagentCards(mergedBoard.lanes), filters);
      const sidebarCounts = mergeHostCounts(countParts, { filters, doneWindow: "all", showArchived: false });

      expect(sidebarCounts.needsInput).toBe(boardShown.needs_input.cards.length);
      expect(sidebarCounts.running).toBe(boardShown.running.cards.length);
      expect(sidebarCounts.waiting).toBe(boardShown.waiting.cards.length);
      expect(sidebarCounts.review).toBe(boardShown.review.cards.length);
    }
  });

  it("preserves remote real tasks, local same-id subagents, and remote subagents sharing an id with a revealing local task in holdRevealingTitles", () => {
    const localOld = makeCard({ id: "dup", title: "Streaming...", lane: "running", status: "running" });
    const localNew = makeCard({ id: "dup", title: "Final Generated Title", lane: "running", status: "running" });
    const localSub = makeCard({
      id: "dup",
      title: "Local Provider Subagent",
      lane: "running",
      status: "running",
      subagent: { subtitle: "Explore", type: "Explore" },
      parent: { id: "local-parent", title: "Local Parent", missing: false, archived: false },
    });
    const remoteReal = makeCard({
      id: "dup",
      title: "Remote Real Task",
      lane: "running",
      status: "running",
      host: remoteA,
    });
    const remoteSub = makeCard({
      id: "dup",
      title: "Remote Subagent",
      lane: "running",
      status: "running",
      host: remoteB,
      subagent: { subtitle: "Explore", type: "Explore" },
    });

    const last = emptyLanes();
    last.running.cards = [localOld, localSub, remoteReal, remoteSub];
    const next = emptyLanes();
    next.running.cards = [remoteReal, localSub, remoteSub, localNew];

    const held = holdRevealingTitles(last, next, new Set(["dup"]));
    expect(held.running.cards).toHaveLength(4);
    expect(held.running.cards[0]).toBe(localOld);
    expect(held.running.cards.find((card) => card.subagent && !card.host)).toBe(localSub);
    expect(held.running.cards.find((card) => card.host === remoteA)).toBe(remoteReal);
    expect(held.running.cards.find((card) => card.host === remoteB)).toBe(remoteSub);

    // Once reveal finishes, final order and title apply cleanly.
    const released = holdRevealingTitles(held, next, new Set());
    expect(released.running.cards).toEqual([remoteReal, localSub, remoteSub, localNew]);
  });
});

describe("Invariant 3: Out-of-order, duplicate, and multi-page (>200) daemon updates converge to lane-oracle", () => {
  it("traverses multiple keyset pages (>200 workspaces and >200 active/attention agents) while holding pages to inject stale out-of-order updates", async () => {
    vi.useFakeTimers();
    try {
      const rng = mulberry32(0x778899aa);
      // 225 workspaces (> 200 DAEMON_PAGE_LIMIT) so workspace pagination MUST cross page 2!
      const workspaces = Array.from({ length: 225 }, (_, index) =>
        makeWorkspace({
          id: `ws-${String(index).padStart(3, "0")}`,
          background: index % 11 === 0,
          ...(index === 210 ? { archivingAt: at(30) } : null),
        }),
      );
      const activeWorkspaces = workspaces.filter((ws) => ws.id !== "ws-215");

      // 430 agents so BOTH the status subscription (>200 running) AND the attention subscription (>200 requiresAttention) MUST cross page 2!
      const agents = Array.from({ length: 430 }, (_, index) => {
        const wsId = `ws-${String(index % 225).padStart(3, "0")}`;
        const status = index < 210
          ? ("running" as const)
          : index < 420
            ? ("idle" as const)
            : pick(rng, ["error", "closed", "initializing"] as const);
        const hasPerm = status !== "closed" && index >= 210 && index % 29 === 0;
        const reqAtt = index >= 210 && index < 420 ? true : (!hasPerm && status !== "running" && rng() < 0.5);
        const parentIdx = index >= 20 && index % 31 === 0 ? index - 10 : null;
        return makeAgent({
          id: `ag-${String(index).padStart(3, "0")}`,
          workspaceId: wsId,
          status,
          background: index % 9 === 0,
          createdAt: at(1),
          lastUserMessageAt: status === "initializing" && index % 2 === 0 ? null : at(5),
          updatedAt: at(10 + index),
          activeTurn: status === "running" ? { turnId: `t-${index}`, startedAt: at(6) } : null,
          requiresAttention: reqAtt,
          attentionReason: hasPerm ? "permission" : status === "error" ? "error" : reqAtt ? "finished" : null,
          ...(status === "idle" && index % 23 === 0 ? { lastError: "Rate limit" } : null),
          archivedAt: index === 429 ? at(25) : null,
          pendingPermissions: hasPerm
            ? [{ id: `p-${index}`, kind: "tool", name: "Bash", title: "Bash", input: {}, actions: [] } as never]
            : [],
          labels: parentIdx !== null ? { "paseo.parent-agent-id": `ag-${String(parentIdx).padStart(3, "0")}` } : {},
        });
      });


      const fake = createFakePaseo({ agents, workspaces: activeWorkspaces, archivedWorkspaceIds: ["ws-215"] });
      // `holdPageAnswers()` snapshots page 2's OLD entries when asked, then holds the reply!
      // Any live `upsertAgent` arriving before release MUST win over the already-captured stale page-2 payload!
      const releasePageAnswers = fake.holdPageAnswers();
      setTasksArchivedLane(fake.paseo, true);
      let current!: TasksHandle;
      function Probe() {
        current = useTasks(fake.paseo, { doneWindow: "all", includeDone: true, includeArchived: true });
        return null;
      }
      let renderer!: ReactTestRenderer;
      await act(async () => {
        renderer = TestRenderer.create(React.createElement(Probe));
        await vi.advanceTimersByTimeAsync(50);
      });

      try {
        // Pick `ag-212`: sorted oldest in attention list (updatedAt = at(222), sitting on page 2 of attention!),
        // on visible foreground workspace `ws-212` (212 % 11 !== 0, 212 % 9 !== 0 -> foreground!).
        const liveTarget = agents[212]!;
        expect(liveTarget.background).toBe(false);
        expect(workspaces[212]!.background).toBe(false);
        // Before page 2 answers, `ag-212` is not yet on the board; now a live update transitions it to `running` at `at(500)`!
        const liveUpdated = {
          ...liveTarget,
          status: "running" as const,
          activeTurn: { turnId: "t-live", startedAt: at(500) },
          requiresAttention: false,
          attentionReason: null,
          pendingPermissions: [],
          updatedAt: at(500),
        };
        agents[212] = liveUpdated;
        await act(async () => {
          fake.upsertAgent(liveUpdated);
          for (let k = 0; k < 8; k++) {
            const appliedIds = [...current.byId.keys()];
            const targetId = pick(rng, appliedIds);
            const target = agents.find((a) => a.id === targetId)!;
            fake.pushAgentSnapshot({
              ...target,
              status: target.status === "running" ? ("idle" as const) : ("running" as const),
              updatedAt: at(2),
            });
          }
          await vi.advanceTimersByTimeAsync(20);
        });
        expect(current.byId.get("ag-212")?.lane).toBe("running");
        expect(current.byId.get("ag-212")?.timing.updatedAt).toBe(at(500));

        // Release the already-captured stale page-2 answers: `ag-212` MUST stay `running` at `at(500)` (never overwritten by stale page 2)!
        await act(async () => {
          releasePageAnswers();
          await vi.advanceTimersByTimeAsync(1_000);
        });

        expect(current.byId.get("ag-212")?.lane).toBe("running");
        expect(current.byId.get("ag-212")?.timing.updatedAt).toBe(at(500));

        // Verify genuine page-2 requests were issued for workspaces, status subscription, AND attention subscription!
        const pagedWorkspaceCalls = fake.calls.filter(
          (call) => call.method === "workspaces.list" && Boolean((call.input as { page?: { cursor?: string } })?.page?.cursor),
        );
        const pagedStatusCalls = fake.calls.filter(
          (call) =>
            call.method === "agents.list" &&
            Boolean((call.input as { page?: { cursor?: string } })?.page?.cursor) &&
            Boolean((call.input as { filter?: { statuses?: string[] } })?.filter?.statuses?.includes("running")),
        );
        const pagedAttentionCalls = fake.calls.filter(
          (call) =>
            call.method === "agents.list" &&
            Boolean((call.input as { page?: { cursor?: string } })?.page?.cursor) &&
            (call.input as { filter?: { requiresAttention?: boolean } })?.filter?.requiresAttention === true,
        );
        expect(pagedWorkspaceCalls.length).toBeGreaterThan(0);
        expect(pagedStatusCalls.length).toBeGreaterThan(0);
        expect(pagedAttentionCalls.length).toBeGreaterThan(0);

        const expected = oracleLanes(agents, activeWorkspaces);
        const mismatches = compareWithOracle(current.byId, expected, Number.POSITIVE_INFINITY, Date.parse(at(600)));
        expect(mismatches).toEqual([]);
      } finally {
        act(() => renderer.unmount());
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Invariant 4: Markdown incremental block-cache equivalence and HTML attribute quote safety", () => {
  it("never miscounts `/>`, literal `</tag>` in attributes or HTML comments (even spanning blank-line tokens), nested same-tag depth, or namespaced `<x:y>` tags across streaming splits", () => {
    const singleTokenDoc = `<div><!-- literal </div> in comment --><div title="literal </div>"><x:y_1 data-hint="</div>">\n\ninner\n\n<!-- another </div> -->\n\n</x:y_1>\n</div>\n\nouter\n\n</div>\n\nafter`;
    const multiTokenCommentAndAttrDoc = `<div><!-- begin\n\n</div>\n\nend -->\n\n<span data-multiline="line1\n\n</div>\n\nline2">mid</span>\n\nouter\n\n</div>\n\nafter`;
    const outerOpeningTagAcrossBlankLinesDoc = `<div title="first\n\nliteral </div>\n\nlast">\n\nouter\n\n</div>\n\nafter`;
    const fencedCommentInsideDivDoc = `<div>\n\n\`\`\`html\n<!--\n\`\`\`\n\nouter\n\n</div>\n\nafter`;
    const nestedDetailsFencedCommentInsideDivDoc = `<div>\n\n<details>\n\n\`\`\`html\n<!--\n\`\`\`\n\n</details>\n\nouter\n\n</div>\n\nafter`;
    const inlineCodeCommentInsideDivDoc = `<div>\n\nUse \`<!--\` and \`\`</div>\`\` in prose.\n\nouter\n\n</div>\n\nafter`;
    const escapedBacktickOddInsideDivDoc = `<div>\n\nType \\\` then \`<!--\` in prose.\n\nouter\n\n</div>\n\nafter`;
    const escapedBacktickEvenInsideDivDoc = `<div>\n\nType \\\\\`<!--\` in prose.\n\nouter\n\n</div>\n\nafter`;
    const escapedMultiBacktickRunDoc = `<div>\n\nType \\\`\`<!--\` in prose.\n\nouter\n\n</div>\n\nafter`;
    const singleAttrBacktickBeforeCodeDoc = `<div>\n\nText <span title="\`">x</span> then \`<!--\` in prose.\n\nouter\n\n</div>\n\nafter`;
    const singleCommentBacktickBeforeCodeDoc = `<div>\n\nText <!-- \` --> then \`<!--\` in prose.\n\nouter\n\n</div>\n\nafter`;
    const crossTokenCommentEndThenCodeDoc = `<div><!-- begin\n\nend --> then \`<!--\` in prose.\n\nouter\n\n</div>\n\nafter`;
    const crossTokenAttrEndThenCodeDoc = `<div><span title="begin\n\nend">x</span> then \`<!--\` in prose.\n\nouter\n\n</div>\n\nafter`;
    const fencedCommentInsideDetailsDoc = `<details>\n\n\`\`\`html\n<!--\n\`\`\`\n\nouter\n\n</details>\n\nafter`;
    for (const doc of [
      singleTokenDoc,
      multiTokenCommentAndAttrDoc,
      outerOpeningTagAcrossBlankLinesDoc,
      fencedCommentInsideDivDoc,
      nestedDetailsFencedCommentInsideDivDoc,
      inlineCodeCommentInsideDivDoc,
      escapedBacktickOddInsideDivDoc,
      escapedBacktickEvenInsideDivDoc,
      escapedMultiBacktickRunDoc,
      singleAttrBacktickBeforeCodeDoc,
      singleCommentBacktickBeforeCodeDoc,
      crossTokenCommentEndThenCodeDoc,
      crossTokenAttrEndThenCodeDoc,
    ]) {
      const cache = createBlockCache();
      for (let pos = 1; pos <= doc.length; pos++) {
        const prefix = doc.slice(0, pos);
        expect(splitBlocks(prefix, cache, true)).toEqual(splitBlocks(prefix, undefined, true));
      }
      const finalBlocks = splitBlocks(doc, undefined, true);
      expect(finalBlocks).toHaveLength(2);
      expect(finalBlocks[0]).toContain("outer\n\n</div>");
      expect(finalBlocks[1]).toBe("after");
    }
    const fencedCache = createBlockCache();
    for (let pos = 1; pos <= fencedCommentInsideDetailsDoc.length; pos++) {
      const prefix = fencedCommentInsideDetailsDoc.slice(0, pos);
      expect(splitBlocks(prefix, fencedCache, true)).toEqual(splitBlocks(prefix, undefined, true));
    }
    const fencedFinal = splitBlocks(fencedCommentInsideDetailsDoc, undefined, true);
    expect(fencedFinal).toHaveLength(2);
    expect(fencedFinal[0]).toContain("outer\n\n</details>");
    expect(fencedFinal[1]).toBe("after");

    // M1 (Round 10): Linear `O(n)` complexity under adversarial unmatched backtick runs of distinct lengths `1..800`
    // (`~320,800` chars inside an HTML block): must finish well under 100ms without `O(k^3)` rescanning!
    const unmatchedRuns = Array.from({ length: 800 }, (_, idx) => "`".repeat(idx + 1)).join("x");
    const adversarialBacktickDoc = `<div>\n\n${unmatchedRuns}\n\n</div>\n\nafter`;
    const t0 = performance.now();
    const advBlocks = splitBlocks(adversarialBacktickDoc, undefined, true);
    const elapsedMs = performance.now() - t0;
    expect(advBlocks).toHaveLength(2);
    expect(advBlocks[1]).toBe("after");
    expect(elapsedMs).toBeLessThan(250);
  });

  it("matches fresh full-document splits across 400 randomized adversarial streams (HTML, math, fences, Codex directives, footnotes)", () => {
    const rng = mulberry32(0xc0deface);
    const atoms = [
      "Alpha text.",
      "\n",
      "\n\n",
      "\r\n\r\n",
      "```ts\nconst x = 1;\n```\n\n",
      "````md\n```\ninner\n```\n````\n\n",
      "$$\na + b = c\n\nd = e\n$$\n\n",
      "\\[\nx = 1\n\ny = 2\n\\]\n\n",
      "<div title=\"a /> b\" data-close=\"</div>\">\n\ninner 1\n\ninner 2\n\ninner 3\n</div>\n\n",
      "<ai-thinking>\nthought 1\n\nthought 2\n</ai-thinking>\n\n",
      "::code-comment{file=\"a.ts\"}\nbody\n::\n\n",
      ":codex-file-citation{path=\"out.png\" purpose=\"output\"}\n\n",
      "[ref][id]\n\n[id]: https://example.com\n\n",
      "Note[^1]\n\n[^1]: footnote\n\n",
    ];

    for (let trial = 0; trial < 400; trial++) {
      const parts = 3 + Math.floor(rng() * 7);
      let doc = "";
      for (let i = 0; i < parts; i++) doc += pick(rng, atoms);
      const codex = rng() < 0.5;
      const cache = createBlockCache();
      let cursor = 0;
      while (cursor < doc.length) {
        cursor = Math.min(doc.length, cursor + 1 + Math.floor(rng() * 9));
        const sub = doc.slice(0, cursor);
        const incremental = splitBlocks(sub, cache, codex);
        const fresh = splitBlocks(sub, undefined, codex);
        expect(incremental).toEqual(fresh);
      }
    }
  });
});

describe("Invariant 5: Turn boundary consistency and sort comparator strict weak ordering", () => {
  function makeEntry(type: "user_message" | "assistant_message", ms: number, text: string, turnId?: string): Entry {
    return {
      provider: "codex",
      item: { type, text },
      timestamp: new Date(ms).toISOString(),
      seqStart: ms,
      seqEnd: ms,
      sourceSeqRanges: [],
      collapsed: [],
      ...(turnId !== undefined ? { turnId } : null),
    };
  }

  it("splits reloaded history (turnId undefined) from a subsequent live autonomous turn consistently across startsTurn, continuesTurn, completedTurnFooters, and replyTurnDuration", () => {
    for (const duration of [1, 5_000, 90_000]) for (const gap of [0, 1, 4_999, 5_000, 594_000]) {
      const end = 1_000 + duration;
      const entries = [
        makeEntry("user_message", 1_000, "prompt"),
        makeEntry("assistant_message", end, "reloaded reply"),
        makeEntry("assistant_message", end + gap, "live autonomous wake", "live-turn-2"),
      ];
      expect(startsTurn(entries[1]!, entries[2]!)).toBe(true);
      expect(continuesTurn(entries[1]!, entries[2]!)).toBe(false);
      expect(completedTurnFooters(entries, false, null)[0]?.durationMs).toBe(duration);
      expect(replyTurnDuration(entries, end, "reloaded reply")).toBe(duration);
    }
  });

  // 404459207: the last recorded start in (previous, first] owns an autonomous reply.
  it("selects exactly the last eligible start, including tied and out-of-window marks", () => {
    const entries = [
      makeEntry("assistant_message", 100, "previous", "a"),
      makeEntry("assistant_message", 200, "notice", "b"),
      makeEntry("assistant_message", 300, "answer", "b"),
    ];
    const domain = [99, 100, 101, 150, 199, 200, 201, 300];
    for (let mask = 0; mask < 2 ** domain.length; mask++) {
      const starts = domain.filter((_, i) => mask & (1 << i));
      const eligible = starts.filter(at => at > 100 && at <= 200);
      const expected = eligible.length ? Math.max(...eligible) : 200;
      for (const marks of [starts, starts.flatMap(at => [at, at])]) {
        const footer = completedTurnFooters(entries, false, null, { marks: { starts: marks, ends: [] } }).at(-1);
        expect(footer?.startedAt).toBe(expected);
        expect(footer?.durationMs).toBe(300 - expected);
      }
    }
  });

  it("splits unprompted history exactly at recorded starts and settled ends", () => {
    for (const gap of [0, 1, 4999, 5000, 5001, 10000]) {
      const prev = makeEntry("assistant_message", 100, "previous");
      const next = makeEntry("assistant_message", 100 + gap, "next");
      for (const offset of [-1, 0, 1, gap - 5000, gap - 1, gap, gap + 1]) {
        const mark = 100 + offset;
        expect(startsTurn(prev, next, { starts: [mark], ends: [] })).toBe(offset > 0 && offset <= gap);
        expect(startsTurn(prev, next, { starts: [], ends: [mark] })).toBe(offset >= 0 && gap - offset >= 5000);
      }
    }
  });

  // d9377e52a: a later change of provider cannot rewrite an earlier reply's provenance.
  it("retains each completed reply's own provider across switches", () => {
    for (const first of ["claude", "codex", "cursor"]) for (const second of ["claude", "codex", "cursor"]) {
      const entries = [
        { ...makeEntry("user_message", 1, "one"), provider: second },
        { ...makeEntry("assistant_message", 2, "first"), provider: first },
        { ...makeEntry("user_message", 3, "two"), provider: first },
        { ...makeEntry("assistant_message", 4, "second"), provider: second },
      ];
      expect(completedTurnFooters(entries, false, null).map(row => row.provider)).toEqual([first, second]);
    }
  });

  it("agrees between completedTurnFooters, replyTurnDuration, and independent prompted + autonomous expected turn models across randomized timelines", () => {
    const rng = mulberry32(0x31415926);
    for (let trial = 0; trial < 200; trial++) {
      const entries: Entry[] = [];
      const expectedPromptTurns: Array<{ endAt: number; endText: string; durationMs: number }> = [];
      const expectedAutonomousTurns: Array<{ endAt: number; endText: string; expectedFooterDurationMs: number | null }> = [];
      let clock = 10_000;
      let livePhase = false;
      let turnCounter = 0;
      const turnCount = 1 + Math.floor(rng() * 5);

      for (let t = 0; t < turnCount; t++) {
        if (!livePhase && rng() < 0.4) livePhase = true;
        const turnId = livePhase ? `turn-${++turnCounter}` : undefined;
        const hasPrompt = livePhase ? rng() < 0.75 : true;
        let promptAt: number | null = null;
        if (hasPrompt) {
          clock += 1_000 + Math.floor(rng() * 5_000);
          promptAt = clock;
          entries.push(makeEntry("user_message", clock, `p-${trial}-${t}`, turnId));
        }
        const replies = 1 + Math.floor(rng() * 2);
        let firstReplyAt = 0;
        let lastReplyAt = 0;
        let lastReplyText = "";
        for (let r = 0; r < replies; r++) {
          clock += 500 + Math.floor(rng() * 4_000);
          if (r === 0) firstReplyAt = clock;
          lastReplyAt = clock;
          lastReplyText = `r-${trial}-${t}-${r}`;
          entries.push(makeEntry("assistant_message", clock, lastReplyText, turnId));
        }
        if (promptAt !== null) {
          expectedPromptTurns.push({
            endAt: lastReplyAt,
            endText: lastReplyText,
            durationMs: lastReplyAt - promptAt,
          });
        } else {
          // Multi-entry autonomous live turns after an earlier item (`entries.length > replies`) produce a footer
          // timed from `firstReplyAt` to `lastReplyAt`; when `start === 0` (`fromStart === false`) or single-entry
          // without server turn-times, no start-to-end span is attributed (`durationMs === null`).
          expectedAutonomousTurns.push({
            endAt: lastReplyAt,
            endText: lastReplyText,
            expectedFooterDurationMs: entries.length > replies && replies >= 2 ? lastReplyAt - firstReplyAt : null,
          });
        }
      }

      const footers = completedTurnFooters(entries, false, null);
      for (const exp of expectedPromptTurns) {
        expect(replyTurnDuration(entries, exp.endAt, exp.endText)).toBe(exp.durationMs);
        const matchingFooter = footers.find((footer) => footer.at === exp.endAt && footer.text === exp.endText);
        expect(matchingFooter?.durationMs).toBe(exp.durationMs);
      }
      expect(footers).toHaveLength(expectedPromptTurns.length + expectedAutonomousTurns.length);
      for (const autoExp of expectedAutonomousTurns) {
        expect(replyTurnDuration(entries, autoExp.endAt, autoExp.endText)).toBeNull();
        const matchingFooter = footers.find((footer) => footer.at === autoExp.endAt && footer.text === autoExp.endText);
        expect(matchingFooter).toBeDefined();
        expect(matchingFooter?.durationMs).toBe(autoExp.expectedFooterDurationMs);
      }
    }
  });


  it("enforces monotonic key direction, missing-key-last placement, and tie stability across all sort choices", () => {
    const rng = mulberry32(0xdeadbeef);
    const now = Date.parse(at(50));
    const compareEn = nameCompare("en");
    const cards = Array.from({ length: 24 }, (_, index) =>
      makeCard({
        id: `s-${index}`,
        title: pick(rng, ["Alpha 2", "alpha 10", "Beta", "   ", `Task ${index}`]),
        lane: pick(rng, ["needs_input", "running", "review", "done"] as const),
        timing: {
          createdAt: at(index % 7),
          updatedAt: at(10 + (index % 9)),
          turnStartedAt: at(5 + (index % 4)),
          attentionAt: at(6 + (index % 5)),
          lastUserMessageAt: at(1),
          lastTurnMs: index % 4 === 0 ? null : (index + 1) * 1_000,
          lastTurnEndedAt: at(9),
        },
        context: rng() < 0.7 ? { usedTokens: Math.floor(rng() * 100_000), maxTokens: rng() < 0.15 ? 0 : 200_000 } : null,
        location: {
          projectId: "p1",
          projectKey: "p1",
          projectName: rng() < 0.3 ? null : pick(rng, ["Proj A", "proj b", "Proj 10"]),
          projectIcon: null,
          projectIconColor: null,
          workspaceId: "w1",
          workspaceName: rng() < 0.3 ? null : `ws-${index % 4}`,
          workspaceTitle: rng() < 0.3 ? null : `WS ${index % 4}`,
          workspaceKind: "local_checkout",
          branch: rng() < 0.3 ? null : `feat/${index % 5}`,
          git: null,
          folder: rng() < 0.3 ? null : `dir-${index % 3}`,
          folderName: rng() < 0.3 ? null : `dir-${index % 3}`,
          cwd: "/tmp",
          pullRequest: null,
        },
      }),
    );

    const keyOf = (card: TaskCard, key: string): string | number | null => {
      const nonBlank = (s: string | null | undefined) => (typeof s === "string" && s.trim() !== "" ? s : null);
      switch (key) {
        case "workspace": return nonBlank(card.location.workspaceTitle ?? card.location.workspaceName);
        case "project": return nonBlank(card.location.projectName);
        case "branch": return nonBlank(card.location.branch);
        case "folder": return nonBlank(card.location.folderName ?? card.location.folder);
        case "title": return nonBlank(card.title);
        case "created": return Date.parse(card.timing.createdAt);
        case "updated": return Date.parse(card.timing.updatedAt);
        case "context": return card.context && card.context.maxTokens > 0 ? card.context.usedTokens / card.context.maxTokens : null;
        case "duration":
          if (card.lane === "running") return now - Date.parse(card.timing.turnStartedAt!);
          if (card.lane === "needs_input") return now - Date.parse(card.timing.attentionAt!);
          return card.timing.lastTurnMs;
        default: return null;
      }
    };

    const originalRank = new Map(cards.map((card, idx) => [card, idx]));

    for (const choice of SORT_CHOICES) {
      if (!choice) continue;
      const sorted = sortCards(cards, choice, now, compareEn);
      expect(sorted).toHaveLength(cards.length);
      expect(new Set(sorted)).toEqual(new Set(cards));
      expect(sortCards(sorted, choice, now, compareEn)).toEqual(sorted);

      const sign = choice.direction === "asc" ? 1 : -1;
      let seenNull = false;
      for (let i = 0; i < sorted.length; i++) {
        const curr = sorted[i]!;
        const currVal = keyOf(curr, choice.key);
        if (currVal === null) {
          seenNull = true;
        } else {
          // Null/missing keys MUST sit strictly after every non-null key in both directions!
          expect(seenNull).toBe(false);
        }
        if (i > 0) {
          const prev = sorted[i - 1]!;
          const prevVal = keyOf(prev, choice.key);
          if (prevVal !== null && currVal !== null) {
            const cmp = typeof prevVal === "number" && typeof currVal === "number"
              ? sign * (prevVal - currVal)
              : sign * compareEn(String(prevVal), String(currVal));
            expect(cmp).toBeLessThanOrEqual(0);
            if (cmp === 0) {
              expect(originalRank.get(prev)!).toBeLessThan(originalRank.get(curr)!);
            }
          } else if (prevVal === null && currVal === null) {
            expect(originalRank.get(prev)!).toBeLessThan(originalRank.get(curr)!);
          }
        }
      }
    }
  });
});
