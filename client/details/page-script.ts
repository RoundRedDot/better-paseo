/**
 * The script `PageFrame` appends to an embedded page: zoom by pinch and by
 * the toolbar, and the page's top report for the drawer.
 */

/** The page zoom range, in percent. */
export const PAGE_MIN = 50;
export const PAGE_MAX = 300;

// Keep the page's layout viewport and script state intact. Both pinch and
// button commands run in the frame, so even rapid steps use the last scale.
//
// The page also tells the drawer whether it sits at its top (`bp-page-top`):
// the drawer cannot see the page's scroll, and took a pull down on a page
// scrolled halfway as its own. At its top means neither the window nor any
// scroller around the touched element has scrolled down. The answer is the
// one as the finger went down, held until every finger lifts: a pull that
// scrolls the page back to its top stays the page's, rather than handing the
// drawer a jump of the whole travel midway.
export const PAGE_SCRIPT = `<script>
(function () {
  const style = document.createElement("style");
  document.head.appendChild(style);
  let size = 100;
  function apply(next, x, y, pinch) {
    next = Math.max(${PAGE_MIN}, Math.min(${PAGE_MAX}, Math.round(next)));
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
  // Drag handover holds its top reading until lift. The toolbar follows the live scroll.
  let scrolled = false;
  document.addEventListener("scroll", function () {
    const next = !atTop();
    if (next === scrolled) return;
    scrolled = next;
    window.parent.postMessage({ type: "bp-page-scrolled", scrolled }, "*");
  }, { capture: true, passive: true });
  let moreBelow;
  function reportBottom() {
    const root = document.scrollingElement || document.body;
    const more = root.scrollHeight - window.innerHeight - window.scrollY > 1;
    if (more === moreBelow) return;
    moreBelow = more;
    window.parent.postMessage({ type: "bp-page-more", more }, "*");
  }
  window.addEventListener("load", reportBottom);
  window.addEventListener("resize", reportBottom);
  document.addEventListener("scroll", reportBottom, { passive: true });
  if (window.ResizeObserver) new window.ResizeObserver(reportBottom).observe(document.body);
  let touched = null;
  let held = false;
  let sent = true;
  function atTop() {
    if (window.scrollY > 0.5) return false;
    for (let node = touched && touched.nodeType === 1 ? touched : document.body; node; node = node.parentElement) {
      if (node.scrollTop > 0.5) return false;
    }
    return true;
  }
  function report() {
    if (held) return;
    const top = atTop();
    if (top === sent) return;
    sent = top;
    window.parent.postMessage({ type: "bp-page-top", top }, "*");
  }
  document.addEventListener("scroll", report, { capture: true, passive: true });
  window.addEventListener("touchstart", function (event) {
    if (held) return;
    touched = event.target;
    report();
    held = true;
  }, { capture: true, passive: true });
  function lift(event) {
    if (event.touches.length > 0) return;
    held = false;
    report();
  }
  window.addEventListener("touchend", lift, { capture: true, passive: true });
  window.addEventListener("touchcancel", lift, { capture: true, passive: true });
})();
</script>`;
