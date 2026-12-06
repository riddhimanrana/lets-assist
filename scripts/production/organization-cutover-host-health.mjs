import {
  check,
  deploymentId,
  generated,
  mapBatches,
  root,
} from "./organization-cutover-vercel-provider.mjs";
import { childProjectId } from "./organization-cutover-child-origins.mjs";

const health = "/api/plugins/dvhs-csf/health";
const assetDirectory = "/vc-ap-5431dc/";

// Project administration stays on the provider API. Only an existing child
// automation credential may be used at a verified child URL. The three probes
// use child-owned paths, including when the firewall hasn't taken effect.
export async function verifyChildRetirement(
  api,
  origins,
  fetcher = fetch,
  waitForPropagation,
) {
  if (!origins.length) return;
  const project = await api.get(`/v9/projects/${childProjectId}`);
  const grants = Object.entries(project.protectionBypass ?? {});
  check(
    project.id === childProjectId &&
      project.accountId === root.team &&
      project.microfrontends?.isDefaultApp === false &&
      project.microfrontends.enabled === true &&
      project.microfrontends.groupIds?.length === 1 &&
      project.microfrontends.groupIds[0] === root.group &&
      !project.passwordProtection &&
      !project.trustedIps &&
      grants.every(
        ([key, grant]) =>
          grant?.scope === "automation-bypass" &&
          /^[A-Za-z0-9_-]{16,256}$/u.test(key),
      ),
    "Cannot verify the child project's protection settings.",
  );
  check(
    !project.ssoProtection || grants.length > 0,
    "Protected child routes require a child-project automation credential for health verification.",
  );
  const credentials = grants.length ? grants.map(([key]) => key) : [null];
  await mapBatches(origins, async ({ host, deploymentId: expected }) => {
    check(
      generated(host) && deploymentId(expected),
      "Invalid child health origin.",
    );
    for (const credential of credentials) {
      for (const [method, path, denied] of [
        ["GET", health, false],
        ["OPTIONS", health, true],
        ["GET", assetDirectory, true],
      ]) {
        for (let attempt = 0; ; attempt++) {
          const binding = await api.get(`/v13/deployments/${host}`);
          check(
            binding.projectId === childProjectId &&
              binding.ownerId === root.team &&
              binding.id === expected &&
              binding.readyState === "READY",
            "Child health origin changed before the probe.",
          );
          let res;
          try {
            res = await fetcher(new URL(path, `https://${host}`), {
              method,
              redirect: "manual",
              cache: "no-store",
              signal: AbortSignal.timeout(15_000),
              headers: credential
                ? { "x-vercel-protection-bypass": credential }
                : {},
            });
          } catch {
            check(false, "The child retirement health request failed.");
          }
          if (denied) {
            await res.body?.cancel();
            if (
              waitForPropagation &&
              attempt < 3 &&
              res.headers.get("x-vercel-id") &&
              [404, 405].includes(res.status)
            ) {
              await waitForPropagation(2000 * 2 ** attempt);
              continue;
            }
            check(
              res.status === 403 &&
                res.headers.get("x-vercel-mitigated") === "deny" &&
                res.headers.get("x-vercel-id"),
              "The child host does not enforce the expected retirement rule.",
            );
          } else {
            check(
              res.status === 200,
              "The signed child health route is unavailable.",
            );
            const body = await res.json().catch(() => null);
            check(
              body?.application === "dvhs-csf" &&
                body.runtimeProfile === "application",
              "The health response did not identify the signed child application.",
            );
          }
          break;
        }
      }
    }
  });
}

// On protected generated domains the edge can redirect an anonymous request
// to Vercel SSO before applying WAF. Never follow or retain the nonce.
export function isAnonymousSsoChallenge(response, host, ssoType, immutable) {
  if (
    response.status !== 302 ||
    !response.headers.get("x-vercel-id") ||
    !generated(host) ||
    !(
      ssoType === "all" ||
      ssoType === "all_except_custom_domains" ||
      (ssoType === "prod_deployment_urls_and_all_previews" && immutable)
    )
  )
    return false;
  let destination;
  try {
    destination = new URL(response.headers.get("location"));
  } catch {
    return false;
  }
  const params = destination.searchParams;
  return (
    destination.origin === "https://vercel.com" &&
    !destination.username &&
    !destination.password &&
    !destination.hash &&
    destination.pathname === "/sso-api" &&
    params.size === 2 &&
    params.get("url") === `https://${host}/api/health` &&
    !!params.get("nonce")
  );
}

export async function verifyOrphanedPreviewHealth(origins, fetcher) {
  // These exact Preview aliases have no live direct deployment. Never send
  // project credentials to them. The active rule and final provider inventory
  // must also agree on each host, its deleted target and its legacy fallback.
  await mapBatches(origins, async ({ host }) => {
    check(generated(host), "Invalid orphaned Preview host.");
    const res = await fetcher(new URL("/api/health", `https://${host}`), {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    await res.body?.cancel();
    // Vercel returns 410/GONE while a retention-deleted deployment is recoverable.
    const providerError = res.headers.get("x-vercel-error");
    const retentionDeleted =
      res.status === 410 &&
      providerError === "GONE" &&
      res.headers.get("server")?.toLowerCase() === "vercel" &&
      !res.headers.has("location");
    check(
      res.headers.get("x-vercel-id") &&
        ((res.status === 403 &&
          res.headers.get("x-vercel-mitigated") === "deny") ||
          (res.status === 404 && providerError === "DEPLOYMENT_NOT_FOUND") ||
          retentionDeleted),
      `Orphaned Preview ${host} did not prove a provider denial or a missing deployment.`,
    );
  });
}
