import React, { useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useHover } from "../../ui/use-hover";
import { StatusIcon } from "../cards";
import { webTransition } from "../cards/action-style";
import { surfaceLift } from "../cards/surface-lift";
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

const ICON_SIZE = 13;
const LABEL_GAP = 4;
const CELL_GAP = 4;
const labelStyle = { fontSize: HOST_FONT.sm, lineHeight: HOST_LINE.sm };

// Let Paseo's :focus-visible rule decide when to draw the ring.
function overviewOutline(color: string) {
  return Platform.OS === "web" ? { outlineColor: color, outlineWidth: 1, outlineOffset: 1 } : null;
}

/** Also rendered outside the host sidebar, as a non-interactive settings preview. */
export function SidebarOverview(props: OverviewProps) {
  const { theme, language, counts, compact, onOpen } = props;
  const strings = BOARD_STRINGS[language];
  const { card, foreground, foregroundMuted, borderStrong } = useTaskTokens(theme);
  const labelColor = readableOn(foregroundMuted, [card.background, card.controlHover, card.segmentOn], foreground);
  const lanes = boardLaneOrder(counts.archived !== undefined);
  const total = lanes.every((lane) => counts[lane] != null)
    ? strings.total(lanes.reduce((sum, lane) => sum + counts[lane]!, 0))
    : strings.name;
  const toggle = props.hideSubtasks ? strings.showSubtasks : strings.hideSubtasks;
  const inset = 12;
  const active = lanes.filter((lane) => !isHistoryLane(lane));
  const [rowWidth, setRowWidth] = useState(0);
  const [labelWidth, setLabelWidth] = useState(0);
  const cellWidth = (rowWidth - CELL_GAP * (active.length - 1)) / active.length;
  const hideLabels = rowWidth > 0 && labelWidth + ICON_SIZE + LABEL_GAP > cellWidth;
  const rootRef = useRef<View>(null);
  const { hovered } = useHover(onOpen ? rootRef : undefined);
  const lift = surfaceLift(hovered, false, false, "card");
  const subtasks = useHover();
  return (
    <View
      ref={rootRef}
      testID="sidebar-overview"
      style={{
        marginHorizontal: compact ? 2 : 8, marginVertical: 4, paddingHorizontal: inset, paddingBottom: inset,
        borderRadius: 12, borderWidth: 1, borderColor: lift.line ? borderStrong : card.border,
        backgroundColor: card.background,
        ...(Platform.OS === "web" ? { ...webTransition, boxShadow: lift.shadow ? card.shadowHover : card.shadow } : null),
      }}
    >
      {/* Keep the surface behind the controls so each action has its own touch and keyboard target. */}
      {onOpen && (
        <Pressable
          testID="sidebar-overview-open"
          accessibilityRole="button"
          accessibilityLabel={total}
          onPress={() => onOpen()}
          style={({ pressed }) => ({
            ...StyleSheet.absoluteFill, ...overviewOutline(foregroundMuted), borderRadius: 12,
            backgroundColor: pressed ? card.controlHover : undefined,
          })}
        />
      )}
      <View pointerEvents="box-none" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", paddingTop: inset, paddingBottom: compact ? inset : 8, rowGap: 12, columnGap: 8 }}>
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
      <View
        pointerEvents="box-none"
        onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)}
        style={{ flexDirection: "row", gap: CELL_GAP }}
      >
        {/* Measure the widest single-line label even when the visible row has only icons. */}
        <View
          pointerEvents="none"
          aria-hidden
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          onLayout={(event) => setLabelWidth(event.nativeEvent.layout.width)}
          style={{ position: "absolute", left: 0, top: 0, opacity: 0 }}
        >
          {active.map((lane) => <Text key={lane} numberOfLines={1} style={labelStyle}>{strings.lanes[lane]}</Text>)}
        </View>
        {active.map((lane) => <OverviewCell key={lane} {...props} labelColor={labelColor} lane={lane} hideLabel={hideLabels} />)}
      </View>
      <View pointerEvents="box-none" style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
        {lanes.filter(isHistoryLane).map((lane) => <OverviewCell key={lane} {...props} labelColor={labelColor} lane={lane} />)}
      </View>
    </View>
  );
}

function OverviewCell({ lane, hideLabel, labelColor, theme, language, counts, compact, onOpen }: OverviewProps & { lane: LaneId; hideLabel?: boolean; labelColor: string }) {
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
      <View style={{ maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: LABEL_GAP }}>
        <StatusIcon theme={theme} kind={LANE_STATUS[lane]} size={ICON_SIZE} animated={false} />
        {!hideLabel && (
          <Text numberOfLines={history ? undefined : 1} style={{ ...labelStyle, flexShrink: 1, textAlign: "center", color: labelColor }}>{label}</Text>
        )}
      </View>
      <Text style={{ fontSize: history ? HOST_FONT.base : HOST_FONT.xl, lineHeight: history ? HOST_LINE.base : HOST_LINE.xl, color: foreground, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{count}</Text>
    </Pressable>
  );
}
