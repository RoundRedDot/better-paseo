import type { PaseoApi } from "./paseo-types";

/** Only the provider family leaves the daemon; configuration can contain secrets. */
export async function providerFamilies(
  provider: string,
  paseo: Pick<PaseoApi, "config">,
): Promise<{ codex: boolean; claude: boolean }> {
  if (provider === "codex") return { codex: true, claude: false };
  if (provider === "claude") return { codex: false, claude: true };
  try {
    const { config } = await paseo.config.get();
    const family = config.providers[provider]?.extends;
    return { codex: family === "codex", claude: family === "claude" };
  } catch {
    throw new Error("Provider family lookup failed");
  }
}

export async function providerIsCodex(provider: string, paseo: Pick<PaseoApi, "config">): Promise<boolean> {
  return (await providerFamilies(provider, paseo)).codex;
}

export async function providerIsClaude(provider: string, paseo: Pick<PaseoApi, "config">): Promise<boolean> {
  return (await providerFamilies(provider, paseo)).claude;
}
