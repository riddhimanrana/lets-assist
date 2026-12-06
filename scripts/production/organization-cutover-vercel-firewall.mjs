import { isDeepStrictEqual } from "node:util";
import { check, root } from "./organization-cutover-vercel-provider.mjs";
import { digest } from "./organization-cutover-vercel-inventory.mjs";

const path = "/v1/security/firewall/config";
const params = { projectId: root.project };

function policy(config, rules) {
  // Skip revision metadata only. Bind every other provider setting, including
  // the order and complete contents of unrelated rules, to the release rule.
  const {
    changes: _changes,
    updatedAt: _updated,
    version: _version,
    id: _id,
    ...settings
  } = config;
  return digest({ ...settings, rules });
}

function validateConfig(value) {
  check(
    value?.ownerId === root.team &&
      typeof value.projectKey === "string" &&
      isDeepStrictEqual(value.projectKey.match(/prj_[A-Za-z0-9]+/gu), [
        root.project,
      ]) &&
      value.firewallEnabled === true &&
      Number.isSafeInteger(value.version) &&
      value.version >= 0 &&
      Array.isArray(value.ips) &&
      Array.isArray(value.rules) &&
      Number.isFinite(Date.parse(value.updatedAt)),
    "Missing or disabled project-bound WAF configuration.",
  );
  check(
    value.ips.every((ip) => ["deny", "challenge", "log"].includes(ip.action)),
    "There is an unaccounted WAF IP bypass.",
  );
}

async function rules(api) {
  const [versions, active, system] = await Promise.all([
    api.get(path, params),
    api.get(`${path}/active`, params),
    api.get("/v1/security/firewall/bypass", { ...params, limit: "256" }),
  ]);
  // A partial list is never accepted as proof there are no bypasses.
  check(
    Array.isArray(system.result) &&
      !system.pagination &&
      system.result.every((x) => x.Action === "block"),
    "Unaccounted system bypass or incomplete firewall bypass inventory.",
  );
  validateConfig(active);
  check(
    versions.active &&
      versions.active.version === active.version &&
      digest(versions.active) === digest(active) &&
      Object.hasOwn(versions, "draft"),
    "Active WAF revision disagrees across provider reads.",
  );
  if (versions.draft) validateConfig(versions.draft);
  return { active, draft: versions.draft };
}

export async function verifyFirewallReady(api) {
  const { draft } = await rules(api);
  check(
    !draft,
    "Finish the existing firewall draft before pausing enrollment.",
  );
}

// Use the same canonical policy digest recorded when installing the cutover rule.
export async function verifyRestoredFirewall(api, version, expectedPolicy) {
  const { active, draft } = await rules(api);
  check(
    draft === null &&
      active.version === version &&
      active.rules.every(
        (rule) => !rule.name?.startsWith("organization-enrollment-"),
      ) &&
      policy(active, active.rules) === expectedPolicy,
    "The active WAF revision, restored policy or draft differs from the rollback.",
  );
}

function earlierRulesSafe(rules, hosts) {
  return rules.every((rule) => {
    if (
      rule.active === false ||
      ["deny", "log"].includes(rule.action?.mitigate?.action)
    )
      return true;
    // A conjunction is disjoint if at least one positive exact host condition
    // cannot match. Every OR group has to be disjoint.
    return (
      Array.isArray(rule.conditionGroup) &&
      rule.conditionGroup.length > 0 &&
      rule.conditionGroup.every((group) =>
        group.conditions?.some(
          (c) =>
            c.type === "host" &&
            !c.neg &&
            ((c.op === "eq" &&
              typeof c.value === "string" &&
              !hosts.has(c.value.toLowerCase())) ||
              (c.op === "inc" &&
                Array.isArray(c.value) &&
                c.value.every(
                  (v) => typeof v === "string" && !hosts.has(v.toLowerCase()),
                ))),
        ),
      )
    );
  });
}

// On child-owned URLs, keep reads of the signed child page, health endpoint
// and its asset files. Every other path can be handled by a legacy root app.
const childReadPaths =
  "^/(?:api/plugins/dvhs-csf/health/?|organization/[A-Za-z0-9_.-]+/plugins/dvhs-csf/access-proof/?|vc-ap-5431dc/.+)$";

export function retirementRule(name, inv, baseline) {
  const hosts = [
    ...inv.origins.map(([host]) => host),
    ...(inv.orphanedPreviews ?? []).map(({ host }) => host),
  ];
  const childHosts = inv.childOrigins.map(({ host }) => host);
  const conditionGroup = [];
  for (let at = 0; at < hosts.length; at += 75)
    conditionGroup.push({
      conditions: [
        { type: "host", op: "inc", value: hosts.slice(at, at + 75) },
      ],
    });
  for (let at = 0; at < childHosts.length; at += 75) {
    const childHost = {
      type: "host",
      op: "inc",
      value: childHosts.slice(at, at + 75),
    };
    conditionGroup.push(
      {
        conditions: [
          childHost,
          { type: "method", op: "ninc", value: ["GET", "HEAD"] },
        ],
      },
      {
        conditions: [
          childHost,
          { type: "path", op: "re", neg: true, value: childReadPaths },
        ],
      },
    );
  }
  check(
    hosts.length > 0 && conditionGroup.length <= 25,
    "Legacy host set exceeds the provider's exact rule capacity.",
  );
  return {
    name,
    active: true,
    description: `Legacy Production hosts ${inv.fingerprint}; prior policy ${baseline}`,
    conditionGroup,
    action: { mitigate: { action: "deny" } },
  };
}

function inspect(config, name, inv) {
  const matches = config.rules.filter((rule) => rule.name === name);
  check(
    matches.length <= 1,
    "More than one retirement rule has the release identity.",
  );
  const [owned] = matches;
  const remaining = config.rules.filter((rule) => rule !== owned);
  const hash = policy(config, remaining);
  const expected = retirementRule(name, inv, hash);
  const preceding = owned
    ? config.rules.slice(0, config.rules.indexOf(owned))
    : remaining;
  check(
    earlierRulesSafe(
      preceding,
      new Set([
        ...inv.origins.map(([host]) => host),
        ...(inv.orphanedPreviews ?? []).map(({ host }) => host),
        ...inv.childOrigins.map(({ host }) => host),
      ]),
    ),
    "Earlier WAF rules could allow, divert or challenge a legacy hostname.",
  );
  if (!owned) return { hash, expected };
  const { id, valid, validationErrors, ...actual } = owned;
  check(
    typeof id === "string" &&
      id.length > 0 &&
      valid === true &&
      (!validationErrors ||
        (Array.isArray(validationErrors) && validationErrors.length === 0)) &&
      isDeepStrictEqual(actual, expected),
    "Retirement rule, inventory, or surrounding WAF policy drifted.",
  );
  return { id, hash, expected };
}

export async function firewall(
  api,
  config,
  inv,
  install,
  beforeWrite,
  authorize,
) {
  const name = `organization-enrollment-${config.releaseId}`;
  let { active, draft } = await rules(api);
  let observed = inspect(active, name, inv);
  if (!observed.id) {
    check(install, "The release's active WAF deny rule is missing.");
    const baseline = observed.hash;
    const version = active.version;
    if (!draft) {
      await beforeWrite();
      const before = await rules(api);
      check(
        !before.draft && digest(before.active) === digest(active),
        "Another firewall edit started before rule insertion.",
      );
      // PATCH only the new rule. Never issue a whole-firewall replacement.
      await authorize();
      try {
        await api.request(path, params, {
          method: "PATCH",
          body: { action: "rules.insert", value: observed.expected },
        });
      } catch {
        // The provider might have saved the change before the response was lost.
      }
      ({ active, draft } = await rules(api));
      observed = inspect(active, name, inv);
    }
    check(
      observed.hash === baseline,
      "Another firewall edit changed the original configuration.",
    );
    if (!observed.id) {
      check(
        active.version === version && draft && draft.version > version,
        "Rule insertion outcome unknown. Reconcile the existing firewall edit.",
      );
      const staged = inspect(draft, name, inv);
      check(
        staged.id && staged.hash === baseline,
        "The firewall draft contains unrelated changes.",
      );
      await beforeWrite();
      const fresh = await rules(api);
      check(
        digest(fresh.active) === digest(active) &&
          digest(fresh.draft) === digest(draft),
        "Firewall draft or active revision moved before activation.",
      );
      await authorize();
      try {
        await api.request(`${path}/${draft.version}/activate`, params, {
          method: "POST",
        });
      } catch {
        // Settle the exact draft with an authenticated active read.
      }
      ({ active, draft } = await rules(api));
      observed = inspect(active, name, inv);
      check(
        observed.id === staged.id &&
          observed.hash === baseline &&
          active.version === fresh.draft.version,
        "Firewall activation outcome unknown. Reconcile the exact draft and active version.",
      );
    }
  }
  check(!draft, "A competing or uncommitted firewall draft is present.");
  return {
    id: observed.id,
    version: active.version,
    activeAt: active.updatedAt,
    policy: digest(active),
  };
}
