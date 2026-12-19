import React from "react";
import { describe, expect, it, vi } from "vitest";
import TestRenderer, { act } from "react-test-renderer";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: (props: Record<string, unknown>) => React.createElement("Icon", props),
}));

import { ExitMark, parseExitMeta } from "../../client/ui/exit-mark";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("ExitMark", () => {
  it("renders Check for exit 0 and X icon plus code for failures without unicode cross glyphs", () => {
    let ok!: TestRenderer.ReactTestRenderer;
    let fail!: TestRenderer.ReactTestRenderer;
    act(() => {
      ok = TestRenderer.create(<ExitMark code={0} color="#666666" iconSize={14} />);
      fail = TestRenderer.create(<ExitMark code={130} color="#d92d20" iconSize={14} />);
    });
    const okIcon = ok.root.findByType("Icon" as never);
    expect(okIcon.props.name).toBe("Check");
    expect(okIcon.props.color).toBe("#666666");

    const failIcon = fail.root.findByType("Icon" as never);
    expect(failIcon.props.name).toBe("X");
    expect(failIcon.props.color).toBe("#d92d20");
    const texts = fail.root.findAllByType("Text" as never).flatMap((node) => node.children);
    expect(texts).toEqual(["130"]);
    expect(texts.join("")).not.toMatch(/[✓✗]/);

    act(() => {
      ok.unmount();
      fail.unmount();
    });
  });

  it("reads the code from an exit meta entry only", () => {
    expect(parseExitMeta("exit 0")).toBe(0);
    expect(parseExitMeta("exit 2")).toBe(2);
    expect(parseExitMeta("exit -1")).toBe(-1);
    expect(parseExitMeta("1.2s")).toBeUndefined();
    expect(parseExitMeta("+3 −1")).toBeUndefined();
  });
});
