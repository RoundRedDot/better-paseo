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
import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import { useAgent } from "@getpaseo/plugin/client";
import { StyleSheet, View } from "react-native";
import { useThemeTokens } from "./components/theme-tokens";
import { TurnWorkCard, workStepsId } from "./components/turn-work-card";
import { itemRootFont } from "./components/host-font-escape";
import { pluginRoot } from "./components/focus-ring";
import { surfaceProps } from "./components/view-props";
import { BlockPlacementContext, type BlockKind } from "./details/contracts";
import { DetailsHostSlot } from "./details/shell/details-host-slot";
import { detailsApi, readDetails } from "./details/details-store";
import { useEnhancerPreferences } from "./preferences";
import { useLiveTurnWork } from "./live-renderers";
import { useRunningCardHeld } from "./state/running-card-holders";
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
 * then as long as `open` stays true; false as soon as `open` is false.
 */
function useSustained(open: boolean, start: boolean, delayMs: number): boolean {
  const [sustained, setSustained] = useState(false);
  useEffect(() => {
    if (!open) {
      setSustained(false);
      return;
    }
    if (sustained || !start) return;
    const timer = setTimeout(() => setSustained(true), delayMs);
    return () => clearTimeout(timer);
  }, [open, start, sustained, delayMs]);
  return open && sustained;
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
  // `at` past every row: the footer is below them all, whichever turn runs.
  const live = useLiveTurnWork(agentId, Number.POSITIVE_INFINITY, fold);
  const running = useAgent(agentId, (agent) => agent.status === "running") === true;
  const tailAt = useTimelineTailAt(agentId);
  const promptAt = useLatestPromptAt(agentId);
  const reported = useRunningCardHeld(agentId);
  const since = live.work?.since ?? Number.POSITIVE_INFINITY;
  const taken = reported || (tailAt ?? -Infinity) >= since || (promptAt ?? -Infinity) >= since;
  const shown = useSustained(live.work !== null && !taken, running, FOOTER_SHOW_DELAY_MS);
  useCloseOrphanedDetails(agentId, shown ? live.work?.key ?? null : null, taken);
  return (
    <>
      {/* A chat with no plugin row has nothing else to read the plugin's settings. */}
      <PreferenceSyncSlot />
      {shown && live.work ? <FooterCard agentId={agentId} theme={theme} layout={layout} work={live.work} store={live.store} /> : null}
    </>
  );
});

/**
 * The footer's card leaving with no row taking it over (the turn ended with
 * no reply the plugin draws, or the level changed) takes its details panel
 * along. Otherwise the panel stayed open on the running card's ID, and the
 * next turn's card, under the same ID, opened it again by itself.
 */
function useCloseOrphanedDetails(agentId: string, drawnKey: string | null, taken: boolean): void {
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (drawnKey !== null) {
      last.current = drawnKey;
      return;
    }
    const key = last.current;
    last.current = null;
    if (key === null || taken) return;
    if (readDetails(agentId).openId === workStepsId(agentId, key)) detailsApi.close(agentId);
  }, [agentId, drawnKey, taken]);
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
