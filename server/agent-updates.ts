import { readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { homedir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import type { PaseoApi } from "./paseo-types";
import type { AgentUpdate, AgentUpdates } from "../shared/agent-updates";
import { isNewerVersion } from "../shared/update-check";

const packages: Record<string, string> = {
  claude: "@anthropic-ai/claude-code", codex: "@openai/codex", gemini: "@google/gemini-cli",
  pi: "@mariozechner/pi-coding-agent", omp: "@oh-my-pi/pi-coding-agent", grok: "@xai-official/grok", opencode: "opencode-ai", copilot: "@github/copilot",
};
const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const quote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;
const execFileAsync = promisify(execFile);

export async function officialAntigravity(executable: string): Promise<boolean> {
  if (process.platform !== "darwin" || basename(executable) !== "agy") return false;
  try {
    await execFileAsync("/usr/bin/codesign", ["--verify", "--strict", "-R", '=anchor apple generic and identifier "cli" and certificate leaf[subject.OU] = "EQHXZ8M8AV"', executable], { timeout: 10000 });
    return true;
  } catch { return false; }
}

export async function antigravityLatest(fetchVersion: typeof fetch, platform = process.platform, architecture = process.arch): Promise<string> {
  const arch = architecture === "arm64" ? "arm64" : architecture === "x64" ? "amd64" : null;
  if (platform !== "darwin" || !arch) throw new Error("Unsupported platform");
  const response = await fetchVersion(`https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/darwin_${arch}.json`, { signal: AbortSignal.timeout(10000), redirect: "error" });
  if (!response.ok) throw new Error("Manifest request failed");
  const length = Number(response.headers.get("content-length"));
  if (length > 65536) throw new Error("Manifest too large");
  const body = await response.text();
  if (body.length > 65536) throw new Error("Manifest too large");
  return z.object({ version: z.string().regex(stableVersion) }).parse(JSON.parse(body)).version;
}

/** The discovered service file provides credentials only for its own loopback endpoint. */
export async function openCodeServerVersion(url: string, file = join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local/state"), "opencode/service.json"), fetchInfo: typeof fetch = fetch): Promise<string | null> {
  const endpoint = new URL(url);
  if (endpoint.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]", "0.0.0.0"].includes(endpoint.hostname) || endpoint.username || endpoint.password || endpoint.pathname !== "/" || endpoint.search || endpoint.hash) return null;
  const service = z.object({ url: z.string(), password: z.string(), pid: z.number(), version: z.string() }).parse(JSON.parse(await readFile(file, "utf8")));
  const selectedOrigin = endpoint.origin;
  if (endpoint.hostname === "0.0.0.0") endpoint.hostname = "127.0.0.1";
  const registeredOrigin = service.url.replace(/\/$/, "");
  if (registeredOrigin !== selectedOrigin && registeredOrigin !== endpoint.origin) return null;
  const response = await fetchInfo(new URL("/api/info", endpoint), { headers: { Authorization: `Basic ${Buffer.from(`opencode:${service.password}`).toString("base64")}` }, signal: AbortSignal.timeout(5000), redirect: "error" });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return null;
  const info = z.object({ version: z.string(), pid: z.number() }).parse(await response.json());
  return info.pid === service.pid && info.version === service.version && stableVersion.test(info.version) ? info.version : null;
}

/** Read only the two single-line fields we need; diagnostics can contain environment secrets. */
export function parseAgentDiagnostic(diagnostic: string) {
  const paths = [...diagnostic.matchAll(/^  Resolved path: (.+)$/gm)];
  const versions = [...diagnostic.matchAll(/^  Version: (.+)$/gm)];
  const executable = paths.length === 1 && isAbsolute(paths[0]![1]!) ? paths[0]![1]! : null;
  const raw = versions.length === 1 ? versions[0]![1]! : "";
  const match = /^(?:codex-cli |claude |v|omp[ /]|oh-my-pi v?|grok |opencode v?)?(\d+\.\d+\.\d+)(?: \((?:Claude Code|[a-f0-9]{7,40})\))?$/.exec(raw)
    ?? /^grok (\d+\.\d+\.\d+)(?: \([a-f0-9]{7,40}\))? \[stable\]$/.exec(raw)
    // Unified Grok reports its internal version first. npm publishes the public build.
    ?? /^grok \d+\.\d+\.\d+ \([a-f0-9]{7,40}, public (\d+\.\d+\.\d+)\) \[unified\]$/.exec(raw);
  const current = match && stableVersion.test(match[1]!) ? match[1]! : null;
  return { executable, current };
}

/** Only follow simple shell wrappers whose final executable is an absolute path. */
async function wrapperTarget(executable: string): Promise<string | null> {
  if ((await stat(executable)).size > 64 * 1024) return null;
  const file = await readFile(executable);
  if (!file.subarray(0, 2).equals(Buffer.from("#!"))) return null;
  const lines = file.toString("utf8").split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  if (lines.some((line) => /[;`]/.test(line) || /^(?:export\s+)?(?:PATH|ENV|BASH_ENV|ZDOTDIR)=/.test(line))) return null;
  if (lines.slice(0, -1).some((line) => !/^(?:set -[A-Za-z]+(?: pipefail)?|[A-Za-z_][A-Za-z0-9_]*=.+|export [A-Za-z_][A-Za-z0-9_]*(?:=.*)?)$/.test(line))) return null;
  const match = /^exec\s+["']?(\/[^\s"']+)["']?(?:\s|$)/.exec(lines.at(-1) ?? "");
  return match?.[1] ?? null;
}

/** A Windows npm shim is a regular file beside node_modules, not a symlink. */
async function windowsNpmOwner(target: string, expected: string, current?: string): Promise<boolean> {
  if (!target.endsWith(".cmd") || (await stat(target)).size > 65536) return false;
  const last = (await readFile(target, "utf8")).trimEnd().split(/\r?\n/).at(-1)!;
  const prefix = "endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & ";
  const command = last.startsWith(prefix) ? last.slice(prefix.length) : last;
  const root = join(dirname(target), "node_modules", expected);
  const base = join("node_modules", expected);
  if (!command.startsWith('"%_prog%"  "%dp0%\\' + base + '\\')) return false;
  const metadata = z.object({ name: z.string(), version: z.string(), bin: z.record(z.string(), z.string()) })
    .parse(JSON.parse(await readFile(join(root, "package.json"), "utf8")));
  const bin = metadata.bin[basename(target, ".cmd")];
  if (!bin || metadata.name !== expected || (current && metadata.version !== current)) return false;
  const path = join(base, bin);
  return path.startsWith(base + "\\") && command === '"%_prog%"  "%dp0%\\' + path + '" %*'
    && (await stat(join(root, bin))).isFile();
}

/** Prove package ownership from the daemon-resolved binary, not a separate PATH lookup. */
async function npmOwner(executable: string, expected: string, current: string): Promise<boolean> {
  const target = await realpath(executable);
  if (process.platform === "win32") return windowsNpmOwner(target, expected, current);
  const suffix = `/lib/node_modules/${expected}/`;
  const at = target.lastIndexOf(suffix);
  if (at < 0) return false;
  const root = target.slice(0, at) + suffix.slice(0, -1);
  const metadata = z.object({ name: z.string(), version: z.string() }).parse(JSON.parse(await readFile(join(root, "package.json"), "utf8")));
  return metadata.name === expected && metadata.version === current;
}

export async function customReleasePackage(provider: string, executable: string, current: string, home = homedir(), verifiedTarget?: string, inheritedPackage?: string | null): Promise<string | null> {
  const target = await realpath(executable);
  if (provider === "grok") {
    if (process.platform === "win32" && target === join(home, ".grok/bin/grok.exe")) return packages.grok!;
    const directory = join(home, ".grok/downloads") + "/";
    const filename = basename(target);
    if (target.startsWith(directory) && filename.startsWith(`grok-${current}-`)) return packages.grok!;
  }
  const candidates = inheritedPackage ? [inheritedPackage] : provider === "grok" ? [packages.grok!] : [packages.codex!, "agy-acp-bridge"];
  for (const expected of candidates) {
    if (await npmOwner(executable, expected, current)) return expected;
  }
  const wrapped = verifiedTarget ?? await wrapperTarget(executable);
  if (!wrapped) return null;
  for (const expected of candidates) {
    if (await npmOwner(wrapped, expected, current)) return expected;
  }
  return null;
}

/** Installation evidence must belong to the daemon-resolved binary, never a second PATH lookup. */
export async function identifyInstallation(executable: string, provider: string): Promise<{ method: AgentUpdate["method"]; command: string | null }> {
  const target = await realpath(executable);
  const expected = packages[provider];
  if (process.platform !== "win32" && provider === "claude" && target.startsWith(join(homedir(), ".local/share/claude/versions") + "/")) {
    return { method: "native", command: `${quote(executable)} update` };
  }
  if (process.platform === "win32" && (
    (provider === "claude" && target === join(homedir(), ".local/bin/claude.exe")) ||
    (provider === "grok" && target === join(homedir(), ".grok/bin/grok.exe"))
  )) return { method: "native", command: null };
  const cellar = /^(.*\/Cellar\/[^/]+\/[^/]+)\//.exec(target);
  if (cellar) {
    z.object({ homebrew_version: z.string() }).parse(JSON.parse(await readFile(join(cellar[1]!, "INSTALL_RECEIPT.json"), "utf8")));
    return { method: "homebrew", command: null };
  }
  if (!expected) return { method: "unknown", command: null };
  // An npm global package has one exact ownership path. Local packages and wrappers remain unknown.
  const candidates = provider === "opencode" ? [expected, "@opencode/cli"] : [expected];
  if (process.platform === "win32") {
    for (const name of candidates) {
      if (await windowsNpmOwner(target, name)) return { method: "npm", command: null };
    }
    return { method: "unknown", command: null };
  }
  const owned = candidates.find((name) => target.includes(`/lib/node_modules/${name}/`));
  if (!owned) return { method: "unknown", command: null };
  const suffix = `/lib/node_modules/${owned}/`;
  const root = target.slice(0, target.lastIndexOf(suffix)) + suffix.slice(0, -1);
  const metadata = z.object({ name: z.string() }).parse(JSON.parse(await readFile(join(root, "package.json"), "utf8")));
  if (metadata.name !== owned) return { method: "unknown", command: null };
  // The daemon may be Electron running as Node. Its execPath is not a verified terminal Node.
  return { method: "npm", command: null };
}

async function latestVersion(packageName: string, fetchVersion: typeof fetch): Promise<string> {
  const response = await fetchVersion(`https://registry.npmjs.org/-/package/${packageName.replace("/", "%2f")}/dist-tags`, { signal: AbortSignal.timeout(10_000), redirect: "error" });
  if (!response.ok) throw new Error("Latest version request failed.");
  const length = Number(response.headers.get("content-length"));
  if (length > 64 * 1024) throw new Error("Latest version response too large.");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Empty latest version response.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 64 * 1024) { await reader.cancel(); throw new Error("Latest version response too large."); }
      chunks.push(next.value);
    }
  } finally { reader.releaseLock(); }
  return z.object({ latest: z.string().regex(stableVersion) }).parse(JSON.parse(Buffer.concat(chunks).toString("utf8"))).latest;
}

function releasePackage(provider: string, current: string | null): string | null {
  if (provider === "opencode") {
    const major = current?.split(".")[0];
    return major === "1" ? "opencode-ai" : major === "2" ? "@opencode/cli" : null;
  }
  return Object.hasOwn(packages, provider) ? packages[provider]! : null;
}

export function createAgentUpdateCheck(deps: { fetchVersion: typeof fetch; identify: typeof identifyInstallation; customSource?: typeof customReleasePackage; serverVersion?: typeof openCodeServerVersion; officialAgy?: typeof officialAntigravity; agyLatest?: (fetchVersion: typeof fetch) => Promise<string> } = { fetchVersion: fetch, identify: identifyInstallation }) {
  let state: AgentUpdates = { state: "idle", entries: [], error: null };
  let lastAttempt = 0;
  function fail() { state = { ...state, state: "failed", error: "snapshot_failed" }; }
  async function run(paseo: Pick<PaseoApi, "providers" | "config">) {
    const snapshot = await paseo.providers.snapshot();
    const entries = snapshot.entries.filter((entry) => entry.enabled);
    if (!entries.length) {
      state = { state: "done", entries: [], error: null };
      return;
    }
    // Paseo 0.23 closes the caller's client when the initiating RPC returns.
    // Only local inspection and release lookups may outlive that call.
    const providers = paseo.config.get().then(({ config }) => {
      const result = new Map<string, { parent?: string; overridden: boolean }>();
      for (const [id, provider] of Object.entries(config.providers)) {
        const parent = z.string().safeParse(provider.extends);
        result.set(id, { parent: parent.success ? parent.data : undefined, overridden: provider.command !== undefined });
      }
      return result;
    });
    const diagnostics = entries.map(async (entry) => paseo.providers.diagnostic(entry.provider));
    const reads = Promise.allSettled([providers, ...diagnostics]);
    state = { state: "checking", entries: state.entries.filter((row) => entries.some((entry) => entry.provider === row.provider)), error: null };
    // Publish each completed row independently of slow or failing providers.
    const checks = entries.map(async (entry, index) => {
      const result: AgentUpdate = { provider: entry.provider, label: entry.label ?? entry.provider, executable: null, current: null, latest: null, method: "unknown", status: "unknown", issue: null, command: null, updateAvailable: state.entries.find((row) => row.provider === entry.provider)?.updateAvailable ?? false };
      let stage: "diagnostic_failed" | "config_failed" | "latest_fetch_failed" = "diagnostic_failed";
      try {
        const diagnostic = await diagnostics[index]!;
        Object.assign(result, parseAgentDiagnostic(diagnostic.diagnostic));
        const server = entry.provider === "opencode" && /^OpenCode server: /m.test(diagnostic.diagnostic);
        if (server) result.server = true;
        if (server && !result.current) {
          const url = /^OpenCode server: (\S+)$/m.exec(diagnostic.diagnostic)?.[1];
          if (url) {
            try { result.current = await (deps.serverVersion ?? openCodeServerVersion)(url); }
            catch { /* A service without verifiable local credentials remains unknown. */ }
          }
        }
        if (result.executable) {
          try { Object.assign(result, await deps.identify(result.executable, entry.provider)); }
          catch { result.issue = "installation_unreadable"; }
        }
        if (!result.issue && result.method === "unknown") result.issue = "installation_unknown";
        if (result.method === "npm") result.issue = "npm_runtime_unverified";
        if (result.method === "homebrew") result.issue = "homebrew_command_unverified";
        stage = "config_failed";
        const config = await providers;
        const custom = entry.source === "custom" || (!server && config.get(entry.provider)?.overridden === true);
        if (entry.provider === "antigravity" && result.executable && result.current && await (deps.officialAgy ?? officialAntigravity)(result.executable)) {
          result.method = "native";
          result.command = `${quote(result.executable)} update`;
          result.issue = null;
          result.releaseSource = "antigravity";
          stage = "latest_fetch_failed";
          result.latest = await (deps.agyLatest ?? antigravityLatest)(deps.fetchVersion);
          result.updateAvailable = isNewerVersion(result.current, result.latest, 0, 0);
          result.status = result.updateAvailable ? "available" : "current";
          state = { ...state, entries: [...state.entries.filter((row) => row.provider !== result.provider), result].sort((a, b) => entries.findIndex((entry) => entry.provider === a.provider) - entries.findIndex((entry) => entry.provider === b.provider)) };
          return;
        }
        let parentPackage = entry.source === "custom" ? null : releasePackage(entry.provider, result.current);
        if (entry.source === "custom") {
          const seen = new Set([entry.provider]);
          let parent = config.get(entry.provider)?.parent;
          while (parent && !seen.has(parent)) {
            seen.add(parent);
            parentPackage = releasePackage(parent, result.current);
            if (parentPackage) break;
            parent = config.get(parent)?.parent;
          }
        }
        let packageName = custom ? null : parentPackage;
        let reference = false;
        if (custom && result.executable && result.current) {
          const targets = [...diagnostic.diagnostic.matchAll(/^  Wrapper target: (.+)$/gm)];
          const target = targets.length === 1 && isAbsolute(targets[0]![1]!) && diagnostic.diagnostic.includes(`  Resolved path: ${result.executable}\n  Wrapper target: ${targets[0]![1]}\n`) ? targets[0]![1] : undefined;
          try { packageName = await (deps.customSource ?? customReleasePackage)(entry.provider, result.executable, result.current, homedir(), target, parentPackage); }
          catch { result.issue = "installation_unreadable"; }
        }
        if (custom && !packageName && result.current && parentPackage) {
          packageName = parentPackage;
          reference = true;
        }
        result.releasePackage = packageName ?? null;
        stage = "latest_fetch_failed";
        if (process.platform === "win32" && !custom && entry.provider === "claude" && result.method === "native") {
          result.releasePackage = null;
          result.releaseSource = "claude";
          const response = await deps.fetchVersion("https://downloads.claude.ai/claude-code-releases/latest", { signal: AbortSignal.timeout(10000), redirect: "error" });
          if (!response.ok) throw new Error("Native Claude version request failed.");
          result.latest = z.string().regex(stableVersion).parse((await response.text()).trim());
        } else if (packageName) result.latest = await latestVersion(packageName, deps.fetchVersion);
        if (result.current && result.latest) {
          result.updateAvailable = !reference && isNewerVersion(result.current, result.latest, 0, 0);
          result.status = reference ? "reference" : result.updateAvailable ? "available" : "current";
          if (reference) {
            result.command = null;
            if (result.issue !== "installation_unreadable") result.issue = "release_source_unknown";
          }
        }
        if (!result.current) result.issue = "version_unknown";
        if (!result.executable) result.issue = "executable_unknown";
        if (!packageName && result.issue !== "installation_unreadable") result.issue = "release_source_unknown";
        if (entry.provider === "opencode" && !result.current) result.issue = "version_unknown";
        if (server && result.current) result.issue = "server_installation_unknown";
      } catch {
        result.status = "error";
        result.issue = stage;
      }
      state = { ...state, entries: [...state.entries.filter((row) => row.provider !== result.provider), result].sort((a, b) => entries.findIndex((entry) => entry.provider === a.provider) - entries.findIndex((entry) => entry.provider === b.provider)) };
    });
    void Promise.all(checks).then(() => { state = { ...state, state: "done" }; }, fail);
    await reads;
  }
  return async (action: "check" | "status", paseo: Pick<PaseoApi, "providers" | "config">, automatic = false): Promise<AgentUpdates> => {
    if (state.state !== "checking" && (action === "check" || (automatic && Date.now() - lastAttempt >= 24 * 60 * 60 * 1000))) {
      lastAttempt = Date.now();
      state = { ...state, state: "checking", error: null };
      await run(paseo).catch(fail);
    }
    return state;
  };
}
