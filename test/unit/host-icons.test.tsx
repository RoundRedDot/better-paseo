import React from "react";
import { expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";
import TestRenderer, { act } from "react-test-renderer";
import type { TaskCard } from "../../client/tasks/model";
import { BoardProjectIcons, useCardIconRequest, ProjectIcon } from "../../client/tasks/cards/project-icon";
import { agentPillColors, BrandMark, brandTint, contrastRatio, neutralPillColors, tintedPillColors } from "../../client/tasks/cards/brand-mark";
import { ProviderLogo } from "../../client/components/provider-logo";
import { Image } from "react-native";
import { seedMarkBitmaps } from "../../client/components/marks";
import { MARK_BITMAPS } from "../../server/mark-bitmaps";
import { pngPixels } from "../../server/tasks/icon-color";
import * as ui from "@getpaseo/plugin/client/ui";
import type { TaskTokens } from "../../client/tasks/cards/tokens";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({ ProjectIcon: () => null, ProviderIcon: () => null }));

vi.mock("@getpaseo/plugin/client", () => ({
  useProjects: ({ where }: { where: (project: { rootPath: string }) => boolean }) =>
    [{ hostId: "local", id: "p", rootPath: "/docs" }, { hostId: "remote", id: "p", rootPath: " " }].filter(where),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("uses the board host for local details and the card host for remote projects", () => {
  const location = { projectId: "p", projectKey: null, projectName: "Docs", projectIcon: null };
  let node!: ReturnType<typeof TestRenderer.create>;
  act(() => {
    node = TestRenderer.create(
      <BoardProjectIcons hostId="local">
        <ProjectIcon location={{ ...location, projectId: null }} size={16} />
        <ProjectIcon location={location} size={16} />
        <ProjectIcon location={location} size={16} hostId="remote" />
        <ProjectIcon location={{ ...location, projectIcon: "cached" }} size={16} hostId="remote" />
      </BoardProjectIcons>,
    );
  });
  const icons = node.root.findAllByType(Reflect.get(ui, "ProjectIcon"));
  expect(icons.map((icon) => icon.props.project)).toEqual([
    { kind: "project", key: '["local","p"]', hostId: "local", id: "p" },
    { kind: "project", key: '["remote","p"]', hostId: "remote", id: "p" },
  ]);
  expect(icons[1]!.props.displayName).toBe("Docs");
  act(() => node.unmount());
});

const tokens = { foreground: "#111", isDark: false, card: { background: "#ffffff" } } as TaskTokens;

it.each(["acme-model", "codex-work", "acme-pi", "gemini-custom"])("keeps the remote icon for %s", (provider) => {
  let node!: ReturnType<typeof TestRenderer.create>;
  act(() => { node = TestRenderer.create(<BrandMark provider={provider} size={14} hostId="remote" tokens={tokens} />); });
  expect(node.root.findByType(Reflect.get(ui, "ProviderIcon")).props).toMatchObject({ provider, hostId: "remote", size: 14 });
  act(() => node.unmount());
});

it("passes the theme foreground rather than slate grey to unknown host icons", () => {
  let node!: ReturnType<typeof TestRenderer.create>;
  act(() => { node = TestRenderer.create(<BrandMark provider="acme-model" size={14} hostId="remote" tokens={tokens} />); });
  expect(node.root.findByType(Reflect.get(ui, "ProviderIcon")).props).toMatchObject({ provider: "acme-model", color: "#111" });
  act(() => node.unmount());
});

it.each(["muse", "kimi", "codex-work"])("uses the host logo in settings for %s", (provider) => {
  let node!: ReturnType<typeof TestRenderer.create>;
  act(() => { node = TestRenderer.create(<ProviderLogo provider={provider} size={20} color="#345" byId />); });
  expect(node.root.findByType(Reflect.get(ui, "ProviderIcon")).props).toMatchObject({ provider, size: 20, color: "#345" });
  act(() => node.unmount());
});

it.each([
  ["antigravity", "lobe:antigravity", undefined],
  ["gemini", "lobe:gemini", undefined],
  ["minimax", "lobe:minimax", undefined],
  ["minimax-code", "lobe:minimax", undefined],
  ["deepseek", "lobe:deepseek", undefined],
  ["kiro", "provider:kiro", "#9046FF"],
  ["copilot", "lobe:copilot", "#111"],
  ["ollama", "lobe:ollama", "#111"],
  ["paseo", "provider:paseo", "#111"],
] as const)("keeps the bundled mark and tint for %s", (provider, id, tint) => {
  seedMarkBitmaps(MARK_BITMAPS);
  let node!: ReturnType<typeof TestRenderer.create>;
  act(() => { node = TestRenderer.create(<BrandMark provider={provider} size={16} tokens={tokens} />); });
  const image = node.root.findByType(Image);
  expect(image.props.source.uri).toBe(MARK_BITMAPS[id]);
  expect(image.props.style.tintColor).toBe(tint);
  act(() => { node.update(<BrandMark provider={provider} size={16} tokens={tokens} mono="#abc" />); });
  expect(node.root.findByType(Image).props.source.uri).toBe(MARK_BITMAPS[id]);
  expect(node.root.findByType(Image).props.style.tintColor).toBe("#abc");
  act(() => node.unmount());
});

it("keeps the Oh My Pi gradient distinct from Pi and its cached monochrome mark", () => {
  seedMarkBitmaps(MARK_BITMAPS);
  let node!: ReturnType<typeof TestRenderer.create>;
  act(() => { node = TestRenderer.create(<BrandMark provider="omp" size={16} tokens={tokens} />); });
  const image = node.root.findByType(Image);
  expect(image.props.style.tintColor).toBeUndefined();
  const pixels = pngPixels(Buffer.from(image.props.source.uri.split(",")[1], "base64"));
  const pink = pixels[26 * 96 + 18]!;
  const cyan = pixels[79 * 96 + 63]!;
  expect(pink[0]).toBeGreaterThan(pink[1]);
  expect(cyan[1]).toBeGreaterThan(cyan[0]);
  expect(brandTint("omp")).toBe("#9362F4");
  act(() => { node.update(<BrandMark provider="omp" size={16} tokens={tokens} mono="#abc" />); });
  expect(node.root.findByType(Image).props.style.tintColor).toBe("#abc");
  act(() => node.unmount());
});

function oklchChromaOf(hex: string): number {
  const clean = hex.replace("#", "");
  const lin = (i: number) => {
    const c = Number.parseInt(clean.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [lin(0), lin(2), lin(4)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return Math.hypot(
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  );
}

it("tints every coloured agent pill from its icon hue without oversaturating vivid brands, and keeps monochrome ones neutral", () => {
  const darkTokens = { foreground: "#fafafa", isDark: true, card: { background: "#272a29" } } as TaskTokens;
  for (const [provider, hue] of [
    ["claude", "#D97757"],
    ["omp", "#9362F4"],
    ["oh-my-pi", "#9362F4"],
    ["pi", "#E39586"],
    ["gemini", "#4285F4"],
    ["antigravity", "#3186FF"],
    ["minimax", "#F13E5A"],
    ["minimax-code", "#F13E5A"],
    ["deepseek", "#4D6BFE"],
    ["kiro", "#9046FF"],
  ] as const) {
    expect(brandTint(provider)).toBe(hue);
    for (const palette of [tokens, darkTokens]) {
      const pill = agentPillColors(palette, provider);
      expect(pill).toEqual(tintedPillColors(palette, hue));
      expect(pill.icon).toBe(hue);
      expect(contrastRatio(pill.text, pill.background)).toBeGreaterThanOrEqual(4.5);
    }
    // Perceptual chroma on white stays bounded near the branch/Claude pill (~0.015) rather than ballooning to 0.024-0.031.
    expect(oklchChromaOf(agentPillColors(tokens, provider).background)).toBeLessThanOrEqual(0.017);
    expect(oklchChromaOf(agentPillColors(darkTokens, provider).background)).toBeLessThanOrEqual(0.036);
  }
  for (const provider of ["codex", "copilot", "opencode", "grok", "cursor", "ollama", "paseo", "unknown-agent"]) {
    expect(brandTint(provider)).toBeNull();
    for (const palette of [tokens, darkTokens]) {
      expect(agentPillColors(palette, provider)).toEqual(neutralPillColors(palette));
    }
  }
});

it.each(["#1a1a1e", "#eeeeee"])("draws OpenCode's frame and inset in the theme foreground %s", (foreground) => {
  seedMarkBitmaps(MARK_BITMAPS);
  let node!: ReturnType<typeof TestRenderer.create>;
  act(() => { node = TestRenderer.create(<BrandMark provider="opencode" size={16} tokens={{ ...tokens, foreground }} />); });
  const image = node.root.findByType(Image);
  const pixels = pngPixels(Buffer.from(image.props.source.uri.split(",")[1], "base64"));
  const alpha = (x: number, y: number) => pixels[y * 96 + x]![3];
  expect(alpha(20, 48)).toBe(255);
  expect(alpha(48, 28)).toBe(0);
  expect(alpha(48, 56)).toBeGreaterThan(0);
  expect(alpha(48, 56)).toBeLessThan(255);
  expect(image.props.style.tintColor).toBe(foreground);
  act(() => node.unmount());
});

it("skips only ordinary cards with a known icon target on their own host", () => {
  const location = { projectId: "p", projectName: "Docs", projectIcon: null };
  const seen: Array<string | null> = [];
  function Probe({ patch }: { patch: object }) {
    seen.push(useCardIconRequest({ location, ...patch } as TaskCard, true));
    return null;
  }
  const cases = [{}, { host: { id: "remote", online: true } }, { parent: {} }, { subagent: {} },
    { archived: "agent" }, { host: { id: "local", online: false } }, { location: { ...location, projectIcon: "cached" } }];
  let node!: ReturnType<typeof TestRenderer.create>;
  act(() => {
    node = TestRenderer.create(
      <BoardProjectIcons hostId="local">{cases.map((patch, i) => <Probe key={i} patch={patch} />)}</BoardProjectIcons>,
    );
  });
  expect(seen).toEqual([null, "p", "p", "p", "p", "p", null]);
  act(() => node.unmount());
});
