import { expect, it } from "vitest";
import { releaseNoteLine, releaseNotesMarkdown } from "../../client/release-notes";

it("lifts release-note group titles out of the bullet list", () => {
  expect(releaseNoteLine("时间线")).toEqual({ kind: "heading", text: "时间线" });
  expect(releaseNoteLine("Timeline")).toEqual({ kind: "heading", text: "Timeline" });
  expect(releaseNoteLine("任务面板")).toEqual({ kind: "heading", text: "任务面板" });
  expect(releaseNoteLine("Task panel")).toEqual({ kind: "heading", text: "Task panel" });
  expect(releaseNoteLine("# 新分组")).toEqual({ kind: "heading", text: "新分组" });
  expect(releaseNoteLine("# New group")).toEqual({ kind: "heading", text: "New group" });
  expect(releaseNoteLine("简洁：只保留对话和结果。")).toEqual({ kind: "bullet", text: "简洁：只保留对话和结果。" });
  expect(releaseNoteLine("Fix scrolling")).toEqual({ kind: "bullet", text: "Fix scrolling" });
  expect(releaseNoteLine("Market release notes")).toEqual({ kind: "bullet", text: "Market release notes" });
});

it("uses the published Markdown under the version heading", () => {
  const release = { version: "1.7.0", zh: ["纯文本"], en: ["Plain"], markdown: { zh: "- 支持 `ui`\n\n### 补充致谢\n\n- 贡献 ([#19](https://github.com/RoundRedDot/better-paseo/pull/19))", en: "- Supports `ui`" } };
  expect(releaseNotesMarkdown(release, "zh")).toBe("## 1.7.0\n\n- 支持 `ui`\n\n### 补充致谢\n\n- 贡献 ([#19](https://github.com/RoundRedDot/better-paseo/pull/19))");
  expect(releaseNotesMarkdown(release, "en")).toBe("## 1.7.0\n\n- Supports `ui`");
});

it("turns plain snapshots into literal bullets with group titles", () => {
  const release = { version: "1.6.0", zh: ["时间线", "修复 *a* 和 [b](c)", "1. 不是有序列表", "# 新分组", "末项"], en: ["Fix"] };
  expect(releaseNotesMarkdown(release, "zh")).toBe([
    "## 1.6.0",
    "### 时间线",
    "- 修复 \\*a\\* 和 \\[b\\]\\(c\\)\n- 1\\. 不是有序列表",
    "### 新分组",
    "- 末项",
  ].join("\n\n"));
});
