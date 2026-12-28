import { pluginRoot } from "./focus-ring";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { ProviderLogo } from "./provider-logo";
import type { FooterDetailsProps } from "./footer-details";
import { useEnhancerPreferences } from "../preferences";
import { toolbarLabel } from "../i18n/toolbar-strings";
import { resolveLanguage } from "../i18n/settings-strings";
import { remoteText } from "../i18n/overlay";
import { BCP47_LOCALE } from "../../shared/i18n";
import { useCopy } from "../ui/use-copy";
import { formatFullStamp, formatDuration } from "../ui/time";
import { unselectable } from "./selection";
import { SHEET_SURFACE_PADDING } from "../ui/tokens/sheet";

interface SheetRow {
  label: string;
  icon: string;
  provider?: string | null;
  value: string;
  /** Muted text after the value: the cache hit rate. */
  extra?: string;
  copyText?: string;
  /** Present when a tap on the row copies its value. */
  copyLabel?: string;
}

/** Wide enough for CJK labels (zh/ja/ko) or "Thinking level". */
function labelWidthFor(lang: ReturnType<typeof resolveLanguage>): number {
  if (lang === "zh") return 72;
  if (lang === "ja" || lang === "ko") return 96;
  return 112;
}

/**
 * The turn details as a phone sheet's body (the host draws the sheet, its
 * title and Close): grouped cards of 48pt rows, Model, Time and Tokens, as a
 * phone's settings list. A tap anywhere on a row copies its value.
 */
export function TurnDetailsSheet({ agentName, modelId, modelName, thinkingLabel, startedAt, completedAt, durationMs, usage, tokens }: FooterDetailsProps) {
  const { language } = useEnhancerPreferences();
  const lang = resolveLanguage(language);
  const count = (value: number) => value.toLocaleString(BCP47_LOCALE[lang] ?? "en-US");
  const valid = (value: number | null | undefined): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= 0;
  const model: SheetRow[] = [];
  if (modelName) model.push({ label: "Model name", icon: "Copy", provider: agentName, value: modelName, copyText: modelId ?? undefined, copyLabel: "Copy model name" });
  if (thinkingLabel) model.push({ label: "Thinking level", icon: "Brain", value: thinkingLabel, copyLabel: "Copy thinking level" });
  const time: SheetRow[] = [];
  if (startedAt != null) time.push({ label: "Start time", icon: "Clock", value: formatFullStamp(new Date(startedAt)), copyLabel: "Copy start time" });
  if (completedAt != null) time.push({ label: "End time", icon: "Clock", value: formatFullStamp(new Date(completedAt)), copyLabel: "Copy end time" });
  if (durationMs != null) time.push({ label: "Elapsed time", icon: "Hourglass", value: formatDuration(durationMs, lang) });
  const usageRows: SheetRow[] = [];
  const input = usage?.inputTokens;
  const cached = usage?.cachedInputTokens;
  if (valid(input)) usageRows.push({ label: "Input", icon: "LogIn", value: count(input), copyText: String(input), copyLabel: "Copy input tokens" });
  if (valid(cached)) {
    // Floored, so a near miss never reads as a full hit.
    const rate = valid(input) && input > 0 && cached <= input ? (Math.floor((cached / input) * 1000) / 10).toFixed(1) : null;
    usageRows.push({ label: "Cached", icon: "Database", value: count(cached), copyText: String(cached), copyLabel: "Copy cached tokens",
      extra: rate === null ? undefined : lang === "zh" ? `命中 ${rate}%` : remoteText(lang, "turnDetails.cacheHit", `${rate}% hit`, { rate }) });
  }
  if (valid(usage?.outputTokens)) usageRows.push({ label: "Output", icon: "LogOut", value: count(usage.outputTokens), copyText: String(usage.outputTokens), copyLabel: "Copy output tokens" });
  const groups = ([["Model", model], ["Time", time], ["Tokens", usageRows]] as const).filter(([, rows]) => rows.length > 0);
  const muted = { color: tokens.foregroundMuted, fontFamily: tokens.fontUi };
  const rowLabelWidth = labelWidthFor(lang);
  return (
    <View {...pluginRoot} testID="footer-details-table" style={styles.body}>
      {groups.map(([title, rows]) => (
        <View key={title} testID={`footer-group-${title}`} style={styles.group}>
          <Text style={[styles.groupTitle, unselectable, muted]}>{toolbarLabel(title, language)}</Text>
          <View style={[styles.card, { backgroundColor: tokens.v2.surface1 }]}>
            {rows.map((row, index) => (
              <SheetRowView key={row.label} row={row} first={index === 0} tokens={tokens} labelWidth={rowLabelWidth} />
            ))}
          </View>
        </View>
      ))}
      {groups.some(([, rows]) => rows.some((row) => row.copyLabel)) ? (
        <Text style={[styles.hint, unselectable, muted]}>{toolbarLabel("Tap a row to copy its value", language)}</Text>
      ) : null}
    </View>
  );
}

function SheetRowView({ row, first, tokens, labelWidth }: { row: SheetRow; first: boolean; tokens: FooterDetailsProps["tokens"]; labelWidth: number }) {
  const { language } = useEnhancerPreferences();
  const { copied, copy } = useCopy();
  const divider = first ? null : { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.v2.borderSubtle };
  const faint = tokens.foregroundSubtle ?? tokens.foregroundMuted;
  const content = <>
    <View testID="footer-value-icon" style={styles.icon}>
      {row.provider
        ? <ProviderLogo provider={row.provider} size={18} color={tokens.foregroundMuted} />
        : <Icon name={row.icon} size={18} color={tokens.foregroundMuted} />}
    </View>
    <Text numberOfLines={1} style={[styles.text, unselectable, { width: labelWidth, color: tokens.foregroundMuted, fontFamily: tokens.fontUi }]}>
      {toolbarLabel(row.label, language)}
    </Text>
    <Text numberOfLines={1} style={[styles.text, styles.value, unselectable, { color: tokens.foreground, fontFamily: tokens.fontUi }]}>
      {row.extra ? [row.value, <Text key="extra" style={{ color: tokens.foregroundMuted }}>{` · ${row.extra}`}</Text>] : row.value}
    </Text>
    <View style={styles.trail}>
      {row.copyLabel ? <Icon name={copied ? "Check" : "Copy"} size={16} color={copied ? tokens.success : faint} /> : null}
    </View>
  </>;
  const copyLabel = row.copyLabel;
  return (
    <View testID={`footer-detail-${row.label}`} style={divider}>
      {copyLabel ? (
        <Pressable accessibilityRole="button" accessibilityLabel={copied ? "Copied" : copyLabel}
          onPress={() => void copy(row.copyText || row.value, { label: copyLabel })}
          style={({ pressed }) => [styles.row, pressed && { backgroundColor: tokens.v2.surface2 }]}>
          {content}
        </Pressable>
      ) : <View style={styles.row}>{content}</View>}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 16 },
  group: { gap: 6 },
  // Titles, rows and the hint start on the sheet's content line; the cards reach past it (`SHEET_SURFACE_INSET`).
  groupTitle: { paddingHorizontal: SHEET_SURFACE_PADDING, fontSize: 13, lineHeight: 18, fontWeight: "500" },
  card: { borderRadius: 12, overflow: "hidden" },
  // 48: a comfortable thumb target for a row that copies.
  row: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: SHEET_SURFACE_PADDING },
  icon: { width: 20, height: 20, flexShrink: 0, alignItems: "center", justifyContent: "center" },
  text: { fontSize: 15, lineHeight: 20, flexShrink: 0 },
  value: { flex: 1, flexShrink: 1, minWidth: 0, textAlign: "right", fontVariant: ["tabular-nums"] },
  trail: { width: 20, height: 20, flexShrink: 0, alignItems: "center", justifyContent: "center" },
  hint: { paddingHorizontal: SHEET_SURFACE_PADDING, fontSize: 12, lineHeight: 16 },
});
