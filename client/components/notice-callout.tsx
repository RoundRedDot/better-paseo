import React, { useCallback, useContext, useMemo, useRef, useState } from "react";
import { timelineCardSurface } from "../ui/timeline-card";
import { useTimelineActionVisibility } from "../ui/timeline-actions";
import { useHostLanguageVersion } from "../i18n/host-language";
import { backgroundJobStatus, toolbarLabel } from "../i18n/toolbar-strings";
import { useEnhancerPreferences } from "../preferences";
import { Platform, Pressable, View, Text, StyleSheet } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { radiusV2, space } from "./theme-tokens";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { renderTerminalOutput } from "./syntax-highlight";
import { selectableSurface, unselectable } from "./selection";
import { selectionCodeText, selectionMenuTarget, selectionSurface } from "./selection-actions";
import { surfaceProps } from "./view-props";
import { DISCLOSURE_HEADER, RowActionFade } from "../ui/disclosure-header";
import { useContainerButton } from "../ui/container-button";
import { FadeIn } from "../ui/fade-in";
import { useHover } from "../ui/use-hover";
import { useInputCapabilities } from "../ui/use-input-capabilities";
import { formatStamp } from "../ui/time";
import type { NoticeCalloutData } from "../../shared/contracts";
import { selectionColorProps } from "./text-selection";
import { ReplyBlockMenu } from "./reply-block-menu";
import { useBlockContextMenu } from "./use-block-context-menu";
import {
  inlineTranslationLoading,
  inlineTranslationPending,
  inlineTranslationText,
  InlineTranslation,
  InlineTranslateButtonWithTokens,
  InlineTranslationNoticeWithTokens,
  type InlineTranslationState,
} from "../translation/inline";
import {
  SelectionTranslationContext,
  bindSelectionScopeElement,
  selectionScopeDataSet,
} from "../translation/selection";
import { useTranslationSettingsState } from "../translation/settings-store";
import { SelectionTranslationScope } from "../translation/ui";
interface NoticeCalloutProps {
  timelineCard?: boolean;
  data: NoticeCalloutData;
  tokens: ExtendedThemeTokens;
  /** When the notice arrived; drawn at the end of the row. */
  at?: Date;
  /** `layout.compact`: 32pt rows. */
  compact?: boolean;
  /** Conversation owning this notice, enabling inline translation. */
  translationAgentId?: string;
}

/** One level, resolved to its mark and its rule. */
interface LevelLook {
  /** Read aloud before the message; the row itself draws no label. */
  label: string;
  icon: string;
  mark: string;
  /** Error and fatal only: the 2px rule on the row's left edge. */
  rule: string | null;
  weight: "400" | "500";
}

function levelLook(data: NoticeCalloutData, tokens: ExtendedThemeTokens): LevelLook {
  // A host `error` item is a failure whatever level it claims, so it takes the
  // danger look before the level is read.
  if (data.fatal) {
    return { label: "Fatal", icon: "OctagonX", mark: tokens.danger, rule: tokens.danger, weight: "500" };
  }
  if (data.level === "error") {
    return { label: "Error", icon: "CircleX", mark: tokens.danger, rule: tokens.danger, weight: "400" };
  }
  if (data.level === "warning") {
    return { label: "Warning", icon: "TriangleAlert", mark: tokens.warning, rule: null, weight: "400" };
  }
  return { label: "Info", icon: "Info", mark: tokens.foregroundMuted, rule: null, weight: "400" };
}

/** Past this, a message is read as data rather than a sentence. */
const INLINE_LIMIT = 120;

/**
 * Marks a notice as machine text rather than a sentence: a URI scheme (`xd://`
 * included), an MCP tool id, a path run, or a comma-separated list of dotted
 * or underscored identifiers. Opened, those go to the monospace body, where a
 * mount notice listing thirty tool ids wraps instead of running off the row.
 */
const TECHNICAL =
  /:\/\/|mcp__|[\w.-]+[\\/][\w.-]+[\\/]|[\w.$-]*[._][\w.$-]*\s*,\s*[\w.$-]*[._][\w.$-]*/;

/**
 * A host `notification` or `error` item as one row (S7 design spec §3.4):
 * the level's icon in the status slot, the message on one line, the time at
 * the end. Only an error or a fatal notice adds a 2px rule on the left, taken
 * out of the row's outdent so the slot does not move; info and warning stay
 * plain so they never out-shout the work. Pressing the row shows the whole
 * message — wrapped, or in a monospace block when it reads as data.
 *
 * Four views (five with a time): the row, the slot, the icon, the message.
 */
const NOTICE_TRANSLATE_GUTTER = 32;
const BLOCK_MENU_HIGHLIGHT_OUTSET = 4;

export function NoticeCallout(props: NoticeCalloutProps): React.ReactElement {
  const message = props.data.message.trim();
  if (!props.translationAgentId || !message) return <NoticeCalloutContent {...props} message={message} />;
  return (
    <SelectionTranslationScope agentId={props.translationAgentId} kind="tool_output" streaming={false}>
      <InlineTranslation agentId={props.translationAgentId} kind="tool_output" text={message} streaming={false}>
        {(inline) => <NoticeCalloutContent {...props} message={message} inline={inline} />}
      </InlineTranslation>
    </SelectionTranslationScope>
  );
}

function NoticeCalloutContent({
  data,
  tokens,
  timelineCard = false,
  at,
  compact = false,
  message,
  inline,
}: NoticeCalloutProps & { message: string; inline?: InlineTranslationState }): React.ReactElement {
  const look = levelLook(data, tokens);
  const translated = inlineTranslationText(inline)?.trim() || null;
  const loading = inlineTranslationLoading(inline);
  const pending = inlineTranslationPending(inline);
  const shown = translated ?? message;
  const { language } = useEnhancerPreferences();
  useHostLanguageVersion();
  const job = /^Background job (?<id>[^\s()]+) \((?<command>[\s\S]+)\) (?<status>has [^\n]+)$/.exec(message)?.groups
    ?? /^Background job (?<id>[^\s()]+) (?<status>(?:has (?:been )?)?(?:completed|failed|error|cancelled|canceled|stopped)\.?)$/.exec(message)?.groups;
  const command = job?.command;
  const jobLabel = job ? toolbarLabel("Background job", language) : "";
  const jobStatus = job?.status ? backgroundJobStatus(job.status, language) : "";
  const localized = job ? `${jobLabel} ${job.id}${command ? ` (${command})` : ""} ${jobStatus}` : message;
  const levelLabel = job ? toolbarLabel(look.label, language) : look.label;
  const asData = Boolean(command) || message.includes("\n") || message.length > INLINE_LIMIT || TECHNICAL.test(message);
  const [open, setOpen] = useState(false);
  const showJobSummary = job && command && !translated;
  const wrapMessage = open && !showJobSummary && (!asData || Boolean(command));
  const rootRef = useRef<View | null>(null);
  const rowRef = useRef<View | null>(null);
  const button = useContainerButton(true, rowRef);
  const capabilities = useInputCapabilities(compact);
  const { hovered, hoverProps } = useHover();
  const rowHover = useHover(rowRef);
  const settings = useTranslationSettingsState();
  const translateEnabled = Boolean(inline) && (settings.status !== "ready" || settings.values.enabled);
  const gutter = !timelineCard && translateEnabled ? NOTICE_TRANSLATE_GUTTER : 0;
  // A card's translate button floats over the row's end only while it is
  // revealed by hover; on touch it stays up, so the row keeps room for it
  // rather than covering the time (as `DisclosureHeader` does for its actions).
  const keepRoom = timelineCard && translateEnabled && capabilities.touch;
  const { visible: showTranslateSlot, focusProps } = useTimelineActionVisibility(hovered || capabilities.touch || loading);
  const height = compact ? tokens.typography.block.rowHeight.compact : tokens.typography.block.rowHeight.desktop;
  const block = tokens.typography.block;
  const slotTop = Math.round((height - NOTICE_TRANSLATE_GUTTER) / 2);

  // Web: bind selection translation scope to the notice container so selected
  // text inside it offers Translate in both the selection bar and context menu.
  const scope = useContext(SelectionTranslationContext);
  const web = Platform.OS === "web";
  const scopeData = web ? selectionScopeDataSet(scope) : null;
  const bindRoot = useCallback(
    (node: View | null) => {
      rootRef.current = node;
      if (!web || !scope) return;
      if (node) bindSelectionScopeElement(node, scope);
      return () => {
        if (node) bindSelectionScopeElement(node, null);
      };
    },
    [scope, web],
  );

  // Web: right-click menu aligned with reply blocks (Copy, Quote, Translate).
  const [menu, closeMenu] = useBlockContextMenu(rootRef, (point) => {
    const selection = selectionMenuTarget(point);
    return selection || shown.trim() ? { selection } : null;
  });
  const menuTarget = menu ? (menu.data.selection ? "selection" : "block") : null;

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          position: "relative",
        },
        contentBox: { position: "relative" },
        row: {
          minHeight: height,
          flexDirection: "row",
          alignItems: "center",
          gap: DISCLOSURE_HEADER.gap,
          paddingLeft: DISCLOSURE_HEADER.paddingX,
          paddingRight: keepRoom ? NOTICE_TRANSLATE_GUTTER : DISCLOSURE_HEADER.paddingX,
          marginHorizontal: timelineCard ? 0 : -DISCLOSURE_HEADER.bleed,
          marginRight: timelineCard ? gutter : gutter - DISCLOSURE_HEADER.bleed,
          borderRadius: radiusV2.block,
          ...selectableSurface,
        },
        // The rule replaces two points of the outdent's padding.
        ruled: {
          borderLeftWidth: 2,
          paddingLeft: DISCLOSURE_HEADER.paddingX - 2,
          borderTopLeftRadius: timelineCard ? radiusV2.block : 0,
          borderBottomLeftRadius: timelineCard ? radiusV2.block : 0,
        },
        slot: {
          width: DISCLOSURE_HEADER.iconSlot,
          paddingRight: DISCLOSURE_HEADER.iconSlotPad,
          marginRight: DISCLOSURE_HEADER.slotTrim,
          alignItems: "center",
          justifyContent: "center",
        },
        firstRow: {
          alignSelf: "flex-start",
          height,
        },
        trailing: {
          flexDirection: "row",
          alignItems: "center",
          gap: DISCLOSURE_HEADER.gap,
          flexShrink: 0,
        },
        message: {
          flex: 1,
          minWidth: 0,
          fontFamily: tokens.fontUi,
          fontSize: block.label.size,
          lineHeight: block.label.lineHeight,
          color: tokens.foreground,
          paddingVertical: wrapMessage ? (height - block.label.lineHeight) / 2 : open ? space.xs : 0,
        },
        jobLabel: {
          fontFamily: tokens.fontUi,
          fontSize: block.label.size,
          lineHeight: block.label.lineHeight,
          fontWeight: "600",
          color: tokens.foreground,
          flexShrink: 0,
        },
        jobId: {
          fontFamily: tokens.fontMono,
          fontSize: block.meta.size,
          color: tokens.foregroundMuted,
          backgroundColor: tokens.v2.surface1,
          borderRadius: radiusV2.block,
          paddingHorizontal: space.xs,
          paddingVertical: 2,
          overflow: "hidden",
          flexShrink: 0,
        },
        jobStatus: {
          flex: 1,
          minWidth: 0,
          fontFamily: tokens.fontUi,
          fontSize: block.meta.size,
          lineHeight: block.meta.lineHeight,
          color: tokens.foregroundMuted,
        },
        time: {
          fontFamily: tokens.fontMono,
          fontSize: block.meta.size,
          lineHeight: block.meta.lineHeight,
          fontVariant: ["tabular-nums"],
          color: tokens.foregroundMuted,
          ...unselectable,
        },
        noticeWrap: {
          paddingRight: gutter,
          marginLeft: DISCLOSURE_HEADER.textColumn - 6,
        },
        dataBlock: {
          marginLeft: timelineCard ? 0 : DISCLOSURE_HEADER.textColumn,
          marginRight: gutter,
          marginBottom: space.xs,
          paddingVertical: space.sm,
          paddingHorizontal: space.md,
          borderRadius: radiusV2.block,
          backgroundColor: timelineCard ? undefined : tokens.v2.surfaceCode,
        },
        dataText: {
          fontFamily: tokens.fontMono,
          fontSize: tokens.typography.mono.size,
          lineHeight: tokens.typography.mono.lineHeight,
          color: tokens.foregroundMuted,
        },
        proseTranslation: {
          fontFamily: tokens.fontUi,
          fontSize: block.label.size,
          lineHeight: block.label.lineHeight,
          color: tokens.foreground,
        },
      }),
    [tokens, height, open, wrapMessage, gutter, timelineCard, keepRoom],
  );

  const rootDataProps = scopeData ? surfaceProps(selectionSurface, { dataSet: scopeData } as never) : selectionSurface;

  const rowHighlighted = (rowHover.hovered || (timelineCard && hovered)) && menuTarget !== "block";
  const content = (
    <>
      {menuTarget === "block" ? (
        <View
          pointerEvents="none"
          testID="notice-block-menu-highlight"
          style={{
            position: "absolute",
            left: timelineCard ? 0 : -DISCLOSURE_HEADER.bleed,
            right: timelineCard ? gutter : gutter - DISCLOSURE_HEADER.bleed,
            top: -BLOCK_MENU_HIGHLIGHT_OUTSET,
            bottom: -BLOCK_MENU_HIGHLIGHT_OUTSET,
            borderRadius: radiusV2.block,
            backgroundColor: tokens.blockSelection,
          }}
        />
      ) : null}
      <Pressable
        ref={button.ref}
        accessibilityRole={button.accessibilityRole}
        accessibilityLabel={`${levelLabel}: ${translated ?? localized}`}
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        onPress={() => setOpen((value) => !value)}
        {...(web ? {} : rowHover.hoverProps)}
        style={({ pressed }) => [
          styles.row,
          look.rule ? [styles.ruled, { borderLeftColor: look.rule }] : null,
          rowHighlighted && { backgroundColor: tokens.row.hover },
          pressed && { backgroundColor: tokens.v2.surface2 },
        ]}
      >
        <View style={[styles.slot, wrapMessage && styles.firstRow]}>
          <Icon name={look.icon} size={DISCLOSURE_HEADER.icon} color={look.mark} />
        </View>
        {showJobSummary ? (
          <>
            <Text numberOfLines={1} style={[styles.jobLabel, pending && { opacity: 0.55 }]}>{jobLabel}</Text>
            <Text numberOfLines={1} style={[styles.jobId, pending && { opacity: 0.55 }]}>{job.id}</Text>
            <Text numberOfLines={1} style={[styles.jobStatus, pending && { opacity: 0.55 }]}>{jobStatus}</Text>
          </>
        ) : (
          <Text
            selectable={open} {...selectionColorProps()}
            numberOfLines={wrapMessage ? undefined : 1}
            style={[styles.message, { fontWeight: look.weight }, pending && { opacity: 0.55 }]}
          >
            {translated ?? localized}
          </Text>
        )}
        {at || command ? (
          <View style={[styles.trailing, wrapMessage && styles.firstRow]}>
            {at ? <Text style={styles.time}>{formatStamp(at)}</Text> : null}
            {command ? <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={tokens.foregroundMuted} /> : null}
          </View>
        ) : null}
      </Pressable>
      {asData && open ? (
        <FadeIn style={styles.dataBlock}>
          {translated && !command ? (
            <Text selectable {...selectionColorProps()} style={styles.proseTranslation}>
              {shown}
            </Text>
          ) : (
            <Text selectable {...selectionColorProps()} {...selectionCodeText} style={[styles.dataText, loading && { opacity: 0.55 }]}>
              {command ?? renderTerminalOutput(localized, tokens)}
            </Text>
          )}
        </FadeIn>
      ) : null}
      {menu ? (
        <ReplyBlockMenu
          point={menu.point}
          selection={menu.data.selection}
          plainText={shown}
          markdown={shown}
          codexDirectives={false}
          translation={translateEnabled && inline ? inline : null}
          element={rootRef.current as unknown as Element | null}
          tokens={tokens}
          onClose={closeMenu}
        />
      ) : null}
      {translateEnabled && inline ? (
        <View
          testID="notice-translation-slot" {...focusProps}
          pointerEvents={showTranslateSlot ? "auto" : "none"}
          style={{ position: "absolute", right: 0, top: timelineCard ? 0 : slotTop, height: timelineCard ? height : undefined, justifyContent: "center", opacity: showTranslateSlot ? 1 : 0 }}
        >
          {timelineCard && showTranslateSlot && !keepRoom ? <RowActionFade tokens={tokens} card highlighted={rowHighlighted} /> : null}
          <InlineTranslateButtonWithTokens state={inline} tokens={tokens} testID="notice-translate" timeline alignRight />
        </View>
      ) : null}
    </>
  );

  if (!inline) {
    return (
      <View
        ref={bindRoot}
        {...(rootDataProps as object)}
        onPointerEnter={hoverProps.onHoverIn}
        onPointerLeave={hoverProps.onHoverOut}
        style={[styles.contentBox, timelineCard && timelineCardSurface(tokens)]}
      >
        {content}
      </View>
    );
  }

  return (
    <View
      ref={bindRoot}
      {...(rootDataProps as object)}
      onPointerEnter={hoverProps.onHoverIn}
      onPointerLeave={hoverProps.onHoverOut}
      style={styles.container}
    >
      {timelineCard ? <View pointerEvents="none" style={[timelineCardSurface(tokens),
        { position: "absolute", top: 0, bottom: 0, left: 0, right: gutter }]} /> : null}
      <View style={styles.noticeWrap}>
        <InlineTranslationNoticeWithTokens state={inline} tokens={tokens} />
      </View>
      <View style={styles.contentBox}>{content}</View>
    </View>
  );
}
