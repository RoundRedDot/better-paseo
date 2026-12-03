/**
 * The details toolbar's copy buttons: as many as fit side by side, the rest
 * in a "⋯" menu (https://github.com/RoundRedDot/better-paseo/blob/f2ab453297c4ccb88a08e2129af0cb3528c4e628/docs/prototypes/block-details-sheet.md, "复制按钮"). The
 * order is the content's, its first copy the main one, so the fold starts at
 * the last and the first always stays. An empty copy, or one with the label or
 * text of an earlier one, is not offered at all.
 *
 * The buttons are the content's own `ToolbarCopyButton`s; under
 * `CopyOverflowContext` each registers here and draws only while it fits.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import type { ExtendedThemeTokens } from "../../components/theme-tokens";
import { space } from "../../components/theme-tokens";
import { ToolbarButton, type CopyOverflow, type CopyOverflowItem } from "../../ui/toolbar-button";
import { bindDetailsEscape, bindTouchDismiss } from "../../web";
import { useEnhancerPreferences } from "../../preferences";
import { toolbarLabel } from "../../i18n/toolbar-strings";
import { CascadeMenu, type MenuSection } from "../../ui/menu/cascade-menu";
import { MenuPopover } from "../../ui/menu/menu-popover";
import { PointMenu } from "../../ui/menu/point-menu";
import { TasksTypography } from "../../tasks/typography";

interface Registered {
  seq: number;
  read(): CopyOverflowItem;
  /** What `update` last saw, so an unchanged button does not lay the row out again. */
  seen: string;
}

/**
 * Which of `items` a row of `slots` buttons draws, in order: all of them when
 * they fit, else the first `slots − 1` and a "⋯" for the rest. The first is
 * always drawn. Empty items and repeats (same label or text) are dropped first.
 */
export function foldCopies<T extends { label: string; text: string | undefined }>(items: readonly T[], slots: number): { shown: T[]; folded: T[] } {
  const seen = new Set<string>();
  const kept = items.filter((item) => {
    if (item.text !== undefined && item.text.trim() === "") return false;
    if (seen.has(`label:${item.label}`) || (item.text !== undefined && seen.has(`text:${item.text}`))) return false;
    seen.add(`label:${item.label}`);
    if (item.text !== undefined) seen.add(`text:${item.text}`);
    return true;
  });
  if (kept.length <= slots) return { shown: kept, folded: [] };
  const visible = Math.max(1, slots - 1);
  return { shown: kept.slice(0, visible), folded: kept.slice(visible) };
}

/** How many buttons of `button` with `gap` between them fit in `width`; every one when it is not measured yet. */
export function copySlots(width: number | null, button: number, gap: number): number {
  if (width === null) return Number.POSITIVE_INFINITY;
  return Math.max(1, Math.floor((width + gap) / (button + gap)));
}

/** The context the toolbar provides around its copies, and the copies it folded. */
export function useCopyOverflow(slots: number, copiedColor: string): { overflow: CopyOverflow; folded: CopyOverflowItem[] } {
  const items = useRef(new Map<string, Registered>());
  const next = useRef(0);
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((value) => value + 1), []);
  const register = useCallback((key: string, read: () => CopyOverflowItem) => {
    items.current.set(key, { seq: next.current++, read, seen: signature(read()) });
    bump();
    return () => {
      items.current.delete(key);
      bump();
    };
  }, [bump]);
  const update = useCallback((key: string) => {
    const entry = items.current.get(key);
    if (!entry) return;
    const now = signature(entry.read());
    if (now === entry.seen) return;
    entry.seen = now;
    bump();
  }, [bump]);
  return useMemo(() => {
    const ordered = [...items.current.entries()].sort((a, b) => a[1].seq - b[1].seq)
      .map(([key, entry]) => ({ key, ...entry.read() }));
    const { shown, folded } = foldCopies(ordered, slots);
    const drawn = new Set(shown.map((item) => item.key));
    return {
      overflow: {
        register,
        update,
        // A button not registered yet draws, as it would anywhere else.
        shows: (key: string) => !items.current.has(key) || drawn.has(key),
        copiedColor,
      },
      folded,
    };
    // `version` stands for the registered buttons, which live in a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, slots, copiedColor, register, update]);
}

function signature(item: CopyOverflowItem): string {
  return `${item.label}\u0000${item.icon}\u0000${item.text === undefined ? "\u0001" : item.text}`;
}

/**
 * "⋯" and its menu of the copies that did not fit: the plugin's one menu
 * (`ui/menu/`), hung under the button on web and as a popover over the
 * native panel's Modal on iOS and Android.
 */
export function CopyOverflowMenu({ items, tokens, timeline = false, onOpenChange }: {
  items: readonly CopyOverflowItem[];
  tokens: ExtendedThemeTokens;
  timeline?: boolean;
  onOpenChange?(open: boolean): void;
}) {
  const [open, setOpen] = useState(false);
  // Native: where the menu hangs, the button's bottom right in the window.
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  const [buttonHeight, setButtonHeight] = useState(0);
  const anchorRef = useRef<View>(null);
  const { language } = useEnhancerPreferences();
  const close = useCallback(() => { setOpen(false); setPoint(null); }, []);
  useEffect(() => {
    if (items.length === 0) close();
  }, [items.length, close]);
  useLayoutEffect(() => {
    if (!open || !onOpenChange) return;
    onOpenChange(true);
    return () => onOpenChange(false);
  }, [open, onOpenChange]);
  // Web: a scroll of the panel closes it too; the menu takes a press outside and Escape.
  useLayoutEffect(() => {
    if (!open || timeline || Platform.OS !== "web") return;
    const releaseOutside = bindTouchDismiss(anchorRef.current, close, { allowInsideScroll: true });
    const releaseEscape = bindDetailsEscape(anchorRef.current, close);
    return () => { releaseOutside(); releaseEscape(); };
  }, [open, timeline, close]);
  if (items.length === 0) return null;
  const theme = tokens.hostTheme;
  const sections: MenuSection[] = [{ key: "copies", items: items.map((item) => ({
    key: item.label, label: toolbarLabel(item.label, language), icon: item.icon, onSelect: item.copy,
  })) }];
  const toggle = () => {
    if (open) { close(); return; }
    if (timeline) {
      anchorRef.current?.measureInWindow((x, y, width, height) => {
        setPoint({ x: x + width, y: y + height });
        setOpen(true);
      });
      return;
    }
    setOpen(true);
    if (Platform.OS !== "web") anchorRef.current?.measureInWindow((x, y, width, height) => setPoint({ x: x + width, y: y + height }));
  };
  return (
    <View ref={anchorRef} collapsable={false} testID={timeline ? "timeline-copy-overflow" : "details-copy-overflow"} style={styles.anchor}
      onLayout={(event) => setButtonHeight(event.nativeEvent.layout.height)}>
      <ToolbarButton icon="MoreVertical" label="More" checked={open} onPress={toggle} tokens={tokens} align="end" />
      {open ? <TasksTypography theme={theme}>
        {timeline && point ? (
          <PointMenu point={point} sections={sections} theme={theme} width={MENU_WIDTH}
            closeLabel={toolbarLabel("Close menu", language)} testID="timeline-copy-menu" onClose={close} />
        ) : Platform.OS === "web" ? (
          <CascadeMenu sections={sections} theme={theme} width={MENU_WIDTH} fitContent top={buttonHeight + space.xs} align="right"
            anchorRef={anchorRef} ownsKeys onClose={close} testID="details-copy-menu" />
        ) : point ? (
          // A native panel is a Modal already; only another one can rise over it and take the press outside.
          <MenuPopover point={point} sections={sections} theme={theme} closeLabel={toolbarLabel("Close menu", language)} testID="details-copy-menu" onClose={close} />
        ) : null}
      </TasksTypography> : null}
    </View>
  );
}

const MENU_WIDTH = 220;

const styles = StyleSheet.create({
  anchor: { position: "relative", flexShrink: 0, zIndex: 2 },
});
