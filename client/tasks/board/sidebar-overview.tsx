import React, { useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, type TextStyle, View } from "react-native";
import type { SupportedLocale } from "../../../shared/i18n";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useHover } from "../../ui/use-hover";
import { useSwitchSpace } from "../../ui/use-switch-space";
import { StatusIcon } from "../cards";
import { webTransition } from "../cards/action-style";
import { BoardTips, tipProps } from "../cards/card-hints";
import { surfaceLift } from "../cards/surface-lift";
import { readableOn, useTaskTokens } from "../cards/tokens";
import { boardLaneOrder, isHistoryLane, LANE_STATUS, type LaneId } from "../model";
import { TASK_TOOLBAR_METRICS } from "../toolbar-metrics";
import { HOST_FONT, HOST_LINE, TaskText as Text, taskControlHeight, useTasksFontScale } from "../typography";
import { CornerBadge } from "./board-parts";
import { BOARD_STRINGS } from "./strings";

interface OverviewProps {
  theme: PluginTheme;
  language: SupportedLocale;
  compact: boolean;
  hideSubtasks: boolean;
  hiddenSubtasks?: number;
  counts: Record<Exclude<LaneId, "archived">, number | null> & { archived?: number | null };
  hidden?: ReactNode;
  onOpen?(lane?: LaneId): void;
  onToggle?(): void;
}

const ICON_SIZE = 13;
const LABEL_GAP = 4;
const COUNT_GAP = 8;
const labelStyle = { fontSize: HOST_FONT.sm, lineHeight: HOST_LINE.sm };
const historyCountStyle: TextStyle = { fontSize: HOST_FONT.base, lineHeight: HOST_LINE.base, fontWeight: "600", fontVariant: ["tabular-nums"] };

const activeCountStyle: TextStyle = { ...historyCountStyle, fontSize: HOST_FONT.xl, lineHeight: HOST_LINE.xl };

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
  const scale = useTasksFontScale();
  const subtasksTip = props.hideSubtasks ? strings.showSubtasks : strings.tips.hideSubtasks;
  const subtasksIcon = props.hideSubtasks ? (Platform.OS === "web" ? "ListTree" : "List") : "Network";
  const titleLine = Math.round(HOST_LINE.lg * scale);
  const subtasksSize = compact ? taskControlHeight(44, scale) : taskControlHeight(TASK_TOOLBAR_METRICS.desktop.button, scale);
  const subtasksFillSize = compact ? taskControlHeight(TASK_TOOLBAR_METRICS.touch.button, scale) : subtasksSize;
  const subtasksIconSize = taskControlHeight(compact ? TASK_TOOLBAR_METRICS.touch.icon : TASK_TOOLBAR_METRICS.desktop.icon, scale);
  const subtasksVerticalBleed = Math.min(0, -Math.ceil((subtasksSize - titleLine) / 2));
  const subtasksRightBleed = -(subtasksSize - subtasksFillSize) / 2;
  const spaceKeys = useSwitchSpace(() => props.onToggle?.());
  const inset = 12;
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
      <View pointerEvents="box-none" style={{ flexDirection: "row", alignItems: "center", paddingTop: inset, paddingBottom: compact ? inset : 8, columnGap: 8 }}>
        <View pointerEvents="none" aria-hidden={!!onOpen} style={{ flexShrink: 1, minWidth: 0 }}>
          <Text testID="sidebar-overview-total" numberOfLines={1} style={{ fontSize: HOST_FONT.lg, lineHeight: HOST_LINE.lg, fontWeight: "600", color: foreground, fontVariant: ["tabular-nums"] }}>{total}</Text>
        </View>
        {props.hidden}
        {/* Extend the hit area into the header padding without moving the title. */}
        <Pressable
          {...subtasks.hoverProps}
          {...(props.onToggle ? tipProps(subtasksTip) : undefined)}
          {...(props.onToggle ? spaceKeys : undefined)}
          testID="sidebar-overview-subtasks"
          disabled={!props.onToggle}
          accessibilityRole={props.onToggle ? "switch" : "button"}
          accessibilityLabel={strings.showSubtasks}
          accessibilityHint={props.onToggle ? strings.showSubtasksHint : undefined}
          aria-checked={props.onToggle ? !props.hideSubtasks : undefined}
          accessibilityState={props.onToggle ? { checked: !props.hideSubtasks } : undefined}
          onPress={props.onToggle}
          style={{
            ...overviewOutline(foregroundMuted),
            marginLeft: "auto",
            marginRight: subtasksRightBleed,
            marginVertical: subtasksVerticalBleed,
            width: subtasksSize,
            height: subtasksSize,
            flexShrink: 0,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: subtasksSize / 2,
          }}
        >
          {({ pressed }) => {
            const fill = pressed ? card.segmentOn : props.onToggle && subtasks.hovered ? card.controlHover : undefined;
            const ringColor = fill ?? card.background;
            return (
              <View
                testID="sidebar-overview-subtasks-fill"
                style={{
                  width: subtasksFillSize,
                  height: subtasksFillSize,
                  borderRadius: subtasksFillSize / 2,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: fill,
                }}
              >
                <Icon name={subtasksIcon} size={subtasksIconSize} color={foreground} />
                <CornerBadge
                  count={props.hideSubtasks ? (props.hiddenSubtasks ?? 0) : 0}
                  theme={theme}
                  ringColor={ringColor}
                  style={{ bottom: -1, right: -1 }}
                  testID="sidebar-overview-subtasks-count"
                />
              </View>
            );
          }}
        </Pressable>
      </View>
      <OverviewRow {...props} lanes={lanes.filter((lane) => !isHistoryLane(lane))} labelColor={labelColor} />
      <OverviewRow {...props} lanes={lanes.filter(isHistoryLane)} labelColor={labelColor} history />
      {Platform.OS === "web" && props.onToggle ? <BoardTips root={rootRef} theme={theme} color={foreground} popover /> : null}
    </View>
  );
}

function OverviewRow({ lanes, history, ...props }: OverviewProps & { lanes: LaneId[]; labelColor: string; history?: boolean }) {
  const [rowWidth, setRowWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  const gap = history ? 8 : 4;
  const cellWidth = (rowWidth - gap * (lanes.length - 1)) / lanes.length;
  const required = contentWidth + ICON_SIZE + LABEL_GAP;
  const crowded = rowWidth > 0 && required > cellWidth;
  const wrap = !history && crowded && 2 * required + gap <= rowWidth;
  return (
    <View
      pointerEvents="box-none"
      onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)}
      style={{ flexDirection: "row", flexWrap: wrap ? "wrap" : "nowrap", gap, marginTop: history ? 8 : 0 }}
    >
      {/* Only history counts share the label line. Measure each pair even when labels are hidden. */}
      <View
        pointerEvents="none"
        aria-hidden
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        onLayout={(event) => setContentWidth(event.nativeEvent.layout.width)}
        style={{ position: "absolute", left: 0, top: 0, opacity: 0 }}
      >
        {lanes.map((lane) => (
          <View key={lane} style={{ flexDirection: "row", gap: COUNT_GAP }}>
            <Text numberOfLines={1} style={labelStyle}>{BOARD_STRINGS[props.language].lanes[lane]}</Text>
            {history && <Text numberOfLines={1} style={historyCountStyle}>{props.counts[lane] ?? "–"}</Text>}
          </View>
        ))}
      </View>
      {lanes.map((lane) => <OverviewCell key={lane} {...props} lane={lane} wrap={wrap} hideLabel={crowded && !wrap} />)}
    </View>
  );
}

function OverviewCell({ lane, wrap, hideLabel, labelColor, theme, language, counts, compact, onOpen }: OverviewProps & { lane: LaneId; wrap: boolean; hideLabel: boolean; labelColor: string }) {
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
        // Fit two but never three per line, then share the space left after the gap.
        flexBasis: wrap ? "40%" : 0, flexGrow: 1, minHeight: compact ? 44 : 32,
        flexDirection: history ? "row" : "column",
        alignItems: "center", justifyContent: "center", paddingVertical: 4,
        columnGap: COUNT_GAP, rowGap: 2, borderRadius: 8,
        backgroundColor: pressed ? card.segmentOn : onOpen && hovered ? card.controlHover : history ? card.pillFill : undefined,
      })}
    >
      <View style={{ maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: LABEL_GAP }}>
        <StatusIcon theme={theme} kind={LANE_STATUS[lane]} size={ICON_SIZE} animated={false} />
        {!hideLabel && (
          <Text numberOfLines={1} style={{ ...labelStyle, flexShrink: 1, textAlign: "center", color: labelColor }}>{label}</Text>
        )}
      </View>
      <Text numberOfLines={1} style={{ ...(history ? historyCountStyle : activeCountStyle), color: foreground }}>{count}</Text>
    </Pressable>
  );
}
