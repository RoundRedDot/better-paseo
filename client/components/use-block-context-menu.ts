import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Platform } from "react-native";

export interface BlockMenuRequest<T> { point: { x: number; y: number }; data: T }

/**
 * Web: a right click on the element asks `read(point)` what the menu would
 * act on; anything but null opens it in place of the browser's menu. Shift
 * with the right click keeps the browser's own menu.
 *
 * The right press itself is held back: on macOS it would select the word
 * under the pointer, which would replace the reader's selection and raise
 * the selection bar.
 */
export function useBlockContextMenu<T>(ref: RefObject<unknown>, read: (point: { x: number; y: number }) => T | null): [BlockMenuRequest<T> | null, () => void] {
  const [request, setRequest] = useState<BlockMenuRequest<T> | null>(null);
  const latest = useRef(read);
  latest.current = read;
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const element = ref.current as HTMLElement | null;
    if (typeof element?.addEventListener !== "function") return;
    const onMouseDown = (event: MouseEvent) => {
      if (event.button === 2 && !event.shiftKey) event.preventDefault();
    };
    const onContextMenu = (event: MouseEvent) => {
      // A control inside that handled the click itself (a table's cell drag) keeps it.
      if (event.shiftKey || event.defaultPrevented) return;
      const point = { x: event.clientX, y: event.clientY };
      const data = latest.current(point);
      if (data === null) return;
      event.preventDefault();
      event.stopPropagation();
      setRequest({ point, data });
    };
    element.addEventListener("mousedown", onMouseDown);
    element.addEventListener("contextmenu", onContextMenu);
    return () => {
      element.removeEventListener("mousedown", onMouseDown);
      element.removeEventListener("contextmenu", onContextMenu);
    };
  }, [ref]);
  const close = useCallback(() => setRequest(null), []);
  return [request, close];
}
