import { useHomeDirectory } from "./state/home-directory";
import { UPDATE_INDICATOR_COLOR } from "./ui/update-indicator";
import { useRpc } from "./debug/use-rpc";
import { hasUpdate, updateCheckRpc, versionAccessWatch } from "../shared/update-check";
import { hasAgentUpdate, type AgentUpdate } from "../shared/agent-updates";
import { TimelineTranslationSettings } from "./translation/settings";
import { clearTranslationSettingsTarget, translationSettingsTarget } from "./translation/navigation";
import { useAgentUpdates } from "./agent-updates";
import { recordPluginUpdate } from "./tasks/board/update-indicator";
import { subscribeBoardAccess } from "./tasks/board/access";
import { openTerminalRpc, updateCommand } from "../shared/open-terminal";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type ViewStyle } from "react-native";
import { copyText, Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { DETAILS_ZOOM_DEFAULT, DETAILS_ZOOM_MIN, DETAILS_ZOOM_MAX, DETAILS_ZOOM_STEP, PASS_THROUGH_TOOLS_MAX_LENGTH, clampDetailsZoom } from "../shared/preferences-settings";
import { useSubscription, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { codeSurface, itemRootFont } from "./components/host-font-escape";
import { radiusV2, space, buildThemeTokens, inlineCodeColor, type ExtendedThemeTokens } from "./components/theme-tokens";
import { ensureEmbeddedFonts } from "./components/embed-fonts";
import { pluginRoot } from "./components/focus-ring";
import { MarkdownView } from "./components/markdown/markdown-view";
import { useHostAppearance } from "./ui/tokens/host-appearance-shim";
import { getActiveLocales, useHostLanguageVersion } from "./i18n/host-language";
import { HostLocaleSdkBridge } from "./i18n/sdk-bridge";
import { clearLanguageSwitchError, getRemoteLocaleMessage, requestLanguageSwitch, useI18nSnapshot } from "./i18n/loader";
import { BCP47_LOCALE, LOCALE_NATIVE_NAMES, formatLanguageOptionLabel, type SupportedLocale } from "../shared/i18n";
import { surfaceProps } from "./components/view-props";
import {
  ACCENT_PRESETS,
  CODE_FONT_SIZE_MAX,
  CODE_FONT_SIZE_MIN,
  BLOCK_FONT_SIZE_MAX,
  BLOCK_FONT_SIZE_MIN,
  HOVER_DELAY_MAX,
  HOVER_DELAY_MIN,
  clampHoverDelay,
  resetEnhancerPreferences,
  updateEnhancerPreferences,
  useEnhancerPreferences,
  type AccentPreset,
  type EnhancerPreferences,
  type InlineCodeColorPreference,
  type MonoFontPreference,
  type PathDisplayPreference,
  type RowLabelStylePreference,
  type TimelineLevel,
  type UiFontPreference,
} from "./preferences";
import {
  DEFAULT_WEB_MONO_STACK,
  NATIVE_MONO_CHOICES,
  TYPE,
  readHostTypography,
  needsHostAppearance,
} from "./ui/tokens/typography";
import { usePreferenceSettings } from "./state/preference-sync-slot";
import { useCopy } from "./ui/use-copy";
import { useWideHostColumn } from "./ui/wide-host-column";
import { SettingsPreview } from "./settings-preview";
import { selectionCodeText } from "./components/selection-actions";
import { CommandBand } from "./ui/command-band";
import { SelectableSpan, SelectableText } from "./ui/prose-text";
import { Group, PHONE_PREVIEW_WIDTH, PlainButton, ResetRow, RowNotice, Section, SectionNote, Segmented, SettingsTips, SettingRow, Toggle, controlStyles, settingsTextStyle, type PageLook } from "./settings-controls";
import { FileOpenChoices } from "./settings-file-open";
import { installedEditorsRpc } from "../shared/file-rpc";
import { FILE_OPEN_APPS, type FileOpenApp } from "../shared/file-open-apps";
import { setSettingsTab, useSettingsTab, type SettingsTab } from "./settings-tab";
import { TasksSettingsPanel } from "./tasks/settings/tasks-panel";
import type { SyncStatus } from "./state/preference-sync";
import { resolveLanguage, type SettingsLanguagePreference } from "./i18n/settings-strings";
import { SETTINGS_STRINGS, type SettingsStrings } from "./i18n/settings-page-strings";
import { describeMonoSource } from "./settings-mono-source";
import { ProviderLogo, providerBrand } from "./components/provider-logo";
import { tildePath } from "./tasks/cards/format";
import { ReleaseDetailsButton } from "./release-details";
import { releaseNotesBody, releaseNotesMarkdown } from "./release-notes";
import { selectionColorProps } from "./components/text-selection";

/** What the settings page says about the daemon store, or null when all is well. */
function storageHint(sync: SyncStatus, t: SettingsStrings): string | null {
  if (sync.failed) return t.syncFailed;
  if (sync.status === "invalid") return t.syncInvalid(sync.error ?? "invalid");
  if (sync.status === "error") return t.syncError(sync.error ?? "error");
  if (sync.status === "loading") return t.syncLoading;
  return null;
}

/**
 * Both palettes run in the same hue order so the two rows line up column by
 * column: the default, then red, orange, amber, green, the blues, violet and
 * black. Each row also carries one colour the other lacks; `zinc` against
 * `green` is the single column whose hues differ.
 */
const ACCENT_OPTIONS: ReadonlyArray<{
  id: AccentPreset;
  label: "accentHost" | "accentJade" | "accentViolet" | "accentAmber" | "accentRose" | "accentZinc" | "accentMidnight" | "accentClaude" | "accentGhostty" | "accentPureBlack";
  color: string | undefined;
}> = [
  { id: "host", label: "accentHost", color: undefined },
  { id: "rose", label: "accentRose", color: ACCENT_PRESETS.rose },
  { id: "claude", label: "accentClaude", color: ACCENT_PRESETS.claude },
  { id: "amber", label: "accentAmber", color: ACCENT_PRESETS.amber },
  { id: "jade", label: "accentJade", color: ACCENT_PRESETS.jade },
  { id: "zinc", label: "accentZinc", color: ACCENT_PRESETS.zinc },
  { id: "midnight", label: "accentMidnight", color: ACCENT_PRESETS.midnight },
  { id: "ghostty", label: "accentGhostty", color: ACCENT_PRESETS.ghostty },
  { id: "violet", label: "accentViolet", color: ACCENT_PRESETS.violet },
  { id: "pureBlack", label: "accentPureBlack", color: ACCENT_PRESETS.pureBlack },
];

const INLINE_CODE_OPTIONS: ReadonlyArray<{
  id: InlineCodeColorPreference;
  label: "inlineCodeGrey" | "inlineCodeBlue" | "inlineCodeViolet" | "inlineCodeGreen" | "inlineCodeCoral" | "accentJade" | "accentAmber" | "accentMidnight" | "accentClaude" | "accentPureBlack";
}> = [
  { id: "grey", label: "inlineCodeGrey" },
  { id: "coral", label: "inlineCodeCoral" },
  { id: "claude", label: "accentClaude" },
  { id: "amber", label: "accentAmber" },
  { id: "jade", label: "accentJade" },
  { id: "green", label: "inlineCodeGreen" },
  { id: "midnight", label: "accentMidnight" },
  { id: "blue", label: "inlineCodeBlue" },
  { id: "violet", label: "inlineCodeViolet" },
  { id: "pureBlack", label: "accentPureBlack" },
];

type PreviewDevice = "desktop" | "mobile";

/** A fixed viewport (100 x 80 units) shows how extra work steps push the reply down. */
function TimelineLevelIllustration({ level, tokens }: { level: TimelineLevel; tokens: ExtendedThemeTokens }) {
  const at = (y: number) => `${y / 80 * 100}%` as const;
  const stepWidths = level === "detailed" ? [50, 36, 56, 42] : [];
  // Standard folds a turn's work into a "worked for" line and an edited-files card.
  const workEnd = level === "standard" ? 56 : 25 + stepWidths.length * 9;
  const replyWidths = level === "simple" ? [80, 72, 80, 76, 46] : level === "standard" ? [80, 48] : [80];
  const bar = (key: string, left: number, top: number, width: number, color: string, height = 4.25) =>
    <View key={key} style={{ position: "absolute", left: `${left}%`, top: at(top), width: `${width}%`, height: `${height}%`, borderRadius: 4, backgroundColor: color }} />;
  return (
    <View accessible={false} style={{ width: "100%", aspectRatio: 1.25, borderWidth: 1, borderRadius: 6, borderColor: tokens.v2.border, backgroundColor: tokens.v2.surface0, overflow: "hidden" }}>
      <View style={{ position: "absolute", left: "40%", top: "8.75%", width: "54%", height: "15%", borderRadius: 9, backgroundColor: tokens.userSurface }} />
      {level === "standard" ? <>
        {bar("worked-icon", 10, 23.6, 4.2, tokens.foregroundSubtle)}
        {bar("worked", 18, 23.6, 24, tokens.foregroundSubtle)}
        <View style={{ position: "absolute", left: "6%", top: at(30), width: "88%", height: at(24), borderWidth: 1, borderRadius: 5, borderColor: tokens.v2.border, backgroundColor: tokens.accentBg }} />
        {bar("files-icon", 10, 33.4, 4.2, tokens.accent)}
        {bar("files", 18, 33.4, 34, tokens.foregroundMuted)}
        {bar("files-add", 72, 33.4, 9, tokens.row.diffAdd)}
        {bar("files-del", 83, 33.4, 6, tokens.row.diffDel)}
        <View style={{ position: "absolute", left: "6%", top: at(39.5), width: "88%", height: 1, backgroundColor: tokens.v2.border }} />
        {[40, 28].map((width, index) => <React.Fragment key={index}>
          {bar(`file-${index}`, 18, 42.6 + index * 6, width, tokens.foregroundSubtle, 3.6)}
          {bar(`file-add-${index}`, 76, 42.6 + index * 6, 5, tokens.row.diffAdd, 3.6)}
          {bar(`file-del-${index}`, 83, 42.6 + index * 6, 6, tokens.row.diffDel, 3.6)}
        </React.Fragment>)}
      </> : null}
      {stepWidths.length > 0 ? <View style={{ position: "absolute", left: "6%", top: "31.25%", width: "88%", height: "45%", borderRadius: 5, backgroundColor: tokens.accentBg }} /> : null}
      {stepWidths.map((width, index) => <React.Fragment key={index}>
        <View style={{ position: "absolute", left: "11%", top: at(25 + index * 9 + 2.4), width: "4.2%", aspectRatio: 1, borderRadius: 20, backgroundColor: tokens.accent }} />
        {bar(`step-${index}`, 19, 25 + index * 9 + 2.8, width, tokens.foregroundSubtle)}
      </React.Fragment>)}
      {replyWidths.map((width, index) => bar(`reply-${index}`, 10, workEnd + 4 + index * 9 + 2.2, width, tokens.foreground, 5.75))}
    </View>
  );
}

/** Accent swatches: 22pt, each in a 44pt target. */
const SWATCH = 22;
const SWATCH_SLOP = (44 - SWATCH) / 2;
/** A swatch with a 2pt ring and a 2pt gap around it. */
const RINGED_SWATCH = SWATCH + 8;

/**
 * Save text when the field is left or submitted so typing does not redraw the timeline.
 */
function CommitOnLeaveInput({ value, label, placeholder, maxLength, onCommit, look }: {
  value: string;
  label: string;
  placeholder: string;
  maxLength?: number;
  onCommit: (next: string) => void;
  look: PageLook;
}) {
  const { tokens } = look;
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const next = draft.trim();
    setDraft(next);
    if (next !== value) onCommit(next);
  };
  return (
    <TextInput
      accessibilityLabel={label}
      value={draft}
      onChangeText={setDraft}
      onBlur={commit}
      onSubmitEditing={commit}
      placeholder={placeholder}
      maxLength={maxLength}
      placeholderTextColor={tokens.foregroundSubtle}
      autoCapitalize="none"
      autoCorrect={false}
      style={[
        styles.input, settingsTextStyle(tokens, -1),
        {
          color: tokens.foreground,
          borderColor: tokens.v2.border,
          backgroundColor: tokens.v2.surface0,
          fontFamily: tokens.fontMono,
        },
      ]}
    />
  );
}

/** Seconds as the field shows them: `1`, `0.5`, never `1.0` or `0.30000000000000004`. */
function formatSeconds(seconds: number): string {
  return String(Math.round(seconds * 10) / 10);
}

/**
 * The hover delay, typed in seconds. Like the custom family it is saved when
 * the field is left or submitted; a value outside 0-10 is pulled into range,
 * and anything that is not a number puts the saved value back.
 */
function SecondsInput({ value, look }: { value: number; look: PageLook }) {
  const { tokens, t } = look;
  const [draft, setDraft] = useState(formatSeconds(value));
  useEffect(() => setDraft(formatSeconds(value)), [value]);
  const commit = () => {
    const parsed = Number(draft.trim().replace(",", "."));
    if (draft.trim() === "" || !Number.isFinite(parsed)) return setDraft(formatSeconds(value));
    const next = clampHoverDelay(parsed);
    setDraft(formatSeconds(next));
    if (next !== value) updateEnhancerPreferences({ hoverDelaySeconds: next });
  };
  return (
    <View style={styles.secondsField}>
      <TextInput
        accessibilityLabel={t.hoverDelayTitle}
        value={draft}
        onChangeText={setDraft}
        onBlur={commit}
        onSubmitEditing={commit}
        keyboardType="decimal-pad"
        inputMode="decimal"
        selectTextOnFocus
        style={[
          styles.input, settingsTextStyle(tokens, -1),
          styles.secondsInput,
          {
            color: tokens.foreground,
            borderColor: tokens.v2.border,
            backgroundColor: tokens.v2.surface0,
            fontFamily: tokens.fontMono,
          },
        ]}
      />
      <Text style={[styles.plainLabel, settingsTextStyle(tokens, -1), { color: tokens.foregroundMuted, fontFamily: tokens.fontUi }]}>
        {t.hoverDelayUnit}
      </Text>
    </View>
  );
}

/**
 * Code, two diff lines and mixed CJK/Latin text in the face and size the
 * settings resolve to, so a change is judged before reading a reply. Drawn
 * with plain text in the token colours: no highlight request is needed.
 */
function MonoPreview({ look }: { look: PageLook }) {
  const { tokens } = look;
  const mono = tokens.typography.mono;
  const line = { fontSize: mono.size, lineHeight: mono.lineHeight };
  const syntax = tokens.syntax;
  return (
    <View
      {...codeSurface}
      accessibilityLabel={look.t.fontPreview}
      style={[styles.preview, { backgroundColor: look.compact ? tokens.v2.surface0 : tokens.v2.surfaceCode }]}
    >
      <Text style={[line, { fontFamily: tokens.fontMono, color: tokens.foreground }]}>
        <Text style={{ color: syntax.keyword }}>const</Text>
        {" ok = (a, b) => a !== b; "}
        <Text style={{ color: syntax.comment }}>{"// 0O 1lI"}</Text>
      </Text>
      <Text
        style={[line, { fontFamily: tokens.fontMono, color: tokens.foreground, backgroundColor: syntax.diffRemoveBg }]}
      >
        <Text style={{ color: syntax.diffRemoveMarker }}>- </Text>
        {"return value ?? fallback;"}
      </Text>
      <Text
        style={[line, { fontFamily: tokens.fontMono, color: tokens.foreground, backgroundColor: syntax.diffAddBg }]}
      >
        <Text style={{ color: syntax.diffAddMarker }}>+ </Text>
        {"return value ?? defaults.fallback;"}
      </Text>
      <Text style={[line, { fontFamily: tokens.fontMono, color: tokens.foregroundMuted }]}>
        {"中文与 English 混排 · src/界面/设置.tsx:42"}
      </Text>
      <Text style={[styles.previewMeta, settingsTextStyle(tokens, -2), { color: tokens.foregroundMuted, fontFamily: tokens.fontMono }]}>
        {`${mono.size} / ${mono.lineHeight}`}
      </Text>
    </View>
  );
}

/** Follow Paseo, or a size from 10 to 22 with a stepper, over a live preview. */
function CodeSizeControl({ value, look }: { value: number | null; look: PageLook }) {
  const { tokens, t } = look;
  const effective = tokens.typography.mono.size;
  const set = (next: number) =>
    updateEnhancerPreferences({
      codeFontSize: Math.min(CODE_FONT_SIZE_MAX, Math.max(CODE_FONT_SIZE_MIN, next)),
    });
  return (
    <View style={styles.controlLine}>
      <Segmented<"host" | "custom">
        label={t.codeSizeSource}
        value={value === null ? "host" : "custom"}
        options={[
          { value: "host", label: t.followPaseo },
          { value: "custom", label: t.custom },
        ]}
        onChange={(choice) =>
          updateEnhancerPreferences({ codeFontSize: choice === "host" ? null : effective })
        }
        look={{ ...look, compact: false }}
      />
      <View style={styles.stepper}>
        <PlainButton
          label="−"
          accessibilityLabel={t.codeSizeSmaller}
          disabled={effective <= CODE_FONT_SIZE_MIN}
          onPress={() => set(effective - 1)}
          look={look}
          square
        />
        <Text
          accessibilityLabel={t.codeSizeValue(effective)}
          style={[
            styles.stepperValue, settingsTextStyle(tokens, -1),
            { color: value === null ? tokens.foregroundMuted : tokens.foreground, fontFamily: tokens.fontMono },
          ]}
        >
          {`${effective}px`}
        </Text>
        <PlainButton
          label="+"
          accessibilityLabel={t.codeSizeLarger}
          disabled={effective >= CODE_FONT_SIZE_MAX}
          onPress={() => set(effective + 1)}
          look={look}
          square
        />
      </View>
    </View>
  );
}

/** 9–20px for tool rows, thoughts, checklists and notices. */
function BlockSizeControl({ value, look }: { value: number; look: PageLook }) {
  const { tokens, t } = look;
  const set = (next: number) =>
    updateEnhancerPreferences({
      blockFontSize: Math.min(BLOCK_FONT_SIZE_MAX, Math.max(BLOCK_FONT_SIZE_MIN, next)),
    });
  return (
    <View style={styles.stepper}>
      <PlainButton
        label="−"
        accessibilityLabel={t.blockSizeSmaller}
        disabled={value <= BLOCK_FONT_SIZE_MIN}
        onPress={() => set(value - 1)}
        look={look}
        square
      />
      <Text
        accessibilityLabel={t.blockSizeValue(value)}
        style={[styles.stepperValue, settingsTextStyle(tokens, -1), { color: tokens.foreground, fontFamily: tokens.fontMono }]}
      >
        {`${value}px`}
      </Text>
      <PlainButton
        label="+"
        accessibilityLabel={t.blockSizeLarger}
        disabled={value >= BLOCK_FONT_SIZE_MAX}
        onPress={() => set(value + 1)}
        look={look}
        square
      />
    </View>
  );
}

function DetailsSizeControl({ value, look }: { value: number; look: PageLook }) {
  const { tokens, t } = look;
  const set = (next: number) => updateEnhancerPreferences({ detailsZoomPercent: clampDetailsZoom(next) });
  return (
    <View style={styles.controlLine}>
      <View style={styles.stepper}>
        <PlainButton label="−" accessibilityLabel={t.detailsSizeSmaller}
          disabled={value <= DETAILS_ZOOM_MIN} onPress={() => set(value - DETAILS_ZOOM_STEP)} look={look} square />
        <Text accessibilityLabel={t.detailsSizeValue(value)}
          style={[styles.stepperValue, settingsTextStyle(tokens, -1), { color: tokens.foreground, fontFamily: tokens.fontMono }]}>
          {`${value}%`}
        </Text>
        <PlainButton label="+" accessibilityLabel={t.detailsSizeLarger}
          disabled={value >= DETAILS_ZOOM_MAX} onPress={() => set(value + DETAILS_ZOOM_STEP)} look={look} square />
      </View>
      <PlainButton label={t.detailsSizeReset} onPress={() => set(DETAILS_ZOOM_DEFAULT)} look={look} />
    </View>
  );
}

/** "Host" and the presets: round swatches, the selected one ringed. */
function AccentControl({ value, hostAccent, look }: { value: AccentPreset; hostAccent: string; look: PageLook }) {
  const { tokens, t } = look;
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={t.accentTitle} style={styles.swatches}>
      {ACCENT_OPTIONS.map((option) => {
        const selected = value === option.id;
        const color = option.color ?? hostAccent;
        return (
          <Pressable
            key={option.id}
            accessibilityRole="radio"
            accessibilityLabel={t.accentOption(t[option.label])}
            accessibilityState={{ selected, checked: selected }}
            aria-checked={selected}
            hitSlop={SWATCH_SLOP}
            onPress={() => updateEnhancerPreferences({ accent: option.id })}
            style={option.id === "host" ? [
              styles.hostChip,
              {
                borderColor: selected ? tokens.foreground : tokens.v2.border,
                backgroundColor: selected ? tokens.v2.surface0 : "transparent",
              },
            ] : [
              styles.swatch,
              { backgroundColor: color, borderColor: selected ? tokens.foreground : "transparent" },
            ]}
          >
            {option.id === "host" ? (
              <Text style={[styles.hostChipLabel, settingsTextStyle(tokens, -1), { color: selected ? tokens.foreground : tokens.foregroundMuted, fontFamily: tokens.fontUi }]}>
                {t.accentHost}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Round swatches in the shade this theme would draw, the selected one ringed
 * with a gap: the grey is a step off the foreground, so a ring drawn on the
 * swatch itself would vanish into it.
 */
function InlineCodeColorControl({ value, look }: { value: InlineCodeColorPreference; look: PageLook }) {
  const { tokens, t } = look;
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={t.inlineCodeTitle} style={styles.ringedSwatches}>
      {INLINE_CODE_OPTIONS.map((option) => {
        const selected = value === option.id;
        const color = inlineCodeColor(option.id, tokens.foreground, tokens.surface0, tokens.isDark);
        return (
          <Pressable
            key={option.id}
            accessibilityRole="radio"
            accessibilityLabel={t.inlineCodeOption(t[option.label])}
            accessibilityState={{ selected, checked: selected }}
            aria-checked={selected}
            hitSlop={SWATCH_SLOP - (RINGED_SWATCH - SWATCH) / 2}
            onPress={() => updateEnhancerPreferences({ inlineCodeColor: option.id })}
            style={[styles.ringedSwatch, { borderColor: selected ? tokens.foreground : "transparent" }]}
          >
            <View style={[styles.swatchFill, { backgroundColor: color }]} />
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * The sample turn in a frame: a header with the title and how to try it, the
 * rows on the chat's own surface below. Beside the options it stays in view
 * while the page scrolls (web `position: sticky`), and scrolls inside itself
 * when taller than the window; above the options it can be folded away. The
 * phone is drawn whole instead, scrolling with the page: a narrow column that
 * scrolls on its own hides most of the turn behind a scroll bar.
 */
function PreviewPanel({
  look,
  preferences,
  pointer,
  side,
  mobileTokens,
  device,
  onDevice,
}: {
  look: PageLook;
  preferences: EnhancerPreferences;
  /** Whether rows preview on hover (web) rather than on a long press. */
  pointer: boolean;
  /** Drawn in the side column rather than above the options. */
  side: boolean;
  /**
   * Tokens for a phone's rows, which add a Desktop / Mobile switch; null on
   * iOS and Android, where the preview already draws as a phone does.
   */
  mobileTokens: ExtendedThemeTokens | null;
  /** Which tab is showing; the page holds it, since the phone also unpins the side column. */
  device: PreviewDevice;
  onDevice(device: PreviewDevice): void;
}) {
  const { tokens, compact, t } = look;
  const [open, setOpen] = useState(true);
  const { height } = useWindowDimensions();
  const mobile = mobileTokens !== null && device === "mobile";
  const rows = mobile ? (
    <View style={[styles.phoneFrame, { borderColor: tokens.v2.border }]}>
      <SettingsPreview tokens={mobileTokens} preferences={preferences} compact t={t} />
    </View>
  ) : (
    <SettingsPreview tokens={tokens} preferences={preferences} compact={compact} t={t} />
  );
  return (
    <View style={[styles.previewCard, { borderColor: tokens.v2.border }]}>
      <View
        style={[
          styles.previewHeader,
          { backgroundColor: tokens.v2.surface1 },
          open ? { borderBottomWidth: 1, borderBottomColor: tokens.v2.border } : null,
        ]}
      >
        <View style={styles.previewHeaderText}>
          <Text style={[styles.rowTitleDesktop, settingsTextStyle(tokens), { color: tokens.foreground, fontFamily: tokens.fontUi }]}>
            {t.previewTitle}
          </Text>
          {open ? (
            <Text style={[styles.rowNote, settingsTextStyle(tokens, -1), { color: tokens.foregroundMuted, fontFamily: tokens.fontUi }]}>
              {mobile ? t.previewHintMobile : pointer ? t.previewHintPointer : t.previewHintTouch}
            </Text>
          ) : null}
        </View>
        {open && mobileTokens ? (
          // Sized as on a desktop row even on a narrow page: it sits in a header, not a row of its own.
          <Segmented<PreviewDevice>
            label={t.previewDevice}
            value={device}
            options={[
              { value: "desktop", label: t.previewDesktop },
              { value: "mobile", label: t.previewMobile },
            ]}
            onChange={onDevice}
            look={{ ...look, compact: false }}
          />
        ) : null}
        {side ? null : (
          <PlainButton label={open ? t.previewHide : t.previewShow} onPress={() => setOpen(!open)} look={look} />
        )}
      </View>
      {open ? (
        side && !mobile ? (
          <ScrollView
            style={[styles.previewScroll, { maxHeight: Math.max(PREVIEW_MIN_HEIGHT, height - PREVIEW_WINDOW_MARGIN) }]}
            contentContainerStyle={styles.previewBody}
          >
            {rows}
          </ScrollView>
        ) : (
          <View style={styles.previewBody}>{rows}</View>
        )
      ) : null}
    </View>
  );
}

function ResetButton({ look }: { look: PageLook }) {
  const { t } = look;
  return (
    <Group look={look}>
      <ResetRow first look={look} title={t.resetDefaults} description={t.resetDescription}
        confirmDescription={t.resetConfirmDescription} onReset={resetEnhancerPreferences}
      />
    </Group>
  );
}

/** Editors installed on this host. Null until the scan returns; a failed scan lists every supported editor. */
function useInstalledFileOpenApps(): readonly FileOpenApp[] | null {
  const list = useRpc(installedEditorsRpc);
  const [apps, setApps] = useState<readonly FileOpenApp[] | null>(null);
  useEffect(() => {
    let live = true;
    void list({}).then((result) => {
      if (!live) return;
      if (!Array.isArray(result.apps)) {
        setApps([...FILE_OPEN_APPS]);
        return;
      }
      setApps(["system", ...result.apps]);
    }).catch(() => { if (live) setApps([...FILE_OPEN_APPS]); });
    return () => { live = false; };
  }, [list]);
  return apps;
}

function useVersionCheck(hostId: string) {
  const check = useRpc(updateCheckRpc);
  const [attempt, setAttempt] = useState(0);
  const { status } = useSubscription(versionAccessWatch, { attempt }, () => {});
  const live = status === "live";
  const [state, setState] = useState<Awaited<ReturnType<typeof check>> | { state: "starting" }>({ state: "idle" });
  const request = useRef(0);
  const load = React.useCallback(async (action: "status" | "check" | "retry") => {
    const id = ++request.current;
    try {
      let result = await check({ action: action === "retry" ? "status" : action });
      if (id !== request.current) return;
      if (action === "retry" && result.state !== "checking" && result.state !== "done") {
        result = await check({ action: "check" });
        if (id !== request.current) return;
      }
      recordPluginUpdate(hostId, result);
      setState(result);
    } catch {
      if (id === request.current) setState({ state: "failed" });
    }
  }, [check, hostId]);
  React.useLayoutEffect(() => {
    if (!live) {
      setState((previous) => previous.state === "idle" && status === "connecting" ? previous : { state: "failed" });
      return;
    }
    setState({ state: "idle" });
    void load("status");
    return () => { request.current++; };
  }, [live, status, load]);
  useEffect(() => {
    if (status === "connecting" || live) return;
    // Workspace readers can get an earlier hint. Managers without workspace
    // access can only retry once the host has closed the subscription.
    const retry = () => setAttempt((value) => value + 1);
    const unsubscribe = subscribeBoardAccess((phase) => { if (phase === "invalidated") retry(); });
    const timer = setTimeout(retry, 15_000);
    return () => { unsubscribe(); clearTimeout(timer); };
  }, [status, live, attempt]);
  useEffect(() => {
    if (!live || state.state === "starting") return;
    const timer = setTimeout(() => void load("status"), state.state === "checking" ? 2000 : 30_000);
    return () => clearTimeout(timer);
  }, [load, state, live]);
  function run() {
    if (!live) return setAttempt((value) => value + 1);
    setState({ state: "starting" });
    return load(state.state === "failed" ? "retry" : "check");
  }
  return { state, run };
}

function VersionResult({ state, look, language, updateAvailable }: {
  state: Extract<ReturnType<typeof useVersionCheck>["state"], { state: "done" }>;
  look: PageLook;
  language: SupportedLocale;
  updateAvailable: boolean;
}) {
  const { t, tokens } = look;
  const labelStyle = [settingsTextStyle(tokens, -1), { color: tokens.foregroundMuted, fontFamily: tokens.fontUi }];
  return <View style={{ gap: space.sm, marginTop: space.xs }}>
    <View style={styles.versionLines}>{[
      { label: t.versionInstalled, version: state.versions.status === "available" ? state.versions.current : null, revision: state.current },
      { label: t.versionDirectory, version: state.versions.status === "available" ? state.versions.latest : null, revision: state.latest },
    ].map((entry) => <View key={entry.label} style={styles.versionLine}>
      <Text style={labelStyle}>{entry.label}</Text>
      <View style={{ flexShrink: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", columnGap: space.sm, alignItems: "baseline" }}>
        {entry.version ? <Text {...(codeSurface as object)} style={[settingsTextStyle(tokens, -1), { color: tokens.foreground, fontFamily: tokens.fontMono, fontWeight: "500" }]}>{entry.version}</Text> : null}
        <Text {...(codeSurface as object)} style={[settingsTextStyle(tokens, -1), { color: entry.version ? tokens.foregroundMuted : tokens.foreground, fontFamily: tokens.fontMono }]}>{entry.version ? `(${entry.revision.slice(0, 7)})` : entry.revision.slice(0, 7)}</Text>
      </View>
    </View>)}</View>
    <View style={{ gap: 2, marginTop: space.xs }}>
      <Text style={[labelStyle, { color: tokens.foreground, fontWeight: updateAvailable ? "500" : "400" }]}>{state.matches ? t.versionUpToDate : updateAvailable ? t.versionNewAvailable : t.versionAvailable}</Text>
      <Text style={labelStyle}>{t.versionChecked(new Date(state.checkedAt).toLocaleString(BCP47_LOCALE[language] ?? "en-US", { year: new Date(state.checkedAt).getFullYear() === new Date().getFullYear() ? undefined : "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }))}</Text>
      {state.versions.status === "unavailable" ? <Text style={labelStyle}>{t.versionMapUnavailable}</Text> : null}
      {state.versions.status === "available" && (state.versions.current === null || state.versions.latest === null || state.versions.currentBuild === null || state.versions.latestBuild === null) ? <Text style={labelStyle}>{t.versionUnmapped}</Text> : null}
    </View>
  </View>;
}

function UpdateDot() {
  return <View testID="version-item-update-dot" accessible={false} style={{ width: 4, height: 4, borderRadius: 2, alignSelf: "center", backgroundColor: UPDATE_INDICATOR_COLOR }} />;
}

function AgentVersionRow({ entry, look }: { entry: AgentUpdate; look: PageLook }) {
  const home = useHomeDirectory();
  const [expanded, setExpanded] = useState(false);
  const { copied, copy } = useCopy();
  const { t, tokens, compact } = look;
  const text = { ...settingsTextStyle(tokens, -1), color: tokens.foregroundMuted, fontFamily: tokens.fontUi };
  const methods = { npm: "npm", homebrew: "Homebrew", native: t.agentNative, unknown: t.agentUnknownMethod };
  const statuses = { available: t.agentUpdateTo(entry.latest ?? "—"), current: t.versionUpToDate, reference: t.agentReferenceVersion(entry.latest ?? "—"), error: t.agentCheckFailed, unknown: t.agentUnknownVersion };
  const status = statuses[entry.status].replace(/[.\u3002]+$/, "");
  const statusColor = entry.status === "available" ? tokens.danger : entry.status === "error" || entry.status === "unknown" ? tokens.warning : tokens.foregroundMuted;
  const brand = providerBrand(entry.provider);
  const executable = entry.server ? t.agentOpenCodeServer : entry.executable ? tildePath(entry.executable, home) : t.agentUnknownExecutable;
  let source = t.agentLatestSource;
  if (entry.releaseSource === "antigravity") source = t.agentAntigravitySource;
  if (entry.releaseSource === "claude") source = t.agentClaudeSource;
  if (entry.releasePackage) source = entry.status === "reference" ? t.agentReferencePackage(entry.releasePackage) : t.agentLatestPackage(entry.releasePackage);
  return <View testID={`agent-version-${entry.provider}`} style={{ borderTopWidth: 1, borderTopColor: tokens.v2.border }}>
    <Pressable
      testID={`agent-version-toggle-${entry.provider}`}
      accessibilityRole="button"
      accessibilityLabel={`${entry.label}, ${methods[entry.method]}, ${t.versionInstalled}: ${entry.current ?? "—"}, ${status}`}
      accessibilityHint={t.agentDetailsHint}
      accessibilityState={{ expanded }}
      aria-expanded={expanded}
      onPress={() => setExpanded(!expanded)}
      style={({ pressed }) => [styles.agentSummary, { paddingVertical: compact ? 11 : 14, backgroundColor: pressed ? tokens.v2.surface2 : "transparent" }]}
    >
      <View accessible={false} style={styles.agentLogo}>
        <ProviderLogo byId provider={entry.provider} size={compact ? 24 : 26} color={brand.monochrome ? tokens.foreground : undefined} />
      </View>
      <View style={styles.agentIdentity}>
        <View style={styles.agentNameLine}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1 }}>
            <Text style={[styles.agentName, settingsTextStyle(tokens), { color: tokens.foreground, fontFamily: tokens.fontUi, fontWeight: "500" }]}>{entry.label}</Text>
            {entry.method === "unknown" && entry.updateAvailable ? <UpdateDot /> : null}
          </View>
          {entry.method !== "unknown" ? <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Text style={[styles.agentMethod, settingsTextStyle(tokens, -3), { color: tokens.foregroundMuted, borderColor: tokens.v2.border, fontFamily: tokens.fontUi }]}>{methods[entry.method]}</Text>
            {entry.updateAvailable ? <UpdateDot /> : null}
          </View> : null}
        </View>
        <Text numberOfLines={1} ellipsizeMode="middle" style={[text, { fontFamily: tokens.fontMono }]}>{executable}</Text>
      </View>
      <View style={[styles.agentState, { width: compact ? 104 : 160 }]}>
        <Text style={[text, { color: tokens.foreground, fontFamily: tokens.fontMono, textAlign: "right" }]}>{entry.current ?? "—"}</Text>
        <Text style={[text, { color: statusColor, textAlign: "right" }]}>{status}</Text>
      </View>
      <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={14} color={tokens.foregroundSubtle} />
    </Pressable>
    {expanded ? <View testID={`agent-version-details-${entry.provider}`} style={[styles.agentDetails, { paddingLeft: compact ? space.lg : 58 }]}>
      <Text selectable {...selectionColorProps()} style={[text, { fontFamily: tokens.fontMono }]}>{executable}</Text>
      <View style={styles.agentDetailLine}>
        <Text style={text}>{t.versionInstalled}: {entry.current ?? "—"}</Text>
        <Text style={text}>{entry.status === "reference" ? t.agentReferenceLabel : t.versionDirectory}: {entry.latest ?? "—"}</Text>
        <Text style={text}>{t.agentInstallMethod}: {methods[entry.method]}</Text>
      </View>
      {entry.latest ? <Text style={text}>{source}</Text> : null}
      {entry.issue ? <Text accessibilityRole="alert" style={[text, { color: tokens.warning }]}>{t.agentIssues[entry.issue]}</Text> : null}
      {entry.status === "available" ? <>
        <View style={styles.agentDetailLine}>
          <PlainButton label={t.versionWorkspaceTerminal} disabled onPress={() => {}} look={look} />
          {entry.command ? <PlainButton label={copied ? t.versionCommandCopied : t.versionCopyCommand} onPress={() => { void copy(entry.command!); }} look={look} /> : null}
        </View>
        {entry.command ? <Text selectable {...selectionColorProps()} style={[text, { fontFamily: tokens.fontMono }]}>{entry.command}</Text> : <Text style={text}>{t.agentOriginalInstaller}</Text>}
        <Text style={text}>{t.versionWorkspaceTerminalUnavailable}</Text>
      </> : null}
    </View> : null}
  </View>;
}

function AgentVersionSection({ look, agents, host }: { look: PageLook; agents: ReturnType<typeof useAgentUpdates>; host: PluginSurfaceProps["host"] }) {
  const { t, tokens } = look;
  const text = { ...settingsTextStyle(tokens, -1), color: tokens.foregroundMuted, fontFamily: tokens.fontUi };
  return <View style={{ gap: space.sm }}>
    <Section title={t.agentVersions} look={look}>
      <SettingRow title={t.agentUpdates} description={`${t.agentHost}: ${host.label}`} first look={look}
        control={<PlainButton label={agents.state.state === "checking" ? t.versionChecking : t.versionCheck} accessibilityLabel={t.agentCheck} loading={agents.state.state === "checking"} disabled={agents.state.state === "checking"} onPress={() => { void agents.run(); }} look={look} />} />
      {agents.state.entries.length > 0 ? <View style={styles.agentColumns}>
        <Text style={[text, { flex: 1 }]}>{t.agentEnabledCount(agents.state.entries.length)}</Text>
        <Text style={text}>{t.versionInstalled}</Text>
      </View> : null}
      {agents.state.entries.map((entry) => <AgentVersionRow key={entry.provider} entry={entry} look={look} />)}
      {agents.state.state === "failed" ? <SectionNote look={look} text={t.agentSnapshotFailed} /> : null}
      {agents.state.state === "done" && agents.state.entries.length === 0 ? <SectionNote look={look} text={t.agentEmpty} /> : null}
    </Section>
    <SectionNote look={look} text={t.agentDetailsHint} />
    <SectionNote look={look} text={t.versionWorkspaceTerminalUnavailable} />
  </View>;
}

function VersionSection({ look, language, version, performanceLog, autoUpdateCheck, native, agents, host }: { look: PageLook; language: SupportedLocale; version: ReturnType<typeof useVersionCheck>; performanceLog: boolean; autoUpdateCheck: boolean; native: boolean; agents: ReturnType<typeof useAgentUpdates>; host: PluginSurfaceProps["host"] }) {
  const { state, run } = version;
  const { copied, copy } = useCopy();
  const openTerminal = useRpc(openTerminalRpc);
  const [terminalStatus, setTerminalStatus] = useState<"idle" | "opening" | "opened" | "unsupported" | "failed" | "copyFailed">("idle");
  const t = look.t;
  const updateAvailable = state.state === "done" && !state.matches && hasUpdate(state);
  const orderUnknown = state.state === "done" && !state.matches && (state.versions.status === "unavailable" || state.versions.current === null || state.versions.latest === null || state.versions.currentBuild === null || state.versions.latestBuild === null);
  const command = state.state === "done" ? updateCommand() : "";
  async function goToUpdate() {
    if (state.state !== "done") return;
    setTerminalStatus("opening");
    try { await copyText(command); } catch { return setTerminalStatus("copyFailed"); }
    try {
      const result = await openTerminal({ source: state.source, latest: state.latest });
      setTerminalStatus(result.status);
    } catch {
      setTerminalStatus("failed");
    }
  }
  const description = state.state === "failed" ? t.versionFailed : state.state === "local" ? t.versionLocal : state.state === "unsupported" ? t.versionUnsupported : state.state === "done"
    ? <VersionResult state={state} look={look} language={language} updateAvailable={updateAvailable} />
    : t.versionDescription;
  return <>
  <Section title={t.versionTitle} look={look}>
    <SettingRow title={t.versionAutoCheck} description={t.versionAutoCheckDescription} first look={look}
      control={<Toggle value={autoUpdateCheck} onChange={(autoUpdateCheck) => updateEnhancerPreferences({ autoUpdateCheck })} label={t.versionAutoCheck} look={look} />} />
    <SettingRow title={t.versionInfo} description={description} look={look}
      control={<PlainButton label={state.state === "checking" || state.state === "starting" ? t.versionChecking : t.versionCheck} disabled={state.state === "checking" || state.state === "starting"} loading={state.state === "checking" || state.state === "starting"} onPress={() => { void run(); }} look={look} />} />
    <SettingRow title={t.performanceLog} description={t.performanceLogDescription} look={look}
      control={<Toggle value={performanceLog} onChange={(performanceLog) => updateEnhancerPreferences({ performanceLog })} label={t.performanceLog} look={look} />} />
  </Section>
  {(updateAvailable || orderUnknown) && state.state === "done" ? <Section title={orderUnknown ? t.versionMarketCommand : t.versionUpdateCommand} look={look}>
      <View style={{ paddingHorizontal: space.lg, paddingVertical: look.compact ? 11 : 14, gap: space.sm }}>
        <Text style={[styles.rowNote, settingsTextStyle(look.tokens, -1), { color: look.tokens.foregroundMuted, fontFamily: look.tokens.fontUi }]}>{orderUnknown ? t.versionMarketCommandHint : t.versionCommandHint}</Text>
        {orderUnknown ? <Text style={[styles.rowNote, settingsTextStyle(look.tokens, -1), { color: look.tokens.foregroundMuted, fontFamily: look.tokens.fontUi }]}>{t.versionCommandHint}</Text> : null}
        <CommandBand tokens={look.tokens} style={{ borderLeftWidth: 0, borderRadius: radiusV2.block }}>
          <SelectableText {...selectionCodeText} style={{ fontFamily: look.tokens.fontMono, fontSize: look.tokens.typography.mono.size, lineHeight: look.tokens.typography.mono.lineHeight, color: look.tokens.row.outputText, backgroundColor: "transparent" }}>
            <SelectableSpan style={{ color: look.tokens.row.meta }}>{"$ "}</SelectableSpan>{command}
          </SelectableText>
        </CommandBand>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
          <PlainButton label={t.versionWorkspaceTerminal} disabled onPress={() => {}} look={look} />
          <PlainButton label={copied ? t.versionCommandCopied : orderUnknown ? t.versionCopyMarketCommand : t.versionCopyCommand} onPress={() => { void copy(command); }} look={look} />
          {!native && !orderUnknown ? <PlainButton label={t.versionOpenTerminal} disabled={terminalStatus === "opening"} loading={terminalStatus === "opening"} onPress={() => { void goToUpdate(); }} look={look} /> : null}
        </View>
        {!orderUnknown ? <Text style={[settingsTextStyle(look.tokens, -1), { color: look.tokens.foregroundMuted, fontFamily: look.tokens.fontUi }]}>
          {native ? t.versionMobileTerminalUnavailable : terminalStatus === "opened" ? t.versionOpenTerminalOpened : terminalStatus === "copyFailed" ? t.versionCopyFailed : terminalStatus === "unsupported" ? t.versionOpenTerminalUnsupported : terminalStatus === "failed" ? t.versionOpenTerminalFailed : t.versionOpenTerminalHint}
        </Text> : null}
      </View>
  </Section> : null}
  {state.state === "done" ? <Section title={t.releaseNotesTitle} look={look}>
    <View style={{ paddingHorizontal: space.lg, paddingVertical: look.compact ? 11 : 14 }}>
      {state.notes.status === "available"
        ? <View style={{ gap: space.lg }}>
            {state.notes.releases.map((release) => <View key={release.version} testID={`release-notes-${release.version}`}>
              {release.details ? <ReleaseDetailsButton version={release.version} details={release.details} language={language} colors={look.tokens} /> : null}
              <MarkdownView text={release.details ? releaseNotesBody(release, language) : releaseNotesMarkdown(release, language)} tokens={look.tokens} variant="document" compact={look.compact} blockSelection={false} />
            </View>)}
          </View>
        : <Text style={[styles.rowNote, settingsTextStyle(look.tokens, -1), { color: look.tokens.foregroundMuted, fontFamily: look.tokens.fontUi }]}>
            {state.notes.status === "missing" ? t.releaseNotesMissing : t.releaseNotesUnavailable}
          </Text>}
    </View>
  </Section> : null}
  <AgentVersionSection look={look} agents={agents} host={host} />
  </>;
}

/** Settings content mounted by Paseo under the selected host's Plugin settings. */
export function BetterPaseoSettingsPage({ theme, layout, host }: PluginSurfaceProps) {
  const preferences = useEnhancerPreferences();
  // The selected settings section persists across page mounts.
  const tab = useSettingsTab();
  const [translationTarget] = useState(translationSettingsTarget);
  useEffect(() => { if (translationTarget) clearTranslationSettingsTarget(); }, [translationTarget]);
  const version = useVersionCheck(host.id);
  const agents = useAgentUpdates(host.id);
  const updateAvailable = hasAgentUpdate(agents.state);
  // The settings screen reads (and, through the store, saves) the daemon
  // record itself, so it works with no chat open.
  const sync = usePreferenceSettings();
  const installedEditors = useInstalledFileOpenApps();
  // "Follow Paseo" on iOS and Android learns the host's language a turn later.
  useHostLanguageVersion();
  const i18nSnapshot = useI18nSnapshot();
  const activeUiLocale = i18nSnapshot.resolvedLocale;
  const activeLocales = getActiveLocales();
  const [languageMenuOpen, setLanguageMenuOpen] = useState(false);
  const [failedLanguageTarget, setFailedLanguageTarget] = useState<SettingsLanguagePreference | null>(null);
  const t = SETTINGS_STRINGS[activeUiLocale];
  const hint = storageHint(sync, t);
  const platform =
    layout?.platform ?? (Platform.OS === "ios" || Platform.OS === "android" ? Platform.OS : "web");
  const native = platform !== "web";
  const compact = layout?.compact ?? native;
  const hostTypography = useMemo(() => readHostTypography(theme) !== null, [theme]);
  // Content size follows Paseo's Appearance settings on native as well as web.
  const appearance = useHostAppearance(needsHostAppearance(theme, platform), theme);
  const tokens = useMemo(
    () => {
      ensureEmbeddedFonts(preferences, platform);
      return buildThemeTokens(theme.colors, preferences, { platform, theme, appearance });
    },
    [preferences, theme, platform, appearance],
  );
  const look = useMemo<PageLook>(() => ({ tokens, compact, t }), [tokens, compact, t]);

  // Desktop web: take the room Paseo's 720 column withholds, and put the
  // preview beside the options once the page is wide enough for both.
  const rootRef = useRef<View>(null);
  useWideHostColumn(rootRef, !compact && platform === "web");
  const [width, setWidth] = useState(0);
  const side = !compact && width >= TWO_COLUMN_MIN;

  const nativeChoices = platform === "web" ? [] : NATIVE_MONO_CHOICES[platform];
  const previews = preferences.hoverPreview;
  const chat = preferences.chatEnabled;
  const [showTools, setShowTools] = useState(false);

  // The web page also previews a phone: iOS rows at a phone's width, with
  // the platform monospace and inline code without a fill.
  const mobileTokens = useMemo(() => {
    if (native) return null;
    const ios = buildThemeTokens(theme.colors, preferences, { platform: "ios", theme });
    // iOS names its monospace `ui-monospace`, which Chromium (Electron
    // included) does not know: it would draw the code in a serif face.
    return { ...ios, fontMono: `${ios.fontMono}, ${DEFAULT_WEB_MONO_STACK}` };
  }, [native, preferences, theme]);
  const [previewDevice, setPreviewDevice] = useState<PreviewDevice>("desktop");
  const pinned = !(mobileTokens !== null && previewDevice === "mobile");
  const preview = (
    <PreviewPanel
      look={look}
      preferences={preferences}
      pointer={!native}
      side={side}
      mobileTokens={mobileTokens}
      device={previewDevice}
      onDevice={setPreviewDevice}
    />
  );

  const options = (
    <View style={styles.options}>
      <Section title={t.sectionGeneral} look={look}>
        <SettingRow
          title={t.chatEnabledTitle}
          description={t.chatEnabledDescription}
          control={
            <Toggle
              value={chat}
              onChange={(chatEnabled) => updateEnhancerPreferences({ chatEnabled })}
              label={t.chatEnabledTitle}
              look={look}
            />
          }
          look={look}
          first
        />
        <SettingRow
          title={t.languageTitle}
          description={<SettingsTips items={t.languageTips} look={look} />}
          control={(() => {
            const useCompactSegmented = activeLocales.length <= 2;
            const options: Array<{ value: SettingsLanguagePreference; label: string }> = [
              { value: "system", label: t.languageSystem },
              ...activeLocales.map((locale) => ({
                value: locale as SettingsLanguagePreference,
                // Keep 3-item segmented labels concise; use full "Native - Active" in the expandable picker.
                label: useCompactSegmented ? LOCALE_NATIVE_NAMES[locale] : formatLanguageOptionLabel(locale, activeUiLocale),
              })),
            ];
            const handleSelect = (next: SettingsLanguagePreference) => {
              setLanguageMenuOpen(false);
              setFailedLanguageTarget(null);
              void requestLanguageSwitch(next).then((ok) => {
                if (!ok) setFailedLanguageTarget(next);
              });
            };
            const selectedOption = options.find((opt) => opt.value === preferences.language) ?? options[0]!;
            const pendingName = i18nSnapshot.pendingLocale ? LOCALE_NATIVE_NAMES[i18nSnapshot.pendingLocale] : null;
            return (
              <View style={{ gap: space.xs, width: look.compact ? "100%" : 320, maxWidth: "100%" }}>
                {options.length <= 3 ? (
                  <Segmented<SettingsLanguagePreference>
                    label={t.languageTitle}
                    value={preferences.language}
                    options={options}
                    onChange={handleSelect}
                    look={look}
                  />
                ) : (
                  <View style={{ gap: space.xs }}>
                    <Pressable
                      testID="language-picker-trigger"
                      accessibilityRole="button"
                      accessibilityLabel={t.languageTitle}
                      accessibilityState={{ expanded: languageMenuOpen }}
                      onPress={() => setLanguageMenuOpen((open) => !open)}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        paddingHorizontal: space.md,
                        paddingVertical: space.sm,
                        borderRadius: radiusV2.card,
                        borderWidth: 1,
                        borderColor: tokens.v2.border,
                        backgroundColor: tokens.surface0,
                      }}
                    >
                      <Text style={[settingsTextStyle(tokens), { color: tokens.foreground, fontFamily: tokens.fontUi }]}>
                        {selectedOption.label}
                      </Text>
                      <Text style={[settingsTextStyle(tokens, -1), { color: tokens.foregroundMuted, fontFamily: tokens.fontUi }]}>
                        {languageMenuOpen ? "▴" : "▾"}
                      </Text>
                    </Pressable>
                    {languageMenuOpen ? (
                      <View
                        testID="language-picker-list"
                        accessibilityRole="radiogroup"
                        accessibilityLabel={t.languageTitle}
                        style={{
                          borderRadius: radiusV2.card,
                          borderWidth: 1,
                          borderColor: tokens.v2.border,
                          backgroundColor: tokens.surface0,
                          overflow: "hidden",
                        }}
                      >
                        {options.map((opt, idx) => {
                          const checked = opt.value === preferences.language;
                          return (
                            <Pressable
                              key={opt.value}
                              testID={`language-option-${opt.value}`}
                              accessibilityRole="radio"
                              accessibilityState={{ checked }}
                              onPress={() => handleSelect(opt.value)}
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                justifyContent: "space-between",
                                paddingHorizontal: space.md,
                                paddingVertical: space.sm,
                                borderTopWidth: idx === 0 ? 0 : 1,
                                borderTopColor: tokens.v2.borderSubtle,
                                backgroundColor: checked ? tokens.v2.surface2 : "transparent",
                              }}
                            >
                              <Text style={[settingsTextStyle(tokens), { color: checked ? tokens.accent : tokens.foreground, fontWeight: checked ? "500" : "400", fontFamily: tokens.fontUi }]}>
                                {opt.label}
                              </Text>
                              {checked ? <Text style={[settingsTextStyle(tokens, -1), { color: tokens.accent }]}>✓</Text> : null}
                            </Pressable>
                          );
                        })}
                      </View>
                    ) : null}
                  </View>
                )}
                {pendingName ? (
                  <RowNotice
                    look={look}
                    text={getRemoteLocaleMessage(activeUiLocale, "core.languageLoading", { language: pendingName }) ?? (activeUiLocale === "zh" ? `正在加载 ${pendingName}…` : `Loading ${pendingName}…`)}
                  />
                ) : null}
                {i18nSnapshot.pendingError ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" }}>
                    <RowNotice look={look} tone="warning" alert text={i18nSnapshot.pendingError} />
                    {failedLanguageTarget ? (
                      <PlainButton
                        label={getRemoteLocaleMessage(activeUiLocale, "core.languageRetry") ?? (activeUiLocale === "zh" ? "重试" : "Retry")}
                        onPress={() => {
                          clearLanguageSwitchError();
                          handleSelect(failedLanguageTarget);
                        }}
                        look={look}
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          })()}
          look={look}
          stacked
        />
        <SettingRow
          title={t.fileOpenTitle}
          description={t.fileOpenDescription}
          control={sync.status === "invalid"
            ? <Text accessibilityRole="alert" style={[settingsTextStyle(tokens, -1), { color: tokens.warning, fontFamily: tokens.fontUi }]}>{t.fileOpenUnavailable}</Text>
            : (
              <FileOpenChoices
                label={t.fileOpenTitle}
                systemLabel={t.fileOpenSystem}
                value={preferences.fileOpenApp}
                available={installedEditors}
                onChange={(fileOpenApp) => updateEnhancerPreferences({ fileOpenApp })}
                look={look}
              />
            )}
          look={look}
          stacked
        />
        {chat ? <SettingRow title={t.timelineTitle} description={t.timelineDescription} look={look} stacked
          control={<View accessibilityRole="radiogroup" accessibilityLabel={t.timelineTitle} style={{ width: look.compact ? "100%" : 300, maxWidth: "100%", flexDirection: "row", gap: space.sm }}>
            {([ ["simple", t.timelineSimple, t.timelineSimpleDescription], ["standard", t.timelineStandard, t.timelineStandardDescription], ["detailed", t.timelineDetailed, t.timelineDetailedDescription] ] as const).map(([value, label, description]) => (
              <Pressable key={value} accessibilityRole="radio" aria-checked={preferences.timelineLevel === value} accessibilityState={{ checked: preferences.timelineLevel === value }} onPress={() => updateEnhancerPreferences({ timelineLevel: value })}
                style={{ flex: 1, minWidth: 0, padding: space.sm, gap: space.sm, borderWidth: 1, borderRadius: radiusV2.card, borderColor: preferences.timelineLevel === value ? tokens.accent : tokens.v2.border }}>
                <TimelineLevelIllustration level={value} tokens={tokens} />
                <Text style={[settingsTextStyle(tokens), { color: tokens.foreground, fontFamily: tokens.fontUi }]}>{label}{value === "standard" ? ` · ${t.timelineDefault}` : ""}</Text>
                <Text style={[settingsTextStyle(tokens, -1), { color: tokens.foregroundMuted, fontFamily: tokens.fontUi }]}>{description}</Text>
              </Pressable>
            ))}
          </View>} /> : null}
      </Section>

      {/* Translation also serves the Tasks board, which does not depend on the chat switch. */}
      {!translationTarget ? <TimelineTranslationSettings look={look} /> : null}

      <Section title={t.sectionAppearance} look={look}>
        <SettingRow
          title={t.accentTitle}
          description={t.accentDescription}
          control={<AccentControl value={preferences.accent} hostAccent={theme.colors.accent} look={look} />}
          look={look}
          first
          stacked
        />
        <SettingRow
          title={t.uiFontTitle}
          description={t.uiFontDescription}
          control={
            <Segmented<UiFontPreference>
              label={t.uiFontTitle}
              value={native && preferences.uiFont === "inter" ? "host" : preferences.uiFont}
              options={
                native
                  ? [
                      { value: "host", label: t.followPaseo },
                      { value: "system", label: t.system },
                    ]
                  : [
                      { value: "host", label: t.followPaseo },
                      { value: "inter", label: "Inter" },
                      { value: "system", label: t.system },
                    ]
              }
              onChange={(uiFont) => updateEnhancerPreferences({ uiFont })}
              look={look}
            />
          }
          look={look}
          stacked
        />
        <SettingRow
          title={t.inlineCodeTitle}
          description={t.inlineCodeDescription}
          control={<InlineCodeColorControl value={preferences.inlineCodeColor} look={look} />}
          look={look}
          stacked
        />
      </Section>

      <View style={styles.sectionWithNote}>
        <Section title={t.sectionCode} look={look}>
          <SettingRow
            title={t.monoTitle}
            description={native ? t.monoNative : t.monoWeb}
            control={
              <Segmented<MonoFontPreference>
                label={t.monoTitle}
                value={preferences.monoFont}
                options={[
                  { value: "host", label: t.followPaseo },
                  { value: "custom", label: t.custom },
                ]}
                onChange={(monoFont) => updateEnhancerPreferences({ monoFont })}
                look={look}
              />
            }
            below={
              preferences.monoFont === "host" ? (
                <Text
                  accessibilityLabel={t.monoSource}
                  style={[styles.rowNote, settingsTextStyle(tokens, -1), { color: tokens.foregroundMuted, fontFamily: tokens.fontUi }]}
                >
                  {describeMonoSource(tokens.typography.mono.source, platform, t)}
                </Text>
              ) : preferences.monoFont === "custom" ? (
                native ? (
                  <Segmented<string>
                    label={t.customMono}
                    value={preferences.customMonoFont}
                    options={nativeChoices}
                    onChange={(customMonoFont) => updateEnhancerPreferences({ customMonoFont })}
                    look={look}
                  />
                ) : (
                  <CommitOnLeaveInput
                    value={preferences.customMonoFont}
                    label={t.customMono}
                    placeholder={t.customMonoPlaceholder}
                    onCommit={(customMonoFont) => updateEnhancerPreferences({ customMonoFont })}
                    look={look}
                  />
                )
              ) : null
            }
            look={look}
            first
            stacked
          />
          <SettingRow
            title={t.codeSizeTitle}
            description={t.codeSizeDescription(CODE_FONT_SIZE_MIN, CODE_FONT_SIZE_MAX)}
            control={<CodeSizeControl value={preferences.codeFontSize} look={look} />}
            below={<MonoPreview look={look} />}
            look={look}
            stacked
          />
        </Section>
        {hostTypography ? null : <SectionNote text={native ? t.paseoFontsNative : t.paseoFontsWeb} look={look} />}
      </View>

      {chat && preferences.timelineLevel === "simple" && !showTools ? <Section title={t.sectionTools} look={look}>
        <SettingRow title={t.timelineSimple} description={t.toolsSimpleNote} control={<PlainButton label={t.toolsAdjust} look={look} onPress={() => setShowTools(true)} />} look={look} first />
      </Section> : null}
      <Section title={t.sectionTools} look={look} hidden={!chat || (preferences.timelineLevel === "simple" && !showTools)}>
        <SettingRow
          title={t.blockSizeTitle}
          description={t.blockSizeDescription(BLOCK_FONT_SIZE_MIN, BLOCK_FONT_SIZE_MAX)}
          control={<BlockSizeControl value={preferences.blockFontSize} look={look} />}
          look={look}
          first
          stacked
        />
        <SettingRow
          title={t.rowLabelsTitle}
          description={t.rowLabelsDescription}
          control={
            <Segmented<RowLabelStylePreference>
              label={t.rowLabelsTitle}
              value={preferences.rowLabelStyle}
              options={[
                { value: "icon", label: t.rowLabelsIcon },
                { value: "label", label: t.rowLabelsLabel },
                { value: "both", label: t.rowLabelsBoth },
              ]}
              onChange={(rowLabelStyle) => updateEnhancerPreferences({ rowLabelStyle })}
              look={look}
            />
          }
          look={look}
          stacked
        />
        <SettingRow
          title={t.pathsTitle}
          description={t.pathsDescription}
          control={
            <Segmented<PathDisplayPreference>
              label={t.pathsTitle}
              value={preferences.pathDisplay}
              options={[
                { value: "relative", label: t.pathsRelative },
                { value: "absolute", label: t.pathsAbsolute },
              ]}
              onChange={(pathDisplay) => updateEnhancerPreferences({ pathDisplay })}
              look={look}
            />
          }
          look={look}
          stacked
        />
        <SettingRow
          title={t.toolDetailTitle}
          description={t.toolDetailDescription}
          control={
            <Toggle
              value={preferences.toolDetail === "expand-failed"}
              onChange={(open) => updateEnhancerPreferences({ toolDetail: open ? "expand-failed" : "collapsed" })}
              label={t.toolDetailTitle}
              look={look}
            />
          }
          look={look}
        />
      </Section>

      <Section title={t.sectionSpacing} look={look} hidden={!chat}>
        <SettingRow
          title={t.rowSpacingTitle}
          description={t.rowSpacingDescription}
          control={
            <Toggle
              value={preferences.compactRowSpacing}
              onChange={(compactRowSpacing) => updateEnhancerPreferences({ compactRowSpacing })}
              label={t.rowSpacingTitle}
              look={look}
            />
          }
          look={look}
          first
        />
        <SettingRow
          title={t.replySpacingTitle}
          description={t.replySpacingDescription}
          control={
            <Toggle
              value={preferences.compactReplySpacing}
              onChange={(compactReplySpacing) => updateEnhancerPreferences({ compactReplySpacing })}
              label={t.replySpacingTitle}
              look={look}
            />
          }
          look={look}
        />
      </Section>

      <Section title={t.sectionMessages} look={look} hidden={!chat}>
        <SettingRow
          first
          title={t.markdownTitle}
          description={<SettingsTips items={t.markdownTips} look={look} />}
          control={
            <Toggle
              value={preferences.assistantMarkdown}
              onChange={(assistantMarkdown) => updateEnhancerPreferences({ assistantMarkdown })}
              label={t.markdownTitle}
              look={look}
            />
          }
          look={look}
        />
        <SettingRow
          title={t.liveUiTitle}
          description={t.liveUiDescription}
          control={
            <Toggle
              value={preferences.liveUiReplies}
              onChange={(liveUiReplies) => updateEnhancerPreferences({ liveUiReplies })}
              label={t.liveUiTitle}
              look={look}
              disabled={!preferences.assistantMarkdown}
            />
          }
          look={look}
          disabled={!preferences.assistantMarkdown}
        />
        <SettingRow
          title={t.passThroughToolsTitle}
          description={t.passThroughToolsDescription}
          control={
            <CommitOnLeaveInput
              value={preferences.passThroughTools}
              label={t.passThroughToolsTitle}
              placeholder="mcp__paseo_video__show_video, paseo_video"
              maxLength={PASS_THROUGH_TOOLS_MAX_LENGTH}
              onCommit={(passThroughTools) => updateEnhancerPreferences({ passThroughTools })}
              look={look}
            />
          }
          look={look}
          stacked
        />
        <SettingRow
          title={t.googleFaviconsTitle}
          description={t.googleFaviconsDescription}
          control={
            <Toggle
              value={preferences.googleFavicons}
              onChange={(googleFavicons) => updateEnhancerPreferences({ googleFavicons })}
              label={t.googleFaviconsTitle}
              look={look}
              disabled={!preferences.assistantMarkdown}
            />
          }
          look={look}
          disabled={!preferences.assistantMarkdown}
        />
        {native ? null : (
          <SettingRow
            title={t.linkTitlesTitle}
            description={t.linkTitlesDescription}
            control={
              <Toggle
                value={preferences.linkTitles}
                onChange={(linkTitles) => updateEnhancerPreferences({ linkTitles })}
                label={t.linkTitlesTitle}
                look={look}
                disabled={!preferences.assistantMarkdown}
              />
            }
            look={look}
            disabled={!preferences.assistantMarkdown}
          />
        )}
        <SettingRow
          title={t.markdownStyleTitle}
          description={t.markdownStyleDescription}
          control={
            <Segmented
              label={t.markdownStyleTitle}
              value={preferences.markdownVariant}
              options={[
                { value: "document", label: t.markdownDocument },
                { value: "compact", label: t.markdownCompact },
                { value: "terminal", label: t.markdownTerminal },
              ]}
              onChange={(markdownVariant) => updateEnhancerPreferences({ markdownVariant })}
              look={look}
            />
          }
          look={look}
          stacked
          disabled={!preferences.assistantMarkdown}
        />
        <SettingRow
          title={t.replyFooterTitle}
          description={t.replyFooterDescription}
          control={
            <Toggle
              value={preferences.showReplyFooter}
              onChange={(showReplyFooter) => updateEnhancerPreferences({ showReplyFooter })}
              label={t.replyFooterTitle}
              look={look}
              disabled={!preferences.assistantMarkdown}
            />
          }
          look={look}
          disabled={!preferences.assistantMarkdown}
        />
        {native ? (
          <SettingRow
            title={t.tableTextTitle}
            description={t.tableTextDescription}
            control={
              <Toggle
                value={preferences.tableTextSelection}
                onChange={(tableTextSelection) => updateEnhancerPreferences({ tableTextSelection })}
                label={t.tableTextTitle}
                look={look}
                disabled={!preferences.assistantMarkdown}
              />
            }
            look={look}
            disabled={!preferences.assistantMarkdown}
          />
        ) : (
          <SettingRow
            title={t.selectionTitle}
            description={t.selectionDescription}
            control={
              <Toggle
                value={preferences.selectionActions}
                onChange={(selectionActions) => updateEnhancerPreferences({ selectionActions })}
                label={t.selectionTitle}
                look={look}
              />
            }
            look={look}
          />
        )}
      </Section>

      <Section title={t.sectionPreview} look={look} hidden={!chat}>
        <SettingRow
          title={t.hoverPreviewTitle}
          description={t.hoverPreviewDescription}
          control={
            <Toggle
              value={preferences.hoverPreview}
              onChange={(hoverPreview) => updateEnhancerPreferences({ hoverPreview })}
              label={t.hoverPreviewTitle}
              look={look}
            />
          }
          look={look}
          first
        />
        <SettingRow
          title={t.blockDetailsTitle}
          description={t.blockDetailsDescription}
          control={
            <Toggle
              value={preferences.blockDetails}
              onChange={(blockDetails) => updateEnhancerPreferences({ blockDetails })}
              label={t.blockDetailsTitle}
              look={look}
            />
          }
          look={look}
        />
        <SettingRow
          title={t.detailsSizeTitle}
          description={t.detailsSizeDescription(DETAILS_ZOOM_MIN, DETAILS_ZOOM_MAX, DETAILS_ZOOM_DEFAULT)}
          control={<DetailsSizeControl value={preferences.detailsZoomPercent} look={look} />}
          look={look}
          stacked
        />
        {native ? null : (
          <SettingRow
            title={t.hoverDelayTitle}
            description={t.hoverDelayDescription(HOVER_DELAY_MIN, HOVER_DELAY_MAX)}
            control={
              <SecondsInput value={preferences.hoverDelaySeconds} look={look} />
            }
            look={look}
            stacked
            disabled={!previews}
          />
        )}
        <SettingRow
          title={t.previewWrapTitle}
          description={t.previewWrapDescription}
          control={
            <Toggle
              value={preferences.previewWrap}
              onChange={(previewWrap) => updateEnhancerPreferences({ previewWrap })}
              label={t.previewWrapTitle}
              look={look}
            />
          }
          look={look}
          disabled={!previews}
        />
        <SettingRow
          title={t.previewLineNumbersTitle}
          description={t.previewLineNumbersDescription}
          control={
            <Toggle
              value={preferences.previewLineNumbers}
              onChange={(previewLineNumbers) => updateEnhancerPreferences({ previewLineNumbers })}
              label={t.previewLineNumbersTitle}
              look={look}
            />
          }
          look={look}
          disabled={!previews}
        />
      </Section>

      <ResetButton look={look} />
    </View>
  );

  return (
    <View
      ref={rootRef}
      {...surfaceProps(itemRootFont(preferences.uiFont), pluginRoot)}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={[styles.container, compact ? styles.pageInset : null, { backgroundColor: tokens.v2.surface0 }]}
    >
      <HostLocaleSdkBridge />
      <View style={compact ? null : styles.introDesktop}>
        <View style={tab === "display" ? styles.tabs : null}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Segmented<SettingsTab>
              label={t.tabsLabel}
              value={tab}
              options={[
                { value: "display", label: t.tabDisplay },
                { value: "tasks", label: t.tabTasks },
                { value: "version", label: t.tabVersion, badge: updateAvailable ? t.versionBadge : undefined },
              ]}
              onChange={setSettingsTab}
              look={look}
              contentWidth
            />
          </ScrollView>
        </View>
        {tab === "display" ? (
          <>
            <Text style={[styles.title, settingsTextStyle(tokens, 2), { color: tokens.foreground, fontFamily: tokens.fontUi }]}>
              {t.pageTitle}
            </Text>
            <Text style={[styles.rowNote, settingsTextStyle(tokens, -1), { color: tokens.foregroundMuted, fontFamily: tokens.fontUi }]}>
              {t.pageIntro}
            </Text>
          </>
        ) : null}
        {hint && tab === "display" ? (
          <Text
            accessibilityRole="alert"
            style={[
              styles.rowNote, settingsTextStyle(tokens, -1),
              styles.storageHint,
              {
                color: sync.status === "loading" ? tokens.foregroundMuted : tokens.warning,
                borderColor: tokens.v2.border,
                fontFamily: tokens.fontUi,
              },
            ]}
          >
            {hint}
          </Text>
        ) : null}
      </View>

      {tab === "display" && translationTarget ? <TimelineTranslationSettings look={look} /> : null}
      {tab === "version" ? (
        <VersionSection key={host.id} look={look} language={activeUiLocale} version={version} performanceLog={preferences.performanceLog} autoUpdateCheck={preferences.autoUpdateCheck} native={native} agents={agents} host={host} />
      ) : tab === "tasks" ? (
        <TasksSettingsPanel look={look} theme={theme} side={side} hostId={host?.id} layout={{ compact, platform }} />
      ) : side ? (
        <View style={styles.columns}>
          <View style={styles.optionsColumn}>
            {options}
          </View>
          <View style={[styles.previewColumn, pinned ? stickyColumn : null]}>{preview}</View>
        </View>
      ) : (
        <>
          {preview}
          {options}
        </>
      )}
    </View>
  );
}

/** Wide enough for the options (about 520) and the preview (about 400) side by side. */
const TWO_COLUMN_MIN = 960;
/** The side preview never shrinks below this, however short the window. */
const PREVIEW_MIN_HEIGHT = 320;
/** Window height the side preview leaves for Paseo's header and the page's own padding. */
const PREVIEW_WINDOW_MARGIN = 140;
/** React Native's types lack `sticky`; React Native Web passes it through to CSS. */
const stickyColumn = (Platform.OS === "web" ? { position: "sticky", top: space.lg } : null) as ViewStyle | null;

const styles = {
  ...controlStyles,
  ...StyleSheet.create({
    // No `flex: 1` here. The host mounts a settings screen inside a plain
    // column `View` (app `plugins/settings/index.tsx:107`), and React Native Web
    // compiles `flex: 1` to `flex: 1 1 0%`: a zero basis in a container that
    // sizes to its content, so the whole page collapses to nothing.
    // Desktop has no side padding: the host's content column (`PageLayout`)
    // already pads the page, so the cards line up with the page title. Its 720
    // cap is lifted on desktop web (`useWideHostColumn`).
    // Touch shares one edge across the tab, both previews and the section
    // cards. The host column pads 16, and the phone board's cards sit 12 from
    // the screen, so the page pulls outward by 4 to meet that edge.
    container: { alignSelf: "stretch", paddingVertical: space.lg, gap: space.xl },
    pageInset: { marginHorizontal: -space.xs },
    introDesktop: { paddingHorizontal: space.xs },
    title: {
      fontSize: TYPE.title.size,
      lineHeight: TYPE.title.lineHeight,
      fontWeight: "600",
      marginBottom: space.xs,
    },
    tabs: { marginBottom: space.lg },
    storageHint: { marginTop: space.sm, padding: space.sm, borderWidth: 1, borderRadius: radiusV2.block },
    columns: { flexDirection: "row", alignItems: "flex-start", gap: space.xl },
    optionsColumn: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, gap: space.xl },
    previewColumn: { flexGrow: 0, flexShrink: 0, flexBasis: "44%", minWidth: 380, maxWidth: 640 },
    options: { gap: space.xl },
    versionLines: { flexDirection: "row", flexWrap: "wrap", columnGap: space.xl, rowGap: space.sm },
    versionLine: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: space.sm, minWidth: 0, maxWidth: "100%", flexShrink: 1 },
    agentSummary: { flexDirection: "row", alignItems: "center", paddingHorizontal: space.lg, gap: space.sm, minHeight: 68 },
    agentLogo: { width: 26, flexShrink: 0, alignItems: "center" },
    agentIdentity: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, gap: space.xs },
    agentNameLine: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 7 },
    agentName: { flexShrink: 1 },
    agentMethod: { borderWidth: 1, borderRadius: radiusV2.chip, paddingHorizontal: space.xs, paddingVertical: 2 },
    agentState: { maxWidth: "38%", flexShrink: 0, gap: 2 },
    agentDetails: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.sm },
    agentDetailLine: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
    agentColumns: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.lg, paddingRight: 38, paddingVertical: space.sm },
    sectionWithNote: { gap: space.sm },
    controlLine: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.md },
    stepper: { flexDirection: "row", alignItems: "center", gap: space.xs },
    stepperValue: {
      width: 48,
      textAlign: "center",
      fontSize: TYPE.button.size,
      fontVariant: ["tabular-nums"],
    },
    swatches: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.md },
    hostChip: {
      height: SWATCH + 6,
      paddingHorizontal: space.sm,
      borderRadius: radiusV2.chip,
      borderWidth: 1,
      justifyContent: "center",
    },
    hostChipLabel: { fontSize: TYPE.button.size, lineHeight: TYPE.button.lineHeight, fontWeight: "500" },
    swatch: { width: SWATCH, height: SWATCH, borderRadius: SWATCH / 2, borderWidth: 2 },
    ringedSwatch: {
      width: RINGED_SWATCH,
      height: RINGED_SWATCH,
      borderRadius: RINGED_SWATCH / 2,
      borderWidth: 2,
      alignItems: "center",
      justifyContent: "center",
    },
    // Centre to centre as far apart as the accent swatches above.
    ringedSwatches: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.md - (RINGED_SWATCH - SWATCH) },
    swatchFill: { width: SWATCH, height: SWATCH, borderRadius: SWATCH / 2 },
    secondsField: { flexDirection: "row", alignItems: "center", gap: space.sm },
    secondsInput: { alignSelf: "auto", width: 72, textAlign: "right" },
    input: {
      alignSelf: "stretch",
      minHeight: 32,
      borderWidth: 1,
      borderRadius: radiusV2.block,
      paddingHorizontal: space.sm,
      fontSize: TYPE.button.size,
    },
    preview: { alignSelf: "stretch", borderRadius: radiusV2.block, padding: space.md, gap: 2 },
    previewMeta: { fontSize: TYPE.caption.size, marginTop: space.xs },
    previewCard: { borderWidth: 1, borderRadius: radiusV2.card, overflow: "hidden" },
    previewHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
      paddingVertical: space.md,
      paddingHorizontal: space.lg,
    },
    previewHeaderText: { flex: 1, minWidth: 0, gap: 2 },
    previewScroll: { flexGrow: 0 },
    previewBody: { padding: space.lg },
    phoneFrame: {
      width: "100%",
      maxWidth: PHONE_PREVIEW_WIDTH,
      alignSelf: "center",
      borderWidth: 1,
      borderRadius: radiusV2.bubble,
      padding: space.lg,
    },
  }),
};
