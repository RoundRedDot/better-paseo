import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ExtendedThemeTokens } from "../components/theme-tokens";
import { DetailsShellContext } from "./contracts";
import { useDetailsPageTop } from "./shell/body-handover";
import type { HostHtmlFrameComponent, HostHtmlFrameHandle } from "./host-frames";
import { BottomFade } from "./chrome/bottom-fade";
import { ZoomBadge } from "./chrome/zoom-badge";
import { ZOOM_BADGE_MS } from "./shell/pinch-zoom";
import { usePublishZoomControls } from "./shell/zoom-controls";
import { PAGE_MAX as MAX, PAGE_MIN as MIN, PAGE_SCRIPT } from "./page-script";

export function PageFrame({ Frame, html, tokens, frameId, onMessage, onScrolledChange }: {
  Frame: HostHtmlFrameComponent;
  html: string;
  tokens: ExtendedThemeTokens;
  frameId: string;
  onMessage?(value: unknown): void;
  onScrolledChange?(scrolled: boolean): void;
}) {
  const controls = useContext(DetailsShellContext)?.zoomControls;
  const frame = useRef<HostHtmlFrameHandle>(null);
  const source = useMemo(() => html + PAGE_SCRIPT, [html]);
  const pageTop = useDetailsPageTop();
  useEffect(() => () => onScrolledChange?.(false), [onScrolledChange]);
  const [size, setSize] = useState(100);
  const [moreBelow, setMoreBelow] = useState(false);
  const [visible, setVisible] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  function showBadge() {
    setVisible(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setVisible(false), ZOOM_BADGE_MS);
  }
  function send(step: -1 | 0 | 1) {
    frame.current?.postMessage({ type: "bp-page-step", step });
    if (visible) showBadge();
  }
  const canDecrease = size > MIN;
  const canIncrease = size < MAX;
  const reset = () => send(0);
  usePublishZoomControls(controls, { size, canDecrease, canIncrease, step: send, reset, showBadge });
  function receive(value: unknown) {
    if (value && typeof value === "object" && "type" in value && value.type === "bp-page-more") {
      if ("more" in value && typeof value.more === "boolean") setMoreBelow(value.more);
      return;
    }
    if (value && typeof value === "object" && "type" in value && value.type === "bp-page-size") {
      if (!("size" in value) || typeof value.size !== "number" || !Number.isInteger(value.size) || value.size < MIN || value.size > MAX) return;
      setSize(value.size);
      if ("pinch" in value && value.pinch === true) showBadge();
      return;
    }
    if (value && typeof value === "object" && "type" in value && value.type === "bp-page-scrolled") {
      if ("scrolled" in value && typeof value.scrolled === "boolean") onScrolledChange?.(value.scrolled);
      return;
    }
    if (value && typeof value === "object" && "type" in value && value.type === "bp-page-top") {
      if ("top" in value && typeof value.top === "boolean") pageTop(value.top);
      return;
    }
    onMessage?.(value);
  }
  return <>
    <Frame ref={frame} html={source} fill scrollEnabled testID={frameId} onMessage={receive} onLoad={() => {
      setSize(100);
      // A new document starts at its top, and its script assumes so.
      pageTop(true);
      onScrolledChange?.(false);
    }} />
    {moreBelow && <BottomFade />}
    {visible && <ZoomBadge page size={size} tokens={tokens} canDecrease={canDecrease} canIncrease={canIncrease}
      onStep={send} onReset={reset} onInteraction={(active) => active ? clearTimeout(timer.current) : showBadge()} />}
  </>;
}
