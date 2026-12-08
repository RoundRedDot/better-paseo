import { describe, expect, it } from "vitest";
import { classifyTool, type ToolCallPayload } from "../../client/tools/classify";
import { summarizeTool } from "../../client/tools/summarize";

// Issue #80: Antigravity answers a catalog call with `key=value` summary lines
// ahead of the JSON body. The fixtures below are sanitized stand-ins for those
// answers: real shapes, made-up ids.
const PROVIDERS_JSON = {
  providers: [
    { id: "codex", label: "Codex", status: "available", modes: [] },
    { id: "antigravity", label: "Antigravity", status: "available", modes: [] },
    { id: "antigravity-2", label: "Antigravity 2", status: "available", modes: [] },
    { id: "claude", label: "Claude", status: "unavailable", modes: [] },
  ],
};
const MODELS_JSON = { provider: "codex", models: [{ id: "model-a", label: "Model A", isDefault: true }, { id: "model-b", label: "Model B" }] };
const PROFILES_JSON = { profiles: [{ id: "p1", name: "Review", provider: "codex" }] };
const INSPECT_JSON = { provider: "codex", label: "Codex", status: "available", modes: [{ id: "auto", label: "Auto" }] };

const summarized = (lines: string[], body: unknown, eol = "\n") =>
  [...lines, "", JSON.stringify(body, null, 2)].join(eol);

const SUMMARIZED = {
  list_providers: summarized(["providers_count=4", "providers_ids=codex,antigravity,antigravity-2,claude"], PROVIDERS_JSON),
  list_models: summarized(["models_count=2", "models_ids=model-a,model-b"], MODELS_JSON),
  list_profiles: summarized(["profiles_count=1", "profiles_ids=p1"], PROFILES_JSON),
  inspect_provider: summarized(["provider=codex", "status=available"], INSPECT_JSON),
};

/** Each transport a catalog answer has reached the plugin through. */
const TRANSPORTS: Array<[string, (tool: string, input: Record<string, unknown>, text: string) => ToolCallPayload]> = [
  ["Antigravity paseo.<tool>, plain text", (tool, input, text) =>
    ({ name: `paseo.${tool}`, callId: tool, status: "completed", detail: { type: "unknown", input, output: text } })],
  ["MCP content block", (tool, input, text) =>
    ({ name: `mcp__paseo__${tool}`, callId: tool, status: "completed", detail: { type: "unknown", input,
      output: { content: [{ type: "text", text }] } } })],
  ["OpenCode paseo_<tool>", (tool, input, text) =>
    ({ name: `paseo_${tool}`, callId: tool, status: "completed", detail: { type: "unknown", input, output: text } })],
];

const rowOf = (payload: ToolCallPayload) => summarizeTool(classifyTool(payload));

describe("catalog rows read JSON behind summary lines (#80)", () => {
  describe.each(TRANSPORTS)("%s", (_name, make) => {
    it("counts providers", () => {
      expect(rowOf(make("list_providers", {}, SUMMARIZED.list_providers)))
        .toMatchObject({ verb: "Providers", target: "3 available", meta: ["1 unavailable"] });
    });
    it("counts models", () => {
      expect(rowOf(make("list_models", { provider: "codex" }, SUMMARIZED.list_models)))
        .toMatchObject({ verb: "Models", target: "Codex", meta: ["2 models"] });
    });
    it("counts profiles", () => {
      expect(rowOf(make("list_profiles", {}, SUMMARIZED.list_profiles)))
        .toMatchObject({ verb: "Profiles", target: "1 profile" });
    });
    it("names the inspected provider and its modes", () => {
      expect(rowOf(make("inspect_provider", { provider: "codex" }, SUMMARIZED.inspect_provider)))
        .toMatchObject({ verb: "Provider", target: "Codex", meta: ["1 mode"] });
    });
  });

  it("reads Windows line endings", () => {
    const text = summarized(["providers_count=4", "providers_ids=codex,antigravity,antigravity-2,claude"], PROVIDERS_JSON, "\r\n");
    expect(rowOf(TRANSPORTS[0]![1]("list_providers", {}, text))).toMatchObject({ target: "3 available" });
  });
});

describe("catalog rows tell a genuine empty answer from an unreadable one (#80)", () => {
  const plain = TRANSPORTS[0]![1];

  it.each([
    ["list_providers", {}, { providers: [] }, { verb: "Providers", target: "0 available", meta: [] }],
    ["list_models", { provider: "codex" }, { models: [] }, { verb: "Models", target: "Codex", meta: ["0 models"] }],
    ["list_profiles", {}, { profiles: [] }, { verb: "Profiles", target: "0 profiles" }],
  ])("%s answering an empty list reads 0", (tool, input, body, expected) => {
    expect(rowOf(plain(tool, input, summarized([`${tool.slice(5)}_count=0`], body)))).toMatchObject(expected);
    expect(rowOf(plain(tool, input, JSON.stringify(body)))).toMatchObject(expected);
  });

  const UNREADABLE: Array<[string, string]> = [
    ["summary lines alone", "providers_count=4\nproviders_ids=codex,antigravity"],
    ["a cut-off JSON body", 'providers_count=4\n\n{\n  "providers": [{ "id": "codex"'],
    ["an error sentence", "Error: result exceeds maximum allowed tokens."],
    ["JSON without the expected list", '{ "message": "daemon busy" }'],
  ];

  it.each(UNREADABLE)("list_providers answering %s shows no count", (_name, text) => {
    const row = rowOf(plain("list_providers", {}, text));
    expect(row.verb).toBe("Providers");
    expect(row.target).toBeUndefined();
    expect(row.meta ?? []).toEqual([]);
  });

  it.each(UNREADABLE)("list_models answering %s names the provider without a count", (_name, text) => {
    const row = rowOf(plain("list_models", { provider: "codex" }, text.replaceAll("providers", "models")));
    expect(row).toMatchObject({ verb: "Models", target: "Codex" });
    expect(row.meta ?? []).toEqual([]);
  });

  it.each(UNREADABLE)("list_profiles answering %s shows no count", (_name, text) => {
    const row = rowOf(plain("list_profiles", {}, text.replaceAll("providers", "profiles")));
    expect(row.verb).toBe("Profiles");
    expect(row.target).toBeUndefined();
  });

  it("an empty answer to list_models has no count either", () => {
    const row = rowOf(plain("list_models", { provider: "claude" }, ""));
    expect(row).toMatchObject({ verb: "Models", target: "Claude" });
    expect(row.meta ?? []).toEqual([]);
  });
});
