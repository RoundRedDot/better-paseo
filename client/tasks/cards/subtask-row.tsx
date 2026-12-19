import React, { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { TaskText as Text, HOST_FONT as F, HOST_LINE, useTasksFontScale, taskControlHeight } from "../typography";
import type { TasksLanguage } from "../i18n";
import type { TaskChild } from "../model";
import { subagentFacts, subagentModel, subagentTypeIcon } from "../subagent-type";
import { useHover } from "../../ui/use-hover";
import { mix, withAlpha } from "../../components/theme-tokens";
import { fadeGradientStyle } from "../../ui/fade-gradient";
import { useTitleUndoState, useTitleUpdateState, type TitleUpdateControl } from "../actions/title-update";
import { useRevealedTitle } from "./title-reveal";
import { TitleLoading } from "./title-loading";
import { TitleUndo } from "./title-undo";
import { cardStart, cardTimer } from "./card-time";
import { hintProps, tipProps } from "./card-hints";
import { ChildMark } from "./child-mark";
import { SubagentLabel } from "./subagent-label";
import { ContextRing } from "./context-ring";
import { useTime, type TimeSource } from "./clock";
import { titlePrefix } from "./details-format";
import { contextRatio, formatThinkingLevel } from "./format";
import { modeIcon, THINKING_ICON } from "./mode-icons";
import { cardStrings } from "./strings";
import type { TaskTokens } from "./tokens";
import { bindContextMenu } from "../../web";
import { hoverFill } from "../hover-fill";

/** One design for expanded board cards, the details sidebar and the mobile sheet. */
export interface SubtaskRowProps extends TimeSource {
  child: TaskChild;
  tokens: TaskTokens;
  theme: PluginTheme;
  language: TasksLanguage;
  /** Touch targets grow; structure, typography and metadata stay the same. */
  touch: boolean;
  minHeight?: number;
  backdrop: string;
  muted?: boolean;
  animated?: boolean;
  testIDPrefix?: string;
  accessibilityLabel?: string;
  statusHint?: string;
  openHint?: string;
  /** Sidebar actions use the board's tip layer; expanded cards keep their own hints. */
  pressTip?: string;
  openTip?: string;
  openLabel: string;
  onPress?(): void;
  onLongPress?(): void;
  onOpen?(): void;
  onContextMenu?(point: { x: number; y: number }): void;
  titleUpdates?: TitleUpdateControl;
  unifiedUndo?: boolean;
}

const META_GAP = 2;
const rowPadding = (touch: boolean) => touch ? 10 : 7;
const rowTarget = (touch: boolean, scale: number) => taskControlHeight(touch ? 44 : 32, scale);

// Reserve both lines even for sparse rows so the viewport holds the same count at any scroll offset.
export function scrollingSubtaskHeight(touch: boolean, scale: number, fontScale: number): number {
  const line = Math.round(HOST_LINE.smRead * scale);
  const twoLines = 2 * Math.ceil(line * Math.max(1, fontScale)) + META_GAP;
  return Math.max(rowTarget(touch, scale), twoLines + 2 * rowPadding(touch));
}

export function SubtaskRow(props: SubtaskRowProps) {
  const { child, tokens, touch } = props;
  const scale = useTasksFontScale();
  const rowRef = useRef<View>(null);
  useLayoutEffect(() => props.onContextMenu ? bindContextMenu(rowRef.current, props.onContextMenu) : undefined, [props.onContextMenu]);
  const { hovered, hoverProps } = useHover(rowRef);
  const web = Platform.OS === "web";
  const reserveOpen = !!props.onOpen && (touch || !web || child.kind === "provider");
  const showOpen = !!props.onOpen && (reserveOpen || hovered);
  const prefix = props.testIDPrefix ?? "subtask";
  const [pressed, setPressed] = useState(false);
  const fill = hoverFill(props.backdrop, tokens.foreground, hovered && !!props.onPress, pressed && !!props.onPress);
  const line = Math.round(HOST_LINE.smRead * scale);
  const target = touch ? 32 : 22;
  const subtaskTitleUpdates = child.kind === "provider" ? undefined : props.titleUpdates;
  const titleUpdate = useTitleUpdateState(subtaskTitleUpdates, child.id);
  const undoVisible = useTitleUndoState(subtaskTitleUpdates, child.id)?.ready === true;
  const [undoSlot, setUndoSlot] = useState(undoVisible);
  useEffect(() => {
    if (undoVisible) {
      setUndoSlot(true);
      return;
    }
    if (!undoSlot) return;
    const timer = setTimeout(() => setUndoSlot(false), 160);
    return () => clearTimeout(timer);
  }, [undoVisible, undoSlot]);
  const streamedTitle = titleUpdate.state === "running" ? titleUpdate.text?.replace(/\s+/g, " ").trim() : undefined;
  const shownTitle = useRevealedTitle(streamedTitle || (titleUpdate.state === "done" ? titleUpdate.title : child.title), Boolean(streamedTitle) || titleUpdate.state === "done", props.animated !== false);
  const updatingTitle = titleUpdate.state === "running" || titleUpdate.state === "done" && shownTitle !== titleUpdate.title;
  useEffect(() => {
    if (titleUpdate.state === "done" && shownTitle === titleUpdate.title) subtaskTitleUpdates?.showUndo(child.id);
  }, [titleUpdate, shownTitle, child.id, subtaskTitleUpdates]);
  const { prefix: tag, rest } = titlePrefix(shownTitle);
  return (
    <Pressable
      {...(web ? { role: "group" as const } : { accessibilityRole: "button" as const })}
      accessibilityLabel={props.accessibilityLabel ?? child.title}
      accessibilityHint={child.kind === "provider" ? cardStrings(props.language).subagentCard : undefined}
      {...tipProps(props.onPress ? props.pressTip : undefined)}
      disabled={!props.onPress && !props.onOpen}
      onPress={props.onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      onLongPress={props.onLongPress}
      delayLongPress={450}
      ref={rowRef}
      {...(web ? null : hoverProps)}
      testID={`${prefix}-${child.id}`}
      style={{
        minHeight: props.minHeight ?? rowTarget(touch, scale),
        paddingVertical: rowPadding(touch),
        marginHorizontal: -6,
        paddingHorizontal: 6,
        borderRadius: 6,
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 8,
        backgroundColor: fill,
      }}
    >
      <View style={{ width: 18, height: line, flexShrink: 0, alignItems: "center", justifyContent: "center" }} testID={`${prefix}-status-${child.id}`} {...hintProps(props.statusHint)}>
        <ChildMark child={child} tokens={tokens} theme={props.theme} backdrop={fill} animated={props.animated} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: META_GAP }} testID={`${prefix}-content-${child.id}`}>
        <View testID={`${prefix}-title-row-${child.id}`} style={{ flexDirection: "row", alignItems: "center", gap: child.kind === "provider" ? 6 : 0, marginRight: reserveOpen ? target + 8 : undefined }}>
        {child.kind === "provider" ? <SubagentLabel language={props.language} tokens={tokens} testID={`${prefix}-session-label-${child.id}`} /> : null}
        {updatingTitle ? <View style={{ flex: 1, minWidth: 0 }} testID={`${prefix}-title-${child.id}`}><TitleLoading title={shownTitle} titleLines={1} mutedColor={tokens.foregroundMuted} highlightColor={tokens.isDark ? tokens.foreground : mix(fill, tokens.foregroundMuted, 0.45)} animated={props.animated} accessibilityLabel={cardStrings(props.language).autoTitlePending} style={{ fontSize: F.sm, lineHeight: HOST_LINE.smRead }} /></View> : <Text numberOfLines={1} ellipsizeMode="tail" style={{ flex: 1, minWidth: 0, fontSize: F.sm, lineHeight: HOST_LINE.smRead, color: props.muted ? tokens.foregroundMuted : tokens.foreground }} testID={`${prefix}-title-${child.id}`}>
          {tag ? <Text style={{ color: tokens.foregroundMuted, fontVariant: ["tabular-nums"] }}>{`${tag} `}</Text> : null}
          {rest}
        </Text>}
        </View>
        <SubtaskMetadata child={child} tokens={tokens} language={props.language} now={props.now} clock={props.clock} testIDPrefix={prefix} />
        {!reserveOpen && props.onOpen && showOpen && !(undoVisible || undoSlot) ? (
          <View
            pointerEvents="none"
            aria-hidden
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            testID={`${prefix}-open-fade-${child.id}`}
            style={{ position: "absolute", top: 0, right: 0, width: target + 16, height: line, flexDirection: "row" }}
          >
            <View style={[{ width: 16 }, fadeGradientStyle(fill, "to right")]} />
            <View style={{ width: target, backgroundColor: fill }} />
          </View>
        ) : null}
        {(undoVisible || undoSlot) ? (
          <View pointerEvents="box-none" style={{ position: "absolute", right: props.onOpen ? target + 4 : 0, top: (line - taskControlHeight(touch ? 44 : 30, scale)) / 2 }}>
            <TitleUndo agentId={child.id} control={subtaskTitleUpdates} tokens={tokens} language={props.language} touch={touch} fadeColor={fill} fadeHeight={line} fadeExtendRight={!reserveOpen && props.onOpen ? target + 4 : 0} unifiedHover={props.unifiedUndo} />
          </View>
        ) : null}
        {props.onOpen ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.openLabel}
            disabled={!showOpen}
            onPress={props.onOpen}
            testID={child.kind === "provider" ? `${prefix}-parent-tab-${child.id}` : `${prefix}-open-${child.id}`}
            {...hintProps(showOpen ? props.openHint : undefined)}
            {...tipProps(showOpen ? props.openTip : undefined)}
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              width: target,
              height: line,
              flexShrink: 0,
              borderRadius: 5,
              alignItems: "center",
              justifyContent: "center",
              opacity: showOpen ? 1 : 0,
            }}
          >
            <Icon name={child.kind === "provider" ? "CornerLeftUp" : "ArrowUpRight"} size={touch ? 16 : 14} color={tokens.foregroundMuted} />
          </Pressable>
        ) : null}
      </View>
    </Pressable>
  );
}

/** Shared by expanded cards and details: single-line facts below the title alone follow the clock. */
export function SubtaskMetadata(props: TimeSource & { child: TaskChild; tokens: TaskTokens; language: TasksLanguage; testIDPrefix?: string }) {
  const { child, tokens, language } = props;
  const scale = useTasksFontScale();
  const [width, setWidth] = useState<number | null>(null);
  const [measured, setMeasured] = useState<{ key: string; width: number } | null>(null);
  // Measure the content column, not the screen: a wide tablet can have narrow lanes.
  const narrow = width !== null && width > 0 && width <= 240 * scale;
  const hideRunTime = narrow && child.status === "running";
  const words = cardStrings(language).details;
  const status = child.status === "needs_input" ? words.subtaskWaiting : child.status === "failed" ? words.subtaskFailed : null;
  const ratio = contextRatio(child.context ?? null);
  const timed = child.lane && child.timing ? { lane: child.lane, timing: child.timing, waitingOnSubtasks: child.waitingOnSubtasks } : null;
  const start = useTime(props, (now) => !hideRunTime && timed ? cardStart(timed, now) ?? "" : "");
  const timer = useTime(props, (now) => !hideRunTime && timed ? cardTimer(timed, now, language, true)?.text ?? "" : "");
  const subagent = child.kind === "provider" ? subagentModel(child.subtitle, child.subagentType) : null;
  const modelLabel = child.modelLabel ?? subagent?.model;
  const thinkingLabel = child.thinkingLabel ?? subagent?.thinking;
  // Timer ticks update the existing probe; remounting it would flash full labels every second.
  const measureKey = JSON.stringify([scale, language, child.kind, child.subtitle, child.subagentType, modelLabel, thinkingLabel, child.modeLabel, status, ratio !== null, !!start, !!timer]);
  const canFoldMode = !!child.modeLabel;
  const needsMeasurement = canFoldMode || !!thinkingLabel;
  const overflowing = width !== null && width > 0 && measured?.key === measureKey && measured.width > width;
  const compactLabels = narrow || overflowing;
  const iconSize = 12;
  const muted = tokens.foregroundMuted;
  const prefix = props.testIDPrefix ?? "subtask";
  const measures: ReactNode[] = [];
  const icon = (name: string, color = muted) => <Icon name={name} size={iconSize} color={color} />;
  const part = (key: string, label: string, lead: ReactNode = null, color = muted, showLabel = true, fullLabel = label) => {
    // Measure full labels independently of the visible row, so folding is reversible.
    if (needsMeasurement) measures.push(
      <View key={key} style={{ flexDirection: "row", gap: 4, flexShrink: 0 }}>
        {lead ? <View style={{ width: iconSize }} /> : null}
        <Text numberOfLines={1} style={{ fontSize: F.sm, lineHeight: HOST_LINE.smRead, color, fontVariant: ["tabular-nums"] }}>{fullLabel}</Text>
      </View>,
    );
    const fixed = !showLabel || (key === "thinking" && fullLabel !== label);
    return (
      <View key={key} accessible={!showLabel || fullLabel !== label ? true : undefined} accessibilityLabel={!showLabel || fullLabel !== label ? fullLabel : undefined} style={{ flexDirection: "row", alignItems: "flex-start", gap: showLabel ? 4 : 0, minWidth: lead ? iconSize : 0, flexShrink: fixed ? 0 : 1 }}>
        {lead ? <View style={{ height: Math.round(HOST_LINE.smRead * scale), flexShrink: 0, justifyContent: "center" }}>{lead}</View> : null}
        {showLabel && label ? <Text numberOfLines={1} ellipsizeMode="tail" style={[{ fontSize: F.sm, lineHeight: HOST_LINE.smRead, color, minWidth: 0, flexShrink: 1 }, { fontVariant: ["tabular-nums"] }]}>{label}</Text> : null}
      </View>
    );
  };
  const parts: ReactNode[] = [];
  // The provider and status are already combined in the row's ChildMark.
  if (child.kind === "provider" && !modelLabel && !thinkingLabel) {
    const facts = subagentFacts(child.subtitle, child.subagentType);
    parts.push(part("facts", facts.text ?? "", icon(subagentTypeIcon(child.subagentType))));
  }
  if (modelLabel) parts.push(part("model", modelLabel));
  if (thinkingLabel) {
    const label = overflowing ? formatThinkingLevel(thinkingLabel) : thinkingLabel;
    parts.push(part("thinking", label, icon(THINKING_ICON), muted, true, thinkingLabel));
  }
  if (child.modeLabel) {
    const mode = modeIcon(child.provider ?? "", child.modeLabel);
    const hideModeLabel = compactLabels && canFoldMode;
    parts.push(part("mode", child.modeLabel, icon(mode, mode === "ShieldOff" ? tokens.warning : muted), muted, !hideModeLabel));
  }
  if (status) parts.push(part("status", status, null, child.status === "failed" ? tokens.danger : tokens.warning));
  if (ratio !== null) {
    if (needsMeasurement) measures.push(<View key="context" style={{ width: iconSize, flexShrink: 0 }} />);
    const color = ratio >= 0.9 ? tokens.danger : ratio >= 0.75 ? tokens.warning : muted;
    parts.push(
      <View key="context" accessibilityLabel={words.subtaskContext(Math.round(ratio * 100))} style={{ height: Math.round(HOST_LINE.smRead * scale), flexShrink: 0, justifyContent: "center" }}>
        <ContextRing ratio={ratio} color={color} track={withAlpha(muted, 0.25)} variant="subtask" />
      </View>,
    );
  }
  if (start || timer) parts.push(
    <View key="time" style={{ flexDirection: "row", flexWrap: "nowrap", columnGap: 10, minWidth: 0, flexShrink: 1 }} testID={`${prefix}-time-${child.id}`}>
      {start ? part("start", start, icon("Clock")) : null}
      {timer ? part("timer", timer, icon(child.lane === "needs_input" ? "Clock" : "Hourglass")) : null}
    </View>,
  );
  // Keep measuring when the optional fields are hidden, so widening restores them.
  return parts.length > 0 || hideRunTime ? (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ flexDirection: "row", flexWrap: "nowrap", columnGap: 10, minWidth: 0 }} testID={`${prefix}-meta-${child.id}`}>
      {parts}
      {needsMeasurement ? <View pointerEvents="none" {...(Platform.OS === "web" ? { "aria-hidden": true } : { accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" as const })} style={{ position: "absolute", width: 10000, height: 0, overflow: "hidden", opacity: 0 }}>
        <View key={measureKey} onLayout={(event) => setMeasured({ key: measureKey, width: event.nativeEvent.layout.width })} style={{ flexDirection: "row", alignSelf: "flex-start", columnGap: 10 }} testID={`${prefix}-meta-measure-${child.id}`}>
          {measures}
        </View>
      </View> : null}
    </View>
  ) : null;
}
