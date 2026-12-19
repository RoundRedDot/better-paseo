import React from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: (props: object) => React.createElement("Icon", props),
  copyText: async () => {},
  useToast: () => ({ show() {}, error() {} }),
}));
vi.mock("@getpaseo/plugin/client", () => ({ useSettings: () => ({ data: undefined }), useRpc: () => async () => null, usePaseo: () => null }));

await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { SystemCard } = await import("../../client/components/system-card");
const { DisclosureHeader } = await import("../../client/ui/disclosure-header");
const { parseSystemEnvelope } = await import("../../client/system-envelope");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tokens = buildThemeTokens({ surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20" } as never);

describe("a system card in the timeline", () => {
  it("draws as a bare disclosure row, with no code-surface card behind it", () => {
    const envelope = parseSystemEnvelope("<system-reminder>\nThe background job finished. Check the screenshots before writing the notes.\n</system-reminder>")!;
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(SystemCard, { envelope, tokens, compact: false })); });
    const filled = renderer.root.findAll((node) => typeof node.type === "string" && node.props.style !== undefined)
      .filter((node) => [node.props.style].flat(Infinity).some((style: { backgroundColor?: string } | null | false) =>
        Boolean(style) && (style as { backgroundColor?: string }).backgroundColor === tokens.v2.surfaceCode));
    expect(filled).toHaveLength(0);
    expect(renderer.root.findByType(DisclosureHeader).props.indicator).toBe(true);
    act(() => renderer.unmount());
  });
});
