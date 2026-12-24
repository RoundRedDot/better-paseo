import { readFile, stat } from "node:fs/promises";
import { mentionProfile } from "../shared/mention-avatar";
import { request, type IncomingMessage } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";

// Only the bridge can check sender history and download a thumbnail.
function requestSender(socketPath: string, resource: "avatars" | "profiles", openId: string): Promise<IncomingMessage | null> {
  return new Promise((resolve, reject) => {
    const req = request({
      socketPath,
      method: "POST",
      path: "/" + resource + "/" + openId,
      agent: false,
      signal: AbortSignal.timeout(11000),
    }, (response) => {
      if (response.statusCode === (resource === "avatars" ? 204 : 200)) return resolve(response);
      response.resume();
      // Avatar-only bridges reject the unknown route with 400.
      if (resource === "profiles" && response.statusCode === 400) return resolve(null);
      if (response.statusCode === 403 || response.statusCode === 404) return resolve(null);
      reject(new Error(`Sender bridge returned HTTP ${response.statusCode}`));
    });
    req.on("error", (error: NodeJS.ErrnoException) => {
      // Hosts without a local bridge still render the original mention.
      if (error.code === "ENOENT" || error.code === "ECONNREFUSED") return resolve(null);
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
    if (process.platform === "win32") return null;
    const response = await requestSender(join(dir, "bridge.sock"), "avatars", openId);
    if (!response) return null;
    response.resume();
  }
  return "data:image/png;base64," + await readFile(file, "base64");
}

export async function readMentionProfile(openId: string, home = homedir()) {
  if (process.platform === "win32") return null;
  const socket = join(home, ".feishu-paseo-bridge", "avatars", "bridge.sock");
  const response = await requestSender(socket, "profiles", openId);
  if (!response) return null;
  response.setEncoding("utf8");
  let body = "";
  for await (const chunk of response) body += chunk;
  return mentionProfile.parse(JSON.parse(body));
}
