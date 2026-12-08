import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TestRenderer, { act } from "react-test-renderer";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return { Icon: rn.View, ScrollView: rn.ScrollView, TextInput: rn.TextInput,
    copyText: vi.fn(async () => {}), useToast: () => ({ show: vi.fn(), error: vi.fn() }) };
});
const input = vi.hoisted(() => ({ hover: false }));
vi.mock("../../client/ui/use-input-capabilities", () => ({
  useInputCapabilities: () => ({ hover: input.hover, touch: !input.hover, compact: false, native: false }),
}));
import { ANDROID_NAV_FALLBACK, androidBottomInset, androidContentBottomPad } from "../../client/details/shell/safe-area";
import { TurboModuleRegistry } from "react-native";
import { RowMenu } from "../../client/details/row-menu";
import { CascadeMenu } from "../../client/ui/menu/cascade-menu";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { Dimensions } from "./helpers/rn-mock";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const tokens = buildThemeTokens({ surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20" });

// Android leaves the details panel no bottom inset of its own: under
// edge-to-edge the Modal reaches under the navigation bar (QA round 2).
describe("Android bottom inset", () => {
  it("keeps nothing clear when the Modal stops above the navigation bar", () => {
    expect(androidBottomInset(796, 844, 796, 24)).toBe(0);
    expect(androidBottomInset(796, 844, 796, 24, 48)).toBe(0);
  });

  it("uses the system inset when the Modal reaches the screen edge", () => {
    expect(androidBottomInset(844, 844, 844, 24, 48)).toBe(48);
    expect(androidBottomInset(844, 844, 844, 24, 0)).toBe(0);
  });

  it("reads the bar from the screen and window when the window leaves it out", () => {
    expect(androidBottomInset(844, 844, 820, 24)).toBe(24);
    expect(androidBottomInset(844, 844, 796, 24)).toBe(48);
    // A window that leaves out the status bar as well.
    expect(androidBottomInset(844, 844, 772, 24)).toBe(48);
  });

  it("falls back to the gesture bar when an edge-to-edge window leaves nothing out", () => {
    expect(androidBottomInset(844, 844, 844, 24)).toBe(ANDROID_NAV_FALLBACK);
    expect(ANDROID_NAV_FALLBACK).toBe(24);
  });
});

describe("Android sheet pad from the system inset", () => {
  const originalGet = TurboModuleRegistry.get;
  afterEach(() => {
    TurboModuleRegistry.get = originalGet;
    delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
  });

  function os(name: string) {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = name;
  }

  function inset(bottom: number | null) {
    TurboModuleRegistry.get = ((moduleName: string) => {
      if (moduleName !== "RNCSafeAreaContext" || bottom === null) return null;
      return { getConstants: () => ({ initialWindowMetrics: { insets: { bottom } } }) };
    }) as typeof TurboModuleRegistry.get;
  }

  it("uses the measured navigation bar on Android and keeps at least the design pad", () => {
    os("android");
    inset(48);
    expect(androidContentBottomPad()).toBe(48);
    inset(0);
    expect(androidContentBottomPad()).toBe(4);
    inset(null);
    expect(androidContentBottomPad()).toBe(ANDROID_NAV_FALLBACK);
  });

  it("leaves iOS and web on the design pad", () => {
    inset(34);
    os("ios");
    expect(androidContentBottomPad()).toBe(4);
    os("web");
    expect(androidContentBottomPad()).toBe(4);
  });
});

describe("row menu", () => {
  it.each([[390, true], [700, true], [1000, false]] as const)("uses the panel icon for width %i", (width, bottomSheet) => {
    const dimensions = vi.spyOn(Dimensions, "get").mockReturnValue({ width, height: 844, scale: 3, fontScale: 1 });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => {
      renderer = TestRenderer.create(createElement(RowMenu, {
        anchor: { x: 0, y: 300, width: 390, height: 28 }, title: "npm test", hasBody: true,
        copyItems: [], tokens, onOpen() {}, onToggle() {}, onClose() {},
      }));
    });
    const item = renderer.root.findAll((node) => node.props.accessibilityLabel === "Open details" && node.props.accessibilityRole === "menuitem")[0]!;
    expect(item.findAll((node) => node.props.testID === "bottom-sheet-icon-handle").length > 0).toBe(bottomSheet);
    expect(item.findAll((node) => node.props.name === "Square").length > 0).toBe(bottomSheet);
    expect(item.findAll((node) => node.props.name === "PanelRight").length > 0).toBe(!bottomSheet);
    act(() => renderer.unmount());
    dimensions.mockRestore();
  });

  it("draws no scroll track beside its items when the menu scrolls", () => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    const items = Array.from({ length: 30 }, (_, index) => ({ key: `copy-${index}`, label: `Copy ${index}`, icon: "Copy" }));
    act(() => {
      renderer = TestRenderer.create(createElement(CascadeMenu, {
        sections: [{ key: "copy", items }], theme: tokens.hostTheme, width: 240, maxHeight: 200, nativeScroll: true,
        top: 0, align: "left", onClose() {},
      }));
    });
    const scroller = renderer.root.findAll((node) => (node.type as unknown) === "ScrollView")[0]!;
    expect(scroller.props.showsVerticalScrollIndicator).toBe(false);
    act(() => renderer.unmount());
  });

  it.each([["side", true], [undefined, false]] as const)("asks for form %s from the menu (pointer = %s)", (form, hover) => {
    input.hover = hover;
    const onOpen = vi.fn();
    const onClose = vi.fn();
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => {
      renderer = TestRenderer.create(createElement(RowMenu, {
        anchor: { x: 0, y: 300, width: 390, height: 28 }, title: "npm test", hasBody: true,
        copyItems: [], tokens, onOpen, onToggle() {}, onClose,
      }));
    });
    const item = renderer.root.findAll((node) => node.props.accessibilityLabel === "Open details" && node.props.accessibilityRole === "menuitem")[0]!;
    act(() => item.props.onPress());
    expect(onClose).toHaveBeenCalledOnce();
    expect(onOpen).toHaveBeenCalledWith(form);
    act(() => renderer.unmount());
    input.hover = false;
  });

  function menuLabels(props: Partial<Parameters<typeof RowMenu>[0]>) {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => {
      renderer = TestRenderer.create(createElement(RowMenu, {
        anchor: { x: 0, y: 300, width: 390, height: 28 }, title: "npm test", hasBody: true,
        copyItems: [
          { id: "command", label: "Copy command", icon: "SquareTerminal", text: "npm test" },
          { id: "output", label: "Copy output", icon: "Copy", text: "ok" },
        ], tokens, onOpen() {}, onToggle() {}, onClose() {}, ...props,
      }));
    });
    const labels = renderer.root.findAll((node) => node.props.accessibilityRole === "menuitem" && typeof node.type !== "string")
      .map((node) => node.props.accessibilityLabel as string);
    act(() => renderer.unmount());
    return [...new Set(labels)];
  }

  it("puts the copies first, in the row's order, before the ways to look at it", () => {
    expect(menuLabels({})).toEqual(["Copy command", "Copy output", "Open details", "Expand in timeline"]);
  });

  it("offers to collapse an opened row and drops Open details for the row on show", () => {
    expect(menuLabels({ expanded: true, detailsOpen: true })).toEqual(["Copy command", "Copy output", "Collapse in timeline"]);
  });
});
