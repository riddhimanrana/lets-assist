import committedRouting from "../../microfrontends.json" with { type: "json" };
import targets from "../../lib/plugins/application-deployment-targets.json" with { type: "json" };
import { root } from "./organization-cutover-vercel-provider.mjs";

export const date = Date.UTC(2026, 11, 5, 18);
export const child = targets["dvhs-csf"];
export const childId = "dpl_FQY8bdXyycMxBoLi5eRY5i8Tj2AC";
export const childRoute =
  "/organization/:organizationId/plugins/dvhs-csf/access-proof";
export const rootFallback = "lets-assist-prod-lets-assist-team.vercel.app";
export const childFallback = "lets-assist-csf-prod-lets-assist-team.vercel.app";
export function aliasMfe(id) {
  const host = { projectId: root.project, fallbackHost: rootFallback };
  const plugin = { projectId: child.projectId, fallbackHost: childFallback };
  if (id) {
    Object.assign(host, {
      branchAlias: "lets-assist-git-main-lets-assist-team.vercel.app",
      deploymentId: id,
      branchDeploymentId: id,
      fallbackDeploymentId: "dpl_old25",
    });
    Object.assign(plugin, {
      branchAlias: "lets-assist-csf-git-main-lets-assist-team.vercel.app",
      fallbackDeploymentId: childId,
    });
  }
  return {
    defaultApp: { projectId: root.project },
    applications: [plugin, host],
  };
}
export function devAliasMfe() {
  const mfe = aliasMfe();
  Object.assign(mfe.applications[0], {
    branchAlias: "lets-assist-csf-git-development-lets-assist-team.vercel.app",
    fallbackHost: "lets-assist-csf-env-preview-lets-assist-team.vercel.app",
  });
  Object.assign(mfe.applications[1], {
    branchAlias: "lets-assist-git-development-lets-assist-team.vercel.app",
    fallbackHost: root.dev,
  });
  return mfe;
}
export function providerConfig() {
  const config = structuredClone(committedRouting);
  config.applications["lets-assist"].projectId = root.project;
  config.applications[child.projectName].projectId = child.projectId;
  return config;
}
export const config = {
  source: "a".repeat(40),
  accepted: "b".repeat(40),
  releaseId: "c".repeat(64),
  previousDeployment: "dpl_old1",
  run: "42",
  mode: "release",
};
export const env = {
  VERCEL_TOKEN: "fixture-only-token",
  VERCEL_AUTOMATION_BYPASS_SECRET: "fixture-only-bypass",
  VERCEL_ROOT_PROJECT_ID: root.project,
  VERCEL_TEAM_ID: root.team,
  EXPECTED_GITHUB_REPOSITORY_ID: root.repo,
};
export function response(data, status = 200, headers = {}) {
  return Response.json(data, {
    status,
    headers: {
      date: new Date(date).toUTCString(),
      "x-vercel-id": "fixture-id",
      ...headers,
    },
  });
}
export function makeDeployment(id, createdAt, source) {
  return {
    id,
    uid: id,
    url: `app-${id.slice(4)}.vercel.app`,
    createdAt,
    ownerId: root.team,
    projectId: root.project,
    target: "production",
    plan: "pro",
    readyState: "READY",
    microfrontends: {
      isDefaultApp: true,
      defaultAppProjectName: "lets-assist",
      defaultRoute: "/",
      groupIds: [root.group],
      mfeConfigUploadState: "success",
    },
    gitSource: { type: "github", sha: source, repoId: root.repo },
    meta: {},
    alias: [],
  };
}
