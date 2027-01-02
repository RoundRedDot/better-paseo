/**
 * The window the panel draws in, and the form it takes there (design 5.1).
 * The stage follows the window at once, so a panel never sits outside it;
 * the form is chosen again only once the window has held its size for
 * 150 ms, so dragging a window's edge does not flip it between forms.
 *
 * The host list's bounds keep the panel inside its timeline pane.
 * A probe in the timeline remeasures when the pane changes independently of
 * the window (for example when the host sidebar opens).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, useWindowDimensions, type View } from "react-native";
import type { DetailsForm } from "../contracts";
import { DETAILS_BREAKPOINTS, SIDEBAR_SURFACE_SELECTOR, detailsForm, type StageRect } from "../layout-model";
import { DETAILS_MOTION } from "./motion";
import { TABLET_SHEET } from "../../ui/tokens/sheet";
import type { HostList } from "./timeline-sync";

export interface DetailsLayout {
  stage: { width: number; height: number; sideSpace?: number; gutter?: number; viewportTop?: number; viewportBottom?: number; scrimTop?: number; scrimFrame?: StageRect };
  form: DetailsForm;
  ready: boolean;
  sidebarChat: boolean;
  left: number;
  boardTop?: number;
  measure(): void;
}

/** The host's native timeline viewport, outside the row's padding and max width. */
function nativeTimelineViewport(probe: View | null | undefined) {
  let timeline: DOMRect | undefined;
  let sidebar: DOMRect | undefined;
  for (let parent = probe?.parentElement; parent; parent = parent.parentElement) {
    if (!timeline && parent.id === "agent-chat-scroll-native-virtualized") {
      timeline = parent.getBoundingClientRect();
    }
    if (parent.id === "tasks-board-sidebar") {
      sidebar = parent.getBoundingClientRect();
      break;
    }
    // The embedded chat is inset inside the sheet. Its list only sets the expansion limit.
    if (parent.id === "tasks-board-sheet-clip") {
      const clip = parent.getBoundingClientRect();
      return {
        sidebar,
        viewport: {
          left: clip.left - TABLET_SHEET.sideGap,
          right: clip.right + TABLET_SHEET.sideGap,
          top: (timeline?.top ?? clip.top) - clip.top,
          boardTop: clip.top,
          boardHeight: clip.bottom + TABLET_SHEET.bottomGap - clip.top,
        },
      };
    }
  }
  return { sidebar, viewport: timeline && { left: timeline.left, right: timeline.right, top: timeline.top, boardTop: undefined, boardHeight: undefined } };
}

export function useDetailsLayout(pointer: boolean, host: HostList | null, reserveTimeline = false, probe?: React.RefObject<View | null>): DetailsLayout {
  const { width, height } = useWindowDimensions();
  const [settled, setSettled] = useState({ width, height });
  const [measurement, setMeasurement] = useState<{
    bounds: { left: number; right: number; contentRight?: number; canReserveTimeline?: boolean; content?: boolean; sidebarChat: boolean; boardTop?: number; boardHeight?: number; viewportTop?: number; viewportBottom?: number; scrimTop?: number; scrimFrame?: StageRect } | null; ready: boolean;
  }>({ bounds: null, ready: false });
  const measure = useCallback(() => {
    // Portrait phone drawers always span the full window (left: 0, width: window.width),
    // so measuring the timeline pane would only trigger an async mid-slide re-render.
    if (Platform.OS !== "web" && width < DETAILS_BREAKPOINTS.drawerLeave) return;
    const node = probe?.current;
    const native = Platform.OS !== "web" ? nativeTimelineViewport(node) : null;
    const viewport = !host || native?.viewport?.boardTop !== undefined ? native?.viewport : null;
    const read = viewport ? Promise.resolve(viewport) : host ? host.viewport() : Platform.OS !== "web" && node
      ? new Promise<{ left: number; right: number }>((resolve) => {
        node.measureInWindow((x, _y, paneWidth) => resolve({ left: x, right: x + paneWidth }));
      }) : null;
    if (!read) return;
    void read.then((box) => {
      if (box?.left === undefined || box.right === undefined) {
        setMeasurement((current) => current.ready ? current : { ...current, ready: true });
        return;
      }
      const element = node as unknown as HTMLElement | null;
      const preview = Platform.OS === "web" && pointer && element?.closest?.('[data-testid="detail-chat"]');
      const sidebar = preview ? element?.closest?.("[data-bcdetailchat]") : null;
      const sidebarChat = !!sidebar;
      // The sidebar's own surface, padding included: its popup scrim covers all of it.
      const sidebarSurface = sidebar ? sidebar.closest?.(SIDEBAR_SURFACE_SELECTOR) ?? sidebar : null;
      const sidebarBox = sidebarSurface?.getBoundingClientRect?.();
      // A nested scroller can be narrower than the conversation that owns the panel.
      const chat = sidebar && preview ? preview.getBoundingClientRect() : null;
      const left = Math.max(0, chat?.left ?? (viewport ? box.left : Math.ceil(box.left)));
      const right = Math.min(width, chat?.right ?? (viewport ? box.right : Math.floor(box.right)));
      if (right <= left) {
        setMeasurement((current) => current.ready ? current : { ...current, ready: true });
        return;
      }
      const contentRight = "contentRight" in box ? box.contentRight : undefined;
      const canReserveTimeline = "canReserveTimeline" in box ? box.canReserveTimeline : undefined;
      const content = !host && !viewport;
      // Cover the preview header too so Back dismisses the panel before leaving the chat.
      const scrimTop = Platform.OS === "web" && "top" in box ? sidebarBox?.top ?? box.top : undefined;
      const scrimFrame = native?.sidebar
        ? { left: native.sidebar.left - left, top: 0, width: native.sidebar.right - native.sidebar.left, height }
        : sidebarBox && typeof sidebarBox.left === "number" && typeof sidebarBox.top === "number"
        && typeof sidebarBox.width === "number" && typeof sidebarBox.height === "number"
        ? { left: sidebarBox.left - left, top: sidebarBox.top, width: sidebarBox.width, height: sidebarBox.height }
        : undefined;
      const viewportTop = (Platform.OS !== "web" || preview) && "top" in box ? box.top : undefined;
      const rawBottom = Platform.OS === "web" && preview
        ? (typeof chat?.bottom === "number" ? chat.bottom : "bottom" in box ? box.bottom : undefined)
        : undefined;
      const viewportBottom = rawBottom !== undefined && rawBottom > 0 ? Math.min(height, rawBottom) : undefined;
      const { boardTop, boardHeight } = viewport ?? {};
      setMeasurement((current) => current.ready && current.bounds?.left === left && current.bounds.right === right
        && current.bounds.boardTop === boardTop && current.bounds.boardHeight === boardHeight
        && current.bounds.sidebarChat === sidebarChat && current.bounds.contentRight === contentRight
        && current.bounds.canReserveTimeline === canReserveTimeline && current.bounds.content === content
        && current.bounds.viewportTop === viewportTop && current.bounds.viewportBottom === viewportBottom && current.bounds.scrimTop === scrimTop
        && current.bounds.scrimFrame?.left === scrimFrame?.left && current.bounds.scrimFrame?.top === scrimFrame?.top
        && current.bounds.scrimFrame?.width === scrimFrame?.width && current.bounds.scrimFrame?.height === scrimFrame?.height
        ? current : { bounds: { left, right, boardTop, boardHeight, sidebarChat, contentRight, canReserveTimeline, content, viewportTop, viewportBottom, scrimTop, scrimFrame }, ready: true });
    });
  }, [host, probe, width, height, pointer]);
  useEffect(measure, [measure, height]);
  useEffect(() => host?.observeResize?.(measure), [host, measure]);
  useEffect(() => {
    if (settled.width === width && settled.height === height) return;
    const timer = setTimeout(() => setSettled({ width, height }), DETAILS_MOTION.resizeSettleMs);
    return () => clearTimeout(timer);
  }, [width, height, settled.width, settled.height]);
  const bounds = measurement.bounds;
  const left = Math.min(bounds?.left ?? 0, width);
  const paneWidth = Math.max(0, Math.min(bounds?.right ?? width, width) - left);
  const sidebar = width - paneWidth;
  // Work details can reserve space in the timeline; other details use its empty gutter.
  const sideSpace = Platform.OS === "web" && pointer
    ? reserveTimeline && bounds?.canReserveTimeline
      ? Math.max(0, paneWidth - 400)
      : Math.max(0, Math.floor(Math.min(bounds?.right ?? width, width) - (bounds?.contentRight ?? width)))
    : undefined;
  // The current form widens each boundary by the 16 band, so it is the previous choice's input.
  const current = useRef<DetailsForm | null>(null);
  const form = useMemo(() => {
    const next = detailsForm({ width: settled.width, height: settled.height, sidebar, pointer, sideSpace }, current.current);
    current.current = next;
    return next;
  }, [settled.width, settled.height, sidebar, pointer, sideSpace]);
  // A wide native window can still contain a narrow board chat. Do not start a
  // side entrance until the pane has had a chance to select the floating form.
  const needsPane = width >= DETAILS_BREAKPOINTS.sideEnter && (Platform.OS === "web"
    ? pointer && !!host
    : height >= DETAILS_BREAKPOINTS.landscapeEnterHeight);
  const ready = !needsPane || measurement.ready;
  const gutter = bounds?.content || bounds?.sidebarChat ? 0 : Platform.OS === "web" ? undefined : TABLET_SHEET.sideGap;
  const board = form === "floating" && bounds?.boardTop !== undefined ? bounds : null;
  return { boardTop: board?.boardTop, stage: { width: paneWidth, height: board?.boardHeight ?? height, sideSpace, gutter, viewportTop: bounds?.viewportTop, viewportBottom: bounds?.viewportBottom, scrimTop: bounds?.scrimTop, scrimFrame: bounds?.scrimFrame }, left, form, ready, sidebarChat: bounds?.sidebarChat === true, measure };
}
