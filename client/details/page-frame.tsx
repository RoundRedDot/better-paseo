import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ExtendedThemeTokens } from "../components/theme-tokens";
import { DetailsShellContext } from "./contracts";
import type { HostHtmlFrameComponent, HostHtmlFrameHandle } from "./host-frames";
import { ZoomBadge } from "./chrome/zoom-badge";
import { ZOOM_BADGE_MS } from "./shell/pinch-zoom";
import { usePublishZoomControls } from "./shell/zoom-controls";

const MIN = 50;
const MAX = 300;

// Keep the page's layout viewport and script state intact. Both pinch and
// button commands run in the frame, so even rapid steps use the last scale.
const pageScript = `<script>
(function () {
  const style = document.createElement("style");
  document.head.appendChild(style);
  let size = 100;
  function apply(next, x, y, pinch) {
    next = Math.max(${MIN}, Math.min(${MAX}, Math.round(next)));
    const ratio = next / size;
    const left = (window.scrollX + x) * ratio - x;
    const top = (window.scrollY + y) * ratio - y;
    size = next;
    style.textContent = size === 100 ? "" :
      "html{transform-origin:0 0!important;transform:scale(" + size / 100 + ")!important;overflow:auto!important;scroll-behavior:auto!important}";
    window.scrollTo(left, top);
    window.parent.postMessage({ type: "bp-page-size", size, pinch }, "*");
  }
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent || event.data?.type !== "bp-page-step") return;
    const step = event.data.step;
    if (step !== 0 && step !== 1 && step !== -1) return;
    apply(step ? size + step * 10 : 100, window.innerWidth / 2, window.innerHeight / 2, false);
  });
  let start = null;
  function distance(a, b) {
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  }
  window.addEventListener("touchstart", function (event) {
    if (event.touches.length !== 2) return;
    event.preventDefault();
    const [a, b] = event.touches;
    start = { size, distance: distance(a, b) };
  }, { passive: false });
  window.addEventListener("touchmove", function (event) {
    if (!start?.distance || event.touches.length !== 2) return;
    event.preventDefault();
    const [a, b] = event.touches;
    apply(start.size * distance(a, b) / start.distance, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2, true);
  }, { passive: false });
  function end() { start = null; }
  window.addEventListener("touchend", end);
  window.addEventListener("touchcancel", end);
})();
</script>`;

export function PageFrame({ Frame, html, tokens, frameId, onMessage }: {
  Frame: HostHtmlFrameComponent;
  html: string;
  tokens: ExtendedThemeTokens;
  frameId: string;
  onMessage?(value: unknown): void;
}) {
  const controls = useContext(DetailsShellContext)?.zoomControls;
  const frame = useRef<HostHtmlFrameHandle>(null);
  const source = useMemo(() => html + pageScript, [html]);
  const [size, setSize] = useState(100);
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
    if (value && typeof value === "object" && "type" in value && value.type === "bp-page-size") {
      if (!("size" in value) || typeof value.size !== "number" || !Number.isInteger(value.size) || value.size < MIN || value.size > MAX) return;
      setSize(value.size);
      if ("pinch" in value && value.pinch === true) showBadge();
      return;
    }
    onMessage?.(value);
  }
  return <>
    <Frame ref={frame} html={source} fill scrollEnabled testID={frameId} onMessage={receive} onLoad={() => setSize(100)} />
    {visible && <ZoomBadge page size={size} tokens={tokens} canDecrease={canDecrease} canIncrease={canIncrease}
      onStep={send} onReset={reset} onInteraction={(active) => active ? clearTimeout(timer.current) : showBadge()} />}
  </>;
}
