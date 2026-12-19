import React, { useEffect, useRef, useState } from "react";
import { Animated, Platform, ScrollView, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { fadeGradientStyle } from "../../ui/fade-gradient";
import { useReducedMotion } from "../../ui/use-reduced-motion";
import { HoverControl } from "../hover-control";
import { MOTION } from "../board/board-style";
import type { TasksLanguage } from "../i18n";
import { TaskText as Text, HOST_FONT as F } from "../typography";
import { tipProps } from "./card-hints";
import { detailScrollProps } from "./detail-scrollbar";
import { foldStrings } from "./fold-strings";
import type { TaskTokens } from "./tokens";

/**
 * The fold's clip must not size what it clips. Yoga hands a box's children its
 * height limit (`maxHeight`), and Fabric's text measure clamps to that limit
 * (iOS `TextLayoutManager`), so text measured under the fold read as one fold
 * tall: the fold dropped, the text measured whole, the fold came back, and the
 * fold and its row flickered without end, an opening fold re-measuring every
 * frame as it grew. Yoga lays the children of a `scroll` box out at their own
 * height, as a ScrollView's content; iOS and Android clip `scroll` as they
 * clip `hidden` and no scroll view is created. A browser measures text without
 * its box's limit, and would scroll a `scroll` box.
 */
const clipOverflow = () => (Platform.OS === "web" ? "hidden" as const : "scroll" as const);

/**
 * Text that folds under a fade after `limit` lines, with a "Show all" row
 * under it. A caller that knows the exact line count passes `long` and `total`
 * to display "Show all · N lines"; callers that fold by rendered height (such
 * as Markdown messages or wrapped titles) omit `total` so the label stays
 * "Show all" instead of an estimated line count.
 */
export function FoldedText(props: {
  id: string;
  language: TasksLanguage;
  tokens: Pick<TaskTokens, "foreground" | "foregroundMuted">;
  /** One line's height, already scaled as the text is. */
  line: number;
  limit: number;
  expanded: boolean;
  /** Whether the text overflows the fold; measured when absent. */
  long?: boolean;
  /** Exact line count for the fold button; when absent, the button omits a line count. */
  total?: number;
  fadeColor: string;
  touch?: boolean;
  /**
   * Whether the clip grows and shrinks over a few frames (default). A list
   * that keeps its bottom in view, as the host's chat does, scrolls a frame
   * after each new height, so every animated frame there bounces the rows
   * under the text; such a caller opens and closes the fold at once.
   */
  animate?: boolean;
  /**
   * Maximum height once expanded. When measured content exceeds this cap, the
   * expanded body scrolls vertically inside the cap instead of pushing fixed
   * chrome (such as detail tabs) off screen.
   */
  expandedMaxHeight?: number;
  onToggle(): void;
  children: React.ReactNode;
}) {
  const reduced = useReducedMotion() || props.animate === false;
  const words = foldStrings(props.language);
  const [height, setHeight] = useState<number | null>(null);
  const progress = useRef(new Animated.Value(props.expanded ? 1 : 0)).current;
  /** Where `progress` rests; null while an animation was cut short. */
  const target = useRef<boolean | null>(props.expanded);
  /**
   * Whether the fold rests wide open. An open fold drops its clip, so what the
   * text draws past its box (a table menu's shadow on its left) shows whole;
   * it clips again only to fold or while it moves.
   */
  const [restsOpen, setRestsOpen] = useState(props.expanded);
  const limit = props.limit * props.line;
  // Android's text box keeps a few font-padding pixels past its lines; count
  // whole lines so a title that just fits five stays whole.
  const measured = height !== null;
  const overflows = measured && Math.round(height / props.line) > props.limit;
  // Unmeasured text stays clamped: a long title must not paint open for a frame.
  const long = props.long ?? (!measured || overflows);
  useEffect(() => {
    if (reduced || !long || !measured) {
      target.current = props.expanded;
      progress.setValue(props.expanded ? 1 : 0);
      setRestsOpen(props.expanded);
      return;
    }
    if (target.current === props.expanded) return;
    target.current = props.expanded;
    setRestsOpen(false);
    const opening = props.expanded;
    const animation = Animated.timing(progress, { toValue: opening ? 1 : 0, duration: opening ? 180 : 140, easing: MOTION.ease, useNativeDriver: false, isInteraction: false });
    let done = false;
    animation.start(({ finished }) => {
      done = finished;
      if (finished && opening) setRestsOpen(true);
    });
    return () => {
      if (done) return;
      animation.stop();
      // Run on from where it stopped: a new height must not leave the fold
      // stuck partway, and a second press turns it around.
      target.current = null;
    };
    // Keyed on whether the text is measured, not its height: the clip follows
    // a new height through the interpolation below.
  }, [props.expanded, long, reduced, progress, measured]);
  const folded = long && !props.expanded;
  const overflow = clipOverflow();
  const expandedCap = props.expandedMaxHeight !== undefined && props.expandedMaxHeight > 0 ? Math.max(limit, props.expandedMaxHeight) : undefined;
  const scrollable = long && props.expanded && expandedCap !== undefined && height !== null && height > expandedCap;
  const expandedTarget = height === null ? limit : expandedCap !== undefined ? Math.min(height, expandedCap) : height;
  const style = !long || (props.expanded && !scrollable && (restsOpen || reduced || height === null)) ? null
    : scrollable && (restsOpen || reduced) ? { maxHeight: expandedCap, overflow: "hidden" as const }
    : reduced || height === null ? { maxHeight: limit, overflow }
    : { maxHeight: progress.interpolate({ inputRange: [0, 1], outputRange: [Math.min(limit, height), expandedTarget] }), overflow };
  const exactTotal = props.total !== undefined && props.total > 0 ? props.total : undefined;
  const showRow = long && (exactTotal !== undefined || (height !== null && height > 0));
  const toggleLabel = props.expanded ? words.showLess : words.showAll(exactTotal);
  const measuredBody = (
    <View testID={`${props.id}-measure`} onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
      {props.children}
    </View>
  );
  return (
    <View>
      <Animated.View style={style} testID={`${props.id}-text`}>
        {scrollable ? (
          <ScrollView
            nestedScrollEnabled
            style={{ maxHeight: expandedCap }}
            contentContainerStyle={Platform.OS === "web" ? { paddingRight: 4 } : undefined}
            {...detailScrollProps("visible")}
            testID={`${props.id}-scroll`}
          >
            {measuredBody}
          </ScrollView>
        ) : measuredBody}
        {folded ? (
          // A heading, image, or code block cuts the bottom anywhere: fade it out smoothly.
          <View
            testID={`${props.id}-fade`}
            pointerEvents="none"
            style={[{ position: "absolute", left: 0, right: 0, bottom: 0, height: props.line }, fadeGradientStyle(props.fadeColor, "to bottom")]}
          />
        ) : null}
      </Animated.View>
      {showRow ? (
        <View style={{ minHeight: props.touch ? 36 : 28, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <HoverControl base={props.fadeColor} foreground={props.tokens.foreground} accessibilityRole="button" accessibilityState={{ expanded: props.expanded }} {...tipProps(toggleLabel)} onPress={props.onToggle} hitSlop={4} testID={`${props.id}-more`} style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingStart: 6, paddingEnd: 8, paddingVertical: 3, borderRadius: 6 }}>
            <Icon name={props.expanded ? "ChevronsUp" : "ChevronsDown"} size={14} color={props.tokens.foregroundMuted} />
            <Text style={{ fontSize: F.sm, color: props.tokens.foregroundMuted }}>{toggleLabel}</Text>
          </HoverControl>
        </View>
      ) : null}
    </View>
  );
}
