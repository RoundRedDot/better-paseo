import React from "react";
import { expect, it, vi } from "vitest";
import { ProjectIcon } from "../../client/tasks/cards/project-icon";
import { BrandMark } from "../../client/tasks/cards/brand-mark";
import * as ui from "@getpaseo/plugin/client/ui";
import type { TaskTokens } from "../../client/tasks/cards/tokens";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({ ProjectIcon: () => null, ProviderIcon: () => null }));

it("uses the card's host for its project and third-party provider", () => {
  const location = { projectId: "p", projectKey: null, projectName: "Docs", projectIcon: null };
  const icon = ProjectIcon({ location, size: 16, hostId: "remote" });
  expect(icon.type).toBe(Reflect.get(ui, "ProjectIcon"));
  expect(icon.props).toMatchObject({ project: { hostId: "remote", id: "p" }, displayName: "Docs" });
  expect(ProjectIcon({ location: { ...location, projectIcon: "cached" }, size: 16, hostId: "remote" }).type).not.toBe(icon.type);
  const brand = BrandMark({ provider: "acme-model", size: 14, hostId: "remote", tokens: { foreground: "#111" } as TaskTokens });
  expect(brand.type).toBe(Reflect.get(ui, "ProviderIcon"));
  expect(brand.props).toMatchObject({ provider: "acme-model", hostId: "remote", size: 14 });
});
