import { expect, it, vi } from "vitest";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import "./helpers/quiet-renderer";
import { ProseText, ProseSpan } from "../../client/ui/prose-text";

vi.mock("react-native", () => import("./helpers/rn-mock"));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("keeps nested links inside selectable text", async () => {
  const onPress = vi.fn();
  let renderer!: ReturnType<typeof TestRenderer.create>;
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(
        ProseText,
        { style: { fontSize: 15, lineHeight: 22, color: "#111", marginBottom: 8 } },
        "See ",
        React.createElement(
          ProseSpan,
          { style: { color: "#06c", textDecorationLine: "underline" }, onPress },
          "the ",
          React.createElement(ProseSpan, { style: { fontWeight: "600" } }, "report"),
        ),
        ".",
      ),
    );
  });
  const root = renderer.root.findByType(ProseText);
  const text = root.findAll((node) => String(node.type) === "Text");
  expect(text[0]?.props.selectable).toBe(true);
  expect(text[1]?.props.onPress).toBe(onPress);
  expect(text[2]?.children).toEqual(["report"]);
  act(() => renderer.unmount());
});
