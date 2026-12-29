import { describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createUpdateCheck, startAutomaticUpdateCheck, UPDATE_CHECK_INTERVAL } from "../../server/update-check";

const current = "1".repeat(40);
const latest = "2".repeat(40);
const market = (commit = latest) => new Response(JSON.stringify({ id: "roundreddot/better-paseo", artifact: { kind: "git", remote: "https://github.com/RoundRedDot/better-paseo.git", commit } }), { status: 200 });
const plugins = [{ id: "better-paseo", installation: { identity: { kind: "git", remote: "https://github.com/RoundRedDot/better-paseo.git" }, currentRevision: current } }];

async function finish(check: ReturnType<typeof createUpdateCheck>) {
  for (let i = 0; i < 20 && check("status").state === "checking"; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  return check("status");
}

describe("market update check", () => {
  it("compares the installed commit to the market pin and coalesces requests", async () => {
    const fetchVersion = vi.fn(async (url: string | URL | Request, _options?: RequestInit) => String(url).includes("plugins.paseo.sh") ? market() : new Response("", { status: 404 }));
    const listPlugins = vi.fn(async () => plugins);
    const close = vi.fn(async () => {});
    const connect = vi.fn(async () => ({ listPlugins, close }) as never);
    const check = createUpdateCheck({ fetchVersion: fetchVersion as typeof fetch, connect });
    expect(check("check")).toEqual({ state: "checking" });
    expect(check("check")).toEqual({ state: "checking" });
    expect(await finish(check)).toEqual({ state: "done", source: "git", current, latest, matches: false, checkedAt: expect.any(Number), notes: { status: "unavailable" }, versions: { status: "unavailable" } });
    expect(connect).toHaveBeenCalledOnce();
    expect(fetchVersion.mock.calls[0]?.[0]).toBe("https://plugins.paseo.sh/plugins/roundreddot/better-paseo.json");
    expect(fetchVersion.mock.calls[0]?.[1]).toMatchObject({ redirect: "error" });
    expect(listPlugins).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it("selects the marketplace release notes and maps both exact revisions", async () => {
    const connect = vi.fn(async () => ({ listPlugins: async () => plugins, close: async () => {} }) as never);
    const fetchVersion = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("plugins.paseo.sh")) return market();
      return new Response(JSON.stringify({ releases: [
        { hash: current, version: "1.0.1", build: 202610311637, notes: { zh: "- 当前版本", en: "- Installed version" } },
        { hash: latest, version: "1.0.0", build: 202610311557, notes: { zh: "- 修复滚动", en: "- Fix scrolling" } },
      ], versionNotes: [{ version: "1.0.0", build: 202610311557, zh: ["修复滚动"], en: ["Fix scrolling"] }] }));
    });
    const check = createUpdateCheck({ fetchVersion: fetchVersion as typeof fetch, connect });
    check("check");
    expect(await finish(check)).toMatchObject({ state: "done", matches: false, versions: { status: "available", current: "1.0.1", latest: "1.0.0" }, notes: { status: "available", releases: [{ version: "1.0.0", zh: ["修复滚动"], en: ["Fix scrolling"] }] } });
    expect(String(fetchVersion.mock.calls[1]?.[0])).toBe("https://raw.githubusercontent.com/RoundRedDot/better-paseo-assets/main/versions.json");
    expect(fetchVersion.mock.calls.slice(2).map((call) => String(call[0]))).toContain("https://raw.githubusercontent.com/RoundRedDot/better-paseo-assets/main/changelogs/v1.0.0.json");
    expect(fetchVersion).toHaveBeenCalledTimes(3);
  });

  it("keeps version mappings when the separate notes request fails", async () => {
    const connect = vi.fn(async () => ({ listPlugins: async () => plugins, close: async () => {} }) as never);
    const fetchVersion = (async (url: string | URL | Request) => String(url).includes("plugins.paseo.sh") ? market() : String(url).endsWith("versions.json")
      ? new Response(JSON.stringify({ releases: [{ hash: current, version: "1.2.0", build: 202611040115 }, { hash: latest, version: "1.2.0", build: 202611032055 }] }))
      : new Response("", { status: 503 })) as typeof fetch;
    const check = createUpdateCheck({ fetchVersion, connect });
    check("check");
    expect(await finish(check)).toMatchObject({ state: "done", versions: { status: "available", current: "1.2.0", latest: "1.2.0", currentBuild: 202611040115, latestBuild: 202611032055 }, notes: { status: "unavailable" } });
  });

  it("selects the most recent notes snapshot at or before the market build", async () => {
    const connect = vi.fn(async () => ({ listPlugins: async () => plugins, close: async () => {} }) as never);
    const text = { zh: "图文", en: "Details" };
    const details = { subtitle: text, summary: text, sections: [{ title: text, body: text, images: [{ file: "example.png", width: 100, height: 50, alt: text }] }] };
    const fetchVersion = (async (url: string | URL | Request) => String(url).includes("plugins.paseo.sh") ? market() : String(url).endsWith("versions.json")
      ? new Response(JSON.stringify({ releases: [{ hash: latest, version: "1.2.0", build: 202611032055 }] }))
      : new Response(JSON.stringify({ versionNotes: [
        { version: "1.2.0", build: 202611032000, zh: ["旧说明"], en: ["Old"] },
        { version: "1.2.0", build: 202611032055, zh: ["旧说明", "新说明"], en: ["Old", "New"], details },
        { version: "1.2.0", build: 202611040115, zh: ["后续"], en: ["Later"] },
      ] }))) as typeof fetch;
    const check = createUpdateCheck({ fetchVersion, connect });
    check("check");
    expect(await finish(check)).toMatchObject({ notes: { status: "available", releases: [{ version: "1.2.0", zh: ["旧说明", "新说明"], en: ["Old", "New"], details }] } });
  });

  it("passes the published Markdown through and keeps plain snapshots plain", async () => {
    const connect = vi.fn(async () => ({ listPlugins: async () => plugins, close: async () => {} }) as never);
    const fetchVersion = (async (url: string | URL | Request) => String(url).includes("plugins.paseo.sh") ? market() : String(url).endsWith("versions.json")
      ? new Response(JSON.stringify({ releases: [{ hash: latest, version: "1.7.0", build: 202611260927 }, { hash: current, version: "1.6.5", build: 202611200000 }] }))
      : String(url).endsWith("v1.7.0.json")
        ? new Response(JSON.stringify({ versionNotes: [{ version: "1.7.0", build: 202611260927, zh: ["新"], en: ["New"], markdown: { zh: "- 新 `ui`", en: "- New `ui`" } }] }))
        : new Response(JSON.stringify({ versionNotes: [{ version: "1.6.5", build: 202611200000, zh: ["旧"], en: ["Old"] }] }))) as typeof fetch;
    const check = createUpdateCheck({ fetchVersion, connect });
    check("check");
    const result = await finish(check);
    expect(result).toMatchObject({ notes: { status: "available", releases: [
      { version: "1.7.0", zh: ["新"], en: ["New"], markdown: { zh: "- 新 `ui`", en: "- New `ui`" } },
      { version: "1.6.5", zh: ["旧"], en: ["Old"] },
    ] } });
    expect(result.state === "done" && result.notes.status === "available" && "markdown" in result.notes.releases[1]!).toBe(false);
  });

  it("does not invent a version or notes when a revision is missing", async () => {
    const connect = vi.fn(async () => ({ listPlugins: async () => plugins, close: async () => {} }) as never);
    const fetchVersion = (async (url: string | URL | Request) => String(url).includes("plugins.paseo.sh") ? market() : new Response(JSON.stringify({ releases: [{ hash: current, version: "1.0.1", build: 202610311637, notes: { zh: "- 当前", en: "- Installed" } }], versionNotes: [] }))) as typeof fetch;
    const check = createUpdateCheck({ fetchVersion, connect });
    check("check");
    expect(await finish(check)).toMatchObject({ state: "done", versions: { status: "available", current: "1.0.1", latest: null }, notes: { status: "missing" } });
  });

  it("keeps the marketplace release notes when the installed revision already matches", async () => {
    const connect = vi.fn(async () => ({ listPlugins: async () => plugins, close: async () => {} }) as never);
    const fetchVersion = (async (url: string | URL | Request) => String(url).includes("plugins.paseo.sh") ? market(current) : new Response(JSON.stringify({ releases: [
      { hash: latest, version: "1.1.0", build: 202610311700, notes: { zh: "未发布", en: "Unpublished" } },
      { hash: current, version: "1.0.1", build: 202610311637, notes: { zh: "市场版本说明", en: "Market release notes" } },
    ], versionNotes: [{ version: "1.0.1", build: 202610311637, zh: ["市场版本说明"], en: ["Market release notes"] }, { version: "1.1.0", build: 202610311700, zh: ["未发布"], en: ["Unpublished"] }] }))) as typeof fetch;
    const check = createUpdateCheck({ fetchVersion, connect });
    check("check");
    expect(await finish(check)).toMatchObject({ state: "done", matches: true, notes: { status: "available", releases: [{ version: "1.0.1", zh: ["市场版本说明"], en: ["Market release notes"] }] } });
  });

  it("shows only the three newest distinct versions available at the marketplace build", async () => {
    const connect = vi.fn(async () => ({ listPlugins: async () => plugins, close: async () => {} }) as never);
    const versionNotes = ["1.1.2", "1.1.5", "1.1.3", "1.1.6", "1.1.4"].map((version, i) => ({
      version, build: 202611010000 + Number(version.split(".")[2]), zh: [`中文 ${i}`], en: [`English ${i}`],
    }));
    const fetchVersion = (async (url: string | URL | Request) => String(url).includes("plugins.paseo.sh") ? market() : new Response(JSON.stringify({
      releases: versionNotes.map((entry, i) => ({ hash: i === 1 ? latest : String(i + 3).repeat(40), version: entry.version, build: entry.build })), versionNotes,
    }))) as typeof fetch;
    const check = createUpdateCheck({ fetchVersion, connect });
    check("check");
    const result = await finish(check);
    expect(result.state === "done" && result.notes.status === "available" && result.notes.releases.map((entry) => entry.version)).toEqual(["1.1.5", "1.1.4", "1.1.3"]);
  });

  it("does not show a summary written for a later build of the marketplace version", async () => {
    const connect = vi.fn(async () => ({ listPlugins: async () => plugins, close: async () => {} }) as never);
    const fetchVersion = (async (url: string | URL | Request) => String(url).includes("plugins.paseo.sh") ? market() : new Response(JSON.stringify({
      releases: [{ hash: latest, version: "1.0.1", build: 202610311637, notes: { zh: "说明", en: "Notes" } }],
      versionNotes: [{ version: "1.0.1", build: 202610311700, zh: ["后续"], en: ["Later"] }],
    }))) as typeof fetch;
    const check = createUpdateCheck({ fetchVersion, connect });
    check("check");
    expect(await finish(check)).toMatchObject({ state: "done", notes: { status: "missing" } });
  });

  it("reports matching revisions and rejects malformed market data", async () => {
    const connect = vi.fn(async () => ({ listPlugins: async () => plugins, close: async () => {} }) as never);
    const same = createUpdateCheck({ fetchVersion: (async (url: string | URL | Request) => String(url).includes("plugins.paseo.sh") ? market(current) : new Response("", { status: 404 })) as typeof fetch, connect });
    same("check");
    expect(await finish(same)).toMatchObject({ state: "done", matches: true });
    const invalid = createUpdateCheck({ fetchVersion: (async () => new Response("{}")) as typeof fetch, connect });
    invalid("check");
    expect(await finish(invalid)).toEqual({ state: "failed" });
  });
  it("does not erase a successful result when closing the daemon connection fails", async () => {
    const connect = vi.fn(async () => ({ listPlugins: async () => plugins, close: async () => { throw new Error("close failed"); } }) as never);
    const fetchVersion = (async (url: string | URL | Request) => String(url).includes("plugins.paseo.sh") ? market() : new Response("", { status: 404 })) as typeof fetch;
    const check = createUpdateCheck({ fetchVersion, connect });
    expect(check("status")).toEqual({ state: "idle" });
    expect(connect).not.toHaveBeenCalled();
    check("check");
    expect(await finish(check)).toMatchObject({ state: "done", current, latest });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(check("status")).toMatchObject({ state: "done", current, latest });
  });

  it("distinguishes local and unsupported installations", async () => {
    const fetchVersion = (async () => market()) as typeof fetch;
    for (const [installation, expected] of [
      [{ identity: { kind: "directory" } }, "local"],
      [{ identity: { kind: "git", remote: "https://github.com/example/other.git" }, currentRevision: current }, "unsupported"],
    ] as const) {
      const connect = vi.fn(async () => ({ listPlugins: async () => [{ id: "better-paseo", installation }], close: async () => {} }) as never);
      const check = createUpdateCheck({ fetchVersion, connect });
      check("check");
      expect(await finish(check)).toEqual({ state: expected });
    }
  });

  it("rejects failed and oversized marketplace responses", async () => {
    const connect = vi.fn(async () => ({ listPlugins: async () => plugins, close: async () => {} }) as never);
    for (const response of [new Response("error", { status: 503 }), new Response("x".repeat(70_000))]) {
      const check = createUpdateCheck({ fetchVersion: (async () => response) as typeof fetch, connect });
      check("check");
      expect(await finish(check)).toEqual({ state: "failed" });
    }
  });

});

it("starts an automatic check only when enabled, and cancels a pending startup read", async () => {
  for (const enabled of [true, false]) {
    const check = vi.fn(() => ({ state: "idle" as const }));
    const stop = startAutomaticUpdateCheck({ read: async () => ({ status: "ready", values: { autoUpdateCheck: enabled } }) }, check);
    await Promise.resolve();
    await Promise.resolve();
    expect(check).toHaveBeenCalledTimes(enabled ? 1 : 0);
    stop();
  }
  let resolve!: (value: { status: "ready"; values: { autoUpdateCheck: boolean } }) => void;
  const check = vi.fn(() => ({ state: "idle" as const }));
  const stop = startAutomaticUpdateCheck({ read: () => new Promise((done) => { resolve = done; }) }, check);
  await Promise.resolve();
  stop();
  resolve({ status: "ready", values: { autoUpdateCheck: true } });
  await Promise.resolve();
  expect(check).not.toHaveBeenCalled();
});

it("checks once per 24 hours, follows the setting, and stops its timer", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-31T00:00:00Z"));
  let enabled = true;
  let last = 0;
  let changed = () => {};
  const check = Object.assign(vi.fn((action: "check" | "status") => {
    if (action === "check") last = Date.now();
    return { state: "idle" as const };
  }), { lastCheckedAt: () => last });
  const stop = startAutomaticUpdateCheck({
    read: async () => ({ status: "ready", values: { autoUpdateCheck: enabled } }),
    subscribe: (listener) => { changed = listener; return () => {}; },
  }, check);
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL - 1);
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(check).toHaveBeenCalledTimes(2);
    enabled = false;
    changed();
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL);
    expect(check).toHaveBeenCalledTimes(2);
    enabled = true;
    changed();
    await vi.advanceTimersByTimeAsync(0);
    expect(check).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL);
    expect(check).toHaveBeenCalledTimes(3);
  } finally {
    stop();
    vi.useRealTimers();
  }
});

it("waits for the remainder of the interval after a restart", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-31T12:00:00Z"));
  let last = Date.now() - 60 * 60 * 1000;
  const check = Object.assign(vi.fn((action: "check" | "status") => {
    if (action === "check") last = Date.now();
    return { state: "idle" as const };
  }), { restore: async () => {}, lastCheckedAt: () => last });
  const stop = startAutomaticUpdateCheck({ read: async () => ({ status: "ready", values: { autoUpdateCheck: true } }) }, check);
  try {
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL - 60 * 60 * 1000 - 1);
    expect(check).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(check).toHaveBeenCalledOnce();
  } finally {
    stop();
    vi.useRealTimers();
  }
});

it("restores a saved check after restart only for the same installed revision", async () => {
  const dir = await mkdtemp(join(tmpdir(), "better-paseo-update-test-"));
  const path = join(dir, "update-check.json");
  let installation = plugins[0]!.installation;
  const connect = vi.fn(async () => ({ listPlugins: async () => [{ id: "better-paseo", installation }], close: async () => {} }) as never);
  const fetchVersion = (async (url: string | URL | Request) => String(url).includes("plugins.paseo.sh") ? market() : new Response("", { status: 404 })) as typeof fetch;
  try {
    const first = createUpdateCheck({ fetchVersion, connect }, path);
    first("check");
    await finish(first);
    await vi.waitFor(async () => expect(JSON.parse(await readFile(path, "utf8")).state.state).toBe("done"));
    const second = createUpdateCheck({ fetchVersion, connect }, path);
    connect.mockResolvedValueOnce(null as never);
    await second.restore();
    expect(second("status")).toMatchObject({ state: "done", current, latest });
    expect(second.lastCheckedAt()).toBe(first.lastCheckedAt());
    installation = { ...installation, currentRevision: latest };
    const updated = createUpdateCheck({ fetchVersion, connect }, path);
    await updated.restore();
    expect(updated("status")).toEqual({ state: "idle" });
    expect(updated.lastCheckedAt()).toBe(0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("recognizes marketplace installations when generating the update result", async () => {
  const installation = { ...plugins[0]!.installation, identity: { ...plugins[0]!.installation.identity, registry: { url: "https://plugins.paseo.sh", id: "roundreddot/better-paseo" } } };
  const connect = vi.fn(async () => ({ listPlugins: async () => [{ id: "better-paseo", installation }], close: async () => {} }) as never);
  const fetchVersion = (async (url: string | URL | Request) => String(url).includes("plugins.paseo.sh") ? market() : new Response("", { status: 404 })) as typeof fetch;
  const check = createUpdateCheck({ fetchVersion, connect });
  check("check");
  expect(await finish(check)).toMatchObject({ state: "done", source: "registry" });
});

it.each([
  ["1.0.1", 202610311637, "1.0.1", 202610311638, true],
  ["1.0.1", 202610311638, "1.0.1", 202610311637, false],
  ["1.0.1", 202610311637, "1.0.1", 202610311637, false],
  ["1.0.1", 202610311637, "1.0.0", 202610311700, false],
  ["1.0.1", 202610311637, "1.1.0", 202610311557, true],
] as const)("compares release %s build %i with %s build %i", async (currentVersion, currentBuild, marketVersion, marketBuild, expected) => {
  const { isNewerVersion } = await import("../../shared/update-check");
  expect(isNewerVersion(currentVersion, marketVersion, currentBuild, marketBuild)).toBe(expected);
});

it("waits for the daemon endpoint during startup and bounds retries when it stays offline", async () => {
  vi.useFakeTimers();
  try {
    const fetchVersion = vi.fn(async () => market());
    const connect = vi.fn(async () => null as never);
    connect.mockResolvedValueOnce(null as never).mockResolvedValueOnce({
      listPlugins: async () => plugins, close: async () => {},
    } as never);
    const check = createUpdateCheck({ fetchVersion: fetchVersion as typeof fetch, connect });
    check("check");
    await vi.advanceTimersByTimeAsync(5000);
    expect(check("status")).toMatchObject({ state: "done", current });
    expect(connect).toHaveBeenCalledTimes(2);
    connect.mockClear();
    check("check");
    await vi.advanceTimersByTimeAsync(5000);
    expect(check("status")).toEqual({ state: "failed" });
    expect(connect).toHaveBeenCalledTimes(4);
  } finally {
    vi.useRealTimers();
  }
});
