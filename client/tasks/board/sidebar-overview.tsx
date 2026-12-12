import React, { type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useHover } from "../../ui/use-hover";
import { StatusIcon } from "../cards";
import { useTaskTokens } from "../cards/tokens";
import { boardLaneOrder, isHistoryLane, LANE_STATUS, type LaneId } from "../model";
import { HOST_FONT, TaskText as Text } from "../typography";
import { BOARD_STRINGS } from "./strings";

interface OverviewProps {
  theme: PluginTheme;
  language: "en" | "zh";
  compact: boolean;
  hideSubtasks: boolean;
  counts: Record<Exclude<LaneId, "archived">, number | null> & { archived?: number | null };
  hidden?: ReactNode;
  onOpen?(lane?: LaneId): void;
  onToggle?(): void;
}

// Let Paseo's :focus-visible rule decide when to draw the ring. The cells share a 2px gap.
function overviewOutline(color: string) {
  return Platform.OS === "web" ? { outlineColor: color, outlineWidth: 1, outlineOffset: 1 } : null;
}

/** Also rendered outside the host sidebar, as a non-interactive settings preview. */
export function SidebarOverview(props: OverviewProps) {
  const { theme, language, counts, compact, onOpen } = props;
  const strings = BOARD_STRINGS[language];
  const { card, foreground, foregroundMuted } = useTaskTokens(theme);
  const lanes = boardLaneOrder(counts.archived !== undefined);
  const total = lanes.every((lane) => counts[lane] != null)
    ? strings.total(lanes.reduce((sum, lane) => sum + counts[lane]!, 0))
    : strings.name;
  const toggle = props.hideSubtasks ? strings.showSubtasks : strings.hideSubtasks;
  return (
    <View testID="sidebar-overview" style={{ marginHorizontal: compact ? 2 : 8, marginVertical: 4, padding: 6, borderRadius: 12, borderWidth: 1, borderColor: card.border, backgroundColor: card.background, ...(Platform.OS === "web" ? { boxShadow: card.shadow } : null) }}>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", paddingHorizontal: 6, gap: 8 }}>
        <Pressable disabled={!onOpen} accessibilityRole="button" accessibilityLabel={total} onPress={() => onOpen?.()} style={{ ...overviewOutline(foregroundMuted), borderRadius: 4, minHeight: compact ? 44 : 28, justifyContent: "center" }}>
          <Text style={{ fontSize: HOST_FONT.base, fontWeight: "600", color: foreground, fontVariant: ["tabular-nums"] }}>{total}</Text>
        </Pressable>
        <Pressable testID="sidebar-overview-subtasks" disabled={!props.onToggle} accessibilityRole="button" accessibilityLabel={toggle} onPress={props.onToggle} style={{ ...overviewOutline(foregroundMuted), borderRadius: 4, minHeight: compact ? 44 : 28, justifyContent: "center" }}>
          <Text style={{ fontSize: HOST_FONT.sm, color: foregroundMuted }}>{toggle}</Text>
        </Pressable>
        {props.hidden}
      </View>
      <View style={{ flexDirection: "row", gap: 2 }}>
        {lanes.filter((lane) => !isHistoryLane(lane)).map((lane) => <OverviewCell key={lane} {...props} lane={lane} />)}
      </View>
      <View style={{ flexDirection: "row", gap: 2, marginTop: 4 }}>
        {lanes.filter(isHistoryLane).map((lane) => <OverviewCell key={lane} {...props} lane={lane} />)}
      </View>
    </View>
  );
}

function OverviewCell({ lane, theme, language, counts, compact, onOpen }: OverviewProps & { lane: LaneId }) {
  const { hovered, hoverProps } = useHover();
  const { foreground, foregroundMuted, card } = useTaskTokens(theme);
  const history = isHistoryLane(lane);
  const label = BOARD_STRINGS[language].lanes[lane];
  const count = counts[lane] ?? "–";
  return (
    <Pressable
      {...hoverProps}
      disabled={!onOpen}
      testID={`sidebar-overview-${lane}`}
      accessibilityRole="button"
      accessibilityLabel={`${label} ${count}`}
      onPress={() => onOpen?.(lane)}
      style={({ pressed }) => ({
        ...overviewOutline(foregroundMuted),
        flexBasis: 0, flexGrow: 1, minHeight: compact ? 44 : 32,
        flexDirection: history ? "row" : "column", flexWrap: history ? "wrap" : "nowrap",
        alignItems: "center", justifyContent: "center", paddingVertical: 6,
        gap: history ? 8 : 3, borderRadius: 8,
        backgroundColor: onOpen && (hovered || pressed) ? card.controlHover : history ? card.pillFill : undefined,
      })}
    >
      <View style={{ maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: 4 }}>
        <StatusIcon theme={theme} kind={LANE_STATUS[lane]} size={13} animated={false} />
        <Text style={{ flexShrink: 1, color: foregroundMuted, fontSize: HOST_FONT.sm }}>{label}</Text>
      </View>
      <Text style={{ fontSize: history ? HOST_FONT.base : HOST_FONT.lg, color: foreground, fontWeight: history ? "500" : "600", fontVariant: ["tabular-nums"] }}>{count}</Text>
    </Pressable>
  );
}
