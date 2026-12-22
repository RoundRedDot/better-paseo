import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

// The bridge owns this private directory. Never fetch a URL supplied by Markdown.
export async function readMentionAvatar(openId: string, home = homedir()) {
  const file = join(home, ".feishu-paseo-bridge", "avatars", openId + ".png");
  try {
    const info = await stat(file);
    if (Date.now() - info.mtimeMs >= 86400000) return null;
    return "data:image/png;base64," + await readFile(file, "base64");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
