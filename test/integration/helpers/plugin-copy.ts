import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const repo = path.resolve(__dirname, "../../..");

/**
 * The plugin to install, in a temporary directory: this checkout's files
 * (uncommitted changes included, no `node_modules`), or `ref`'s tree.
 */
export function pluginCopy(ref: string | undefined): string {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), "bp-plugin-copy-"));
  if (ref) {
    const archive = path.join(target, "plugin.tar");
    execFileSync("git", ["archive", "--format=tar", "-o", archive, ref], { cwd: repo });
    execFileSync("tar", ["-xf", archive, "-C", target]);
    fs.rmSync(archive);
  } else {
    const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: repo, encoding: "utf8" }).split("\n").filter(Boolean);
    for (const file of files) {
      const from = path.join(repo, file);
      if (!fs.existsSync(from) || fs.statSync(from).isDirectory()) continue;
      fs.mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
      fs.copyFileSync(from, path.join(target, file));
    }
  }
  // A directory source installs as it is: run the manifest's build steps, as a git install does.
  const manifest = JSON.parse(fs.readFileSync(path.join(target, "paseo-plugin.json"), "utf8")) as { build?: string[][] };
  for (const [command, ...args] of manifest.build ?? []) {
    // The client build refuses a directory that is not a Paseo install unless forced.
    const forced = command === "node" && args.includes("--install") ? [...args, "--force"] : args;
    execFileSync(command!, forced, { cwd: target, stdio: "ignore", timeout: 600_000 });
  }
  return target;
}
