import { describe, expect, it } from "vitest";
import {
  diffFindings,
  lineProblems,
  loadPrivateTerms,
  mediaFindings,
  pushRanges,
  textFindings,
  treeFindings,
} from "../../scripts/check-privacy.mjs";

// Credential-shaped values are assembled at run time so this file never
// contains one a scanner would report.
const fill = (char: string, count: number) => char.repeat(count);
const SAMPLES: [string, string][] = [
  ["anthropic-key", `const k = "${"sk-" + "ant-"}${fill("Q", 40)}";`],
  ["openai-key", `OPENAI=${"sk-" + "proj-"}${fill("Ab9", 16)}`],
  ["aws-access-key", `aws_key: ${"AK" + "IA"}${fill("Q", 16)}`],
  ["github-token", `token ${"gh" + "p_"}${fill("a1", 20)}`],
  ["google-api-key", `key=${"AI" + "za"}${fill("x", 35)}`],
  ["private-key", `${"-----BEGIN " + "OPENSSH PRIVATE"} KEY-----`],
  ["jwt", `${"ey" + "J"}${fill("a", 20)}.${"ey" + "J"}${fill("b", 20)}.${fill("c", 20)}`],
  ["url-credentials", `https://deploy:${fill("p4ss", 3)}@internal.example.org/x`],
  ["assigned-secret", `password: "${fill("Zq8", 6)}"`],
  ["home-path", `cd /Users/${"real" + "person"}/projects`],
  ["home-path", `C:\\Users\\${"Real" + "Person"}\\code`],
  ["email", `contact ${"someone" + "@"}company.cn`],
  ["private-ip", `ssh 192.${"168"}.3.7`],
  ["private-ip", `curl http://100.${"101"}.4.5:6767`],
  ["tailnet-host", `ws://studio.tail${"1234"}.ts.net`],
];

describe("privacy check rules", () => {
  it.each(SAMPLES)("reports %s", (rule, line) => {
    expect(lineProblems(line)).toContain(rule);
  });

  it.each([
    "cwd: \"/Users/dev/workspace/acme-chat\"",
    "const home = \"/home/alice\";",
    "C:\\Users\\Alice\\a.ts",
    "~/workspace/org/app",
    "mail me@example.com or 6162974+someone@users.noreply.github.com",
    "git clone git@github.com:RoundRedDot/better-paseo.git",
    "noreply@anthropic.com",
    "const KEY = \"sk-test-SECRET-0123456789\";",
    "password: \"fixture-secret-value-long\"",
    "http://127.0.0.1:6767 and http://0.0.0.0:8080",
    "\"react-native\": \"0.86.0\", \"marked@4.3.0\"",
    "https://user:pass@api.example.com/v1",
  ])("leaves %s alone", (line) => {
    expect(lineProblems(line)).toEqual([]);
  });

  it("skips a line that says privacy:allow", () => {
    expect(lineProblems(`ssh 10.${"0"}.0.1 // privacy:allow -- classifier fixture`)).toEqual([]);
  });

  it("matches machine-local terms without case", () => {
    expect(lineProblems("built on Studio-Box-7", { terms: ["studio-box-7"] })).toEqual(["private-term"]);
    expect(lineProblems("built on another host", { terms: ["studio-box-7"] })).toEqual([]);
  });

  it("lets attribution trailers name contributors in a commit message but still checks private terms", () => {
    const trailer = `Co-authored-by: Someone <${"someone" + "@"}company.cn>`;
    expect(textFindings(trailer, "msg", { message: true })).toEqual([]);
    expect(textFindings(trailer, "msg")).toEqual([{ where: "msg", line: 1, rule: "email" }]);
    expect(textFindings(trailer, "msg", { message: true, terms: ["company.cn"] })).toEqual([{ where: "msg", line: 1, rule: "private-term" }]);
  });

  it("reads terms and ignores comments and blank lines", async () => {
    const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = await mkdtemp(join(tmpdir(), "bp-privacy-"));
    try {
      await writeFile(join(dir, "terms"), "# people\nStudio-Box-7\n\n  corp.internal  \n");
      expect(loadPrivateTerms(join(dir, "terms"))).toEqual(["studio-box-7", "corp.internal"]);
      expect(loadPrivateTerms(join(dir, "missing"))).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("privacy check inputs", () => {
  it("reports only added diff lines, with the new line number", () => {
    const diff = [
      "diff --git a/docs/a.md b/docs/a.md",
      "--- a/docs/a.md",
      "+++ b/docs/a.md",
      "@@ -3 +3,2 @@",
      `-old /Users/${"real" + "person"}/x`,
      "+fine line",
      `+new /Users/${"real" + "person"}/x`,
      "diff --git a/package-lock.json b/package-lock.json",
      "+++ b/package-lock.json",
      "@@ -1 +1 @@",
      `+"author": "${"someone" + "@"}company.cn"`,
    ].join("\n");
    expect(diffFindings(diff, "abc ")).toEqual([{ where: "abc docs/a.md", line: 4, rule: "home-path" }]);
  });

  it("keeps media out of the repository except runtime assets", () => {
    expect(mediaFindings(["assets/editor-marks/vim.png", "docs/shot.png", "test/fixtures/a.MP4", "client/a.ts"], "")).toEqual([
      { where: "docs/shot.png", line: 0, rule: "media-file" },
      { where: "test/fixtures/a.MP4", line: 0, rule: "media-file" },
    ]);
  });

  it("turns pre-push refs into the ranges that leave the machine", () => {
    const zero = "0".repeat(40);
    const stdin = [
      `refs/heads/main ${"a".repeat(40)} refs/heads/main ${"b".repeat(40)}`,
      `refs/heads/new ${"c".repeat(40)} refs/heads/new ${zero}`,
      `(delete) ${zero} refs/heads/old ${"d".repeat(40)}`,
      "",
    ].join("\n");
    expect(pushRanges(stdin)).toEqual([
      [`${"b".repeat(40)}..${"a".repeat(40)}`],
      ["c".repeat(40), "--not", "--remotes"],
    ]);
  });
});

describe("the repository", () => {
  // Locally this also applies the machine's private-terms list, if it has one.
  it("has no credentials or private details in tracked files", () => {
    expect(treeFindings()).toEqual([]);
  });
});
