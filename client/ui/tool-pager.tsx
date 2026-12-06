import { useContext, useEffect, useLayoutEffect, useRef } from "react";
import { View, Text, StyleSheet } from "react-native";
import type { ExtendedThemeTokens } from "../components/theme-tokens";
import { unselectable } from "../components/selection";
import { ToolbarButton, ToolbarGapContext, ToolbarMetricsContext, ToolbarNumber, ToolbarPagerContext } from "./toolbar-button";
import { usePreviewPanel } from "./hover-preview";
import { bindPreviewPaging } from "../web";
import { DetailsShellContext } from "../details/contracts";
import { registerDetailsPager } from "../details/keyboard";
import { useEnhancerPreferences } from "../preferences";

/** `‹ 2 / 3 ›`: shared by grouped calls and questions, including maximized keyboard paging. */
export function ToolPager({ index, count, onChange, tokens, subject = "operation" }: {
  subject?: "operation" | "question";
  index: number;
  count: number;
  onChange(index: number): void;
  tokens: ExtendedThemeTokens;
}) {
  const pagerRef = useRef<View>(null);
  const maximized = usePreviewPanel()?.maximized ?? false;
  const blockDetails = useEnhancerPreferences().blockDetails;
  const details = useContext(DetailsShellContext);
  // In a panel toolbar it spaces its arrows as the toolbar spaces its buttons.
  const toolbarGap = useContext(ToolbarGapContext);
  const metrics = useContext(ToolbarMetricsContext);
  const announce = useContext(ToolbarPagerContext);
  useLayoutEffect(() => announce?.(), [announce]);
  useEffect(() => {
    const step = (direction: -1 | 1) => {
      const next = index + direction;
      if (next >= 0 && next < count) onChange(next);
    };
    if (details) {
      return registerDetailsPager(details.agentId, { prev: () => step(-1), next: () => step(1) });
    }
    if (maximized) return bindPreviewPaging(pagerRef.current, step, blockDetails ? "brackets" : "arrows");
  }, [details?.agentId, maximized, blockDetails, index, count, onChange]);
  return (
    <View ref={pagerRef} testID="tool-pager" style={[styles.pager, toolbarGap !== null && { gap: toolbarGap }]}>
      <ToolbarButton icon="ChevronLeft" label={`Previous ${subject}`} disabled={index === 0}
        onPress={() => onChange(index - 1)} tokens={tokens} />
      {toolbarGap === null ? <Text selectable={false} style={[styles.pagerLabel, unselectable, { color: tokens.foregroundMuted, fontFamily: tokens.fontUi, fontSize: tokens.typography.block.caption.size }]}>
        {`${index + 1} / ${count}`}
      </Text> : <View testID="tool-pager-slot" style={{ minWidth: metrics.button, alignItems: "center" }}><ToolbarNumber tokens={tokens} testID="tool-pager-label">{`${index + 1} / ${count}`}</ToolbarNumber></View>}
      <ToolbarButton icon="ChevronRight" label={`Next ${subject}`} disabled={index === count - 1}
        onPress={() => onChange(index + 1)} tokens={tokens} />
    </View>
  );
}

const styles = StyleSheet.create({
  pager: { flexDirection: "row", alignItems: "center", gap: 2, alignSelf: "flex-start", zIndex: 1 },
  pagerLabel: { minWidth: 36, textAlign: "center", fontVariant: ["tabular-nums"] },
});
