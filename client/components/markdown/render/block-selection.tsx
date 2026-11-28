import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Animated, Platform, Pressable, StyleSheet, Text, View, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { Token, Tokens } from "../../../vendor/marked";
import type { ExtendedThemeTokens } from "../../theme-tokens";
import { useCopy } from "../../../ui/use-copy";
import { ScrollStickyContext, pinnedTranslate } from "../../../ui/scroll-sticky";
import { space } from "../../theme-tokens";
import { floatPressed } from "../../../ui/tokens/float";
import { useEnhancerPreferences } from "../../../preferences";
import { toolbarLabel } from "../../../i18n/toolbar-strings";
import { SelectionTranslationContext, selectionViewLoading, useSelectionTranslation, type SelectionTranslationScopeValue } from "../../../translation/selection";
import { SelectionTranslationPanel, TranslationSheet, TRANSLATE_ICON } from "../../../translation/ui";
import { useTranslationSettingsState } from "../../../translation/settings-store";
import { SpinnerRing } from "../../../tasks/cards/status-icon";
import { inlineText } from "./inline";
import type { CodexToken } from "../codex";
import { localImagePath } from "./local-path";
import { clearPendingTap, dismissSelections, holdSelection, isTap, notePendingTap, takePendingTap, tapPoint, TAP_SLOP, type TapPoint } from "./selection-taps";

/**
 * iOS and Android: a double tap selects one block. Both observe touches
 * without becoming the responder, so the platform's own long-press range
 * selection and the list's scrolling keep working; while a block is selected
 * its prose stops being natively selectable, which also drops the word a
 * double tap may have selected natively.
 */
export function blockSelectionPlatform(os: string = Platform.OS): boolean {
  return os === "ios" || os === "android";
}

const DOUBLE_TAP_MS = 300;
/** A finger resting this long is a hold: the platform's own range selection, a press elsewhere. */
const HOLD_MS = 350;
const MENU_ICON_SIZE = 13;
type Tap = TapPoint;

export const BlockSelectionContext = createContext<{ selected: boolean; cancel(): void } | null>(null);

/** Interactive code, tables and images retain their dedicated gestures. */
export function selectableBlock(blocks: readonly Token[]): boolean {
  const allowed = (block: Token): boolean => {
    switch (block.type) {
      case "space": return true;
      case "paragraph": case "text": case "heading":
        return !(block.tokens ?? []).some((run) => run.type === "image" && localImagePath(run.href) !== null);
      case "list": return (block as Tokens.List).items.every((item) => item.tokens.every(allowed));
      case "blockquote": return (block as Tokens.Blockquote).tokens.every(allowed);
      case "html": case "math": return true;
      default: return false;
    }
  };
  return blocks.filter((block) => block.type !== "space").length === 1 && blocks.every(allowed);
}

/** Visible prose only: formatting delimiters, link targets and UI labels stay out. */
export function blockSelectionText(blocks: readonly Token[], literalCodex = false): string {
  return blocks.map((block): string => {
    switch (block.type) {
      case "space": return "";
      case "paragraph": case "text": case "heading": return inlineText(block.tokens ?? [block], literalCodex);
      case "blockquote": return blockSelectionText((block as Tokens.Blockquote).tokens, true);
      case "list": return (block as Tokens.List).items.map((item) => blockSelectionText(item.tokens, literalCodex)).join("\n");
      case "codex": {
        if (literalCodex) return block.raw;
        const codex = block as unknown as CodexToken;
        if (codex.kind === "writing") return blockSelectionText(codex.sections?.[0]?.tokens ?? []);
        if (codex.kind === "followups") return (codex.items ?? []).map((item) => item.label).join("\n");
        return "";
      }
      case "code": return (block as Tokens.Code).text;
      case "table": {
        const table = block as Tokens.Table;
        return [table.header, ...table.rows].map((row) => row.map((cell) => inlineText(cell.tokens, literalCodex)).join("\t")).join("\n");
      }
      case "html": return block.raw.replace(/\n+$/, "");
      case "math": return String((block as Tokens.Generic).text ?? "");
      default: return "";
    }
  }).filter(Boolean).join("\n\n");
}

const near = (a: Tap, b: Tap) => Math.hypot(a.x - b.x, a.y - b.y) <= TAP_SLOP;

/**
 * Observe short taps without taking the responder from native text or the
 * scroller. The selection lasts through scrolling, its menu pinned where the
 * scroller allows (`BlockCopyMenu`): a tap or a hold anywhere in Markdown
 * drops it (`selection-taps.ts`), this block's taps included.
 */
export function BlockSelection({ source, blocks, tokens, children }: {
  source: string; blocks: readonly Token[]; tokens: ExtendedThemeTokens; children: React.ReactNode;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const selected = chosen === source;
  const press = useRef<Tap | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blockRef = useRef<View>(null);
  const release = () => {
    if (hold.current) clearTimeout(hold.current);
    hold.current = null;
    press.current = null;
  };
  const dismiss = useCallback(() => { setChosen(null); }, []);
  // This block's key for a double tap's first half (`selection-taps.ts`).
  const [owner] = useState(() => ({}));
  const cancel = useCallback(() => {
    if (hold.current) clearTimeout(hold.current);
    hold.current = null;
    press.current = null;
    clearPendingTap(owner);
    dismiss();
  }, [dismiss, owner]);
  useEffect(() => { cancel(); return cancel; }, [source, cancel]);
  useEffect(() => (selected ? holdSelection("block", cancel) : undefined), [selected, cancel]);
  const context = useMemo(() => ({ selected, cancel }), [selected, cancel]);
  return <BlockSelectionContext.Provider value={context}>
    <View ref={blockRef} testID="markdown-block-selection" style={styles.block}
      onTouchStart={(event) => {
        // This block answers its own taps; the Markdown view's would land after a double tap's pick.
        event.stopPropagation();
        release();
        if (event.nativeEvent.touches.length !== 1) { clearPendingTap(owner); return; }
        const start = tapPoint(event);
        press.current = start;
        hold.current = setTimeout(() => {
          hold.current = null;
          if (press.current !== start) return;
          press.current = null;
          dismissSelections();
        }, HOLD_MS);
      }}
      onTouchMove={(event) => {
        if (event.nativeEvent.touches.length !== 1 || (press.current && !near(press.current, tapPoint(event)))) {
          release();
          clearPendingTap(owner);
        }
      }}
      onTouchCancel={() => { release(); clearPendingTap(owner); }}
      onTouchEnd={(event) => {
        event.stopPropagation();
        const start = press.current;
        release();
        if (!start) return;
        const end = tapPoint(event);
        if (!isTap(start, end)) { clearPendingTap(owner); return; }
        // A tap drops the selections, this block's too; a double tap then picks it.
        const last = takePendingTap(owner);
        dismissSelections();
        if (last && end.time >= last.time && end.time - last.time <= DOUBLE_TAP_MS && near(last, end)) setChosen(source);
        else notePendingTap(owner, end);
      }}>
      {/* Behind the text, as a native selection is drawn: on top it tinted the glyphs. */}
      {selected ? <View pointerEvents="none" testID="markdown-block-highlight"
        style={[StyleSheet.absoluteFill, { backgroundColor: tokens.textSelection }]} /> : null}
      {children}
      {selected ? <BlockCopyMenu text={blockSelectionText(blocks)} tokens={tokens} dismiss={cancel} block={blockRef} /> : null}
    </View>
  </BlockSelectionContext.Provider>;
}

function BlockCopyMenu({ text, tokens, dismiss, block }: {
  text: string; tokens: ExtendedThemeTokens; dismiss(): void; block: RefObject<View | null>;
}) {
  const scope = useContext(SelectionTranslationContext);
  const settings = useTranslationSettingsState();
  // Off in settings hides Translate; any other state explains itself in the popup.
  const translatable = scope !== null && !(settings.status === "ready" && !settings.values.enabled);
  const pin = usePinnedMenu(block);
  const { copy } = useCopy();
  const { language } = useEnhancerPreferences();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const copyButton = <Pressable accessibilityRole="button" accessibilityLabel="Copy selected block"
    style={({ pressed }) => [styles.item, pressed && { backgroundColor: floatPressed(tokens) }]}
    onPress={() => { void copy(text, { feedback: "toast" }).then((ok) => { if (ok && mounted.current) dismiss(); }); }}>
    <Icon name="Copy" size={MENU_ICON_SIZE} color={tokens.foregroundMuted} />
    <Text selectable={false} style={[styles.label, { color: tokens.foreground, fontFamily: tokens.fontUi }]}>
      {toolbarLabel("Copy selected", language)}
    </Text>
  </Pressable>;
  const menuStyle = [styles.menu, tokens.v2.elevation.overlay, { backgroundColor: tokens.surface0, borderColor: tokens.v2.border }];
  const menu = translatable
    ? <BlockTranslate scope={scope} text={text} tokens={tokens} dismiss={dismiss} copyButton={copyButton} menuStyle={menuStyle} />
    : <View testID="markdown-block-menu" style={menuStyle}>{copyButton}</View>;
  // A press on the menu is its own: the block would take it for a tap or a hold and drop the selection.
  const own = (event: GestureResponderEvent) => event.stopPropagation();
  return pin.motion
    ? <Animated.View testID="markdown-block-menu-slot" style={[styles.slot, pin.motion]} onLayout={pin.onLayout} onTouchStart={own}>{menu}</Animated.View>
    : <View testID="markdown-block-menu-slot" style={styles.slot} onTouchStart={own}>{menu}</View>;
}

/**
 * The selected block's menu stays at the top of a scroller the plugin owns
 * (the block details body, the task details) while the block passes under it,
 * and leaves with the block's end, as a table's copy control does
 * (`table.tsx`); on the native driver, so it moves in the content's frame. The
 * host's timeline gives plugins no scroll events: there it stays at the
 * block's corner.
 */
function usePinnedMenu(block: RefObject<View | null>): { motion?: object; onLayout?(event: LayoutChangeEvent): void } {
  const sticky = useContext(ScrollStickyContext);
  const source = Platform.OS === "web" ? null : sticky?.source ?? null;
  const inset = sticky?.inset ?? 0;
  const [menuHeight, setMenuHeight] = useState(0);
  const [place, setPlace] = useState<{ top: number; height: number } | null>(null);
  const relocate = useCallback(() => {
    const node = block.current;
    if (!source || !node) return;
    source.locate(node, (top) => node.measure((_x, _y, _width, height) => {
      if (!Number.isFinite(top) || !(height > 0)) return;
      setPlace((previous) => previous && Math.abs(previous.top - top) < 0.5 && Math.abs(previous.height - height) < 0.5
        ? previous : { top, height });
    }));
  }, [source, block]);
  useEffect(() => {
    relocate();
    return source?.subscribe(relocate);
  }, [source, relocate]);
  const motion = useMemo(() => source
    ? { transform: [{ translateY: pinnedTranslate(source.scrollY, place, menuHeight, inset, PINNED_GAP) }] }
    : undefined, [source, place, menuHeight, inset]);
  const onLayout = useCallback((event: LayoutChangeEvent) => { setMenuHeight(event.nativeEvent.layout.height); }, []);
  return { motion, onLayout: source ? onLayout : undefined };
}

/** The gap under a scroller's top a pinned table corner keeps (`STICKY_CORNER_GAP`). */
const PINNED_GAP = space.sm;

function BlockTranslate({ scope, text, tokens, dismiss, copyButton, menuStyle }: {
  scope: SelectionTranslationScopeValue;
  text: string;
  tokens: ExtendedThemeTokens;
  dismiss(): void;
  copyButton: React.ReactNode;
  menuStyle: React.ComponentProps<typeof View>["style"];
}) {
  const { language } = useEnhancerPreferences();
  const { view, start } = useSelectionTranslation(scope, text);
  const loading = selectionViewLoading(view);
  // Once shown, the sheet stays through Retry and closes with the selection.
  const [opened, setOpened] = useState(false);
  const sheet = view !== null && (opened || !loading);
  if (sheet && !opened) setOpened(true);
  return <>
    {!sheet ? <View testID="markdown-block-menu" style={menuStyle}>
      {copyButton}
      <View testID="translation-menu-separator" accessible={false} style={[styles.separator, { backgroundColor: tokens.v2.border }]} />
      <Pressable accessibilityRole="button" accessibilityLabel="Translate selected block" accessibilityState={{ busy: loading }}
        style={({ pressed }) => [styles.item, pressed && { backgroundColor: floatPressed(tokens) }]}
        onPress={loading ? undefined : start}>
        {loading ? <SpinnerRing size={MENU_ICON_SIZE} color={tokens.foregroundMuted} testID="selected-block-translate-spinner" />
          : <Icon icon={TRANSLATE_ICON} size={MENU_ICON_SIZE} color={tokens.foregroundMuted} />}
        <Text selectable={false} style={[styles.label, { color: tokens.foreground, fontFamily: tokens.fontUi }]}>
          {toolbarLabel("Translate", language)}
        </Text>
      </Pressable>
    </View> : null}
    {sheet ? <TranslationSheet close={dismiss}>
      <SelectionTranslationPanel original={text} view={view} tokens={tokens} onRetry={start} onClose={dismiss} sheet />
    </TranslationSheet> : null}
  </>;
}

const styles = StyleSheet.create({
  block: { position: "relative" },
  slot: { position: "absolute", top: 0, right: 0, zIndex: 2 },
  menu: { minHeight: 34, padding: 2, borderWidth: StyleSheet.hairlineWidth, borderRadius: 10,
    flexDirection: "row", alignItems: "stretch" },
  separator: { width: StyleSheet.hairlineWidth, height: 12, alignSelf: "center" },
  item: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 7, flexDirection: "row", alignItems: "center", gap: 4 },
  label: { fontSize: 12, fontWeight: "500" },
});
