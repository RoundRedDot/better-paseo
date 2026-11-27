import React, { useMemo, useRef, useState } from "react";
import { Platform, Pressable, View, Text, StyleSheet } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { radiusV2, space } from "./theme-tokens";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { renderTerminalOutput } from "./syntax-highlight";
import { selectableSurface, unselectable } from "./selection";
import { selectionCodeText, selectionSurface } from "./selection-actions";
import { DISCLOSURE_HEADER } from "../ui/disclosure-header";
import { useContainerButton } from "../ui/container-button";
import { FadeIn } from "../ui/fade-in";
import { useHover } from "../ui/use-hover";
import { useInputCapabilities } from "../ui/use-input-capabilities";
import { ToolbarHoverColorContext } from "../ui/toolbar-button";
import { formatStamp } from "../ui/time";
import type { NoticeCalloutData } from "../../shared/contracts";
import { selectionColorProps } from "./text-selection";
import {
  InlineTranslation,
  InlineTranslateButtonWithTokens,
  InlineTranslationNoticeWithTokens,
  type InlineTranslationState,
} from "../translation/inline";
import { selectionViewLoading } from "../translation/selection";

interface NoticeCalloutProps {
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
export function NoticeCallout(props: NoticeCalloutProps): React.ReactElement {
  const message = props.data.message.trim();
  if (!props.translationAgentId || !message) return <NoticeCalloutContent {...props} message={message} />;
  return (
    <InlineTranslation agentId={props.translationAgentId} kind="tool_output" text={message} streaming={false}>
      {(inline) => <NoticeCalloutContent {...props} message={message} inline={inline} />}
    </InlineTranslation>
  );
}

function NoticeCalloutContent({
  data,
  tokens,
  at,
  compact = false,
  message,
  inline,
}: NoticeCalloutProps & { message: string; inline?: InlineTranslationState }): React.ReactElement {
  const look = levelLook(data, tokens);
  const translated = inline?.active && inline.view?.status === "done" ? inline.view.result.translation.trim() : null;
  const loading = Boolean(inline?.active && selectionViewLoading(inline.view));
  const shown = translated ?? message;
  const job = /^Background job ([^\s()]+) \(([\s\S]+)$/.exec(message);
  const asData = Boolean(job) || message.includes("\n") || message.length > INLINE_LIMIT || TECHNICAL.test(message);
  const [open, setOpen] = useState(false);
  const rowRef = useRef<View | null>(null);
  const button = useContainerButton(true, rowRef);
  const capabilities = useInputCapabilities(compact);
  const { hovered, hoverProps } = useHover(rowRef);
  const pointerProps = Platform.OS === "web" ? {} : hoverProps;
  const showTranslate = Boolean(inline) && (!capabilities.hover || hovered || Boolean(inline?.active));
  const height = compact ? tokens.typography.block.rowHeight.compact : tokens.typography.block.rowHeight.desktop;
  const block = tokens.typography.block;

  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: {
          minHeight: height,
          flexDirection: "row",
          alignItems: "center",
          gap: DISCLOSURE_HEADER.gap,
          paddingHorizontal: DISCLOSURE_HEADER.paddingX,
          marginHorizontal: -DISCLOSURE_HEADER.bleed,
          borderRadius: radiusV2.block,
          ...selectableSurface,
        },
        // The rule replaces two points of the outdent's padding.
        ruled: {
          borderLeftWidth: 2,
          paddingLeft: DISCLOSURE_HEADER.paddingX - 2,
          borderTopLeftRadius: 0,
          borderBottomLeftRadius: 0,
        },
        slot: {
          width: DISCLOSURE_HEADER.iconSlot,
          paddingRight: DISCLOSURE_HEADER.iconSlotPad,
          marginRight: DISCLOSURE_HEADER.slotTrim,
          alignItems: "center",
          justifyContent: "center",
        },
        message: {
          flex: 1,
          minWidth: 0,
          fontFamily: tokens.fontUi,
          fontSize: block.label.size,
          lineHeight: block.label.lineHeight,
          color: tokens.foreground,
          paddingVertical: open ? space.xs : 0,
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
        jobCommand: {
          flex: 1,
          minWidth: 0,
          fontFamily: tokens.fontMono,
          fontSize: block.meta.size,
          color: tokens.foregroundMuted,
        },
        actions: {
          flexDirection: "row",
          alignItems: "center",
          flexShrink: 0,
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
          marginLeft: DISCLOSURE_HEADER.textColumn - 6,
        },
        dataBlock: {
          marginLeft: DISCLOSURE_HEADER.textColumn,
          marginBottom: space.xs,
          paddingVertical: space.sm,
          paddingHorizontal: space.md,
          borderRadius: radiusV2.block,
          backgroundColor: tokens.v2.surfaceCode,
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
    [tokens, height, open],
  );

  return (
    <>
      <Pressable
        ref={button.ref}
        {...selectionSurface}
        accessibilityRole={button.accessibilityRole}
        accessibilityLabel={`${look.label}: ${shown}`}
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        onPress={() => setOpen((value) => !value)}
        {...(pointerProps as object)}
        style={({ pressed }) => [
          styles.row,
          look.rule ? [styles.ruled, { borderLeftColor: look.rule }] : null,
          hovered && { backgroundColor: tokens.row.hover },
          pressed && { backgroundColor: tokens.v2.surface2 },
        ]}
      >
        <View style={styles.slot}>
          <Icon name={look.icon} size={DISCLOSURE_HEADER.icon} color={look.mark} />
        </View>
        {job && !translated ? (
          <>
            <Text numberOfLines={1} style={[styles.jobLabel, loading && { opacity: 0.55 }]}>Background job</Text>
            <Text numberOfLines={1} style={[styles.jobId, loading && { opacity: 0.55 }]}>{job[1]}</Text>
            <Text numberOfLines={1} style={[styles.jobCommand, loading && { opacity: 0.55 }]}>{compact ? "" : job[2]}</Text>
          </>
        ) : (
          <Text
            selectable={open} {...selectionColorProps()}
            numberOfLines={open && !asData ? undefined : 1}
            style={[styles.message, { fontWeight: look.weight }, loading && { opacity: 0.55 }]}
          >
            {shown}
          </Text>
        )}
        {showTranslate && inline ? (
          <View style={styles.actions}>
            <ToolbarHoverColorContext.Provider value={tokens.surface2}>
              <InlineTranslateButtonWithTokens state={inline} tokens={tokens} testID="notice-translate" timeline size={capabilities.hover ? 24 : 28} />
            </ToolbarHoverColorContext.Provider>
          </View>
        ) : null}
        {at ? <Text style={styles.time}>{formatStamp(at)}</Text> : null}
        {job ? <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={tokens.foregroundMuted} /> : null}
      </Pressable>
      {inline ? (
        <View style={styles.noticeWrap}>
          <InlineTranslationNoticeWithTokens state={inline} tokens={tokens} />
        </View>
      ) : null}
      {asData && open ? (
        <FadeIn style={styles.dataBlock}>
          {translated ? (
            <Text selectable {...selectionColorProps()} style={styles.proseTranslation}>
              {shown}
            </Text>
          ) : (
            <Text selectable {...selectionColorProps()} {...selectionCodeText} style={[styles.dataText, loading && { opacity: 0.55 }]}>
              {renderTerminalOutput(message, tokens)}
            </Text>
          )}
        </FadeIn>
      ) : null}
    </>
  );
}
