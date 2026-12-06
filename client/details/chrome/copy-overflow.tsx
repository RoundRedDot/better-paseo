/**
 * The details toolbar's foldable buttons: the content's copies (https://github.com/RoundRedDot/better-paseo/blob/f2ab453297c4ccb88a08e2129af0cb3528c4e628/docs/prototypes/block-details-sheet.md, "复制按钮"),
 * its render / raw toggle and its translate button. They draw side by side
 * while the whole row fits; once it does not, all of them go into one "⋯"
 * menu, so the row keeps the controls that read in place (wrap, text size, a
 * pager). An empty copy, or one with the label or text of an earlier one, is
 * not offered at all.
 *
 * The buttons are the content's own `ToolbarCopyButton`s, `ToolbarFoldButton`s
 * and timeline translate button; under `CopyOverflowContext` each registers
 * here and draws only while the row fits.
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

/** What a toolbar's foldable buttons come to, after empty and repeated copies are dropped. */
export interface FoldCounts {
  /** Toggles of what the body shows (render / raw). */
  views: number;
  copies: number;
  /** 1 while the translate button registers. */
  translate: number;
}

/**
 * The details toolbar's foldable buttons. `all` folds every one of them into
 * "⋯" (the toolbar has no room for them side by side); otherwise each draws
 * in place. Empty and repeated copies are never drawn.
 */
export function foldToolbar<T extends { label: string; text: string | undefined; kind?: "view" | "translate" }>(items: readonly T[], all: boolean): { shown: T[]; folded: T[]; counts: FoldCounts } {
  const views = items.filter((item) => item.kind === "view");
  const translate = items.filter((item) => item.kind === "translate").slice(0, 1);
  const copies = foldCopies(items.filter((item) => item.kind === undefined), Number.POSITIVE_INFINITY).shown;
  const counts = { views: views.length, copies: copies.length, translate: translate.length };
  // The menu lists what the body shows, then the copies, then the translation.
  const kept = [...views, ...copies, ...translate];
  return all ? { shown: [], folded: kept, counts } : { shown: kept, folded: [], counts };
}

/**
 * The registry the toolbar provides around its buttons: what registered, in
 * order, and the context its buttons read whether they draw from, given
 * whether everything folds.
 */
export function useCopyOverflow(copiedColor: string): {
  counts: FoldCounts;
  resolve(all: boolean): { overflow: CopyOverflow; folded: CopyOverflowItem[] };
} {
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
  const ordered = useMemo(() => [...items.current.entries()].sort((a, b) => a[1].seq - b[1].seq)
    // The press reads the button's latest action, which may change without a new signature.
    .map(([key, entry]) => ({ key, ...entry.read(), copy: () => entry.read().copy() })),
  // `version` stands for the registered buttons, which live in a ref.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [version]);
  const counts = useMemo(() => foldToolbar(ordered, false).counts, [ordered]);
  const resolved = useMemo(() => {
    const make = (all: boolean) => {
      const { shown, folded } = foldToolbar(ordered, all);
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
    };
    return { false: make(false), true: make(true) };
  }, [ordered, copiedColor, register, update]);
  return { counts, resolve: (all) => resolved[all ? "true" : "false"] };
}

function signature(item: CopyOverflowItem): string {
  return `${item.label}\u0000${item.icon}\u0000${item.text === undefined ? "\u0001" : item.text}`;
}

/**
 * "⋯" and its menu of the buttons that did not fit (copies, and in the
 * details toolbar the render / raw toggle and the translate button): the plugin's one menu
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
  const sections: MenuSection[] = (["view", undefined, "translate"] as const).map((kind) => ({
    key: kind ?? "copies",
    items: items.filter((item) => item.kind === kind).map((item) => ({
      key: item.label, label: toolbarLabel(item.label, language), icon: item.leading ? undefined : item.icon,
      leading: item.leading, onSelect: item.copy,
    })),
  })).filter((section) => section.items.length > 0);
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
