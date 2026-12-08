/**
 * A rendered element as a PNG on the clipboard, for "Copy as image" on web.
 *
 * The element is cloned with every computed style written inline, wrapped in
 * an SVG `foreignObject` and drawn onto a canvas, so the picture keeps the
 * browser's own layout: wrapped cells, code chips, bold headers. The SVG is
 * an image with no access to the page's style sheets, which is why the styles
 * travel inline; the embedded faces travel as their `@font-face` rules, and the
 * host's system font stacks resolve as they do on the page. Native has no DOM,
 * so the entry that calls this is shown on web only.
 */

/** Clear room around the table and its shadow. */
export const IMAGE_PADDING = 20;
/** The canvas edge browsers still draw; a taller table is drawn at a lower scale. */
const MAX_CANVAS_SIDE = 16384;
/** The embedded faces' style element (`embed-fonts.ts`). */
const FONT_STYLE_ID = "better-paseo-fonts";

export interface ImageOptions {
  /** Fill inside the element's rounded frame. */
  background: string;
  /** A dark theme, whose card shadow is deeper (`CARD_SHADOW`). */
  dark?: boolean;
  padding?: number;
  /** Device pixels per CSS pixel; at least 2, so the text stays sharp when pasted. */
  scale?: number;
  /** Direct children to draw in order, for a vertical stack such as selected table rows. */
  children?: readonly HTMLElement[];
}

/** Whether this runtime can put an image on the clipboard. */
export function canCopyImage(): boolean {
  return typeof document !== "undefined"
    && typeof navigator !== "undefined"
    && typeof navigator.clipboard?.write === "function"
    && typeof ClipboardItem !== "undefined";
}

/**
 * The scale the canvas is drawn at: the requested one, lowered so neither
 * side passes what a browser canvas can hold.
 */
export function imageScale(width: number, height: number, requested: number): number {
  const longest = Math.max(width, height, 1);
  return Math.max(0.1, Math.min(requested, MAX_CANVAS_SIDE / longest));
}

/**
 * Copies the element's picture. The PNG is handed to `ClipboardItem` as a
 * promise, so the write starts inside the click's user activation and the
 * rendering finishes after it.
 */
export async function copyElementImage(element: HTMLElement, options: ImageOptions): Promise<void> {
  if (!canCopyImage()) throw new Error("Image copy is unavailable");
  await navigator.clipboard.write([new ClipboardItem({ "image/png": renderElementPng(element, options) })]);
}

export async function renderElementPng(element: HTMLElement, options: ImageOptions): Promise<Blob> {
  const doc = element.ownerDocument;
  const view = doc.defaultView;
  if (!view) throw new Error("The element is not in a window");
  const padding = options.padding ?? IMAGE_PADDING;
  const children = options.children;
  const clone = cloneWithStyles(element, view, children) as HTMLElement;
  // The frame's own border is dropped and redrawn on the canvas as a device-pixel hairline,
  // like a task card's (`StyleSheet.hairlineWidth`): a CSS border is at least 1 px, two on a
  // 2x picture, and blurs against the shadow. The picture is the frame's inside, laid out as on the page.
  const edge = clone.style.borderTopColor;
  const side = (name: string) => parseFloat(clone.style.getPropertyValue(`border-${name}-width`)) || 0;
  const across = side("left") + side("right");
  const down = side("top") + side("bottom");
  const outlined = across + down > 0;
  clone.style.setProperty("border-width", "0");
  clone.style.setProperty("box-sizing", "border-box");
  const width = Math.ceil(element.offsetWidth - across);
  clone.style.setProperty("width", `${width}px`);
  let height = Math.ceil(element.offsetHeight - down);
  if (children) {
    height = Math.ceil(children.reduce((sum, child) => sum + child.getBoundingClientRect().height, 0));
    clone.style.setProperty("height", "auto");
  } else {
    clone.style.setProperty("height", `${height}px`);
  }
  // The element's place on the page does not belong in the picture.
  clone.style.setProperty("margin", "0");
  clone.style.setProperty("position", "static");
  clone.style.setProperty("transform", "none");
  clone.style.setProperty("background-color", options.background);
  const fonts = doc.getElementById(FONT_STYLE_ID)?.textContent ?? "";
  const fullWidth = width + padding * 2;
  const fullHeight = height + padding * 2;
  const scale = imageScale(fullWidth, fullHeight, options.scale ?? Math.max(2, view.devicePixelRatio || 1));
  // The SVG is rasterised at its own size, so it is sized in output pixels and
  // scaled by its viewBox: drawn at 1x and stretched, the text and edges blur.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width * scale)}" height="${Math.round(height * scale)}"`
    + ` viewBox="0 0 ${width} ${height}">`
    + `<foreignObject x="0" y="0" width="${width}" height="${height}">`
    + (fonts ? `<style xmlns="http://www.w3.org/1999/xhtml">${escapeXml(fonts)}</style>` : "")
    + new view.XMLSerializer().serializeToString(clone)
    + "</foreignObject></svg>";
  const image = new view.Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();

  const canvas = doc.createElement("canvas");
  canvas.width = Math.round(fullWidth * scale);
  canvas.height = Math.round(fullHeight * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No 2D canvas");
  context.scale(scale, scale);
  const radius = cornerRadius(clone);
  drawCardBacking(context, padding, width, height, radius, scale, options.background, options.dark === true);
  context.drawImage(image, padding, padding, width, height);
  if (outlined && edge) drawHairline(context, padding, width, height, radius, scale, edge);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The canvas gave no PNG"))), "image/png");
  });
}

/** The frame's corner radius in CSS px, read from the inlined computed style. */
function cornerRadius(clone: HTMLElement): number {
  const radius = parseFloat(clone.style.borderTopLeftRadius);
  return Number.isFinite(radius) ? radius : 0;
}

/** A task card's resting shadow (`CARD_SHADOW.*.rest`: 0 1px 2px). */
const CARD_SHADOW_COLOR = { light: "rgba(0, 0, 0, 0.06)", dark: "rgba(0, 0, 0, 0.18)" } as const;

function roundedRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  context.beginPath();
  if (typeof context.roundRect === "function") context.roundRect(x, y, width, height, Math.max(0, radius));
  else context.rect(x, y, width, height);
}

/**
 * The card's body under the picture: the fill backs the antialiased corners,
 * and its shadow is a task card's, cast by this clean shape rather than by
 * the picture's edge.
 */
function drawCardBacking(
  context: CanvasRenderingContext2D,
  padding: number,
  width: number,
  height: number,
  radius: number,
  scale: number,
  fill: string,
  dark: boolean,
): void {
  context.save();
  context.fillStyle = fill;
  // Canvas shadow properties are measured in output pixels, independent of the transform.
  context.shadowColor = CARD_SHADOW_COLOR[dark ? "dark" : "light"];
  context.shadowBlur = 2 * scale;
  context.shadowOffsetX = 0;
  context.shadowOffsetY = 1 * scale;
  roundedRect(context, padding, padding, width, height, radius);
  context.fill();
  context.restore();
}

/**
 * The frame's outline, one device pixel wide on the pixel grid: in output
 * pixels, centred half a pixel inside the frame's edge, so it never blurs
 * across two pixels.
 */
function drawHairline(
  context: CanvasRenderingContext2D,
  padding: number,
  width: number,
  height: number,
  radius: number,
  scale: number,
  color: string,
): void {
  const x = Math.round(padding * scale);
  const y = Math.round(padding * scale);
  const right = Math.round((padding + width) * scale);
  const bottom = Math.round((padding + height) * scale);
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.strokeStyle = color;
  context.lineWidth = 1;
  roundedRect(context, x + 0.5, y + 0.5, right - x - 1, bottom - y - 1, radius * scale - 0.5);
  context.stroke();
  context.restore();
}

/**
 * A deep copy with each element's computed style inline. Class names and ids
 * are dropped: no style sheet reaches the SVG, and an id would only collide.
 */
function cloneWithStyles(source: Node, view: Window, children?: readonly Node[]): Node {
  if (source.nodeType !== 1) return source.cloneNode(false);
  const element = source as Element;
  const clone = element.cloneNode(false) as Element;
  clone.removeAttribute("class");
  clone.removeAttribute("id");
  const computed = view.getComputedStyle(element);
  let css = "";
  for (let index = 0; index < computed.length; index++) {
    const name = computed[index]!;
    css += `${name}:${computed.getPropertyValue(name)};`;
  }
  clone.setAttribute("style", css);
  // Interaction-only backgrounds belong to the live view, not the PNG.
  if (clone.hasAttribute("data-image-omit-background")) {
    (clone as HTMLElement).style.removeProperty("background-color");
    clone.removeAttribute("data-image-omit-background");
  }
  for (const child of children ?? element.childNodes) {
    clone.appendChild(cloneWithStyles(child, view));
  }
  return clone;
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
