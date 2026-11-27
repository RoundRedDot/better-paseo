import { useEffect, useRef, useState, type RefObject } from "react";
import { Platform } from "react-native";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { openBlockMenu, type BlockMenuItem } from "./block-menu";

/** What a right click opened: a menu for the whole block, or for a selection inside it. */
export type BlockMenuTarget = "block" | "selection";

/**
 * Web: a right click on the element opens `menu(point)`'s rows in place of
 * the browser's menu, and the hook reports what the open menu acts on, for
 * the block to mark itself. Shift with the right click keeps the browser's
 * own menu; no rows keep it too.
 *
 * The right press itself is held back: on macOS it would select the word
 * under the pointer, which would replace the reader's selection and raise
 * the selection bar.
 */
export function useBlockContextMenu(ref: RefObject<unknown>, tokens: ExtendedThemeTokens,
  menu: (point: { x: number; y: number }) => { items: BlockMenuItem[]; target: BlockMenuTarget } | null): BlockMenuTarget | null {
  const [target, setTarget] = useState<BlockMenuTarget | null>(null);
  const latest = useRef({ tokens, menu });
  latest.current = { tokens, menu };
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const element = ref.current as HTMLElement | null;
    if (typeof element?.addEventListener !== "function") return;
    let close: (() => void) | null = null;
    const onMouseDown = (event: MouseEvent) => {
      if (event.button === 2 && !event.shiftKey) event.preventDefault();
    };
    const onContextMenu = (event: MouseEvent) => {
      // A control inside that handled the click itself (a table's cell drag) keeps it.
      if (event.shiftKey || event.defaultPrevented) return;
      const point = { x: event.clientX, y: event.clientY };
      const opened = latest.current.menu(point);
      if (!opened || opened.items.length === 0) return;
      event.preventDefault();
      // A block nested in another opens one menu, the innermost.
      event.stopPropagation();
      setTarget(opened.target);
      const own = openBlockMenu(point, opened.items, latest.current.tokens, () => {
        if (close === own) close = null;
        setTarget(null);
      });
      close = own;
    };
    element.addEventListener("mousedown", onMouseDown);
    element.addEventListener("contextmenu", onContextMenu);
    return () => {
      element.removeEventListener("mousedown", onMouseDown);
      element.removeEventListener("contextmenu", onContextMenu);
      close?.();
    };
  }, [ref]);
  return target;
}
