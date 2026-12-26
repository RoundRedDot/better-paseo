import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TestRenderer, { act } from "react-test-renderer";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));

import { StyleSheet } from "react-native";
import { BoardSheet } from "../../client/tasks/board/board-sheet";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// React Native's runtime has frame callbacks and Node does not: here a frame is a 16 ms timer, so fake timers drive it.
Object.assign(globalThis, {
  requestAnimationFrame: (callback: (time: number) => void) => setTimeout(() => callback(Date.now()), 16),
  cancelAnimationFrame: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
});

const theme = {
  colors: {
    surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
    foreground: "#111", foregroundMuted: "#777", accent: "#246",
    statusSuccess: "#173", statusWarning: "#960", statusDanger: "#a32",
  },
} as never;

describe("board sheet bottom spacing", () => {
  afterEach(() => {
    delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
  });

  it.each([["ios", 46], ["android", 60], ["web", 0]])("keeps the %s sheet's outer shadow outside its content clip", (os, bottomInset) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    let renderer!: TestRenderer.ReactTestRenderer;
    const sheet = (detent: "half" | "full") => (
      <BoardSheet fullHeight={592} bottomInset={bottomInset} halfHeight={348} open detent={detent} onDetent={() => {}} onClose={() => {}} theme={theme} labels={{ grow: "Grow", shrink: "Shrink", close: "Close" }}><></></BoardSheet>
    );
    act(() => {
      renderer = TestRenderer.create(sheet("half"));
    });
    const node = (id: string) => renderer.root.findAll((value) => typeof value.type === "string" && value.props.testID === id)[0];
    const clip = node("board-sheet-clip");
    const shadow = node("board-sheet-shadow");
    const body = StyleSheet.flatten(node("board-sheet-body")!.props.style);
    if (os === "web") {
      expect(clip).toBeUndefined();
      expect(shadow).toBeUndefined();
      expect(body.boxShadow).toBe("0 -8px 28px rgba(0, 0, 0, 0.14)");
    } else {
      expect(shadow).toBeDefined();
      expect(shadow!.parent?.parent === clip!.parent?.parent).toBe(true);
      expect(shadow!.props.pointerEvents).toBe("none");
      expect(StyleSheet.flatten(shadow!.props.style)).toMatchObject({
        left: 8, right: 8, bottom: bottomInset, borderRadius: 16, height: 348, boxShadow: expect.any(String), transformOrigin: "center bottom",
      });
      expect(body.elevation).toBeUndefined();
      expect(body.shadowOpacity).toBeUndefined();
      expect(clip!.props.pointerEvents).toBe("box-none");
      expect(StyleSheet.flatten(clip!.props.style)).toMatchObject({
        top: 0, left: 8, right: 8, bottom: bottomInset, borderBottomLeftRadius: 16, borderBottomRightRadius: 16, overflow: "hidden",
      });
    }
    const scrim = node("board-sheet-scrim");
    expect(scrim).toBeDefined();
    expect(node("board-sheet-outside")!.props.accessibilityLabel).toBe("Close");
    expect(StyleSheet.flatten(scrim!.props.style)).toMatchObject({ top: 0, bottom: 0, left: 0, right: 0, zIndex: 18 });
    expect(body).toMatchObject({ height: 592, borderTopLeftRadius: 16, borderTopRightRadius: 16 });
    expect(StyleSheet.flatten(node("board-sheet-grabber")!.props.style)).toMatchObject({ width: 30, height: 4 });
    expect(StyleSheet.flatten(node("board-sheet-content")!.props.style).paddingBottom).toBe(4);
    if (os !== "web") {
      act(() => renderer.update(sheet("full")));
      expect(StyleSheet.flatten(node("board-sheet-shadow")!.props.style)).toMatchObject({ height: 592, bottom: bottomInset });
    }
    act(() => renderer.unmount());
  });
});
