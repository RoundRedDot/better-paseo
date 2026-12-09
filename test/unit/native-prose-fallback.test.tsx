import React from "react";
import { describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: (props: object) => React.createElement("Icon", props),
  copyText: vi.fn(async () => {}),
  useToast: () => ({ show() {}, error() {} }),
}));
vi.mock("@getpaseo/plugin/client", () => ({
  useSettings: () => ({ data: undefined }),
  usePaseo: () => ({}),
  useRpc: () => async () => null,
}));
const nativeMounts: string[] = [];
// The app under test never registered EnrichedMarkdownText: mounting it throws as Fabric does.
vi.mock("../../client/components/markdown/render/prose", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../client/components/markdown/render/prose")>();
  const missing = (name: string) => {
    nativeMounts.push(name);
    throw new Error("View config getter callback for component `EnrichedMarkdownText` must be a function (received `undefined`).");
  };
  return {
    ...actual,
    NativeProseGroup: () => missing("group"),
    MarkdownProse: (props: Parameters<typeof actual.MarkdownProse>[0]) =>
      props.context.plainProse ? React.createElement(actual.MarkdownProse, props) : missing("prose"),
  };
});
// React reports the first failed attempt as recoverable before the block's boundary takes over.
const recovered: unknown[] = [];
(globalThis as { reportError?: (error: unknown) => void }).reportError = (error) => recovered.push(error);
await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { MarkdownView } = await import("../../client/components/markdown/markdown-view");
const { hostLacksNativeProse } = await import("../../client/components/markdown/render/md-block");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const colors = { surface0: "#ffffff", surface1: "#f6f6f7", surface2: "#ececee", border: "#e2e2e6",
  foreground: "#1b1b1f", foregroundMuted: "#888891", accent: "#3b6fe0", accentForeground: "#ffffff",
  statusSuccess: "#1f8a5b", statusWarning: "#a36a00", statusDanger: "#d23c3c" };

function render(text: string) {
  let tree!: ReturnType<typeof TestRenderer.create>;
  act(() => { tree = TestRenderer.create(<MarkdownView text={text} tokens={buildThemeTokens(colors)} variant="document" />); });
  return JSON.stringify(tree.toJSON());
}

describe("iOS app without the host's native Markdown view", () => {
  it("draws replies as plain prose instead of failing, and stops trying the native view", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
    expect(hostLacksNativeProse()).toBe(false);
    const first = render("Hello **world**\n\nA second paragraph.\n\n# Heading");
    expect(first).toContain("world");
    expect(first).toContain("A second paragraph.");
    expect(first).toContain("Heading");
    expect(hostLacksNativeProse()).toBe(true);
    nativeMounts.length = 0;
    expect(render("Another reply")).toContain("Another reply");
    expect(nativeMounts).toEqual([]);
    expect(recovered.every((error) => String((error as Error).cause).includes("EnrichedMarkdownText"))).toBe(true);
  });
});
