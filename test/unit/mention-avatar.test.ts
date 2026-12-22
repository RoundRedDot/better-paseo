import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readMentionAvatar } from "../../server/mention-avatar";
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
