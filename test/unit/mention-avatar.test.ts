import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readMentionAvatar, readMentionProfile } from "../../server/mention-avatar";
import { openIdPattern } from "../../shared/mention-avatar";

it("reads only the requested sender's fresh thumbnail", async () => {
  expect(openIdPattern.test("ou_../other")).toBe(false);
  expect(openIdPattern.test("all")).toBe(false);
  const home = await mkdtemp(join(tmpdir(), "mention-avatars-"));
  try {
    const dir = join(home, ".feishu-paseo-bridge", "avatars");
    await mkdir(dir, { recursive: true });
    const path = join(dir, "ou_test.png");
    await writeFile(path, Buffer.from([1]));
    expect(await readMentionAvatar("ou_test", home)).toBe("data:image/png;base64,AQ==");
    expect(await readMentionAvatar("ou_other", home)).toBeNull();
    await utimes(path, 0, 0);
    expect(await readMentionAvatar("ou_test", home)).toBeNull();
  } finally {
    await rm(home, { recursive: true });
  }
});

it.skipIf(process.platform === "win32")("asks the local bridge on misses and expiry and never serves stale images", async () => {
  const home = await mkdtemp(join(tmpdir(), "ava-"));
  const dir = join(home, ".feishu-paseo-bridge", "avatars");
  const file = join(dir, "ou_test.png");
  const calls: string[] = [];
  const server = createServer(async (req, res) => {
    calls.push(`${req.method} ${req.url}`);
    if (req.url === "/avatars/ou_test" && calls.length <= 2) {
      await writeFile(file, Buffer.from([calls.length]));
      res.writeHead(204).end();
      return;
    }
    res.writeHead(req.url === "/avatars/ou_test" ? 403 : 404).end();
  });
  try {
    await mkdir(dir, { recursive: true });
    server.listen(join(dir, "bridge.sock"));
    await once(server, "listening");
    expect(await readMentionAvatar("ou_test", home)).toBe("data:image/png;base64,AQ==");
    expect(await readMentionAvatar("ou_test", home)).toBe("data:image/png;base64,AQ==");
    await utimes(file, 0, 0);
    expect(await readMentionAvatar("ou_test", home)).toBe("data:image/png;base64,Ag==");
    await utimes(file, 0, 0);
    expect(await readMentionAvatar("ou_test", home)).toBeNull();
    expect(await readMentionAvatar("ou_unknown", home)).toBeNull();
    expect(calls).toEqual([...Array(3).fill("POST /avatars/ou_test"), "POST /avatars/ou_unknown"]);
  } finally {
    server.close();
    await rm(home, { recursive: true });
  }
});

it.skipIf(process.platform === "win32")("keeps profiles optional on older bridges and validates the contact response", async () => {
  const home = await mkdtemp("/tmp/card-");
  const dir = join(home, ".feishu-paseo-bridge", "avatars");
  const profile = {
    name: "Alice",
    department: "Design",
    jobTitle: "Designer",
    alias: "Ally",
    email: "alice@example.com",
    location: "Shenzhen",
    resigned: false,
  };
  const server = createServer((req, res) => {
    if (req.url === "/profiles/ou_test") return res.end(JSON.stringify({ ...profile, mobile: "private" }));
    if (req.url === "/profiles/ou_invalid") return res.end("{}");
    res.writeHead(req.url === "/profiles/ou_old" ? 400 : 403).end();
  });
  try {
    await mkdir(dir, { recursive: true });
    expect(await readMentionProfile("ou_test", home)).toBeNull();
    server.listen(join(dir, "bridge.sock"));
    await once(server, "listening");
    expect(await readMentionProfile("ou_test", home)).toEqual(profile);
    expect(await readMentionProfile("ou_old", home)).toBeNull();
    expect(await readMentionProfile("ou_denied", home)).toBeNull();
    await expect(readMentionProfile("ou_invalid", home)).rejects.toThrow();
  } finally {
    server.close();
    await rm(home, { recursive: true });
  }
});
