import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => import("./helpers/rn-mock"));

const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { FLOAT, floatHover, PREVIEW_HEADER, previewHeaderLook, scrollEdgeShadow } = await import("../../client/ui/tokens/float");
const { PREVIEW_HEAD_HEIGHT, previewPanelCss, previewPanelVars, watchPreviewScroll } = await import("../../client/ui/preview-panel-dom");

const tokens = buildThemeTokens({
  surface0: "#ffffff", surface1: "#f6f6f7", surface2: "#ececee", border: "#e2e2e6",
  foreground: "#1b1b1f", foregroundMuted: "#6b6b75", accent: "#3b6fe0",
  accentForeground: "#ffffff", statusSuccess: "#1f8a5b", statusWarning: "#a36a00", statusDanger: "#d23c3c",
});

const flat = (css: string) => css.replace(/\s+/g, " ");

describe("the hover preview's panel as DOM", () => {
  it("is as tall as the preview's header: a row of toolbar items, its padding and the divider", () => {
    expect(PREVIEW_HEAD_HEIGHT).toBe(FLOAT.item + PREVIEW_HEADER.paddingY * 2 + PREVIEW_HEADER.border);
    const css = flat(previewPanelCss({ head: ".head", button: ".btn" }));
    expect(css).toContain(`min-height: ${PREVIEW_HEAD_HEIGHT}px;`);
    expect(css).toContain(`padding: ${PREVIEW_HEADER.paddingY}px ${PREVIEW_HEADER.paddingX}px;`);
    expect(css).toContain(`border-bottom: ${PREVIEW_HEADER.border}px solid var(--bc-preview-head-border);`);
    expect(css).toContain(".head[data-scrolled] { box-shadow: var(--bc-preview-head-shadow); }");
  });

  it("fills a button under the pointer and while pressed as the preview toolbar does, without a fade", () => {
    const css = flat(previewPanelCss({ head: ".head", button: ".btn" }));
    expect(css).toContain(`width: ${FLOAT.item}px; height: ${FLOAT.item}px;`);
    expect(css).toContain(`border-radius: ${FLOAT.itemRadius}px;`);
    expect(css).toContain("transition: none;");
    expect(css).toContain(".btn:hover, .btn:active { background-color: var(--bc-preview-hover); }");
    expect(css).toContain(`.btn svg { width: ${FLOAT.iconSize}px; height: ${FLOAT.iconSize}px; stroke-width: 1.5; }`);
    // The panel's own rules show and hide its buttons: a hidden selection action stays hidden in the header.
    expect(css).not.toMatch(/\.btn \{[^}]*display:/);
    // No body asked for, none drawn.
    expect(css).not.toContain("overflow-y");
  });

  it("puts the body's top inset inside its scroller, with the host's thin scrollbar", () => {
    const css = flat(previewPanelCss({ head: ".head", button: ".btn", body: ".body" }));
    const inset = PREVIEW_HEADER.bodyInset;
    expect(css).toContain(`.body { box-sizing: border-box; overflow-y: auto; overscroll-behavior: contain; padding: ${inset}px ${inset}px ${inset}px;`);
    expect(css).toContain("scrollbar-width: thin; scrollbar-color: var(--bc-preview-thumb) transparent;");
    expect(flat(previewPanelCss({ head: ".head", button: ".btn", body: ".body", bodyBottom: 0 }))).toContain(`padding: ${inset}px ${inset}px 0px;`);
  });

  it("takes the preview header's colours and shadow", () => {
    const vars = new Map(previewPanelVars(tokens));
    const head = previewHeaderLook(tokens);
    expect(vars.get("--bc-preview-head-bg")).toBe(head.backgroundColor);
    expect(vars.get("--bc-preview-head-border")).toBe(head.borderBottomColor);
    expect(vars.get("--bc-preview-head-shadow")).toBe(scrollEdgeShadow(tokens.isDark));
    expect(vars.get("--bc-preview-hover")).toBe(floatHover(tokens));
    expect(vars.get("--bc-preview-icon")).toBe(tokens.foregroundMuted);
    expect(vars.get("--bc-preview-thumb")).toContain("var(--colors-foreground-extra-muted,");
  });

  it("marks the header while the body is scrolled from its top, and unmarks it on release", () => {
    const attributes = new Set<string>();
    const head = { toggleAttribute: (name: string, on: boolean) => { if (on) attributes.add(name); else attributes.delete(name); } };
    const body = Object.assign(new EventTarget(), { scrollTop: 20 });
    const release = watchPreviewScroll(body as unknown as HTMLElement, head as unknown as HTMLElement);
    // Already scrolled when watched.
    expect(attributes.has("data-scrolled")).toBe(true);
    body.scrollTop = 0;
    body.dispatchEvent(new Event("scroll"));
    expect(attributes.has("data-scrolled")).toBe(false);
    body.scrollTop = 1;
    body.dispatchEvent(new Event("scroll"));
    expect(attributes.has("data-scrolled")).toBe(true);
    release();
    expect(attributes.has("data-scrolled")).toBe(false);
    body.scrollTop = 30;
    body.dispatchEvent(new Event("scroll"));
    expect(attributes.has("data-scrolled")).toBe(false);
  });
});
