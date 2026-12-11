/**
 * The running turn's work card in Paseo 0.20.3's chat footer slot, for the
 * turns where no timeline row can hold it.
 *
 * At the standard level the card hangs under the newest plugin row of the
 * turn, or under the prompt the plugin draws (`live-renderers.tsx`). A turn
 * of thoughts and successful reads and commands draws no plugin row there,
 * and with the host drawing the prompt the chat showed nothing but the
 * host's timer. The footer sits under the last timeline item, where the tail
 * card would be, so it draws the card only while no row does
 * (`state/running-card-holders.ts`).
 *
 * A row taking the card over can land a few commits after the previous one
 * let it go, so the footer waits `FOOTER_SHOW_DELAY_MS` before it draws the
 * card, and gives it up at once when a row takes it.
 */
import React, { memo, useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useThemeTokens } from "./components/theme-tokens";
import { TurnWorkCard } from "./components/turn-work-card";
import { itemRootFont } from "./components/host-font-escape";
import { pluginRoot } from "./components/focus-ring";
import { surfaceProps } from "./components/view-props";
import { BlockPlacementContext, type BlockKind } from "./details/contracts";
import { DetailsHostSlot } from "./details/shell/details-host-slot";
import { useEnhancerPreferences } from "./preferences";
import { useLiveTurnWork } from "./live-renderers";
import { useRunningCardHeld } from "./state/running-card-holders";
import { standardFoldActive } from "./tools/standard-fold";
import { PathContext, usePathContextValue } from "./ui/path-text";
import { useHeldRow } from "./ui/hidden-row";
import { PreferenceSyncSlot } from "./state/preference-sync-slot";
import type { ChatFooterItemProps } from "./host-chat-footer";

/** How long the card must have no row to hang under before the footer draws it. */
export const FOOTER_SHOW_DELAY_MS = 200;

/** The host's horizontal padding around a timeline row, so the card lines up with the rows' cards. */
const ROW_INSET = 8;

/** True once `value` has stayed true for `delayMs`; false as soon as it is false. */
function useSustained(value: boolean, delayMs: number): boolean {
  const [sustained, setSustained] = useState(false);
  useEffect(() => {
    if (!value) {
      setSustained(false);
      return;
    }
    const timer = setTimeout(() => setSustained(true), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return value && sustained;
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
  const taken = useRunningCardHeld(agentId);
  const shown = useSustained(live.work !== null && !taken, FOOTER_SHOW_DELAY_MS);
  return (
    <>
      {/* A chat with no plugin row has nothing else to read the plugin's settings. */}
      <PreferenceSyncSlot />
      {shown && live.work ? <FooterCard agentId={agentId} theme={theme} layout={layout} work={live.work} store={live.store} /> : null}
    </>
  );
});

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
