import React from "react";
import { expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";
import TestRenderer, { act } from "react-test-renderer";
import type { TaskCard } from "../../client/tasks/model";
import { BoardProjectIcons, useCardIconRequest, ProjectIcon } from "../../client/tasks/cards/project-icon";
import { BrandMark } from "../../client/tasks/cards/brand-mark";
import { Image } from "react-native";
import { seedMarkBitmaps } from "../../client/components/marks";
import { MARK_BITMAPS } from "../../server/mark-bitmaps";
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
        <ProjectIcon location={location} size={16} />
        <ProjectIcon location={location} size={16} hostId="remote" />
        <ProjectIcon location={{ ...location, projectIcon: "cached" }} size={16} hostId="remote" />
      </BoardProjectIcons>,
    );
  });
  const icons = node.root.findAllByType(Reflect.get(ui, "ProjectIcon"));
  expect(icons.map((icon) => icon.props.project)).toEqual([{ hostId: "local", id: "p" }, { hostId: "remote", id: "p" }]);
  expect(icons[1]!.props.displayName).toBe("Docs");
  act(() => node.unmount());
  const brand = BrandMark({ provider: "acme-model", size: 14, hostId: "remote", tokens: { foreground: "#111" } as TaskTokens });
  expect(brand.type).toBe(Reflect.get(ui, "ProviderIcon"));
  expect(brand.props).toMatchObject({ provider: "acme-model", hostId: "remote", size: 14 });
});

it("keeps Antigravity in full colour unless a monochrome mark is requested", () => {
  const uri = MARK_BITMAPS["lobe:antigravity"]!;
  seedMarkBitmaps({ "lobe:antigravity": uri });
  const props = { provider: "antigravity", size: 16, tokens: { foreground: "#111" } as TaskTokens };
  let node!: ReturnType<typeof TestRenderer.create>;
  act(() => { node = TestRenderer.create(<BrandMark {...props} />); });
  const image = node.root.findByType(Image);
  expect(image.props.source.uri).toBe(uri);
  expect(image.props.style.tintColor).toBeUndefined();
  act(() => { node.update(<BrandMark {...props} mono="#fff" />); });
  expect(node.root.findByType(Reflect.get(ui, "ProviderIcon")).props.color).toBe("#fff");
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
