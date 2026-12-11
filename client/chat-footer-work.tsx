/**
 * The running turn's work card in Paseo 0.20.3's chat footer slot, for the
 * turns where no timeline row can hold it.
 *
 * At the standard level the card hangs under the newest plugin row of the
 * turn, or under the prompt the plugin draws (`live-renderers.tsx`). A turn
 * of thoughts and successful reads and commands draws no plugin row there,
 * and with the host drawing the prompt the chat showed nothing but the
 * host's timer. The footer sits under the last timeline item, where the tail
 * card would be, so it draws the card only while no row does.
 *
 * Whether a row draws it comes from the stores the rows decide by: a plugin
 * row of the turn has become the newest one (`timeline-tail.ts`), or the
 * newest prompt card is the turn's (`state/latest-prompt.ts`). The row and
 * the footer read the same update, so the card moves between them in one
 * commit: on Fabric a footer that let go a commit later showed two cards for
 * a frame. Rows also report drawing it (`state/running-card-holders.ts`), for
 * any case those stores miss.
 *
 * A row taking the card over can land a few commits after the previous one
 * let it go, so the footer waits `FOOTER_SHOW_DELAY_MS` before it draws the
 * card, and gives it up at once when a row takes it. It only starts that wait
 * while the agent runs: a card first drawn after the agent stopped would show
 * a turn as running that has ended.
 */
import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAgent } from "@getpaseo/plugin/client";
import { StyleSheet, View } from "react-native";
import { useThemeTokens } from "./components/theme-tokens";
import { TurnWorkCard, workDetailsPrefix } from "./components/turn-work-card";
import { itemRootFont } from "./components/host-font-escape";
import { pluginRoot } from "./components/focus-ring";
import { surfaceProps } from "./components/view-props";
import { BlockPlacementContext, type BlockKind } from "./details/contracts";
import { DetailsHostSlot } from "./details/shell/details-host-slot";
import { detailsApi, readDetails } from "./details/details-store";
import { useEnhancerPreferences } from "./preferences";
import { useLiveTurnWork } from "./live-renderers";
import { runningCardHeld, useRunningCardHeld } from "./state/running-card-holders";
import { useLatestPromptAt } from "./state/latest-prompt";
import { useTimelineTailAt } from "./timeline-tail";
import { standardFoldActive } from "./tools/standard-fold";
import { PathContext, usePathContextValue } from "./ui/path-text";
import { useHeldRow } from "./ui/hidden-row";
import { PreferenceSyncSlot } from "./state/preference-sync-slot";
import type { ChatFooterItemProps } from "./host-chat-footer";

/** How long the card must have no row to hang under before the footer draws it. */
export const FOOTER_SHOW_DELAY_MS = 200;

/** The host's horizontal padding around a timeline row, so the card lines up with the rows' cards. */
const ROW_INSET = 8;

/**
 * True once `open` has stayed true for `delayMs` while `start` was true, and
 * then as long as `open` stays true for the same `turn`; false as soon as
 * `open` is false, and again waiting when the turn changes.
 */
function useSustained(open: boolean, start: boolean, turn: number, delayMs: number): boolean {
  const [sustained, setSustained] = useState<number | null>(null);
  useEffect(() => {
    if (!open) {
      setSustained(null);
      return;
    }
    if (sustained === turn || !start) return;
    const timer = setTimeout(() => setSustained(turn), delayMs);
    return () => clearTimeout(timer);
  }, [open, start, turn, sustained, delayMs]);
  return open && sustained === turn;
}

/**
 * Whether a row draws the running card. The tail and prompt stores say so in
 * the same commit as the row that draws it, but they keep a row that has
 * gone (scrolled out of a virtualised list, or hidden when the level
 * changed). After a commit in which they say so, the rows have reported in
 * their layout effects: if none did, the stores' answer is set aside until
 * it changes.
 */
function useRowDrawsCard(agentId: string, since: number | null): boolean {
  const tailAt = useTimelineTailAt(agentId);
  const promptAt = useLatestPromptAt(agentId);
  const reported = useRunningCardHeld(agentId);
  const stores = since !== null && ((tailAt ?? -Infinity) >= since || (promptAt ?? -Infinity) >= since);
  const answer = `${since}:${tailAt}:${promptAt}`;
  const [setAside, setSetAside] = useState<string | null>(null);
  useEffect(() => {
    // Passive: every row's layout effect of this commit has run, and the count is current.
    if (stores && !runningCardHeld(agentId) && setAside !== answer) setSetAside(answer);
  }, [agentId, stores, reported, answer, setAside]);
  return reported || (stores && setAside !== answer);
}

export function ChatFooterWork(props: ChatFooterItemProps) {
  // Under a hidden retained tab, wait until it is shown (`ui/hidden-row.tsx`).
  const held = useHeldRow();
  if (held) return held;
  return <ChatFooterWorkBody {...props} />;
}

const ChatFooterWorkBody = memo(function ChatFooterWorkBody({ agentId, theme, layout }: ChatFooterItemProps) {
  const preferences = useEnhancerPreferences();
  const fold = standardFoldActive(preferences);
  const running = useAgent(agentId, (agent) => agent.status === "running") === true;
  // Reads the turn only while the agent runs, or while the card is up until the ended turn's read takes it
  // away: an idle chat's footer holds no timeline subscription. `at` past every row: the footer is below them all.
  const drawn = useRef(false);
  const live = useLiveTurnWork(agentId, Number.POSITIVE_INFINITY, fold && (running || drawn.current));
  const since = live.work?.since ?? null;
  const taken = useRowDrawsCard(agentId, since);
  const shown = useSustained(live.work !== null && !taken, running, since ?? -1, FOOTER_SHOW_DELAY_MS);
  useLayoutEffect(() => { drawn.current = shown; });
  useCloseOrphanedDetails(agentId, live.work, shown, taken, running && fold);
  return (
    <>
      {/* A chat with no plugin row has nothing else to read the plugin's settings. */}
      <PreferenceSyncSlot />
      {shown && live.work ? <FooterCard agentId={agentId} theme={theme} layout={layout} work={live.work} store={live.store} /> : null}
    </>
  );
});

/**
 * The turn whose card each agent's footer drew last. Module state: the
 * details store outlives the chat, so the footer must know the turn after a
 * remount too.
 */
const footerTurns = new Map<string, { key: string; since: number }>();

/**
 * The footer's card going for good with no row taking it over (the turn
 * ended with no reply the plugin draws, the level changed, or the next turn
 * began, also while the chat was away) takes the details it opened along:
 * its steps, or a file's changes. Those stayed open under the running card's
 * IDs, and the next turn's card, under the same IDs, opened them again by
 * itself. `loading`: the turn may still be on its way (a remount reads it
 * again), so no card is not yet an answer.
 */
function useCloseOrphanedDetails(agentId: string, work: { key: string; since: number } | null, shown: boolean, taken: boolean,
  loading: boolean): void {
  const key = work?.key ?? null;
  const since = work?.since ?? null;
  useEffect(() => {
    const previous = footerTurns.get(agentId);
    const current = key !== null && since !== null ? { key, since } : null;
    if (previous && current && previous.key === current.key && previous.since === current.since) {
      // The same turn: a row has its card now, or the footer is about to draw it again.
      if (taken && !shown) footerTurns.delete(agentId);
      return;
    }
    if (previous && !current && loading) return;
    footerTurns.delete(agentId);
    if (previous) {
      const openId = readDetails(agentId).openId;
      if (openId?.startsWith(workDetailsPrefix(agentId, previous.key))) detailsApi.close(agentId);
    }
    if (shown && current) footerTurns.set(agentId, current);
  }, [agentId, key, since, shown, taken, loading]);
}

function FooterCard({ agentId, theme, layout, work, store }: Pick<ChatFooterItemProps, "agentId" | "theme" | "layout"> & {
  work: NonNullable<ReturnType<typeof useLiveTurnWork>["work"]>;
  store: ReturnType<typeof useLiveTurnWork>["store"];
}) {
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme, preferences, layout.platform);
  const paths = usePathContextValue(agentId);
  const at = work.since;
  const placement = useMemo(() => ({ agentId, at, kind: "tool" as BlockKind }), [agentId, at]);
  return (
    <View {...surfaceProps(itemRootFont(preferences.uiFont), pluginRoot)} style={styles.root}>
      <BlockPlacementContext.Provider value={placement}>
        <PathContext.Provider value={paths}>
          <TurnWorkCard agentId={agentId} at={at} work={work} store={store} tokens={tokens} compact={layout.compact} />
        </PathContext.Provider>
      </BlockPlacementContext.Provider>
      {/* A chat with no plugin row has no other slot for the details panel the card opens. */}
      <DetailsHostSlot agentId={agentId} itemKey="chat-footer-work" tokens={tokens} compact={layout.compact} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { paddingHorizontal: ROW_INSET },
});
