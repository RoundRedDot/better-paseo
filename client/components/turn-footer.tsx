import React, { useCallback, useMemo, useRef, useState } from "react";
import { View, Text, Pressable, StyleSheet, type LayoutChangeEvent } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Modal } from "@getpaseo/plugin/client/ui";
import { unselectable } from "./selection";
import { radiusV2, space } from "./theme-tokens";
import { SHEET_SURFACE_INSET } from "../ui/tokens/sheet";
import { useCopy } from "../ui/use-copy";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { DISCLOSURE_HEADER } from "../ui/disclosure-header";
import { formatFooterStamp, formatFullStamp, formatDuration } from "../ui/time";
import { TYPE } from "../ui/tokens/typography";
import { ProviderLogo } from "./provider-logo";
import { ToolbarHoverTintContext, ToolbarItem, TooltipSideContext } from "../ui/toolbar-button";
import { FooterDetails, useFooterDetailsWidth } from "./footer-details";
import { TurnDetailsSheet } from "./turn-details-sheet";
import { useInputCapabilities } from "../ui/use-input-capabilities";
import { useHostFooterGapCorrection } from "./host-footer-gap";
import type { TurnUsage } from "./user-message";
import { useEnhancerPreferences } from "../preferences";
import { resolveLanguage } from "../i18n/settings-strings";
import { toolbarLabel } from "../i18n/toolbar-strings";
import { WholeReplyTranslateButton } from "../translation/reply-whole";
import { THINKING_ICON } from "../tasks/cards/mode-icons";
import { useTranslationSettingsState } from "../translation/settings-store";

/**
 * The host's own reply footer — copy, fork and the turn's time — is drawn by
 * the stream layout, not by the message renderer: it walks up from the newest
 * item looking for a `assistant_message` stream item
 * (`agent-stream/layout.ts:102`). A transformed item is projected as
 * `kind: "plugin"` (`plugins/timeline/projection.ts:96`), so once this plugin
 * renders the reply the host finds no assistant and draws no footer.
 *
 * This is the part a plugin can rebuild. Fork is not: it needs the daemon
 * client and a timeline cursor (`hooks/use-fork-agent.ts`), and the plugin SDK
 * exposes neither. Turning "Assistant markdown" off in settings hands the reply
 * back to the host, which brings the full footer with it.
 *
 * Paseo 0.17.5 draws its footer under a plugin reply too (`hostFooter`). The
 * host row then carries Copy, Fork, stats and the end time, so this row keeps
 * only what the host lacks — Translate, the model and thinking level, and the
 * turn's start time — and sits right above the host row as one block. The
 * host shows the elapsed time when it finds the turn's start; the plugin
 * cannot tell when it does not, so its own elapsed time moves to the details,
 * which the model name still opens.
 */
interface AssistantFooterProps {
  /** The reply, copied verbatim — the same text the host would copy. */
  text: string;
  /** The completed turn's end time; source reply identity is resolved before rendering. */
  at: Date;
  agentName?: string | null;
  /** The raw model name from the agent, used for clipboard writes. */
  modelId?: string | null;
  modelName?: string | null;
  thinkingLabel?: string | null;
  durationMs?: number | null;
  startedAt?: number | null;
  usage?: TurnUsage | null;
  /** The turn's reference ID (`PREFIX-base36`); drawn only when present. */
  turnRef?: string | null;
  tokens: ExtendedThemeTokens;
  translation?: { agentId: string; theme: PluginTheme; replyKey: string };
  /** `layout.compact`: a 44pt touch target for Copy. */
  compact?: boolean;
  /**
   * The host draws its own turn footer (Paseo 0.17.5+). `spaceAbove` is the
   * room it leaves between this item and that footer when the footer is right
   * below, which this row takes back; 0 when a later row of the turn carries
   * the footer. Null on older hosts and in previews.
   */
  hostFooter?: { spaceAbove: number } | null;
}

export function AssistantFooter({ text, at, agentName, modelId, modelName, thinkingLabel, durationMs, startedAt, usage, turnRef, tokens, translation, compact = false, hostFooter = null }: AssistantFooterProps) {
  // The shared copy path (plan §3.8): a check for 1.2 s on success, a toast
  // on failure, and no timer left running after unmount.
  const { copied, copy } = useCopy();
  const modelCopy = useCopy();
  const refCopy = useCopy();
  const capabilities = useInputCapabilities(compact);
  const { language } = useEnhancerPreferences();
  const hintLanguage = resolveLanguage(language);
  const timeLabel = startedAt != null ? "Start time" : "End time";
  const timeStamp = formatFullStamp(startedAt != null ? new Date(startedAt) : at);
  const footerRef = useRef<View>(null);
  // On web the real gap to the host's footer corrects the modelled one (`host-footer-gap.ts`).
  const gap = useHostFooterGapCorrection(footerRef, hostFooter !== null, HOST_FOOTER_GAP);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const showDetails = useCallback(() => setDetailsOpen(true), []);
  const closeDetails = useCallback(() => setDetailsOpen(false), []);
  // On touch a tap on the model, the time or the elapsed time raises the
  // turn's details in a bottom sheet, as the host's own turn stats do; the
  // sheet carries the copy actions a tap used to run. A long press anywhere
  // on the row still opens it.
  const touch = capabilities.touch;
  const longPress = touch ? showDetails : undefined;
  const tapDetails = touch ? showDetails : undefined;
  const lift = touch ? TOUCH_LIFT : 0;
  const detailsWidth = useFooterDetailsWidth();
  // Grok and Cursor history replays stamp every item with the load time, so a
  // replayed turn spans a millisecond or two. Their live turns time normally.
  const visibleDurationMs = (agentName === "grok" || agentName === "cursor") && durationMs != null &&
    durationMs < REPLAY_COLLAPSE_MS ? null : durationMs;
  const settings = useTranslationSettingsState();
  const canTranslate = settings.status !== "ready" || settings.values.enabled;
  const hosted = hostFooter !== null;
  const { fit, measure } = useOneLineFit(compact, Boolean(modelName), Boolean(turnRef), visibleDurationMs != null && !hosted, Boolean(translation && canTranslate), hosted, hosted && startedAt == null);
  const details = <FooterDetails agentName={agentName} modelId={modelId} modelName={modelName} thinkingLabel={thinkingLabel}
    startedAt={startedAt} completedAt={at.getTime()} durationMs={visibleDurationMs} usage={usage} turnRef={turnRef} tokens={tokens} />;
  const copyModel = useCallback(() => {
    if (modelId) void modelCopy.copy(modelId, { label: "Copy model name" });
  }, [modelId, modelCopy.copy]);
  const copyRef = useCallback(() => {
    if (turnRef) void refCopy.copy(`Ref: ${turnRef}`, { label: "Copy reference ID" });
  }, [turnRef, refCopy.copy]);
  const handleCopy = useCallback(() => void copy(text, { label: "Copy reply" }), [copy, text]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          // On touch the row reaches `TOUCH_LIFT` up into the room above it,
          // drawn in the same place: above the host's footer its bottom lies
          // outside its own list cell, where a phone delivers no touches.
          minHeight: FOOTER_HEIGHT + lift,
          paddingTop: lift,
          marginTop: space.sm - lift,
          // Keep Copy clear of the composer in both desktop and compact layouts.
          // Above the host's footer the row takes back the host's room instead,
          // leaving the two rows `HOST_FOOTER_GAP` apart.
          marginBottom: (hostFooter && hostFooter.spaceAbove > 0 ? HOST_FOOTER_GAP - hostFooter.spaceAbove : space.lg) - gap.correction,
          flexDirection: "row",
          // A phone keeps one line and drops items instead (`fitOneLine`).
          flexWrap: compact ? "nowrap" : "wrap",
          alignItems: "center",
          gap: space.sm,
        },
        copyButton: {
          width: "auto",
          // Exclude hit-area padding from the visible spacing between items.
          marginHorizontal: -space.xs,
          height: FOOTER_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: space.xs,
          borderRadius: radiusV2.block,
        },
        metadata: {
          width: "auto",
          minHeight: FOOTER_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          gap: space.xs,
          borderRadius: radiusV2.block,
        },
        modelButton: {
          width: "auto",
          marginHorizontal: -space.xs,
          paddingHorizontal: space.xs,
          paddingVertical: space.xs / 2,
        },
        // The 24pt translate box centres its glyph; the host's Copy glyph sits
        // flush with the content edge (`copyButton` in host `message.tsx`).
        leadingTranslate: { marginLeft: -(FOOTER_HEIGHT - DISCLOSURE_HEADER.icon) / 2 },
        // The glyph brings its own side bearings: closer than the item gap.
        dot: { marginHorizontal: -1 },
        ref: {
          fontFamily: tokens.fontMono,
          fontSize: TYPE.button.size,
          lineHeight: TYPE.button.lineHeight,
          fontVariant: ["tabular-nums"],
          color: tokens.foregroundMuted,
          ...unselectable,
        },
        hovered: { color: tokens.foreground },
        time: {
          fontFamily: tokens.fontUi,
          fontSize: TYPE.button.size,
          lineHeight: TYPE.button.lineHeight,
          fontVariant: ["tabular-nums"],
          color: tokens.foregroundMuted,
          ...unselectable,
        },
      }),
    [tokens, compact, hostFooter?.spaceAbove, gap.correction, lift],
  );

  if (hosted && !(translation && canTranslate) && !modelName && startedAt == null && !turnRef) return null;

  return (
    <ToolbarHoverTintContext.Provider value>
    <TooltipSideContext.Provider value="auto">
      <Pressable ref={footerRef} testID="footer-toolbar" accessible={false} focusable={false}
        onPress={tapDetails} onLongPress={longPress} style={styles.container}
        // The web integration test reads how far the measured gap moved the row: 0 while the model holds.
        {...(hostFooter ? { dataSet: { hostgapcorrection: String(gap.correction) } } as object : {})}
        // No layout callback on a desktop row without the host's footer, which needs none.
        onLayout={compact || hostFooter ? (event: LayoutChangeEvent) => {
          if (compact) measure.row(event);
          gap.check();
        } : undefined}>
        {hosted ? null : <ToolbarItem
          onLayout={compact ? measure.copy : undefined}
          label={copied ? "Copied" : "Copy reply"}
          timelineAction
          tokens={tokens}
          align="start"
          accessibilityLabel={copied ? "Reply copied" : "Copy reply"}
          onPress={handleCopy}
          onLongPress={longPress}
          hitSlop={compact ? (44 - FOOTER_HEIGHT) / 2 : 0}
          buttonStyle={styles.copyButton}
        >
          {({ hovered }) => <Icon
            name={copied ? "Check" : "Copy"}
            size={DISCLOSURE_HEADER.icon}
            color={copied ? tokens.success : hovered ? tokens.foreground : tokens.foregroundMuted}
          />}
        </ToolbarItem>}
        {translation && canTranslate ? hosted ? (
          // First in the row: its glyph lines up with the host's Copy glyph below.
          <View style={styles.leadingTranslate}>
            <WholeReplyTranslateButton agentId={translation.agentId} replyKey={translation.replyKey} text={text} theme={translation.theme} />
          </View>
        ) : (
          <WholeReplyTranslateButton agentId={translation.agentId} replyKey={translation.replyKey} text={text} theme={translation.theme} />
        ) : null}
        {modelName && fit.model ? (
          <ToolbarItem
            onLayout={compact ? measure.model : undefined}
            label={touch ? "Turn details" : modelCopy.copied ? "Copied" : "Copy model name"}
            tokens={tokens}
            align="start"
            accessibilityLabel={touch ? "Turn details" : modelCopy.copied ? "Model name copied" : "Copy model name"}
            onPress={tapDetails ?? copyModel}
            onLongPress={longPress}
            hitSlop={compact ? (44 - FOOTER_HEIGHT) / 2 : 0}
            buttonStyle={[styles.metadata, styles.modelButton]}
            details={details}
            detailsWidth={detailsWidth}
          >
            {({ hovered }) => {
              const color = hovered ? tokens.foreground : tokens.foregroundMuted;
              const text = hovered ? [styles.time, styles.hovered] : styles.time;
              return <>
                {modelCopy.copied ? (
                  <Icon name="Check" size={DISCLOSURE_HEADER.icon} color={tokens.success} />
                ) : agentName ? (
                  <ProviderLogo provider={agentName} size={DISCLOSURE_HEADER.icon} color={color} />
                ) : (
                  <Icon name="Copy" size={DISCLOSURE_HEADER.icon} color={color} />
                )}
                <Text style={text}>{modelName}</Text>
                {hosted && thinkingLabel ? (
                  <>
                    {/* As on a task card's model pill: a middle dot, then the Brain icon and the level. */}
                    <Text style={[styles.time, styles.dot]} testID="footer-thinking-dot">·</Text>
                    <Icon name={THINKING_ICON} size={DISCLOSURE_HEADER.icon} color={color} />
                    <Text style={text} testID="footer-thinking">{thinkingLabel}</Text>
                  </>
                ) : null}
              </>;
            }}
          </ToolbarItem>
        ) : null}
        {fit.ref && turnRef ? (
          <ToolbarItem
            testID="footer-ref"
            onLayout={compact ? measure.ref : undefined}
            label={touch ? "Turn details" : refCopy.copied ? "Copied" : "Copy reference ID"}
            tokens={tokens}
            align="start"
            accessibilityLabel={touch ? "Turn details" : refCopy.copied ? "Reference ID copied" : "Copy reference ID"}
            onPress={tapDetails ?? copyRef}
            onLongPress={longPress}
            hitSlop={compact ? (44 - FOOTER_HEIGHT) / 2 : 0}
            buttonStyle={styles.metadata}
          >
            {({ hovered }) => <>
              <Icon name={refCopy.copied ? "Check" : "Hash"} size={DISCLOSURE_HEADER.icon}
                color={refCopy.copied ? tokens.success : hovered ? tokens.foreground : tokens.foregroundMuted} />
              <Text style={hovered ? [styles.ref, styles.hovered] : styles.ref}>{`Ref: ${turnRef}`}</Text>
            </>}
          </ToolbarItem>
        ) : null}
        {fit.clock && (!hosted || startedAt != null) ? (
          <ToolbarItem onLayout={compact ? measure.clock : undefined} label={`${toolbarLabel(timeLabel, language)} ${timeStamp}`} accessibilityLabel={`${timeLabel} ${timeStamp}`} tokens={tokens} align="start" buttonStyle={styles.metadata} onPress={tapDetails} onLongPress={longPress}>
            {/* The host row shows the end time; above it the prompt's send time, with the send glyph. */}
            <Icon name={hosted ? "Send" : "Clock"} size={DISCLOSURE_HEADER.icon} color={tokens.foregroundMuted} />
            <Text style={styles.time} testID="footer-clock">{formatFooterStamp(hosted && startedAt != null ? new Date(startedAt) : at)}</Text>
          </ToolbarItem>
        ) : null}
        {visibleDurationMs != null && !hosted ? (
          <ToolbarItem onLayout={compact ? measure.duration : undefined} label={`${toolbarLabel("Elapsed time", language)}${hintLanguage === "zh" ? "：" : ":"} ${formatDuration(visibleDurationMs, hintLanguage, true)}`} accessibilityLabel={`Elapsed time: ${formatDuration(visibleDurationMs, "en")}`} tokens={tokens} align="end" buttonStyle={styles.metadata} onPress={tapDetails} onLongPress={longPress}>
            <Icon name="Hourglass" size={DISCLOSURE_HEADER.icon} color={tokens.foregroundMuted} />
            <Text style={styles.time}>{formatDuration(visibleDurationMs, hintLanguage)}</Text>
          </ToolbarItem>
        ) : null}
      </Pressable>
      {detailsOpen ? (
        <Modal title={toolbarLabel("Turn details", language)} open onOpenChange={(open) => { if (!open) closeDetails(); }}>
          <Modal.Content contentContainerStyle={{ paddingHorizontal: SHEET_SURFACE_INSET }}>
            <TurnDetailsSheet agentName={agentName} modelId={modelId} modelName={modelName} thinkingLabel={thinkingLabel}
              startedAt={startedAt} completedAt={at.getTime()} durationMs={visibleDurationMs} usage={usage} turnRef={turnRef} tokens={tokens} />
          </Modal.Content>
        </Modal>
      ) : null}
    </TooltipSideContext.Provider>
    </ToolbarHoverTintContext.Provider>
  );
}

/**
 * The footer row: at least 24 tall, a 44pt Copy on touch through hitSlop. It
 * sits under the last reply, where every extra point moves the turn below, so
 * the compact layout keeps it to one line.
 */
const FOOTER_HEIGHT = 24;

/**
 * How far a touch row's target reaches above its 24pt line. Above the host's
 * footer the row takes back the host's room with a negative bottom margin, so
 * the line's lower 16pt fall outside its own list cell and only its top 8pt
 * took a tap; the lift brings that back to 24pt.
 */
const TOUCH_LIFT = 16;

/** Between this row and the host's footer below it, as between two toolbar lines. */
const HOST_FOOTER_GAP = space.xs;

/** A replayed Grok or Cursor turn spans under this; a live model turn never does. */
const REPLAY_COLLAPSE_MS = 1_000;

type FooterSlot = "copy" | "translate" | "model" | "ref" | "clock" | "duration";
export interface FooterFit { model: boolean; ref: boolean; clock: boolean }

/**
 * Which items one line holds, given each item's width (absent when not drawn)
 * and the row's. The clock goes first, then the reference ID, then the model
 * name: all three stay in the details. Copy, Translate, and the elapsed time always stay.
 */
export function fitOneLine(widths: Partial<Record<FooterSlot, number>>, row: number, gap: number): FooterFit {
  const span = (slots: readonly FooterSlot[]) => {
    const drawn = slots.map((slot) => widths[slot]).filter((width): width is number => width !== undefined);
    return drawn.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, drawn.length - 1);
  };
  // Half a point of rounding must not drop an item that fits.
  const fits = (slots: readonly FooterSlot[]) => span(slots) <= row + 0.5;
  if (fits(["copy", "translate", "model", "ref", "clock", "duration"])) return { model: true, ref: true, clock: true };
  if (fits(["copy", "translate", "model", "ref", "duration"])) return { model: true, ref: true, clock: false };
  if (fits(["copy", "translate", "model", "duration"])) return { model: true, ref: false, clock: false };
  return { model: false, ref: false, clock: false };
}

const FIT_ALL: FooterFit = { model: true, ref: true, clock: true };

/**
 * Measures the compact row and its items. A dropped item keeps its last width,
 * so a wider row brings it back; an item not drawn at all counts for nothing.
 */
function useOneLineFit(compact: boolean, hasModel: boolean, hasRef: boolean, hasDuration: boolean, hasTranslate: boolean, hosted: boolean, noClock: boolean) {
  const [widths, setWidths] = useState<Partial<Record<FooterSlot | "row", number>>>({});
  const measure = useMemo(() => {
    const slot = (name: FooterSlot | "row") => (event: LayoutChangeEvent) => {
      const width = event.nativeEvent.layout.width;
      setWidths((previous) => previous[name] === width ? previous : { ...previous, [name]: width });
    };
    return { row: slot("row"), copy: slot("copy"), model: slot("model"), ref: slot("ref"), clock: slot("clock"), duration: slot("duration") };
  }, []);
  const { row, model, ref, duration, copy, clock } = widths;
  // Copy is not drawn above the host's footer, nor the clock without a start time.
  const rest = { ...(hosted ? {} : { copy }), ...(noClock ? {} : { clock }) };
  const fit = compact && row ? fitOneLine({ ...rest, ...(hasTranslate ? { translate: FOOTER_HEIGHT } : {}), ...(hasModel ? { model } : {}), ...(hasRef ? { ref } : {}), ...(hasDuration ? { duration } : {}) },
    row, space.sm) : FIT_ALL;
  return { fit, measure };
}
