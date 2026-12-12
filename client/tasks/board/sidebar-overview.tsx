import React, { type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useHover } from "../../ui/use-hover";
import { StatusIcon } from "../cards";
import { readableOn, useTaskTokens } from "../cards/tokens";
import { boardLaneOrder, isHistoryLane, LANE_STATUS, type LaneId } from "../model";
import { HOST_FONT, HOST_LINE, TaskText as Text } from "../typography";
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

// Let Paseo's :focus-visible rule decide when to draw the ring.
function overviewOutline(color: string) {
  return Platform.OS === "web" ? { outlineColor: color, outlineWidth: 1, outlineOffset: 1 } : null;
}

/** Also rendered outside the host sidebar, as a non-interactive settings preview. */
export function SidebarOverview(props: OverviewProps) {
  const { theme, language, counts, compact, onOpen } = props;
  const strings = BOARD_STRINGS[language];
  const { card, foreground, foregroundMuted } = useTaskTokens(theme);
  const labelColor = readableOn(foregroundMuted, [card.background, card.controlHover, card.segmentOn], foreground);
  const lanes = boardLaneOrder(counts.archived !== undefined);
  const total = lanes.every((lane) => counts[lane] != null)
    ? strings.total(lanes.reduce((sum, lane) => sum + counts[lane]!, 0))
    : strings.name;
  const toggle = props.hideSubtasks ? strings.showSubtasks : strings.hideSubtasks;
  const verticalInset = 12;
  const surface = useHover();
  const subtasks = useHover();
  return (
    <View testID="sidebar-overview" style={{ marginHorizontal: compact ? 2 : 8, marginVertical: 4, paddingHorizontal: compact ? 16 : 12, paddingBottom: verticalInset, borderRadius: 12, borderWidth: 1, borderColor: card.border, backgroundColor: card.background, ...(Platform.OS === "web" ? { boxShadow: card.shadow } : null) }}>
      {/* Keep the surface behind the controls so each action has its own touch and keyboard target. */}
      {onOpen && (
        <Pressable
          {...surface.hoverProps}
          testID="sidebar-overview-open"
          accessibilityRole="button"
          accessibilityLabel={total}
          onPress={() => onOpen()}
          style={({ pressed }) => ({
            ...StyleSheet.absoluteFill, ...overviewOutline(foregroundMuted), borderRadius: 12,
            backgroundColor: pressed ? card.controlHover : surface.hovered ? card.hoverBackground : undefined,
          })}
        />
      )}
      <View pointerEvents="box-none" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", paddingTop: verticalInset, paddingBottom: compact ? verticalInset : 8, rowGap: 12, columnGap: 8 }}>
        <View pointerEvents="none" aria-hidden={!!onOpen}>
          <Text testID="sidebar-overview-total" style={{ fontSize: HOST_FONT.lg, lineHeight: HOST_LINE.lg, fontWeight: "600", color: foreground, fontVariant: ["tabular-nums"] }}>{total}</Text>
        </View>
        {props.hidden}
        {/* Extend the hit area into the header padding without moving the title. */}
        <Pressable
          {...subtasks.hoverProps}
          testID="sidebar-overview-subtasks"
          disabled={!props.onToggle}
          accessibilityRole="button"
          accessibilityLabel={toggle}
          onPress={props.onToggle}
          style={{ ...overviewOutline(foregroundMuted), marginLeft: "auto", marginRight: -8, marginVertical: compact ? -11 : -4, minHeight: compact ? 44 : 28, justifyContent: "center", borderRadius: 6 }}
        >
          {({ pressed }) => (
            <View testID="sidebar-overview-subtasks-fill" style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: pressed ? card.segmentOn : props.onToggle && subtasks.hovered ? card.controlHover : undefined }}>
              <Text style={{ fontSize: HOST_FONT.sm, lineHeight: HOST_LINE.sm, color: labelColor }}>{toggle}</Text>
            </View>
          )}
        </Pressable>
      </View>
      <View pointerEvents="box-none" style={{ flexDirection: "row", gap: 4 }}>
        {lanes.filter((lane) => !isHistoryLane(lane)).map((lane) => <OverviewCell key={lane} {...props} labelColor={labelColor} lane={lane} />)}
      </View>
      <View pointerEvents="box-none" style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
        {lanes.filter(isHistoryLane).map((lane) => <OverviewCell key={lane} {...props} labelColor={labelColor} lane={lane} />)}
      </View>
    </View>
  );
}

function OverviewCell({ lane, labelColor, theme, language, counts, compact, onOpen }: OverviewProps & { lane: LaneId; labelColor: string }) {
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
        alignItems: "center", alignContent: "center", justifyContent: "center", paddingVertical: 4,
        columnGap: 8, rowGap: 2, borderRadius: 8,
        backgroundColor: pressed ? card.segmentOn : onOpen && hovered ? card.controlHover : history ? card.pillFill : undefined,
      })}
    >
      <View style={{ maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: 4 }}>
        <StatusIcon theme={theme} kind={LANE_STATUS[lane]} size={13} animated={false} />
        <Text style={{ flexShrink: 1, textAlign: "center", color: labelColor, fontSize: HOST_FONT.sm, lineHeight: HOST_LINE.sm }}>{label}</Text>
      </View>
      <Text style={{ fontSize: history ? HOST_FONT.base : HOST_FONT.xl, lineHeight: history ? HOST_LINE.base : HOST_LINE.xl, color: foreground, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{count}</Text>
    </Pressable>
  );
}
