import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { PaseoApi } from "./paseo-types";

export interface SessionHomes {
  claudeDir?: string;
  codexDir?: string;
  paseoHome?: string;
  providers?: () => Promise<Record<string, unknown>>;
}

// Only the owner-only session readers use this server API. It was added in 0.23.
export function sessionHomes(server: PluginServerContext, cacheMs = 0): SessionHomes {
  const { paseo } = server as PluginServerContext & { paseo?: PaseoApi };
  if (!paseo) return {};
  // Token watches and turn lookups can ask for many agents at once.
  let pending: Promise<Record<string, unknown>> | undefined;
  let cached: { until: number; providers: Record<string, unknown> } | undefined;
  return {
    async providers() {
      if (cached && cached.until > Date.now()) return cached.providers;
      return pending ??= paseo.config.get().then(({ config }) => {
        if (cacheMs) cached = { until: Date.now() + cacheMs, providers: config.providers };
        return config.providers;
      }).finally(() => { pending = undefined; });
    },
  };
}

const providerConfig = z.object({
  extends: z.string().optional(),
  env: z.record(z.string(), z.string()).optional(),
  instanceSettings: z.record(z.string(), z.unknown()).optional(),
});
const folder = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("managed") }),
  z.object({ mode: z.literal("custom"), path: z.string().trim().min(1) }),
]);

export function providerFamily(provider: string, providers: Record<string, unknown> | undefined): string | null {
  const entry = providerConfig.safeParse(providers?.[provider] ?? {});
  return entry.success ? entry.data.extends ?? provider : null;
}

export async function sessionHome(provider: string, options: SessionHomes) {
  return resolveSessionHome(provider, await options.providers?.(), options);
}

export function resolveSessionHome(provider: string, providers: Record<string, unknown> | undefined, options: SessionHomes = {}) {
  if (!/^[a-z][a-z0-9-]*$/.test(provider)) return null;
  const entry = providerConfig.safeParse(providers?.[provider] ?? {}).data;
  if (!entry) return null;
  const family = entry.extends ?? provider;
  if (family !== "claude" && family !== "codex") return null;
  const claude = family === "claude";
  const variable = claude ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME";
  const override = entry.env?.[variable];
  const setting = entry.instanceSettings?.[claude ? "configDir" : "codexHome"];
  const expand = (path: string) => resolve(path.replace(/^~(?=\/|$)/, homedir()));
  if (override !== undefined) return override ? { family, dir: expand(override) } : null;
  if (setting !== undefined) {
    const choice = folder.safeParse(setting).data;
    if (!choice) return null;
    const home = options.paseoHome ?? process.env.PASEO_HOME ?? join(homedir(), ".paseo");
    const dir = choice.mode === "managed" ? join(expand(home), "providers", provider) : expand(choice.path);
    return { family, dir };
  }
  // An explicit instance directory overrides the base provider's environment.
  const base = entry.extends ? providerConfig.safeParse(providers?.[family] ?? {}).data : entry;
  if (!base) return null;
  const inherited = base.env?.[variable];
  if (inherited !== undefined) return inherited ? { family, dir: expand(inherited) } : null;
  const dir = (claude ? options.claudeDir : options.codexDir) ?? process.env[variable] ?? join(homedir(), "." + family);
  return { family, dir };
}
