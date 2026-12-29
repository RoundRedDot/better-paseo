import { capsuleCells } from "../ui/capsule-cells";
import { composerQuoteText } from "../ui/chat-composer";
import { useEffect } from "react";
import { Platform } from "react-native";
import type { TextProps, ViewProps } from "react-native";
import { copyText } from "@getpaseo/plugin/client/ui";
import { radiusV2 } from "./theme-tokens";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { FLOAT, FLOAT_EASE, floatHover, floatPressed, floatShadow, PREVIEW_HEADER, PREVIEW_ICON_STROKE } from "../ui/tokens/float";
import { previewPanelCss, previewPanelVars, watchPreviewScroll } from "../ui/preview-panel-dom";
import { UI_SCALE } from "../ui/tokens/typography";
import { CARD_SHADOW } from "../ui/tokens/card";
import { getEnhancerPreferences } from "../preferences";
import { toolbarLabel } from "../i18n/toolbar-strings";
import { resolveLanguage } from "../i18n/settings-strings";
import { translationOffered as translationSettingsOffered, translationSettingsSync } from "../translation/settings-store";
import {
  SELECTION_SCOPE_ATTRIBUTES,
  createSelectionTranslation,
  selectionScopeForElement,
  watchSelectionScopeElements,
  selectionViewMessage,
  selectionViewRetryable,
  selectionViewText,
  type SelectionTranslation,
  type SelectionTranslationScopeValue,
  type SelectionTranslationView,
} from "../translation/selection";
import { selectionViewTitle } from "../translation/view-text";
import { openTranslationSettings } from "../translation/navigation";
import { SYNCED_LOADER_FRAMES } from "../ui/synced-loader";
import { readMark, requestMark, subscribeMarks } from "./marks";
import { renderMarkdownDom } from "./markdown/render/dom";
import { edgeShadow, edgeTone } from "../ui/edge";

/**
 * A floating Copy / Add to chat bar for highlighted callout text.
 *
 * The bar is raw DOM rather than a React tree because it has to escape the
 * timeline: the chat surface clips its content and the host translates it while
 * the keyboard moves, so an in-tree overlay is either cut off or dragged along.
 * The plugin sandbox exposes no portal — `react-dom` is not a module a plugin
 * may import — so the bar is parked on `document.body` and driven by selection
 * events.
 *
 * It lives in a shadow root. The host app ships its own global rules and a
 * React Native Web reset, and a bar in the light DOM inherits whatever those
 * say about font size, line height, and flex shrinking — which is how the first
 * version ended up with two labels sitting on top of each other on desktop.
 * `all: initial` on the shadow host stops inheritance at the boundary, and the
 * bar's own rules are the only ones inside it.
 *
 * In a reply or a thought the bar also offers Translate, for exactly the
 * selected text. Its result opens in a panel under the buttons, bounded to the
 * viewport. It stays open if the source scrolls or is replaced; a new
 * selection never shows the previous one's result.
 *
 * Web only. iOS and Android route selection through the platform's own menu,
 * which a plugin cannot extend; `selectable` text there already offers Copy,
 * and a double-tapped block has its own menu (`block-selection.tsx`).
 */

/** Marks a callout root as a surface whose selections get the bar. */
export const selectionSurface = { dataSet: { bcselection: true } } as unknown as ViewProps;

/**
 * Marks a code or terminal body inside a surface. A selection from one is
 * quoted as a fenced block, because `>` in front of every line of code makes it
 * unreadable to the next reader and to the model.
 *
 * Every such body is also a monospace region, so the mark carries the host's
 * code-surface attribute (`data-pmono`, see `host-font-escape.ts`) too: the
 * host's UI font rule skips it and the plugin's mono family applies.
 */
export const selectionCodeSurface = { dataSet: { bccode: true, pmono: "" } } as unknown as ViewProps;

/**
 * The same mark for a code or terminal body that is a `Text` rather than a
 * `View` — React Native types the two prop bags separately, and the DOM
 * attribute is identical.
 */
export const selectionCodeText = { dataSet: { bccode: true, pmono: "" } } as unknown as TextProps;

export const selectionWithoutComposer = { dataSet: { bcnocomposer: "" } } as unknown as ViewProps;

/**
 * Re-enables composer actions inside a `selectionWithoutComposer` region when
 * an embedded conversation brings its own composer (such as `DetailChat`).
 */
export const selectionWithComposer = { dataSet: { bccomposer: "" } } as unknown as ViewProps;

/**
 * Whether selections and block menus inside `element` have a composer to quote
 * into. The nearest `data-bcnocomposer` or `data-bccomposer` ancestor wins.
 */
export function hasSelectionComposer(element: Element | null): boolean {
  const blocked = element?.closest?.("[data-bcnocomposer]") ?? null;
  if (!blocked) return true;
  const allowed = element?.closest?.("[data-bccomposer]") ?? null;
  return Boolean(allowed && blocked !== allowed && blocked.contains?.(allowed));
}

const SURFACE_SELECTOR = "[data-bcselection]";
const BLOCK_SELECTOR = "[data-bcblock]";
/** The bar's host, for layers that must treat a press on it as their own. */
export const SELECTION_BAR_SELECTOR = "[data-bcselectionbar]";
const CODE_SELECTOR = "[data-bccode]";
// 0.23 uses a rich prompt editor. Earlier hosts mark the input or its wrapper.
const COMPOSER_SELECTOR = "[data-prompt-editor], [data-composer-input]";
/** A translatable surface carries its conversation (`selectionScopeDataSet`). */
const SCOPE_SELECTOR = `[data-${SELECTION_SCOPE_ATTRIBUTES.agent}]`;
/** The widest the translation panel grows, and its body's tallest. */
const PANEL_WIDTH = 420;
const PANEL_BODY_MAX = 360;
const PANEL_BODY_MIN = 48;
/** How long Copy translation shows its check. */
const COPIED_MS = 1200;

const GAP = 8;
/**
 * How long after a wheel, touch move, or scrolling key a scroll still counts
 * as the reader's own. Any later scroll is the page moving by itself.
 */
const USER_SCROLL_MS = 400;
/** Keys that scroll the page when focus is not in a field. */
const SCROLL_KEYS = new Set(["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown", " "]);
/** How long a pressed button shows its check before the bar steps aside. */
const DONE_MS = 700;
/** The bar's fade out, after which it leaves the page. */
const LEAVE_MS = 100;

/** Lucide's shapes, the set the plugin's `Icon` draws, inlined: the bar is raw DOM. */
const ICONS = {
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  retry: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  add: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M12 7v6"/><path d="M9 10h6"/>',
  settings: '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
  original: '<path d="M15.5 7.5V5a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3"/><path d="M6.5 7h6"/><path d="M6.5 10.5h5"/><path d="M6.5 14h3.5"/><path d="m12 21 4.5-10 4.5 10"/><path d="M13.5 18h6"/>',
  code: '<path d="m8 6-6 6 6 6"/><path d="m16 6 6 6-6 6"/>',
  fileText: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8m-8 4h8"/>',
  translate: '<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/>',
  plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M6 8h12v3a6 6 0 0 1-12 0z"/>',
} as const;
type IconName = keyof typeof ICONS;

interface SelectionBlock {
  element: Element;
  scopeElement: Element;
  text: string;
  scope: SelectionTranslationScopeValue;
}

interface Snapshot {
  text: string;
  isCode: boolean;
  canAddToChat: boolean;
  /** Nonempty line boxes of the selection, in range order. */
  rects: readonly DOMRect[];
  /** The element the selection sits in, to find its own chat's composer. */
  element: Element | null;
  /** The plugin surface at the start of the selection. */
  surface: Element;
  /** Last surface distinguishes equal text selected across different blocks. */
  endSurface: Element;
  /** The reply or thought it belongs to; null where Translate is not offered. */
  scope: SelectionTranslationScopeValue | null;
  blocks: SelectionBlock[] | null;
}

/** The scope bound to the Markdown root holding the surface; attributes alone never route a request. */
function scopeOf(surface: Element): SelectionTranslationScopeValue | null {
  const marked = surface.closest(SCOPE_SELECTOR);
  return marked ? selectionScopeForElement(marked) : null;
}

/** The same text in the same surface of the same conversation. */
function sameSelection(a: Snapshot, b: Snapshot): boolean {
  return a.text === b.text && a.surface === b.surface && a.endSurface === b.endSurface &&
    a.scope?.agentId === b.scope?.agentId && a.scope?.kind === b.scope?.kind && a.scope?.lent?.paseo === b.scope?.lent?.paseo &&
    (a.blocks === null && b.blocks === null || !!a.blocks && !!b.blocks && a.blocks.length === b.blocks.length &&
      a.blocks.every((block, index) => block.element === b.blocks![index]!.element && block.text === b.blocks![index]!.text && block.scope.kind === b.blocks![index]!.scope.kind));
}

function elementOf(node: Node | null): HTMLElement | null {
  if (!node) return null;
  return node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
}

/** Every selected text node must belong to the same host and conversation. */
function crossSurfaceBlocks(range: Range, selectedText: string): SelectionBlock[] | null {
  const root = range.commonAncestorContainer;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null = root.nodeType === Node.TEXT_NODE ? root : walker.nextNode();
  const blocks: Array<SelectionBlock & { raw: string }> = [];
  while (node) {
    if (range.intersectsNode(node)) {
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : node.textContent!.length;
      const parent = elementOf(node);
      if (node.textContent!.slice(start, end).trim() && parent && window.getComputedStyle(parent).userSelect !== "none") {
        const surface = parent.closest(SURFACE_SELECTOR);
        const marked = surface?.closest(SCOPE_SELECTOR);
        const scope = marked && selectionScopeForElement(marked);
        const first = blocks[0];
        if (!marked || !scope || (first && (scope.agentId !== first.scope.agentId || scope.lent?.paseo !== first.scope.lent?.paseo))) return null;
        const element = parent.closest(BLOCK_SELECTOR) ?? marked;
        let block = blocks.at(-1);
        if (!block || block.element !== element || block.scopeElement !== marked) {
          block = { element, scopeElement: marked, text: "", raw: "", scope };
          blocks.push(block);
        }
        block.raw += node.textContent!.slice(start, end);
      }
    }
    node = walker.nextNode();
  }
  let position = 0;
  for (const block of blocks) {
    let first = -1;
    let last = -1;
    for (const char of block.raw) {
      if (/\s/u.test(char)) continue;
      while (position < selectedText.length && /\s/u.test(selectedText[position]!)) position += 1;
      if (!selectedText.startsWith(char, position)) return null;
      if (first < 0) first = position;
      position += char.length;
      last = position;
    }
    if (first < 0) return null;
    block.text = selectedText.slice(first, last);
  }
  if (selectedText.slice(position).trim()) return null;
  return blocks.length ? blocks : null;
}

/**
 * The live selection, or null when it is empty, collapsed, or outside every
 * plugin surface. Cross-surface selections must contain only text bound to the
 * same conversation and host. A drag into host text is not a callout selection.
 */
function readSelection(): Snapshot | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;

  const anchor = elementOf(selection.anchorNode)?.closest(SURFACE_SELECTOR);
  const focus = elementOf(selection.focusNode)?.closest(SURFACE_SELECTOR);
  let range = selection.getRangeAt(0);
  if (!anchor && !focus) return null;
  const text = selection.toString().trim();
  if (!text) return null;
  const spansSurfaces = anchor && focus && anchor !== focus;
  const anchorBlock = elementOf(selection.anchorNode)?.closest(BLOCK_SELECTOR);
  const focusBlock = elementOf(selection.focusNode)?.closest(BLOCK_SELECTOR);
  const spansBlocks = anchor && focus && anchorBlock && focusBlock && anchorBlock !== focusBlock && scopeOf(anchor) && scopeOf(focus);
  const blocks = spansSurfaces || spansBlocks ? crossSurfaceBlocks(range, text) : null;
  if ((spansSurfaces || spansBlocks) && !blocks) return null;
  const crossScope = blocks ? { ...blocks[0]!.scope, streaming: blocks.some((block) => block.scope.streaming) } : null;
  const surface = (elementOf(range.startContainer)?.closest(SURFACE_SELECTOR) ?? anchor ?? focus)!;
  if (!anchor || !focus) {
    // A browser's whole-line selection can end at the next element's start.
    // Accept that boundary only when no text outside the surface was selected.
    // Compare Range text with Range text: `Selection.toString()` puts line
    // breaks between blocks and `Range.toString()` does not.
    const startsInside = surface.contains(range.startContainer);
    const outside = range.cloneRange();
    if (startsInside) outside.setStartAfter(surface);
    else outside.setEndBefore(surface);
    if (outside.toString().trim()) return null;
    const bounded = range.cloneRange();
    if (startsInside) bounded.setEndAfter(surface);
    else bounded.setStartBefore(surface);
    range = bounded;
  }

  const lines = range.getClientRects();
  const rects = (lines.length > 0 ? Array.from(lines) : [range.getBoundingClientRect()])
    .filter((rect) => rect.width > 0 && rect.height > 0);
  if (rects.length === 0) return null;

  const element = elementOf(crossScope ? range.startContainer : anchor && focus ? range.commonAncestorContainer : anchor ? selection.anchorNode : selection.focusNode);
  const codeElement = crossScope ? elementOf(range.commonAncestorContainer) : element;
  const isCode = Boolean(codeElement?.closest(CODE_SELECTOR));
  const canAddToChat = hasSelectionComposer(surface);
  const endSurface = elementOf(range.endContainer)?.closest(SURFACE_SELECTOR) ?? surface;
  return { text, isCode, canAddToChat, rects, element, surface, endSurface, scope: crossScope ?? scopeOf(surface), blocks };
}

function fieldOf(marked: Element): HTMLElement | null {
  if (marked instanceof HTMLTextAreaElement || marked instanceof HTMLInputElement) return marked;
  if (marked instanceof HTMLElement && marked.hasAttribute("data-prompt-editor")) return marked;
  return marked.querySelector("textarea, input");
}

/**
 * The composer of the chat the selection was made in. Paseo keeps every open
 * tab and split pane mounted, hidden with `display: none`, so the document's
 * first composer is often another chat's, invisible and unable to take focus.
 * The search widens from the selection outwards, one ancestor at a time, and
 * takes the first composer that is on screen.
 */
export function nearestComposer(from: Element | null): HTMLElement | null {
  // Read-only previews, archived chats and panes still loading can have no input at all.
  const boundary = from?.closest?.('[data-bccomposer], [data-bcnocomposer], [data-testid^="workspace-pane-"]');
  if (boundary?.hasAttribute("data-bcnocomposer")) return null;
  for (let scope = from; scope; scope = scope.parentElement) {
    for (const marked of Array.from(scope.querySelectorAll(COMPOSER_SELECTOR))) {
      const field = fieldOf(marked);
      if (!field || field.getClientRects().length === 0) continue;
      // Never skip a locked composer and insert into another visible pane.
      if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
        return field.disabled || field.readOnly ? null : field;
      }
      return field.isContentEditable ? field : null;
    }
    if (scope === boundary) break;
  }
  return null;
}

/** The rich editor uses one paragraph per line, including blank lines. */
function promptPrefix(editor: HTMLElement): string {
  const selection = editor.ownerDocument.getSelection();
  if (!selection?.rangeCount) return editor.innerText;
  const range = selection.getRangeAt(0).cloneRange();
  if (!editor.contains(range.startContainer)) return editor.innerText;
  range.collapse(true);
  range.setStart(editor, 0);
  return Array.from(range.cloneContents().childNodes, (node) => node.textContent).join("\n");
}

/**
 * Writes the snippet into the composer at the caret and reports whether it
 * landed.
 *
 * `insertText` is the first choice because it goes through the browser's own
 * editing path: the composer is an uncontrolled input that publishes its value
 * through React's change handler, and a real edit is what that handler listens
 * for. Assigning `.value` moves the pixels only, so the draft the host would
 * send stays behind — hence the native setter plus a bubbling `input` event as
 * the fallback, and a value check before either path claims success.
 */
export function insertIntoComposer(snippet: string, from: Element | null, separate: boolean | "line" = true): boolean {
  const input = nearestComposer(from);
  if (!input) return false;

  const quote = (head: string) => {
    const lead = separate === "line" ? (head.length === 0 || head.endsWith("\n") ? "" : "\n")
      : !separate || head.length === 0 || head.endsWith("\n\n") ? "" : head.endsWith("\n") ? "\n" : "\n\n";
    return lead + composerQuoteText(snippet);
  };
  if (!(input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement)) {
    // Let the prompt editor own the transaction, selection, tokens and undo history.
    input.focus();
    const data = new DataTransfer();
    data.setData("text/plain", quote(promptPrefix(input)));
    return !input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }

  const before = input.value;
  const start = input.selectionStart ?? before.length;
  const end = input.selectionEnd ?? start;
  const head = before.slice(0, start);
  const insert = quote(head);
  const next = head + insert + before.slice(end);
  const caret = head.length + insert.length;

  input.focus();
  input.setSelectionRange(start, end);
  if (document.execCommand("insertText", false, insert) && input.value === next) {
    input.setSelectionRange(caret, caret);
    return true;
  }

  const prototype =
    input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setValue = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  if (!setValue) return false;

  setValue.call(input, next);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  if (input.value !== next) return false;
  input.setSelectionRange(caret, caret);
  return true;
}

/**
 * Hands image files to the composer the way a paste does: Paseo's composer
 * takes pasted images as attachments, and plugins have no other way to add
 * one. True once the composer claimed the paste (it cancels the event when it
 * takes images); false with no composer on screen or a paste it ignored.
 */
export function pasteImagesIntoComposer(files: readonly File[], from: Element | null): boolean {
  const input = nearestComposer(from);
  if (!input || files.length === 0) return false;
  const data = new DataTransfer();
  for (const file of files) data.items.add(file);
  input.focus();
  const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
  return !input.dispatchEvent(event);
}

/** A `data:` URI as a file named after the path it was read from. */
export function dataUriFile(dataUri: string, path: string): File | null {
  const match = /^data:([^;,]+)(;base64)?,([\s\S]*)$/.exec(dataUri);
  if (!match) return null;
  const mime = match[1]!;
  const body = match[3] ?? "";
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    if (match[2]) {
      const binary = atob(body);
      bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    } else {
      bytes = new Uint8Array(new TextEncoder().encode(decodeURIComponent(body)));
    }
  } catch {
    return null;
  }
  const name = path.split(/[\\/]/).pop() || "image";
  return new File([bytes], name, { type: mime });
}

// The floating controls' sizing and motion, with the task card's corners and shadow.
const BAR_CSS = `
:host { all: initial; }
.bar {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  box-sizing: border-box;
  padding: ${FLOAT.inset}px;
  /* The edge is a half-point ring in the shadows (\`ui/edge.ts\`): a border under 1 CSS px draws a whole pixel. */
  border: 0;
  border-radius: ${FLOAT.capsuleRadius}px;
  box-shadow: var(--bc-bar-shadow);
  background-color: var(--bc-bar-bg);
  font-size: 12px;
  line-height: 16px;
  user-select: none;
  -webkit-user-select: none;
  opacity: 0;
  transform: translateY(var(--bc-bar-from, 4px));
  transition: opacity 140ms ${FLOAT_EASE.out}, transform 140ms ${FLOAT_EASE.out}, box-shadow 140ms ${FLOAT_EASE.out};
}
@media (hover: hover) { .bar:hover { box-shadow: var(--bc-bar-shadow-hover); } }
.row {
  display: flex;
  align-items: center;
  gap: ${FLOAT.inset}px;
}
.row-separator { width: ${FLOAT.dividerWidth}px; height: ${FLOAT.dividerHeight}px; flex: 0 0 auto; background-color: var(--bc-bar-border); }
.bar.standalone .selection-action { display: none; }
.drag-handle { display: none; flex: 1 1 auto; min-width: 24px; align-self: stretch; cursor: move; align-items: center; padding-left: 8px; color: var(--bc-bar-text); font-size: 13px; font-weight: 600; }
.bar.translating .drag-handle { display: flex; }
.resize-handle { display: none; position: absolute; right: 0; bottom: 0; width: 16px; height: 16px; cursor: nwse-resize; touch-action: none; }
.bar.translating .resize-handle { display: block; }
.resize-edge { display: none; position: absolute; touch-action: none; }
.bar.translating .resize-edge { display: block; }
.resize-left, .resize-right { top: 8px; bottom: 16px; width: 8px; cursor: ew-resize; }
.resize-left { left: 0; }
.resize-right { right: 0; }
.resize-bottom { left: 8px; right: 16px; bottom: 0; height: 8px; cursor: ns-resize; }
/* Translating, the bar becomes the hover preview's panel: its corner, shadow and header strip. */
.bar.translating {
  width: var(--bc-panel-width);
  padding: 0;
  border-radius: ${FLOAT.radius}px;
  box-shadow: var(--bc-panel-shadow);
}
@media (hover: hover) { .bar.translating:hover { box-shadow: var(--bc-panel-shadow); } }
/* The hover preview's header, toolbar buttons and scroll body (\`ui/preview-panel-dom.ts\`). */
${previewPanelCss({ head: ".bar.translating .row", button: ".bar.translating :is(.row, .panel-actions) .btn", body: ".panel-body", bodyBottom: 0 })}
.panel {
  display: none;
  flex-direction: column;
  gap: 6px;
  /* The footer's buttons carry their own box around the icon, so the bottom
     needs less inset than the sides to look even. The top inset is the
     body's own, inside its scroller, so text scrolls up under the header. */
  padding: 0 ${PREVIEW_HEADER.bodyInset}px ${PREVIEW_HEADER.footerInset}px;
}
.panel > :first-child:not(.panel-body) { margin-top: ${PREVIEW_HEADER.bodyInset}px; }
.bar.translating .panel { display: flex; }
.panel-head {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  color: var(--bc-bar-subtle);
  font-weight: 500;
  min-height: 20px;
  font-size: 11px;
  line-height: 14px;
}
.panel-head svg {
  width: 11px;
  height: 11px;
  flex: 0 0 auto;
  fill: none;
  color: inherit;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.panel-title { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row .panel-toggle { padding: 0; width: ${FLOAT.item}px; height: ${FLOAT.item}px; justify-content: center; }
.row .panel-toggle span { display: none; }
/* The preview's title: its glyph centred in a button's box, then the name, both muted. */
.panel-heading { display: none; align-items: center; gap: ${PREVIEW_HEADER.gap}px; height: ${FLOAT.item}px; color: var(--bc-bar-icon); font-size: ${UI_SCALE.base}px; font-weight: 400; white-space: nowrap; }
.panel-heading svg { width: ${FLOAT.iconSize}px; height: ${FLOAT.iconSize}px; margin: 0 ${(FLOAT.item - FLOAT.iconSize) / 2}px; flex: 0 0 auto; fill: none; stroke: currentColor; stroke-width: ${PREVIEW_ICON_STROKE}; stroke-linecap: round; stroke-linejoin: round; }
.bar.translating .panel-heading { display: flex; }
.bar.translating .translate-action { display: none; }
.row .panel-settings { margin-left: auto; padding: 0; width: ${FLOAT.item}px; height: ${FLOAT.item}px; justify-content: center; }
.panel-model { display: flex; align-items: center; gap: 4px; min-width: 0; }
/* Faded so the logo sits at the weight of the muted text beside it. */
.model-mark { width: 11px; height: 11px; flex: 0 0 auto; object-fit: contain; opacity: 0.7; }
.panel-model span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.activity-grid { display: grid; grid-template-columns: repeat(2, ${10 / 3}px); grid-template-rows: repeat(3, ${10 / 3}px); gap: 2px; width: ${26 / 3}px; height: 14px; flex: 0 0 auto; }
.activity-dot { width: ${10 / 3}px; height: ${10 / 3}px; border-radius: 50%; background: var(--bc-bar-text); animation-duration: 950ms; animation-timing-function: steps(1, end); animation-iteration-count: infinite; animation-delay: var(--bc-loader-phase); }
${SYNCED_LOADER_FRAMES[0].map((opacity, index) => `.activity-dot:nth-child(${index + 1}) { opacity: ${opacity}; animation-name: bc-dot-${index}; } @keyframes bc-dot-${index} { ${SYNCED_LOADER_FRAMES.map((frame, step) => `${step * 100 / 6}% { opacity: ${frame[index]}; }`).join(" ")} 100% { opacity: ${opacity}; } }`).join("\n")}
.panel-body::selection, .panel-body ::selection { background-color: var(--bc-bar-selection); }
.panel-message { display: flex; align-items: center; gap: 6px; color: var(--bc-bar-icon); white-space: pre-wrap; overflow-wrap: anywhere; }
.panel-message span:last-child { min-width: 0; }
.panel-message[data-tone="error"] { color: var(--bc-bar-danger); }
.panel-body {
  position: relative;
  z-index: 1;
  color: var(--bc-bar-text);
  user-select: text;
  -webkit-user-select: text;
  font-size: 13px;
  line-height: 19px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  /* Across the panel, so its scrollbar sits at the panel's edge as the preview's does. */
  margin: 0 -${PREVIEW_HEADER.bodyInset}px;
  height: var(--bc-panel-height, auto);
  max-height: var(--bc-panel-max, ${PANEL_BODY_MAX}px);
}
.panel-body.raw, .panel-body code { font-family: var(--bc-panel-mono); }
.panel-body.markdown { white-space: normal; }
.panel-body.markdown :is(p, ul, ol, blockquote, pre, hr, .markdown-table) { margin-top: 0; margin-bottom: 8px; }
.panel-body.markdown :is(h1, h2, h3, h4, h5, h6) { margin: 0 0 6px; font-size: 1.08em; line-height: 1.4; }
.panel-body.markdown > :last-child { margin-bottom: 0; }
.panel-body.markdown :is(ol, ul) { padding-inline-start: 22px; }
.panel-body.markdown li > :last-child, .panel-body.markdown blockquote > :last-child { margin-bottom: 0; }
.panel-body.markdown blockquote { margin-inline: 0; padding-inline-start: 8px; border-inline-start: 2px solid var(--bc-bar-border); }
.panel-body.markdown hr { border: 0; border-top: 1px solid var(--bc-bar-border); }
.panel-body.markdown pre, .panel-body.markdown :not(pre) > code { background: var(--bc-preview-head-bg); border-radius: 4px; }
.panel-body.markdown :not(pre) > code { padding: 1px 3px; }
.panel-body.markdown .mention { display: inline-block; padding: 0 5px; border-radius: 5px; background: var(--bc-preview-head-bg); color: var(--bc-bar-accent); font-weight: 500; }
.panel-body.markdown pre { padding: 6px 8px; overflow: auto; white-space: pre; }
.panel-body.markdown .markdown-table { overflow-x: auto; }
.panel-body.markdown table { border-collapse: collapse; }
.panel-body.markdown :is(th, td) { border: 1px solid var(--bc-bar-border); padding: 4px 8px; text-align: start; }
.panel-body.markdown th { background: var(--bc-preview-head-bg); }
.panel-body.markdown button[role="link"] { display: inline; padding: 0; border: 0; background: none; color: var(--bc-bar-accent); font: inherit; text-decoration: underline; cursor: pointer; user-select: text; }
.panel-footer { display: flex; align-items: center; gap: 6px; min-width: 0; }
.panel-head { flex: 1 1 auto; }
.panel-actions { display: flex; flex: 0 0 auto; justify-content: flex-end; gap: ${FLOAT.inset}px; }
.panel-actions .btn { position: relative; width: ${FLOAT.item}px; height: ${FLOAT.item}px; padding: 0; justify-content: center; }
.panel-actions .btn span { display: none; }
.panel-actions .btn::after {
  content: attr(data-tip); position: absolute; bottom: calc(100% + 4px); right: 0; z-index: 1;
  padding: 4px 6px; border: 0; border-radius: 4px;
  background: var(--bc-bar-bg); color: var(--bc-bar-text); box-shadow: var(--bc-bar-shadow);
  font-size: 11.5px; line-height: 16px; white-space: nowrap; pointer-events: none;
  visibility: hidden; opacity: 0;
}
.panel-actions .btn:hover::after, .panel-actions .btn:focus-visible::after { visibility: visible; opacity: 1; }
.panel [hidden], .row [hidden] { display: none; }
.bar.shown { opacity: 1; transform: none; }
.bar.leaving {
  opacity: 0;
  transform: translateY(var(--bc-bar-to, 2px));
  transition: opacity ${LEAVE_MS}ms ${FLOAT_EASE.in}, transform ${LEAVE_MS}ms ${FLOAT_EASE.in};
}
.btn {
  display: inline-flex;
  align-items: center;
  gap: ${FLOAT.iconText}px;
  appearance: none;
  margin: 0;
  border: 0;
  background: transparent;
  color: var(--bc-bar-text);
  border-radius: ${FLOAT.itemRadius}px;
  cursor: pointer;
  font: inherit;
  font-weight: 500;
  height: ${FLOAT.item}px;
  padding: 0 10px 0 8px;
  white-space: nowrap;
  /* No shrinking: a squeezed button overlaps its neighbour's label. */
  flex: 0 0 auto;
  transition: background-color 100ms ${FLOAT_EASE.out};
}
.row .btn { border-radius: ${FLOAT.cellRadius}px; }
.btn:hover { background-color: var(--bc-bar-hover); }
.btn:active { background-color: var(--bc-bar-pressed); }
.btn:focus { outline: none; }
.btn:focus-visible { outline: 1px solid var(--bc-bar-icon); outline-offset: 2px; }
.btn svg {
  width: ${FLOAT.iconSize}px;
  height: ${FLOAT.iconSize}px;
  flex: 0 0 auto;
  fill: none;
  /* The icons stay muted, as on a preview toolbar; only the check is coloured. */
  color: var(--bc-bar-icon);
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.btn[data-done] svg { color: var(--bc-bar-done); }
@media (prefers-reduced-motion: reduce) {
  .bar, .bar.leaving, .btn { transition: none; }
  .activity-dot { animation: none; }
}
`;

interface Bar {
  host: HTMLDivElement;
  setTheme(tokens: ExtendedThemeTokens): void;
  show(rect: DOMRect): void;
  hide(): void;
  setSelectionActions(canAddToChat: boolean, canTranslate: boolean): void;
  /** The translation panel's content; null closes it. */
  setPanel(view: SelectionTranslationView | null): void;
  pin(): void;
  reposition(): void;
  dispose(): void;
}

interface BarActions {
  /** A press has shown its result: the bar steps aside. */
  done(): void;
  translate(): void;
  retry(): void;
  settings(): void;
  snapshot(): Snapshot | null;
}

function readLanguage() {
  return getEnhancerPreferences().language;
}

/** Compact floating toolbar/popover bounding box in viewport coordinates. */
export interface FloatingBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const MAX_COMPETING_BAR_HEIGHT = 120;
const MAX_COMPETING_BAR_WIDTH_RATIO = 0.85;
const COMPETING_SEARCH_MARGIN = 160;
const OWN_OVERLAY_SELECTOR = "[data-bcselectionbar], [data-bclinkcard], [data-bctooltip]";

function boxesOverlap(left: number, top: number, right: number, bottom: number, other: FloatingBox): boolean {
  return left < other.right && right > other.left && top < other.bottom && bottom > other.top;
}

/**
 * Picks a vertical position for the selection bar that does not collide with
 * another plugin's floating selection toolbar (for example the Annotations
 * plugin). Tries the opposite side of the selection first, then stacks cleanly
 * above or below the competing toolbar.
 */
export function avoidOverlappingPopovers(
  box: { left: number; top: number; width: number; height: number },
  anchor: { top: number; bottom: number },
  obstacles: readonly FloatingBox[],
  viewportHeight: number,
): { top: number; below: boolean } {
  const right = box.left + box.width;
  const collides = (candidateTop: number) =>
    obstacles.some((other) => boxesOverlap(box.left, candidateTop, right, candidateTop + box.height, other));
  const fits = (candidateTop: number) =>
    candidateTop >= GAP && candidateTop + box.height <= viewportHeight - GAP;
  const startedBelow = box.top >= anchor.bottom;

  if (!collides(box.top)) return { top: box.top, below: startedBelow };

  const opposite = startedBelow ? anchor.top - box.height - GAP : anchor.bottom + GAP;
  if (fits(opposite) && !collides(opposite)) {
    return { top: opposite, below: !startedBelow };
  }

  const hitting = obstacles.filter((other) => boxesOverlap(box.left, box.top, right, box.top + box.height, other));
  const clearsAnchor = (candidateTop: number) =>
    candidateTop + box.height <= anchor.top || candidateTop >= anchor.bottom;
  const stackAbove = Math.min(...hitting.map((other) => other.top)) - box.height - GAP;
  const stackBelow = Math.max(...hitting.map((other) => other.bottom)) + GAP;
  const orderedStacks = startedBelow
    ? [{ top: stackBelow, below: true }, { top: stackAbove, below: false }]
    : [{ top: stackAbove, below: false }, { top: stackBelow, below: true }];
  for (const candidate of orderedStacks) {
    if (fits(candidate.top) && clearsAnchor(candidate.top) && !collides(candidate.top)) {
      return candidate;
    }
  }

  const clampedOpposite = Math.max(GAP, Math.min(opposite, viewportHeight - box.height - GAP));
  if (!collides(clampedOpposite)) {
    return { top: clampedOpposite, below: clampedOpposite >= anchor.bottom };
  }
  return { top: box.top, below: startedBelow };
}

function isPopoverOpen(element: Element): boolean {
  try {
    return element.matches(":popover-open");
  } catch {
    return false;
  }
}

/**
 * Finds visible compact floating toolbars rendered by other plugins near the
 * current selection so our selection bar can step out of their way.
 */
function competingPopoverRects(ownHost: HTMLElement, selectionRect: DOMRect): FloatingBox[] {
  if (typeof document === "undefined" || !document.body || typeof window.getComputedStyle !== "function") return [];
  const candidates = new Set<Element>();
  if (document.body.children) {
    for (const child of Array.from(document.body.children)) candidates.add(child);
  }
  if (typeof document.body.querySelectorAll === "function") {
    for (const node of Array.from(document.body.querySelectorAll('[popover], [role="toolbar"], [style*="fixed"]'))) {
      candidates.add(node);
    }
  }
  const boxes: FloatingBox[] = [];
  const maxWidth = window.innerWidth * MAX_COMPETING_BAR_WIDTH_RATIO;
  for (const candidate of candidates) {
    if (candidate === ownHost || (typeof ownHost.contains === "function" && ownHost.contains(candidate))) continue;
    if (typeof candidate.closest === "function" && candidate.closest(OWN_OVERLAY_SELECTOR)) continue;
    const style = window.getComputedStyle(candidate);
    if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;
    if (style.position !== "fixed" && !isPopoverOpen(candidate)) continue;
    if (typeof candidate.getBoundingClientRect !== "function") continue;
    const rect = candidate.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (rect.height > MAX_COMPETING_BAR_HEIGHT || rect.width > maxWidth) continue;
    if (rect.bottom < selectionRect.top - COMPETING_SEARCH_MARGIN || rect.top > selectionRect.bottom + COMPETING_SEARCH_MARGIN) continue;
    boxes.push({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
  }
  return boxes;
}

function createBar(actions: BarActions, standalone = false, original = ""): Bar {
  const host = document.createElement("div") as HTMLDivElement & { bcSelectionSource?: () => Element | null };
  host.setAttribute("data-bcselectionbar", "");
  host.bcSelectionSource = () => actions.snapshot()?.surface ?? null;
  // Host-app rules can match a bare `div`, so the placement properties are set
  // as important; everything else lives inside the shadow root.
  const placement: Array<[string, string]> = [
    ["position", "fixed"],
    ["top", "0"],
    ["left", "0"],
    ["z-index", "2147483000"],
    ["display", "none"],
    ["margin", "0"],
    ["padding", "0"],
    // A host rule for bare `div`s must not paint behind the rounded bar.
    ["background", "none"],
    // The popover UA rules: no border, no stretch to the far edges.
    ["border", "0"],
    ["right", "auto"],
    ["bottom", "auto"],
    ["overflow", "visible"],
  ];
  for (const [property, value] of placement) {
    host.style.setProperty(property, value, "important");
  }
  // A preview panel is a top-layer popover, above every z-index; the bar
  // joins the top layer too, after the panel, so it is drawn over it.
  const topLayer = typeof host.showPopover === "function";
  if (topLayer) host.setAttribute("popover", "manual");

  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = BAR_CSS;
  shadow.appendChild(style);

  const bar = document.createElement("div");
  bar.className = "bar";
  if (standalone) bar.classList.add("standalone");
  shadow.appendChild(bar);
  const row = document.createElement("div");
  row.className = "row";
  bar.appendChild(row);
  const panel = document.createElement("div");
  panel.className = "panel";
  bar.appendChild(panel);

  let doneTimer = 0;
  let leaveTimer = 0;
  let copiedTimer = 0;
  let settleFrame = 0;
  let bodyObserver: MutationObserver | null = null;
  /** The selection the bar sits by, to place it again when the panel changes. */
  let anchor: DOMRect | null = null;
  let view: SelectionTranslationView | null = null;
  let canAddToChat = true;
  let canTranslate = standalone;
  let geometry: { left: number; top: number; width: number; bodyHeight: number } | null = null;
  let endGesture: (() => void) | null = null;
  let resized = false;
  let showingOriginal = false;
  let showingRaw = false;

  /**
   * An icon and a label in the settings page's language, read on every paint
   * so a change there reaches a bar that is already up. The accessible name
   * stays the English label, as on every other plugin button.
   */
  const paint = (button: HTMLButtonElement, label: string, icon: IconName) => {
    const text = document.createElement("span");
    text.textContent = toolbarLabel(label, readLanguage());
    button.dataset.tip = text.textContent;
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[icon]}</svg>`;
    button.toggleAttribute("data-done", icon === "check");
    button.appendChild(text);
  };

  const makeButton = (
    parent: HTMLElement | null,
    label: string,
    icon: IconName,
    onPress: (button: HTMLButtonElement) => void,
  ) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    button.setAttribute("aria-label", label);
    button.dataset.label = label;
    button.dataset.icon = icon;
    paint(button, label, icon);
    button.addEventListener("click", () => onPress(button));
    parent?.appendChild(button);
    return button;
  };

  const reset = () => {
    for (const button of [copyButton, addButton, translateButton]) {
      paint(button, button.dataset.label ?? "", button.dataset.icon as IconName);
    }
  };

  // The check confirms the press, then the bar leaves; the labels come back
  // with the next selection.
  const flash = (button: HTMLButtonElement, label: string) => {
    paint(button, label, "check");
    window.clearTimeout(doneTimer);
    doneTimer = window.setTimeout(actions.done, DONE_MS);
  };

  const copyButton = makeButton(null, "Copy", "copy", (button) => {
    const snapshot = actions.snapshot();
    if (!snapshot) return;
    void copyText(snapshot.text);
    flash(button, "Copied");
  });
  copyButton.classList.add("selection-action");

  const makeDivider = () => {
    const divider = document.createElement("div");
    divider.className = "row-separator";
    divider.classList.add("selection-action");
    divider.setAttribute("aria-hidden", "true");
    return divider;
  };

  const addButton = makeButton(null, "Add to chat", "add", (button) => {
    const snapshot = actions.snapshot();
    if (!snapshot?.canAddToChat) return;
    const snippet = snapshot.isCode ? "```\n" + snapshot.text + "\n```" : snapshot.text;
    if (insertIntoComposer(snippet, snapshot.element)) {
      flash(button, "Added");
      return;
    }
    // No composer on screen — the snippet still reaches the clipboard, and the
    // label says which of the two actions actually happened.
    void copyText(snapshot.text);
    flash(button, "Copied instead");
  });
  addButton.classList.add("selection-action");

  const translateButton = makeButton(null, "Translate", "translate", () => actions.translate());
  translateButton.classList.add("translate-action");
  if (!standalone) translateButton.classList.add("selection-action");
  translateButton.hidden = !standalone;
  const copySeparator = makeDivider();
  const separator = makeDivider();
  const cells = capsuleCells<HTMLElement>([copyButton, addButton, translateButton], (index) => index === 1 ? copySeparator : separator);
  for (const cell of cells) row.appendChild(cell);
  separator.hidden = true;
  const heading = document.createElement("div");
  heading.className = "panel-heading";
  heading.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS.translate}</svg>`;
  const headingText = document.createElement("span");
  headingText.textContent = toolbarLabel("Translate", readLanguage());
  heading.appendChild(headingText);
  row.appendChild(heading);
  const dragHandle = document.createElement("div");
  dragHandle.className = "drag-handle";
  row.appendChild(dragHandle);
  const toggleButton = makeButton(row, "Show original", "original", () => {
    showingOriginal = !showingOriginal;
    refreshPanel();
  });
  toggleButton.classList.add("panel-toggle");
  toggleButton.hidden = true;
  const formatButton = makeButton(row, "Show raw text", "code", () => {
    showingRaw = !showingRaw;
    refreshPanel();
  });
  formatButton.classList.add("panel-toggle");
  formatButton.hidden = true;
  const settingsButton = makeButton(row, "Translation settings", "settings", () => actions.settings());
  settingsButton.className += " panel-settings";
  settingsButton.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS.settings}</svg>`;
  settingsButton.hidden = true;
  const resizeHandle = document.createElement("div");
  resizeHandle.className = "resize-handle";
  resizeHandle.setAttribute("aria-hidden", "true");
  bar.appendChild(resizeHandle);

  const beginGesture = (event: PointerEvent, direction: "move" | "left" | "right" | "bottom" | "corner") => {
    if (!view || event.button !== 0) return;
    event.preventDefault();
    const body = panel.querySelector<HTMLElement>(".panel-body");
    const start = { x: event.clientX, y: event.clientY,
      left: parseFloat(host.style.getPropertyValue("left")), top: parseFloat(host.style.getPropertyValue("top")),
      width: bar.offsetWidth, bodyHeight: body?.offsetHeight ?? PANEL_BODY_MAX };
    const move = (next: PointerEvent) => {
      const dx = next.clientX - start.x;
      const dy = next.clientY - start.y;
      const horizontal = direction === "left" || direction === "right" || direction === "corner";
      const vertical = direction === "bottom" || direction === "corner";
      const width = direction === "left"
        ? Math.min(Math.max(360, start.width - dx), start.left + start.width - GAP)
        : horizontal ? Math.min(Math.max(360, start.width + dx), window.innerWidth - start.left - GAP) : start.width;
      const bodyHeight = vertical ? Math.min(Math.max(PANEL_BODY_MIN, start.bodyHeight + dy), window.innerHeight - start.top - GAP - (bar.offsetHeight - (body?.offsetHeight ?? 0))) : start.bodyHeight;
      geometry = { left: direction === "left" ? start.left + start.width - width : direction === "move" ? Math.max(GAP, Math.min(start.left + dx, window.innerWidth - bar.offsetWidth - GAP)) : start.left,
        top: direction === "move" ? Math.max(GAP, Math.min(start.top + dy, window.innerHeight - bar.offsetHeight - GAP)) : start.top, width, bodyHeight };
      host.style.setProperty("left", `${Math.round(geometry.left)}px`, "important");
      host.style.setProperty("top", `${Math.round(geometry.top)}px`, "important");
      bar.style.setProperty("--bc-panel-width", `${Math.round(width)}px`);
      if (vertical) {
        resized = true;
        bar.style.setProperty("--bc-panel-height", `${Math.round(bodyHeight)}px`);
        bar.style.setProperty("--bc-panel-max", `${Math.round(bodyHeight)}px`);
      }
    };
    const end = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end); endGesture = null; };
    endGesture?.();
    endGesture = end;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  dragHandle.addEventListener("pointerdown", (event) => beginGesture(event, "move"));
  resizeHandle.addEventListener("pointerdown", (event) => beginGesture(event, "corner"));
  for (const direction of ["left", "right", "bottom"] as const) {
    const edge = document.createElement("div");
    edge.className = `resize-edge resize-${direction}`;
    edge.setAttribute("aria-hidden", "true");
    edge.addEventListener("pointerdown", (event) => beginGesture(event, direction));
    bar.appendChild(edge);
  }

  // The bar keeps the selection alive: a press inside it must not move the
  // caret, or `window.getSelection()` is empty by the time the click lands.
  const holdSelection = (event: MouseEvent) => {
    if (panel.querySelector(".panel-body")?.contains(event.target as Node)) return;
    event.preventDefault();
  };
  bar.addEventListener("mousedown", holdSelection);

  document.body.appendChild(host);

  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) => {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  /**
   * A translator's greyscale logo. The daemon serves marks on request, so a
   * mark not here yet fills in once it arrives; the box keeps its space.
   */
  const markImage = (id: string) => {
    const image = element("img", "model-mark");
    image.alt = "";
    image.setAttribute("aria-hidden", "true");
    const show = () => {
      const uri = readMark(id);
      if (uri) image.src = uri;
      return uri !== undefined;
    };
    if (!show()) {
      const release = subscribeMarks(() => {
        if (show() || !image.isConnected) release();
      });
      requestMark(id);
    }
    return image;
  };

  /** Releases the header's watch on the current body's scroll. */
  let releaseScroll: (() => void) | null = null;

  /** Rebuilds the panel for the current translation and display mode. */
  const renderPanel = (scrollTop = 0) => {
    releaseScroll?.();
    releaseScroll = null;
    panel.replaceChildren();
    if (!view) return;
    const language = readLanguage();
    headingText.textContent = toolbarLabel("Translate", language);
    // A mark can redraw the panel during its fade, after the selection is gone.
    const snapshot = actions.snapshot();
    const source = standalone ? original : snapshot?.blocks && snapshot.blocks.length > 1
      ? snapshot.blocks.map((block) => block.text).join("\n\n") : snapshot?.text;
    const originalVisible = showingOriginal && view.status === "done" && source !== undefined;
    const toggleLabel = originalVisible ? "Show translation" : "Show original";
    toggleButton.hidden = view.status !== "done" || source === undefined;
    toggleButton.setAttribute("aria-label", toggleLabel);
    toggleButton.title = toolbarLabel(toggleLabel, language);
    paint(toggleButton, toggleLabel, originalVisible ? "translate" : "original");
    const lang = resolveLanguage(language ?? "system");
    const head = element("div", "panel-head");
    head.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS.translate}</svg>`;
    head.appendChild(element("span", "panel-title", selectionViewTitle(view, lang)));
    if (view.modelInfo) {
      const model = element("div", "panel-model");
      if (view.modelInfo.mode === "openai") model.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS.plug}</svg>`;
      else if (view.modelInfo.mark) model.appendChild(markImage(view.modelInfo.mark));
      model.appendChild(element("span", "model-label", view.modelInfo.model));
      head.appendChild(model);
    }

    const text = originalVisible ? source : selectionViewText(view) ?? (view as SelectionTranslationView & { partialText?: string }).partialText ?? null;
    const message = text && view.status !== "error" && view.status !== "stale" ? null : selectionViewMessage(view);
    const formatLabel = showingRaw ? "Render Markdown" : "Show raw text";
    formatButton.hidden = !text;
    formatButton.setAttribute("aria-label", formatLabel);
    formatButton.title = toolbarLabel(formatLabel, language);
    paint(formatButton, formatLabel, showingRaw ? "fileText" : "code");
    if (text) {
      const body = element("div", showingRaw ? "panel-body raw" : "panel-body markdown");
      if (showingRaw) body.textContent = text;
      else renderMarkdownDom(body, text);
      panel.appendChild(body);
      body.scrollTop = scrollTop;
      releaseScroll = watchPreviewScroll(body, row);
    }
    if (message) {
      const line = element("div", "panel-message");
      if (view.status === "running" || view.status === "settings-loading") {
        const grid = element("span", "activity-grid");
        grid.setAttribute("aria-hidden", "true");
        grid.style.setProperty("--bc-loader-phase", `${-(Date.now() % 950)}ms`);
        for (let index = 0; index < 6; index += 1) grid.appendChild(element("span", "activity-dot"));
        line.appendChild(grid);
      }
      line.appendChild(element("span", "", toolbarLabel(message, language) + (view.status === "error" ? `: ${view.error}` : "")));
      line.setAttribute("role", view.status === "error" ? "alert" : "status");
      if (view.status === "error") line.dataset.tone = "error";
      panel.appendChild(line);
    }

    const done = view.status === "done" ? view.result.translation : null;
    const footer = element("div", "panel-footer");
    footer.appendChild(head);
    if (done !== null || selectionViewRetryable(view)) {
      const buttons = element("div", "panel-actions");
      if (done !== null) {
        const copyLabel = originalVisible ? "Copy original" : "Copy translation";
        makeButton(buttons, copyLabel, "copy", (button) => {
          void copyText(text!);
          paint(button, "Copied", "check");
          window.clearTimeout(copiedTimer);
          copiedTimer = window.setTimeout(() => paint(button, copyLabel, "copy"), COPIED_MS);
        });
      }
      if (selectionViewRetryable(view)) {
        const retry = makeButton(buttons, "Retry", "retry", () => actions.retry());
        retry.dataset.action = "retry";
      }
      footer.appendChild(buttons);
    }
    panel.appendChild(footer);
  };

  const place = (rect: DOMRect, arriving: boolean) => {
    const translating = view !== null;
    if (translating) bar.classList.add("translating");
    else bar.classList.remove("translating");
    if (translating) {
      bar.style.setProperty("--bc-panel-width", `${Math.max(0, Math.min(geometry?.width ?? PANEL_WIDTH, window.innerWidth - GAP * 2))}px`);
      const body = panel.querySelector<HTMLElement>(".panel-body");
      if (body) {
        // The body scrolls inside whatever height the viewport leaves.
        bar.style.setProperty("--bc-panel-max", `${PANEL_BODY_MAX}px`);
        const chrome = bar.offsetHeight - body.offsetHeight;
        const room = window.innerHeight - GAP * 2 - chrome;
        bar.style.setProperty("--bc-panel-max", `${Math.round(Math.max(PANEL_BODY_MIN, Math.min(resized ? geometry!.bodyHeight : PANEL_BODY_MAX, room)))}px`);
      }
    }
    // Measure once visible, then clamp inside the viewport. Above the
    // selection by default: below it covers the next line of output.
    const width = bar.offsetWidth;
    const height = bar.offsetHeight;
    const left = Math.min(
      Math.max(GAP, rect.left + rect.width / 2 - width / 2),
      Math.max(GAP, window.innerWidth - width - GAP),
    );
    const above = rect.top - height - GAP;
    const defaultTop = above >= GAP
      ? above
      : Math.max(GAP, Math.min(rect.bottom + GAP, window.innerHeight - height - GAP));
    const avoided = !standalone && !geometry && !translating
      ? avoidOverlappingPopovers({ left, top: defaultTop, width, height }, rect, competingPopoverRects(host, rect), window.innerHeight)
      : { top: defaultTop, below: above < GAP };
    host.style.setProperty("left", `${Math.round(geometry ? Math.max(GAP, Math.min(geometry.left, window.innerWidth - width - GAP)) : left)}px`, "important");
    host.style.setProperty("top", `${Math.round(geometry ? Math.max(GAP, Math.min(geometry.top, window.innerHeight - height - GAP)) : avoided.top)}px`, "important");
    // A bar already up moves with its selection at once; a new one rises 4
    // from the selection's side and fades in, and leaves 2 the other way.
    if (!arriving) return;
    const below = avoided.below;
    bar.style.setProperty("--bc-bar-from", below ? "-4px" : "4px");
    bar.style.setProperty("--bc-bar-to", below ? "-2px" : "2px");
    bar.classList.remove("leaving", "shown");
    void bar.offsetWidth;
    bar.classList.add("shown");
  };

  const stopWatchingPopovers = () => {
    if (settleFrame && typeof window.cancelAnimationFrame === "function") {
      window.cancelAnimationFrame(settleFrame);
    }
    settleFrame = 0;
    bodyObserver?.disconnect();
    bodyObserver = null;
  };

  const watchCompetingPopovers = () => {
    if (standalone || !document.body || typeof window.requestAnimationFrame !== "function") return;
    const scheduleReplace = () => {
      if (settleFrame) return;
      settleFrame = window.requestAnimationFrame(() => {
        settleFrame = 0;
        if (anchor && !hidden() && !bar.classList.contains("leaving") && !geometry && !view) {
          place(anchor, false);
        }
      });
    };
    if (!bodyObserver && typeof MutationObserver !== "undefined") {
      bodyObserver = new MutationObserver((records) => {
        if (records.some((record) => record.target !== host)) scheduleReplace();
      });
      bodyObserver.observe(document.body, { childList: true, attributes: true, attributeFilter: ["style", "class", "hidden"], subtree: false });
    }
    scheduleReplace();
  };

  const updateSelectionActions = () => {
    copyButton.hidden = Boolean(view);
    copySeparator.hidden = Boolean(view) || !canAddToChat;
    addButton.hidden = copySeparator.hidden;
    translateButton.hidden = !canTranslate;
    separator.hidden = Boolean(view) || !canTranslate;
  };

  const refreshPanel = (scrollTop?: number) => {
    renderPanel(scrollTop);
    if (anchor && !hidden() && !bar.classList.contains("leaving")) place(anchor, false);
  };

  const hidden = () => host.style.getPropertyValue("display") === "none";

  return {
    host,
    setTheme(tokens) {
      // The bar floats over text, so it needs the theme's one opaque surface;
      // the derived surfaces are translucent by design.
      host.style.setProperty("--bc-bar-bg", tokens.surface0);
      // Each shadow carries the half-point edge as its first ring.
      const edge = edgeTone(tokens.v2.border, tokens.foreground, tokens.isDark);
      host.style.setProperty("--bc-bar-shadow", edgeShadow(edge, CARD_SHADOW[tokens.isDark ? "dark" : "light"].rest));
      host.style.setProperty("--bc-bar-shadow-hover", edgeShadow(edge, CARD_SHADOW[tokens.isDark ? "dark" : "light"].hover));
      host.style.setProperty("--bc-panel-shadow", edgeShadow(edge, floatShadow(tokens)));
      for (const [name, value] of previewPanelVars(tokens)) host.style.setProperty(name, value);
      host.style.setProperty("--bc-bar-text", tokens.foreground);
      // The page's selection rule stops at the shadow root; the panel's result text takes the same blue.
      host.style.setProperty("--bc-bar-selection", tokens.textSelection);
      host.style.setProperty("--bc-bar-icon", tokens.foregroundMuted);
      host.style.setProperty("--bc-bar-subtle", tokens.foregroundSubtle);
      host.style.setProperty("--bc-bar-done", tokens.success);
      host.style.setProperty("--bc-bar-hover", floatHover(tokens));
      host.style.setProperty("--bc-bar-pressed", floatPressed(tokens));
      host.style.setProperty("--bc-bar-accent", tokens.accent);
      host.style.setProperty("--bc-bar-border", tokens.v2.border);
      host.style.setProperty("--bc-panel-mono", tokens.fontMono);
      host.style.setProperty("--bc-bar-danger", tokens.danger);
      // The bar sits on document.body, outside the host's UI font rule, so
      // "Follow Paseo" reads the host's own font variable directly.
      bar.style.fontFamily = tokens.fontUi ?? "var(--paseo-ui-font, system-ui, sans-serif)";
    },
    show(rect) {
      window.clearTimeout(leaveTimer);
      const arriving = hidden() || bar.classList.contains("leaving");
      if (hidden()) {
        window.clearTimeout(doneTimer);
        reset();
      }
      host.style.setProperty("display", "block", "important");
      if (topLayer && !host.matches(":popover-open")) host.showPopover();
      anchor = rect;
      place(rect, arriving);
      watchCompetingPopovers();
    },
    hide() {
      if (hidden() || bar.classList.contains("leaving")) return;
      stopWatchingPopovers();
      endGesture?.();
      bar.classList.add("leaving");
      bar.classList.remove("shown");
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      leaveTimer = window.setTimeout(() => {
        bar.classList.remove("leaving");
        host.style.setProperty("display", "none", "important");
        if (topLayer && host.matches(":popover-open")) host.hidePopover();
        anchor = null;
        geometry = null;
        resized = false;
        bar.style.setProperty("--bc-panel-height", "");
        // The panel fades out with the bar, then goes.
        if (view) {
          view = null;
          updateSelectionActions();
          settingsButton.hidden = true;
          toggleButton.hidden = true;
          formatButton.hidden = true;
          showingOriginal = false;
          showingRaw = false;
          renderPanel();
          bar.classList.remove("translating");
        }
      }, reduced ? 0 : LEAVE_MS);
    },
    setSelectionActions(addToChat, translate) {
      canAddToChat = addToChat;
      canTranslate = translate;
      updateSelectionActions();
    },
    setPanel(next) {
      if (next === view) return;
      const scrollTop = view?.status === "running" && next && selectionViewText(next)
        ? panel.querySelector<HTMLElement>(".panel-body")?.scrollTop
        : undefined;
      view = next;
      if (!next || next.status !== "done") showingOriginal = false;
      if (!next) geometry = null;
      updateSelectionActions();
      settingsButton.hidden = !next;
      if (!next) {
        toggleButton.hidden = true;
        formatButton.hidden = true;
        showingRaw = false;
      }
      settingsButton.title = toolbarLabel("Translation settings", readLanguage());
      window.clearTimeout(copiedTimer);
      refreshPanel(scrollTop);
    },
    pin() {
      geometry = {
        left: parseFloat(host.style.getPropertyValue("left")),
        top: parseFloat(host.style.getPropertyValue("top")),
        width: parseFloat(bar.style.getPropertyValue("--bc-panel-width")),
        bodyHeight: PANEL_BODY_MAX,
      };
    },
    reposition() {
      if (anchor && !hidden()) place(anchor, false);
    },
    dispose() {
      stopWatchingPopovers();
      endGesture?.();
      window.clearTimeout(doneTimer);
      window.clearTimeout(leaveTimer);
      window.clearTimeout(copiedTimer);
      bar.removeEventListener("mousedown", holdSelection);
      host.remove();
    },
  };
}

/** Opens the same web translation surface for a whole-message action. */
export function createMessageTranslationBar(anchor: HTMLElement, tokens: ExtendedThemeTokens, actions: {
  close(): void;
  retry(): void;
  settings(): void;
}, original: string) {
  const bar = createBar({
    done: actions.close,
    translate() {},
    retry: actions.retry,
    settings: actions.settings,
    snapshot: () => null,
  }, true, original);
  bar.setTheme(tokens);
  const onPointerDown = (event: Event) => {
    const target = event.target;
    if (target instanceof Node && (bar.host.contains(target) || anchor.contains(target))) return;
    actions.close();
  };
  const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") actions.close(); };
  const onResize = () => bar.reposition();
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("resize", onResize);
  let shown = false;
  return {
    setView(view: SelectionTranslationView) {
      bar.setPanel(view);
      bar.show(anchor.getBoundingClientRect());
      if (!shown) { bar.pin(); shown = true; }
    },
    setTheme: bar.setTheme,
    dispose() {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onResize);
      bar.dispose();
    },
  };
}

interface Controller {
  bar: Bar;
  refs: number;
  setTheme(tokens: ExtendedThemeTokens): void;
  hasTranslation(): boolean;
  /** Translate the live selection in the bar's panel, as its Translate button does. */
  translateSelection(snapshot: Snapshot, tokens?: ExtendedThemeTokens): void;
  dispose(): void;
}

let controller: Controller | null = null;

const LIVE_BAR = Symbol.for("better-paseo.selection-bar");

/**
 * Makes `next` the page's one live bar. A plugin update loads a new bundle
 * without unmounting the old one's renderers, so every bundle would keep its
 * own bar, all shown on one selection and their shadows stacked into a dark,
 * soft edge. The newest bundle's bar retires the one before it. The returned
 * release clears the slot only while `next` still holds it.
 */
export function claimSelectionBar(next: { dispose(): void }, scope: object = globalThis): () => void {
  const slot = scope as { [LIVE_BAR]?: { dispose(): void } };
  const previous = slot[LIVE_BAR];
  if (previous && previous !== next) previous.dispose();
  slot[LIVE_BAR] = next;
  return () => {
    if (slot[LIVE_BAR] === next) delete slot[LIVE_BAR];
  };
}

/** What a context menu opened on the live selection can do with it, as the selection bar would. */
export interface SelectionMenuTarget {
  text: string;
  /** Null where the selection cannot go into a composer. */
  quote: (() => boolean) | null;
  /** Null where Translate is not offered. */
  translate: (() => void) | null;
}

/**
 * The live selection, when a right click at `point` landed on it; null when
 * there is none or the click fell outside it, so the menu acts on the block.
 */
export function selectionMenuTarget(point: { x: number; y: number }, details?: { body: HTMLElement; tokens: ExtendedThemeTokens }): SelectionMenuTarget | null {
  const snapshot = readSelection();
  if (!snapshot) return null;
  const inside = snapshot.rects.some((rect) =>
    point.x >= rect.left - 1 && point.x <= rect.right + 1 && point.y >= rect.top - 1 && point.y <= rect.bottom + 1);
  if (details && (!details.body.contains(snapshot.surface) || !details.body.contains(snapshot.endSurface))) return null;
  if (!inside) {
    // A gutter drag highlights the line numbers too, outside the DOM text range.
    const band = details && snapshot.surface.querySelector('[data-testid="preview-gutter-selection"]')?.getBoundingClientRect();
    if (!band || point.x < band.left || point.x > band.right || point.y < band.top || point.y > band.bottom) return null;
  }
  const canTranslate = snapshot.scope && translationOffered(snapshot.scope) && (controller || details);
  return {
    text: details ? String(window.getSelection()) : snapshot.text,
    quote: !details && snapshot.canAddToChat ? () => insertIntoComposer(snapshot.text, snapshot.element, false) : null,
    translate: canTranslate ? () => {
      const live = controller ?? (controller = startController());
      live.translateSelection(snapshot, details?.tokens);
    } : null,
  };
}

/** Hides Translate only where the scope's host settings say it is off; any other state explains itself in the panel. */
function translationOffered(scope: SelectionTranslationScopeValue | null): boolean {
  const source = scope?.lent?.settings ?? translationSettingsSync;
  return translationSettingsOffered(source.snapshot());
}

/** The first line visible through the viewport and all its overflow clips. */
function visibleRect(snapshot: Snapshot): DOMRect | null {
  let left = 0;
  let top = 0;
  let right = window.innerWidth;
  let bottom = window.innerHeight;
  for (let element: Element | null = snapshot.element ?? snapshot.surface;
    element && element !== document.body && element !== document.documentElement;
    element = element.parentElement) {
    const style = window.getComputedStyle(element);
    if (style.display !== "inline" && style.display !== "contents" &&
      (style.overflowX !== "visible" || style.overflowY !== "visible")) {
      const box = element.getBoundingClientRect();
      if (style.overflowX !== "visible") {
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
      }
      if (style.overflowY !== "visible") {
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
    }
    // Preview and details popovers escape the original ancestor's clip.
    if (typeof (element as HTMLElement).showPopover === "function" && element.matches(":popover-open")) break;
    // Without an open popover, details can still be fixed to the viewport.
    // A transformed row instead gives the fixed layer an offset parent.
    if (style.position === "fixed" && "offsetParent" in element && element.offsetParent === null) break;
  }
  if (left >= right || top >= bottom) return null;
  return snapshot.rects.find((rect) =>
    rect.bottom > top && rect.top < bottom && rect.right > left && rect.left < right) ?? null;
}

function createBlockTranslation(blocks: SelectionBlock[]): SelectionTranslation & {
  updateBlocks(blocks: SelectionBlock[]): void;
  updateScope(element: object, scope: SelectionTranslationScopeValue): void;
} {
  const streaming = blocks.map((block) => block.scope.streaming);
  const jobs = blocks.map((block, index) => createSelectionTranslation({
    agentId: block.scope.agentId,
    kind: block.scope.kind,
    text: block.text,
    streaming: streaming.some(Boolean),
    translator: block.scope.lent?.translator,
    host: block.scope.lent?.paseo,
    settings: block.scope.lent?.settings,
    blockIndex: index,
  }));
  const listeners = new Set<() => void>();
  const started = new Set<number>();
  const pendingRetry = new Set<number>();
  let active = false;
  let scheduled = false;
  let retryingStale = false;
  const notify = () => {
    for (const listener of listeners) listener();
    if (!active || scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (!active) return;
      const next = jobs.findIndex((job, index) => pendingRetry.has(index) || job.view()?.status !== "done");
      if (next < 0) { retryingStale = false; return; }
      if (!started.has(next) || pendingRetry.has(next) || (retryingStale && jobs[next]!.view()?.status === "stale")) {
        started.add(next);
        pendingRetry.delete(next);
        jobs[next]!.start();
        for (const listener of listeners) listener();
      }
    });
  };
  const releases = jobs.map((job) => job.subscribe(notify));
  const view = (): SelectionTranslationView | null => {
    const completed: string[] = [];
    let lastDone: Extract<SelectionTranslationView, { status: "done" }> | null = null;
    for (let index = 0; index < jobs.length; index += 1) {
      const current = pendingRetry.has(index) ? null : jobs[index]!.view();
      if (!current) return lastDone ? { status: "running", text: completed.join("\n\n"), targetCode: lastDone.result.targetLanguageCode, modelInfo: lastDone.modelInfo } : null;
      if (current.status === "done") {
        completed.push(current.result.translation);
        lastDone = current;
        continue;
      }
      if (current.status === "running") {
        return { ...current, text: [...completed, ...(current.text ? [current.text] : [])].join("\n\n") || undefined };
      }
      const withPartial = { ...current, partialText: completed.join("\n\n") };
      return completed.length ? withPartial : current;
    }
    const last = jobs.at(-1)!.view();
    if (!last || last.status !== "done") return null;
    return { ...last, result: { ...last.result, translation: completed.join("\n\n") } };
  };
  return {
    sourceKey: jobs.map((job) => job.sourceKey).join("|"),
    start() {
      active = true;
      let index = jobs.findIndex((job) => job.view()?.status !== "done");
      if (index < 0) {
        jobs.forEach((_, index) => pendingRetry.add(index));
        index = 0;
      }
      retryingStale = jobs[index]!.view()?.status === "stale";
      started.add(index);
      pendingRetry.delete(index);
      jobs[index]!.start();
      notify();
    },
    setStreaming(streaming) { for (const job of jobs) job.setStreaming(streaming); },
    setTranslator(translator) { for (const job of jobs) job.setTranslator(translator); },
    updateBlocks(next) {
      next.forEach((block, index) => { streaming[index] = block.scope.streaming; });
      jobs.forEach((job) => job.setStreaming(streaming.some(Boolean)));
    },
    updateScope(element, scope) {
      blocks.forEach((block, index) => { if (block.scopeElement === element) streaming[index] = scope.streaming; });
      jobs.forEach((job) => job.setStreaming(streaming.some(Boolean)));
    },
    view,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    dispose() {
      active = false;
      releases.forEach((release) => release());
      jobs.forEach((job) => job.dispose());
      listeners.clear();
    },
  };
}

function startController(): Controller {
  let selectionTheme: ExtendedThemeTokens | undefined;
  // Set after an action or the reader's own scroll, until the selection
  // changes: keep the highlight without letting a queued update bring the bar
  // back over it.
  let dismissed = false;
  /** When the reader last turned a wheel, moved a touch, or pressed a scrolling key. */
  let gestureAt = Number.NEGATIVE_INFINITY;
  /**
   * What the held pointer pressed. Dragging a scrollbar, the element's own or
   * an overlay beside it, scrolls with the button down; a press on the
   * content inside (a double click, a selection drag) is not scrolling it.
   */
  let pressed: EventTarget | null = null;
  /** The selection Translate was pressed for, and its job. */
  let translation: { snapshot: Snapshot; job: SelectionTranslation; release(): void;
    blocks?: ReturnType<typeof createBlockTranslation> } | null = null;
  /** Watches the active selection's host translation settings so the bar's Translate button updates live. */
  let watchedSettings: { source: Pick<typeof translationSettingsSync, "snapshot" | "subscribe">; release(): void } | null = null;
  const watchSettings = (source: Pick<typeof translationSettingsSync, "snapshot" | "subscribe"> | null) => {
    if (watchedSettings?.source === source) return;
    watchedSettings?.release();
    watchedSettings = source ? { source, release: source.subscribe(() => { if (!translation) schedule(); }) } : null;
  };

  const endTranslation = (clearPanel: boolean) => {
    if (!translation) return;
    translation.release();
    translation.job.dispose();
    translation = null;
    if (clearPanel) bar.setPanel(null);
  };
  // The panel leaves with the bar, whichever path closes it.
  const hide = () => {
    watchSettings(null);
    endTranslation(false);
    bar.hide();
    if (started.refs === 0) started.dispose();
  };

  const translate = (snapshot = readSelection()) => {
    if (!snapshot?.scope) return;
    // A second press on the same selection keeps its panel; Retry re-runs.
    if (translation && sameSelection(translation.snapshot, snapshot)) return;
    endTranslation(true);
    const { agentId, kind, streaming, lent } = snapshot.scope;
    const blocks = snapshot.blocks && snapshot.blocks.length > 1 ? createBlockTranslation(snapshot.blocks) : undefined;
    const job = blocks ?? createSelectionTranslation({
      agentId,
      kind,
      text: snapshot.text,
      streaming,
      translator: lent?.translator,
      host: lent?.paseo,
      settings: lent?.settings,
    });
    const release = job.subscribe(() => {
      if (translation?.job === job) bar.setPanel(job.view());
    });
    translation = { snapshot, job, release, blocks };
    job.start();
    bar.setPanel(job.view());
    bar.pin();
  };

  const bar = createBar({
    done() {
      dismissed = true;
      hide();
    },
    translate,
    retry() {
      translation?.job.start();
    },
    settings() {
      const paseo = translation?.snapshot.scope?.lent?.paseo;
      dismissed = true;
      hide();
      openTranslationSettings(paseo);
    },
    snapshot() {
      return translation?.snapshot ?? readSelection();
    },
  });
  let pending = 0;

  const sync = () => {
    pending = 0;
    const snapshot = dismissed ? null : readSelection();
    if (!snapshot) {
      if (translation) return;
      hide();
      return;
    }
    // Another selection never shows this one's result; its job keeps running
    // into the session cache under its own key.
    if (translation && !sameSelection(translation.snapshot, snapshot)) endTranslation(true);
    if (translation && snapshot.scope) {
      if (translation.blocks && snapshot.blocks) translation.blocks.updateBlocks(snapshot.blocks);
      else translation.job.setStreaming(snapshot.scope.streaming);
      return;
    }
    if (started.refs === 0) {
      hide();
      return;
    }
    // A reply following its output can carry the selection out of its pane.
    const anchor = visibleRect(snapshot);
    if (!anchor) {
      hide();
      return;
    }
    watchSettings(snapshot.scope ? (snapshot.scope.lent?.settings ?? translationSettingsSync) : null);
    if (selectionTheme) bar.setTheme(selectionTheme);
    bar.setSelectionActions(snapshot.canAddToChat, snapshot.scope !== null && translationOffered(snapshot.scope));
    bar.show(anchor);
  };

  // Selection events fire per character during a drag, so they coalesce to the
  // next tick. A timer rather than a frame: an occluded or backgrounded window
  // never runs `requestAnimationFrame`, and the bar would be stuck.
  const schedule = () => {
    if (pending !== 0) return;
    pending = window.setTimeout(sync, 0);
  };

  /** Events from inside the shadow root are retargeted to the host. */
  const onBar = (target: EventTarget | null) => target instanceof Node && bar.host.contains(target);

  const onPointerDown = (event: Event) => {
    // A press on a button reads as a press on the bar and leaves it open.
    if (onBar(event.target)) return;
    pressed = event.target;
    // A press elsewhere puts the bar away until the selection changes; a
    // press that selects (a double click) changes it, and brings the bar.
    dismissed = true;
    hide();
  };
  const onPointerUp = () => {
    pressed = null;
  };
  const draggingScrollbar = (target: EventTarget | null) => {
    if (pressed === null) return false;
    if (pressed === target) return true;
    const scroller = target as Node | null;
    return !(typeof scroller?.contains === "function" && pressed instanceof Node && scroller.contains(pressed));
  };
  const onGesture = (event: Event) => {
    if (!onBar(event.target)) gestureAt = Date.now();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      // Closed until the selection changes, as after a press elsewhere: a
      // page scroll must not bring it back.
      dismissed = true;
      hide();
    } else if (SCROLL_KEYS.has(event.key)) gestureAt = Date.now();
  };

  const onSelectionChange = () => {
    dismissed = false;
    schedule();
  };
  // Scrolling inside the panel does not reach here: scroll events do not
  // cross the shadow root.
  const onScroll = (event: Event) => {
    if (translation) return;
    // The reader's own scroll puts the bar away, as a press does.
    const own = Date.now() - gestureAt < USER_SCROLL_MS || draggingScrollbar(event.target);
    if (own) {
      dismissed = true;
      hide();
      return;
    }
    // The page scrolled by itself: a reply following its output, a list
    // keeping its place. The highlight stays, so the bar follows it.
    schedule();
  };
  const onResize = () => {
    if (translation) bar.reposition();
    else schedule();
  };

  // The translated reply settling rebinds its element, with no selection event.
  // A cleared binding (the first half of a rebind, or an unmount) changes nothing.
  const stopScopeWatch = watchSelectionScopeElements((element, scope) => {
    if (!translation || !scope) return;
    const current = readSelection();
    if (translation.blocks) {
      translation.blocks.updateScope(element, scope);
    } else if (current && sameSelection(translation.snapshot, current) && current.scope) {
      translation.job.setStreaming(current.scope.streaming);
    } else if (translation.snapshot.surface.closest(SCOPE_SELECTOR) === element) {
      translation.job.setStreaming(scope.streaming);
    }
  });

  document.addEventListener("selectionchange", onSelectionChange);
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("pointerup", onPointerUp, true);
  document.addEventListener("pointercancel", onPointerUp, true);
  document.addEventListener("wheel", onGesture, { capture: true, passive: true });
  document.addEventListener("touchmove", onGesture, { capture: true, passive: true });
  document.addEventListener("keydown", onKeyDown, true);
  // The reader's scroll dismisses the bar, the page's own scroll moves it;
  // an open translation stays in place either way.
  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", onResize);

  const started: Controller = {
    bar,
    refs: 0,
    hasTranslation: () => translation !== null,
    setTheme(tokens) {
      selectionTheme = tokens;
      if (!translation) bar.setTheme(tokens);
    },
    translateSelection(snapshot, tokens) {
      // A right click put the bar away; the menu's Translate brings it back with its panel.
      dismissed = false;
      const anchor = visibleRect(snapshot);
      if (!snapshot.scope || !anchor) {
        if (started.refs === 0 && !translation) started.dispose();
        return;
      }
      const theme = tokens ?? selectionTheme;
      if (theme) bar.setTheme(theme);
      bar.setSelectionActions(snapshot.canAddToChat, true);
      bar.show(anchor);
      translate(snapshot);
    },
    dispose() {
      release();
      stopScopeWatch();
      watchSettings(null);
      endTranslation(false);
      window.clearTimeout(pending);
      document.removeEventListener("selectionchange", onSelectionChange);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("pointercancel", onPointerUp, true);
      document.removeEventListener("wheel", onGesture, true);
      document.removeEventListener("touchmove", onGesture, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      bar.dispose();
      if (controller === started) controller = null;
    },
  };
  const release = claimSelectionBar(started);
  return started;
}

/**
 * Keeps one bar alive for as long as at least one enhanced callout is mounted,
 * and feeds it the live theme. Call it from every renderer: the bar is shared,
 * so the calls are reference counts rather than instances.
 */
export function useSelectionActions(tokens: ExtendedThemeTokens, enabled: boolean): void {
  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined" || !enabled) return;
    const active = controller ?? (controller = startController());
    active.refs += 1;
    return () => {
      active.refs -= 1;
      if (active.refs > 0) return;
      if (active.hasTranslation()) return;
      active.dispose();
      if (controller === active) controller = null;
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    controller?.setTheme(tokens);
  }, [tokens, enabled]);
}
