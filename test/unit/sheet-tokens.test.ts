import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", async () => import("./helpers/rn-mock"));
import {
  SHEET_EDGE, SHEET_HANDLE, SHEET_SCRIM, SHEET_SURFACE_BLEED, SHEET_SURFACE_INSET, SHEET_SURFACE_PADDING,
  sheetButtonStyle, sheetFooterStyle, sheetIconRowInset,
} from "../../client/ui/tokens/sheet";

describe("sheet geometry", () => {
  it("puts text, icons and surface text on one 16 content line", () => {
    expect(SHEET_EDGE).toBe(16);
    // A surface reaches 8 from the side and pads its text back onto the line.
    expect(SHEET_SURFACE_INSET + SHEET_SURFACE_PADDING).toBe(SHEET_EDGE);
    expect(SHEET_EDGE + SHEET_SURFACE_BLEED.marginHorizontal).toBe(SHEET_SURFACE_INSET);
    expect(SHEET_SURFACE_BLEED.marginHorizontal + SHEET_SURFACE_BLEED.paddingHorizontal).toBe(0);
    // An icon row is inset so the icon, not its button, starts on the line.
    expect(sheetIconRowInset({ button: 36, icon: 18 })).toBe(7);
    expect(sheetIconRowInset({ button: 44, icon: 20 })).toBe(4);
    expect(sheetIconRowInset({ button: 28, icon: 16 })).toBe(10);
    expect(sheetIconRowInset({ button: 60, icon: 16 })).toBe(0);
  });

  it("takes the host sheet's handle and scrim", () => {
    expect(SHEET_HANDLE).toMatchObject({ strip: 16, width: 30, height: 4, radius: 2 });
    expect(SHEET_SCRIM).toBe("rgba(0, 0, 0, 0.45)");
  });


  it("draws footer buttons as borderless 44 pills: the accent for the primary, surface2 otherwise", () => {
    const colors = { accent: "#20744a", surface2: "#f4f4f5" };
    expect(sheetButtonStyle({ primary: true, ...colors })).toMatchObject({ minHeight: 44, borderRadius: 22, backgroundColor: "#20744a", flexGrow: 1 });
    const secondary = sheetButtonStyle({ grow: false, ...colors });
    expect(secondary).toMatchObject({ borderRadius: 22, backgroundColor: "#f4f4f5" });
    expect(secondary.borderWidth).toBeUndefined();
    expect(secondary.flexGrow).toBeUndefined();
    expect(sheetButtonStyle({ minHeight: 50, ...colors }).borderRadius).toBe(25);
    expect(sheetFooterStyle("#eee")).toMatchObject({ paddingTop: 12, paddingHorizontal: 16, borderTopWidth: 1, borderTopColor: "#eee" });
  });
});
