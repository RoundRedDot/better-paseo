import { describe, expect, it } from "vitest";
import { linearBadge, linearConfig, workspaceLinearIssues } from "../../client/tasks/linear";

const enabled = { enabled: true, organization: "demo", teamKeys: "ENG, UI" };
const own = linearConfig("own", enabled);
const link = { id: "ENG-7", url: "https://linear.app/demo/issue/ENG-7" };
const source = { branch: "feature/eng-7-test", linearIssues: workspaceLinearIssues([{ url: link.url }]) };

describe("Linear task links", () => {
  it("requires this host's explicit opt-in even for workspace links", () => {
    expect(linearBadge(source, undefined, "own", undefined)).toBeNull();
    expect(linearBadge(source, undefined, "own", linearConfig("own", { ...enabled, enabled: false }))).toBeNull();
    expect(linearBadge(source, undefined, "own", linearConfig("own", { ...enabled, teamKeys: "*" }))).toBeNull();
    expect(linearBadge(source, undefined, "other", own)).toBeNull();
    expect(linearBadge(source, undefined, undefined, own)).toBeNull();
    expect(linearBadge(source, { id: "own", local: false }, "own", own)).toBeNull();
    expect(linearBadge(source, { id: "other", local: true }, "own", own)).toBeNull();
    expect(linearBadge(source, { id: "own", local: true }, "own", own)).toEqual(link);
  });

  it("uses only the canonical workspace and issue path, with optional filters", () => {
    const config = linearConfig("own", { enabled: true, organization: "", teamKeys: "" });
    const linearIssues = workspaceLinearIssues([{ url: `${link.url}/my-title?ref=123#comment` }, link.url]);
    expect(linearBadge({ branch: null, linearIssues }, undefined, "own", config)).toEqual(link);
    for (const title of ["修复-标题", "%E4%BF%AE%E5%A4%8D", "fix%20layout"]) {
      expect(workspaceLinearIssues([`${link.url}/${title}`])).toEqual(linearIssues);
    }
    expect(linearBadge({ branch: "eng-7" }, undefined, "own", config)).toBeNull();
    for (const bad of [
      null, {}, [{ url: 3 }], ["http://linear.app/demo/issue/ENG-7"], ["https://linear.app.evil/demo/issue/ENG-7"],
      ["https://user:@linear.app/demo/issue/ENG-7"],
      ["https://linear.app:443/demo/issue/ENG-7"],
      ["https://linear.app/demo/issue/ENG-0"], ["https://linear.app/demo/issue/ENG-7X"],
      ["https://linear.app/demo/../issue/ENG-7"], ["https://linear.app/%64emo/issue/ENG-7"],
      [`${link.url}/%2e%2e`], [`${link.url}/%2F`], [`${link.url}/a/b`], [`${link.url}\\next`],
      [`${link.url}/%FF`], [`${link.url}/%5cpath`], [`${link.url}/%252F`], [`${link.url}\n`],
      [link.url, "invalid"], [link.url, "https://linear.app/team/issue/ENG-7"],
      ["https://linear.app/team/issue/ENG-7"], ["https://linear.app/demo/issue/OPS-4"],
      [link.url, "https://linear.app/demo/issue/UI-9"],
    ]) {
      expect(linearBadge({ ...source, linearIssues: workspaceLinearIssues(bad) }, undefined, "own", own), JSON.stringify(bad)).toBeNull();
    }
  });

  it.each([
    ["main", "Fix ENG-7; follow-up UI-3"],
    ["main", "Revert ENG-7. See UI-3"],
    ["eng-7", "Fix UI-3."],
    ["ENG-7.5-UI-2", ""],
    ["eng-7", "Fix ui-3"],
    ["eng-7", "Also `eng-8`"],
    ["feature/ui-3+eng-7", "Fix ENG-7"],
  ])("rejects ambiguous Linear keys even across loose boundaries: %s / %s", (branch, title) => {
    expect(linearBadge({ branch, pullRequest: { title } }, undefined, "own", own)).toBeNull();
  });

  it("only infers unambiguous allowlisted keys without metadata, never arbitrary version numbers", () => {
    const inferred = (branch: string, title = "", config = own) =>
      linearBadge({ branch, pullRequest: { title } }, undefined, "own", config);
    expect(inferred("feature/eng-7-test")).toEqual(link);
    expect(inferred("main", "Fix [ENG-7] layout")).toEqual(link);
    expect(inferred("main", "Fix eng-7")).toBeNull();
    expect(inferred("main", "Re-ENG-7")).toBeNull();
    expect(inferred("eng-7", "ENG-7: fix layout")).toEqual(link);
    expect(inferred("eng-7", "Revert eng-7. See OPS-3")).toEqual(link);
    expect(inferred("main", "Fix ENG-7.")).toBeNull();
    expect(inferred("eng-7", "UI-3: fix layout")).toBeNull();
    for (const branch of ["node-20", "fix-utf-8", "NODE-20", "feature/ENG-7x", "feature/XENG-7", "ENG-01", "ENG-7.5", "ENG-7-UI-2"]) {
      expect(inferred(branch), branch).toBeNull();
    }
    expect(inferred("main", "See https://linear.app/other/issue/ENG-7")).toBeNull();
    for (const config of [{ ...enabled, organization: "" }, { ...enabled, teamKeys: "" }]) {
      expect(inferred("feature/eng-7", "ENG-7", linearConfig("own", config))).toBeNull();
    }
  });
});
