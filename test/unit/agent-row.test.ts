import { describe, expect, it } from "vitest";
import { classifyTool, type ToolCallPayload } from "../../client/tools/classify";
import { summarizeTool } from "../../client/tools/summarize";
import { providerName, shortAgentId, shouldFold } from "../../client/tools/agent-row";
import { readPermission, readPermissionRequest } from "../../client/tools/agent-status";
import { toolbarLabel } from "../../client/i18n/toolbar-strings";

/** The shape Codex's async question takes in a needs-permission notification. */
function questionBody(): string {
  return "Respond with `respond_to_permission` using the `agentId` and `requestId` below.\n\n" +
    `<permission-request>\n${JSON.stringify({ agentId: "a", requestId: "permission-call_4c33", request: { id: "permission-call_4c33",
      provider: "codex", name: "request_user_input_async", kind: "question", input: { questions: [
        { id: "0", header: "Question 1", question: "按此计划实施？", options: [{ label: "按此计划实施" }, { label: "调整计划", description: "先改再做" }], isOther: true },
        { id: "1", header: "Question 2", question: "Which checks?", options: ["tsc", "vitest"], multiSelect: true },
      ] } } }, null, 2)}\n</permission-request>`;
}

const agentId = "58821f29-ede4-48c1-8bb2-60ed7057abca";

function paseo(name: string, input: Record<string, unknown>, output: unknown, status = "completed", error?: string) {
  return summarizeTool(classifyTool({ name: `mcp__paseo__${name}`, callId: name, status, error,
    detail: { type: "unknown", input, output } } as ToolCallPayload));
}

describe("agent row grammar", () => {
  it.each([["Needs answer", "需要回答"], ["Respond", "回复"], ["Allowed", "已允许"], ["Denied", "已拒绝"],
    ["Running subtask", "正在执行子任务"], ["Checking permissions", "正在检查权限"]])("localizes %s", (en, zh) => {
    expect(toolbarLabel(en, "zh")).toBe(zh);
    expect(toolbarLabel(en, "en")).toBe(en);
  });
  it.each([
    ["create running", paseo("create_agent", { title: "Builder", provider: "claude" }, null, "running"),
      { verb: "Creating", target: "Builder", meta: ["Claude"], tone: "default" }],
    ["create failed", paseo("create_agent", { title: "Builder", provider: "grok" }, null, "failed", "Unknown model grok-5.\nmore"),
      { verb: "Create failed", target: "Builder", meta: ["Unknown model grok-5."], tone: "danger" }],
    ["send sent", paseo("send_agent_prompt", { agentId, prompt: "go" }, { success: true, disposition: "steered" }),
      { verb: "Sent prompt", target: "58821f29", meta: ["steered running turn"], agent: { id: agentId, targetIsId: true } }],
    ["status", paseo("get_agent_status", { agentId }, { status: "running", snapshot: { title: "Reviewer" } }),
      { verb: "Status", target: "Reviewer", meta: ["running"], agent: { targetIsId: false } }],
    ["list agents", paseo("list_agents", {}, { agents: [{ id: "a", status: "running" }, { id: "b", status: "running" }, { id: "c", status: "idle" }] }),
      { verb: "Listed agents", target: "3 agents", meta: ["2 running · 1 idle"] }],
    ["cancel not applied", paseo("cancel_agent", { agentId }, { success: false }),
      { verb: "Cancel turn", meta: ["not applied"], tone: "default" }],
    ["kill failed", paseo("kill_agent", { agentId }, null, "failed", "agent busy"),
      { verb: "Close agent", meta: ["failed · agent busy"], tone: "danger" }],
    ["set mode", paseo("set_agent_mode", { agentId, modeId: "plan" }, { success: true, newMode: "plan" }),
      { verb: "Set mode", meta: ["→ plan"] }],
    ["deny permission", paseo("respond_to_permission", { agentId, requestId: "p1", response: { behavior: "deny" } }, { success: true }),
      { verb: "Denied", agent: { icon: "ShieldX" } }],
  ])("%s", (_label, summary, expected) => {
    expect(summary).toMatchObject(expected);
  });

  it("names a waiting permission's tool and colours the row as a warning", () => {
    const text = `Agent ${agentId} (Builder) needs permission.\n\n<permission-request>\n${JSON.stringify({ agentId, requestId: "p7",
      request: { id: "p7", name: "Bash", input: { command: "rm -rf out" } } })}\n</permission-request>`;
    const summary = summarizeTool(classifyTool({ name: "agent_message", status: "completed", detail: { type: "plain_text", text },
      agentMessage: { event: "permission-required", sender: { id: agentId, title: "Builder" }, text } }));
    expect(summary).toMatchObject({ verb: "Needs permission", target: "Builder", meta: ["Bash"], tone: "warning",
      agent: { icon: "ShieldAlert" } });
  });

  it.each(["running", "completed"] as const)("omits a repeated subtask type while %s", (status) => {
    const summary = summarizeTool(classifyTool({ name: "Task", status, detail: { type: "sub_agent",
      subAgentType: "Sub-agent", description: "Sub-agent", log: "" } }));
    expect(summary).toMatchObject({ target: "Sub-agent", meta: [] });
  });

  it("keeps action counts when the subtask title already names the type", () => {
    const summary = summarizeTool(classifyTool({ name: "Task", status: "completed", detail: { type: "sub_agent",
      subAgentType: "explore", description: "Explore", log: "", actions: [{ index: 0, toolName: "Grep" }] } }));
    expect(summary).toMatchObject({ target: "Explore", meta: ["1 action"] });
  });

  it("keeps the subtask type and action count as one meta entry", () => {
    const summary = summarizeTool(classifyTool({ name: "Task", status: "running", detail: { type: "sub_agent",
      subAgentType: "explore", description: "Map the store", log: "", actions: [{ index: 0, toolName: "Grep" }] } }));
    expect(summary).toMatchObject({ verb: "Running subtask", target: "Map the store", meta: ["Explore · 1 action"] });
  });
});

describe("Codex MCP approval input", () => {
  const request = { provider: "codex", kind: "tool", mcp: { server: "demo", tool: "run" } };
  const form = { mode: "form", requestedSchema: { type: "object", properties: {} }, url: null };

  it("keeps the original input and only omits the empty form from display", () => {
    const input = { ...form, mode: "openai/form" };
    expect(readPermission({ ...request, input })).toMatchObject({ command: undefined, input });
    expect(readPermission({ input: form }).command).toBe(JSON.stringify(form, null, 2));
    expect(readPermission({ ...request, input: { ...form, command: "pwd" } }).command).toBe("pwd");
  });

  it.each([
    { ...form, requestedSchema: { type: "object", properties: { path: { type: "string" } } } },
    { ...form, requestedSchema: { ...form.requestedSchema, description: "Check access" } },
    { ...form, url: "https://example.org/" },
    { ...form, args: { path: "out" } },
  ])("keeps meaningful input visible (%j)", (input) => {
    expect(readPermission({ ...request, input }).command).toBe(JSON.stringify(input, null, 2));
  });
});

describe("agent identity helpers", () => {
  it("shortens IDs and names providers", () => {
    expect(shortAgentId(agentId)).toBe("58821f29");
    expect(shortAgentId("remote::reviewer")).toBe("reviewer");
    expect(providerName("cursor/grok-4.7")).toBe("Cursor");
    expect(providerName("acme")).toBe("acme");
  });

  it("reads a permission request and drops the model-facing instruction", () => {
    const body = "Respond with `respond_to_permission` using the `agentId` and `requestId` below.\n\n" +
      `<permission-request>\n${JSON.stringify({ agentId, requestId: "p7", request: { id: "p7", title: "Bash",
        description: "Clear screenshots", input: { command: "rm -rf out" } } }, null, 2)}\n</permission-request>`;
    expect(readPermissionRequest(body)).toMatchObject({ requestId: "p7", title: "Bash", description: "Clear screenshots",
      command: "rm -rf out", rest: "" });
    expect(readPermissionRequest(body)?.questions).toBeUndefined();
    expect(readPermissionRequest("no request")).toBeUndefined();
  });

  it("reads a question request as questions and options, not a JSON dump", () => {
    const view = readPermissionRequest(questionBody());
    expect(view).toMatchObject({ requestId: "permission-call_4c33", kind: "question", name: "request_user_input_async" });
    expect(view?.command).toBeUndefined();
    expect(view?.questions).toEqual([
      { header: "Question 1", question: "按此计划实施？", options: [{ label: "按此计划实施" }, { label: "调整计划", description: "先改再做" }],
        multiSelect: false, allowOther: true, allowEmpty: false, placeholder: undefined },
      { header: "Question 2", question: "Which checks?", options: [{ label: "tsc" }, { label: "vitest" }],
        multiSelect: true, allowOther: false, allowEmpty: false, placeholder: undefined },
    ]);
  });

  it("reads a plan's markdown and the provider's own actions", () => {
    const body = `<permission-request>\n${JSON.stringify({ requestId: "plan-1", request: { id: "plan-1", kind: "plan", name: "ExitPlanMode",
      input: { plan: "## Plan\n\n1. Do it" }, actions: [{ id: "implement", label: "Implement", behavior: "allow", variant: "primary" },
        { id: "keep", label: "Keep planning", behavior: "deny" }, { id: "bad", behavior: "maybe" }] } })}\n</permission-request>`;
    expect(readPermissionRequest(body)).toMatchObject({ plan: "## Plan\n\n1. Do it", command: undefined, actions: [
      { id: "implement", label: "Implement", behavior: "allow", variant: "primary" },
      { id: "keep", label: "Keep planning", behavior: "deny", variant: undefined }] });
  });

  it("names a question request by its question count", () => {
    const text = `Agent ${agentId} (Builder) needs permission.\n\n${questionBody()}`;
    const summary = summarizeTool(classifyTool({ name: "agent_message", status: "completed", detail: { type: "plain_text", text },
      agentMessage: { event: "permission-required", sender: { id: agentId, title: "Builder" }, text } }));
    expect(summary).toMatchObject({ verb: "Needs answer", target: "Builder", meta: ["2 questions"], tone: "warning",
      agent: { icon: "MessageCircleQuestion" } });
  });

  it("folds long bodies but not ones that would hide only a few lines", () => {
    expect(shouldFold("a\n".repeat(12).trim())).toBe(false);
    expect(shouldFold("a\n".repeat(13).trim())).toBe(false);
    expect(shouldFold("a\n".repeat(14).trim())).toBe(true);
    expect(shouldFold("x".repeat(901))).toBe(true);
  });
});
