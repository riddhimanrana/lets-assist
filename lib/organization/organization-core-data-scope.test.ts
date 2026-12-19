import { describe, expect, test } from "bun:test";
import { getOrganizationCoreDataScope } from "./organization-core-data-scope";

describe("organization core data scope", () => {
  function scope(
    activeTab: string,
    overrides: Partial<Parameters<typeof getOrganizationCoreDataScope>[0]> = {},
  ) {
    return getOrganizationCoreDataScope({
      activeTab,
      canViewMembers: true,
      navigation: {},
      ...overrides,
    });
  }

  test("the overview gets projects and a count, never member profiles", () => {
    expect(scope("overview")).toEqual({
      overview: true,
      memberCount: true,
      memberRows: false,
      projects: true,
    });
  });
  test("a directory is only needed in the authorized members pane", () => {
    expect(scope("members")).toEqual({
      overview: false,
      memberCount: true,
      memberRows: true,
      projects: false,
    });
    for (const activeTab of ["members", "overview", "projects", "reports"]) {
      expect(scope(activeTab, { canViewMembers: false })).toMatchObject({
        memberCount: false,
        memberRows: false,
      });
    }
  });
  test("reports and plugin workspaces skip unrelated payloads", () => {
    for (const tab of ["reports", "plugin-tab"]) {
      expect(scope(tab)).toEqual({
        overview: false,
        memberCount: true,
        memberRows: false,
        projects: false,
      });
    }
    expect(scope("projects")).toEqual({
      overview: false,
      memberCount: true,
      memberRows: false,
      projects: true,
    });
  });
  test("hidden and replaced core views do not load their data", () => {
    const navigation = {
      hideOverviewTab: true,
      hideMembersTab: true,
      hideProjectsTab: true,
      hideMemberCount: true,
    };
    for (const tab of ["members", "overview", "projects"]) {
      expect(scope(tab, { navigation })).toEqual({
        overview: false,
        memberCount: false,
        memberRows: false,
        projects: false,
      });
    }
    const replacement = {
      pluginKey: "fixture",
      routePath: "directory",
      label: "Directory",
    };
    expect(
      scope("members", {
        navigation: { coreTabReplacements: { members: replacement } },
      }).memberRows,
    ).toBe(false);
    expect(scope("overview", { projectsHidden: true }).projects).toBe(false);
    expect(
      scope("overview", {
        navigation: { coreTabReplacements: { projects: replacement } },
      }).projects,
    ).toBe(false);
  });
});
