import { readFile, stat } from "node:fs/promises";
import { request } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";

// Only the bridge can check sender history and download a thumbnail.
function requestAvatar(socketPath: string, openId: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const req = request({
      socketPath,
      method: "POST",
      path: "/avatars/" + openId,
      agent: false,
      signal: AbortSignal.timeout(11000),
    }, (response) => {
      response.resume();
      if (response.statusCode === 204) return resolve(true);
      if (response.statusCode === 403 || response.statusCode === 404) return resolve(false);
      reject(new Error(`Avatar bridge returned HTTP ${response.statusCode}`));
    });
    req.on("error", (error: NodeJS.ErrnoException) => {
      // Hosts without a local bridge still render the original mention.
      if (error.code === "ENOENT" || error.code === "ECONNREFUSED") return resolve(false);
      reject(error);
    });
    req.end();
  });
}

export async function readMentionAvatar(openId: string, home = homedir()) {
  const dir = join(home, ".feishu-paseo-bridge", "avatars");
  const file = join(dir, openId + ".png");
  const info = await stat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!info || Date.now() - info.mtimeMs >= 86400000) {
    if (process.platform === "win32" || !await requestAvatar(join(dir, "bridge.sock"), openId)) return null;
  }
  return "data:image/png;base64," + await readFile(file, "base64");
}
