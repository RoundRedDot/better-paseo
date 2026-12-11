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
 * a frame. The stores keep a row that has gone, so once the rows have
 * reported what they draw (`state/running-card-holders.ts`) and none draws the
 * card, the footer sets the stores' answer aside until it changes.
 *
 * The card's details belong to its turn: the running card's key names the
 * turn (`state/turn-footers.ts`), so the next turn's card never takes over a
 * panel opened from this one.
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
import { TurnWorkCard } from "./components/turn-work-card";
import { itemRootFont } from "./components/host-font-escape";
import { pluginRoot } from "./components/focus-ring";
import { surfaceProps } from "./components/view-props";
import { BlockPlacementContext, type BlockKind } from "./details/contracts";
import { DetailsHostSlot } from "./details/shell/details-host-slot";
import { MARKER_LINGER_MS, useDetailsOpen } from "./details/details-store";
import { useEnhancerPreferences } from "./preferences";
import { useLiveTurnWork } from "./live-renderers";
import { runningCardHeld, useRunningCardHeld } from "./state/running-card-holders";
import { useLatestPromptAt } from "./state/latest-prompt";
import { useTimelineTailAt } from "./timeline-tail";
import { standardFoldActive } from "./tools/standard-fold";
import { PathContext, usePathContextValue } from "./ui/path-text";
import { useHeldRow } from "./ui/hidden-row";
import { useSelectionActions } from "./components/selection-actions";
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
function useSustained(open: boolean, start: boolean, turn: string, delayMs: number): boolean {
  const [sustained, setSustained] = useState<string | null>(null);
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
  const shown = useSustained(live.work !== null && !taken, running, live.work?.key ?? "", FOOTER_SHOW_DELAY_MS);
  useLayoutEffect(() => { drawn.current = shown; });
  // The panel the card opened outlives the card: a turn canceled with no reply to take the card leaves
  // the chat with no plugin row, and so no other slot to draw the panel in.
  // It stays a while after the panel closes, for the panel to play out.
  const panelOpen = useDetailsOpen(agentId);
  const slot = useLingering(shown || panelOpen, MARKER_LINGER_MS);
  return (
    <>
      {/* A chat with no plugin row has nothing else to read the plugin's settings. */}
      <PreferenceSyncSlot />
      {shown && live.work ? <FooterCard agentId={agentId} theme={theme} layout={layout} work={live.work} store={live.store} /> : null}
      {slot ? <FooterDetailsSlot agentId={agentId} theme={theme} layout={layout} /> : null}
    </>
  );
});

/** True while `on`, and for `ms` after it turns false. */
function useLingering(on: boolean, ms: number): boolean {
  const [lingering, setLingering] = useState(on);
  useEffect(() => {
    if (on) {
      setLingering(true);
      return;
    }
    const timer = setTimeout(() => setLingering(false), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return on || lingering;
}

/** A chat with no plugin row has no other slot for the details panel the card opens. */
function FooterDetailsSlot({ agentId, theme, layout }: Pick<ChatFooterItemProps, "agentId" | "theme" | "layout">) {
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme, preferences, layout.platform);
  return (
    <View {...surfaceProps(itemRootFont(preferences.uiFont), pluginRoot)}>
      <DetailsHostSlot agentId={agentId} itemKey="chat-footer-work" tokens={tokens} compact={layout.compact} />
    </View>
  );
}

function FooterCard({ agentId, theme, layout, work, store }: Pick<ChatFooterItemProps, "agentId" | "theme" | "layout"> & {
  work: NonNullable<ReturnType<typeof useLiveTurnWork>["work"]>;
  store: ReturnType<typeof useLiveTurnWork>["store"];
}) {
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme, preferences, layout.platform);
  // As every row does: a chat whose only plugin surface is this card still gets the selection toolbar.
  useSelectionActions(tokens, preferences.selectionActions);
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
    </View>
  );
}

const styles = StyleSheet.create({
  root: { paddingHorizontal: ROW_INSET },
});
