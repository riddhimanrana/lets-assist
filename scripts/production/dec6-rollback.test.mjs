import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  incident,
  proofWorkflow,
  proofJob,
  proofStep,
  recognizeRollback,
} from "./dec6-rollback-receipt.mjs";
import {
  inspectRestoredState,
  verifyHistory,
  verifyPhaseLog,
  readHistoricalJobLog,
  verifyRollbackHosting,
} from "./reconcile-dec6-rollback.mjs";
import { verifyRestoredFirewall } from "./organization-cutover-vercel-firewall.mjs";
import { digest } from "./organization-cutover-vercel-inventory.mjs";
import { root } from "./organization-cutover-vercel-provider.mjs";

const repo = { id: 713042374, full_name: "riddhimanrana/lets-assist" };
const actor = { id: 21, login: "initiator" };
const reviewer = { id: 22, login: "reviewer" };
const proofId = 888;
const candidate = "b".repeat(40);
const environment = {
  name: "production",
  id: 42,
  protection_rules: [
    {
      type: "required_reviewers",
      prevent_self_review: true,
      reviewers: [{ type: "User", reviewer }],
    },
  ],
};
const review = {
  state: "approved",
  environments: [{ id: 42, name: "production" }],
  user: reviewer,
};
const checked = {
  releaseId: incident.releaseId,
  phase: "inspected",
  state: "clean-740",
};
const prior = { ...checked, deployment: incident.previousDeployment };
const held = { ...checked, deployment: incident.held };
const pause = { ...held, phase: "enrollment-paused" };
const log = (entries) =>
  entries
    .map((entry) => `2026-12-06T08:34:01.230Z ${JSON.stringify(entry)}`)
    .join("\r\n");
const inputs = {
  id: incident.failed[0],
  attempt: "1",
  source: incident.source,
  candidate,
};

function fixture(id = String(proofId)) {
  const proof = id === String(proofId);
  const plan = id === incident.plan;
  const run = {
    id: Number(id),
    run_attempt: 1,
    actor,
    triggering_actor: actor,
    repository: repo,
    head_repository: repo,
    head_branch: "main",
    event: "workflow_dispatch",
    path: proof ? proofWorkflow : ".github/workflows/deploy-schema.yml",
    head_sha: proof ? candidate : incident.source,
    status: "completed",
    conclusion: proof || plan ? "success" : "failure",
  };
  const step = (name, conclusion) => ({
    name,
    status: "completed",
    conclusion,
  });
  const job = (name, conclusion, steps) => ({
    id: 2000 + name.length,
    name,
    conclusion,
    steps,
    run_id: run.id,
    run_attempt: 1,
    head_sha: run.head_sha,
    status: "completed",
  });
  const jobs = proof
    ? [job(proofJob, "success", [step(proofStep, "success")])]
    : [
        ...[
          "Require prior Production reconciliations",
          "Platform release gates",
          "Hosted Development acceptance",
          "Validate Migrations",
        ].map((name) => job(name, "success", [])),
        job("Deploy to Production", "skipped", []),
        job("Apply scoped organization permissions", run.conclusion, [
          step("Verify Vercel project and competing releases", "success"),
          step("Inspect the scoped release and recovery state", "success"),
          step(
            "Run the release-owned organization cutover",
            plan ? "skipped" : "failure",
          ),
          step("Confirm completed scoped release", "skipped"),
        ]),
      ];
  const path = `/actions/runs/${id}`;
  const entries =
    id === incident.failed[0]
      ? [prior, prior]
      : plan
        ? [held]
        : [held, held, pause];
  const state = structuredClone({
    run,
    jobs: { total_count: jobs.length, jobs },
    reviews: [review],
    environment,
    page: { total_count: 1, workflow_runs: [run] },
    log: log(entries),
  });
  const read = async (route) => {
    if (route === path) return state.run;
    if (route === path + "/attempts/1/jobs?per_page=100") return state.jobs;
    if (route === path + "/approvals") return state.reviews;
    if (route === "/environments/production") return state.environment;
    if (
      route ===
      "/actions/workflows/reconcile-dec6-rollback.yml/runs?branch=main&event=workflow_dispatch&status=success&per_page=100"
    )
      return state.page;
    assert.fail("Unexpected GitHub read");
  };
  return { state, read };
}

test("reads ANSI-bearing GitHub job logs in memory on old and new gh versions", () => {
  for (const supportsFlag of [true, false]) {
    const body = "\u001b[0m log preamble\n" + log([held]);
    const raw = readHistoricalJobLog(123, (command, args, options) => {
      assert.equal(command, "gh");
      assert.deepEqual(options.stdio, ["ignore", "pipe", "pipe"]);
      if (args.includes("--help"))
        return supportsFlag ? "--allow-escape-sequences[=true|false]" : "";
      assert.equal(args.includes("--allow-escape-sequences"), supportsFlag);
      assert.equal(
        args.at(-1),
        "repos/riddhimanrana/lets-assist/actions/jobs/123/logs",
      );
      return body;
    });
    verifyPhaseLog(raw, [held]);
  }
  assert.throws(
    () =>
      readHistoricalJobLog(123, () => {
        throw Error("raw-private-output");
      }),
    { message: "The original GitHub job log could not be read." },
  );
});

test("every historical attempt requires its original protected job, approval and ordered phase records", async () => {
  for (const id of [...incident.failed, incident.plan]) {
    const { state, read } = fixture(id);
    const rec = await verifyHistory(
      id,
      state.environment,
      read,
      async (jobId) => {
        assert.equal(jobId, state.jobs.jobs.at(-1).id);
        return state.log;
      },
    );
    assert.equal(rec.run, id);
    assert.equal(rec.reviewedBy, reviewer.login);
  }
  for (const change of [
    (s) => {
      s.run.run_attempt = 2;
    },
    (s) => {
      s.run.head_sha = candidate;
    },
    (s) => {
      s.run.head_repository = { ...repo, id: 1 };
    },
    (s) => {
      s.reviews[0].state = "rejected";
    },
    (s) => {
      s.reviews[0].environments[0].id++;
    },
    (s) => {
      s.jobs.jobs[0].conclusion = "skipped";
    },
    (s) => {
      s.jobs.jobs.at(-1).steps[2].conclusion = "skipped";
    },
    (s) => {
      s.jobs.jobs.at(-1).steps[3].conclusion = "success";
    },
    (s) => {
      s.jobs.jobs.at(-1).steps.push(s.jobs.jobs.at(-1).steps[1]);
    },
    (s) => {
      s.log = log([prior]);
    },
    (s) => {
      s.log = log([prior, prior, pause]);
    },
    (s) => {
      s.log = log([held, held]);
    },
    (s) => {
      s.log = log([prior, { ...prior, releaseId: "0".repeat(64) }]);
    },
    (s) => {
      s.log = log([prior, { ...prior, state: "guarded-740" }]);
    },
  ]) {
    const { state, read } = fixture(incident.failed[0]);
    change(state);
    await assert.rejects(
      verifyHistory(
        incident.failed[0],
        state.environment,
        read,
        () => state.log,
      ),
    );
  }
  assert.throws(() =>
    verifyPhaseLog(log([held, pause, held]), [held, held, pause]),
  );
});

test("only pinned failures recognize one approved, successful reconciliation and its verification step", async () => {
  for (const id of incident.failed) {
    const { read } = fixture();
    assert.equal(
      await recognizeRollback({ ...inputs, id }, read, (sha, target) => {
        assert.equal(sha, candidate);
        assert.equal(target, candidate);
      }),
      proofId,
    );
  }
  for (const changes of [
    { id: incident.plan },
    { id: "999" },
    { attempt: "2" },
    { source: candidate },
  ]) {
    await assert.rejects(
      recognizeRollback({ ...inputs, ...changes }, () =>
        assert.fail("unexpected read"),
      ),
      /outside/u,
    );
  }
  for (const change of [
    (s) => {
      s.page.workflow_runs = [];
      s.page.total_count = 0;
    },
    (s) => {
      s.page.workflow_runs.push(s.run);
      s.page.total_count = 2;
    },
    (s) => {
      s.page.total_count++;
    },
    (s) => {
      s.run.path = ".github/workflows/deploy-schema.yml";
    },
    (s) => {
      s.run.event = "push";
    },
    (s) => {
      s.run.head_branch = "development";
    },
    (s) => {
      s.run.status = "in_progress";
    },
    (s) => {
      s.run.run_attempt = 2;
    },
    (s) => {
      s.run.conclusion = "failure";
    },
    (s) => {
      s.reviews = [];
    },
    (s) => {
      s.reviews.push(s.reviews[0]);
    },
    (s) => {
      s.reviews[0].user = actor;
    },
    (s) => {
      s.environment.protection_rules[0].reviewers = [];
    },
    (s) => {
      s.jobs.jobs[0].run_id++;
    },
    (s) => {
      s.jobs.jobs[0].steps[0].name = "Manually reviewed";
    },
    (s) => {
      s.jobs.jobs[0].steps[0].conclusion = "skipped";
    },
    (s) => {
      s.jobs.jobs.push(s.jobs.jobs[0]);
    },
  ]) {
    const { state, read } = fixture();
    change(state);
    await assert.rejects(recognizeRollback(inputs, read, () => {}));
  }
  await assert.rejects(
    recognizeRollback(inputs, fixture().read, () => {
      throw Error("ancestor changed");
    }),
    /ancestor/u,
  );
});

function hosting() {
  const previous = {
    id: incident.previousDeployment,
    target: "production",
    readyState: "READY",
    gitSource: { type: "github", repoId: root.repo, sha: root.predecessorSha },
  };
  const staged = {
    ...previous,
    id: incident.held,
    gitSource: { ...previous.gitSource, sha: incident.source },
    autoAssignCustomDomains: false,
    meta: {
      productionReleaseSha: incident.source,
      appOnlyReleaseRun: incident.failed[0],
      organizationCutoverRelease: incident.releaseId,
      organizationCutoverAccepted: incident.accepted,
      organizationCutoverMode: "paused",
    },
  };
  const state = {
    project: {
      targets: { production: { id: previous.id } },
      lastAliasRequest: {
        type: "rollback",
        jobStatus: "succeeded",
        fromDeploymentId: staged.id,
        toDeploymentId: previous.id,
      },
    },
    previous,
    staged,
    stages: [{ uid: incident.held }],
  };
  const api = {
    binding: async () => ({ project: state.project }),
    publicRoutes: async () => ({
      d: state.previous,
      wwwRedirect: root.apex,
      wwwCode: 308,
    }),
    detail: async (id) => {
      assert.ok(state.stages.some((s) => s.uid === id));
      return { ...state.staged, id };
    },
    verifyHostAlias: async (host, d) => {
      assert.equal(host, root.apex);
      assert.equal(d.id, incident.previousDeployment);
    },
    wwwRedirect: async (code) => assert.equal(code, 308),
    list: async (sha) => {
      assert.equal(sha, incident.source);
      return state.stages;
    },
  };
  return { state, api };
}

test("restored alias requires the exact rollback operation, original stage and accepted source", async () => {
  const { api } = hosting();
  await verifyRollbackHosting(api, (client, revision, policy) => {
    assert.equal(client, api);
    assert.equal(revision, 3);
    assert.equal(policy, incident.wafPolicy);
  });
  for (const change of [
    (s) => {
      s.project.lastAliasRequest.type = "promote";
    },
    (s) => {
      s.project.lastAliasRequest.fromDeploymentId = incident.previousDeployment;
    },
    (s) => {
      s.project.lastAliasRequest.jobStatus = "pending";
    },
    (s) => {
      s.project.targets.production.id = incident.held;
    },
    (s) => {
      s.previous.gitSource.sha = incident.source;
    },
    (s) => {
      s.previous.id = incident.held;
    },
    (s) => {
      s.staged.gitSource.repoId = "2";
    },
    (s) => {
      s.staged.meta.organizationCutoverAccepted = candidate;
    },
    (s) => {
      s.staged.meta.organizationCutoverMode = "open";
    },
    (s) => {
      s.staged.meta.appOnlyReleaseRun = incident.failed[1];
    },
    (s) => {
      s.stages.push({ uid: "dpl_other" });
    },
  ]) {
    const { api, state } = hosting();
    change(state);
    await assert.rejects(verifyRollbackHosting(api, () => {}));
  }
});

test("WAF reads require both matching active views, no draft, no cutover rule and the complete prior policy", async () => {
  const active = {
    ownerId: root.team,
    projectKey: root.project,
    firewallEnabled: true,
    version: 3,
    updatedAt: "2026-12-06T08:45:00Z",
    ips: [],
    rules: [],
    managedRules: { enabled: true },
  };
  const policy = digest({
    ownerId: root.team,
    projectKey: root.project,
    firewallEnabled: true,
    ips: [],
    rules: [],
    managedRules: { enabled: true },
  });
  for (const [valid, change] of [
    [true, () => {}],
    [
      false,
      (s) => {
        s.list.draft = active;
      },
    ],
    [
      false,
      (s) => {
        s.list.active = { ...active, version: 4 };
      },
    ],
    [
      false,
      (s) => {
        s.active.ownerId = "wrong";
      },
    ],
    [
      false,
      (s) => {
        s.active.projectKey = "prj_other";
      },
    ],
    [
      false,
      (s) => {
        s.active.version = 4;
      },
    ],
    [
      false,
      (s) => {
        s.active.rules.push({ name: "organization-enrollment-old" });
      },
    ],
    [
      false,
      (s) => {
        s.active.managedRules.enabled = false;
      },
    ],
    [
      false,
      (s) => {
        s.system.result.push({ Action: "bypass" });
      },
    ],
  ]) {
    const a = structuredClone(active);
    const state = {
      active: a,
      list: { active: a, draft: null },
      system: { result: [] },
    };
    change(state);
    const run = verifyRestoredFirewall(
      {
        get: (path) =>
          path.endsWith("/active")
            ? state.active
            : path.endsWith("/bypass")
              ? state.system
              : state.list,
      },
      3,
      policy,
    );
    if (valid) await run;
    else await assert.rejects(run);
  }
});

test("a fresh exact clean-740 proof is bracketed by matching hosting observations", async () => {
  const observed = [];
  const db = { state: "clean-740", releaseId: incident.releaseId };
  await inspectRestoredState(
    () => observed.push("hosting"),
    () => {
      observed.push("db");
      return db;
    },
  );
  assert.deepEqual(observed, ["hosting", "db", "hosting"]);
  for (const state of ["guarded-740", "clean-741", "reopened-741"]) {
    await assert.rejects(
      inspectRestoredState(
        () => {},
        () => ({ ...db, state }),
      ),
    );
  }
  await assert.rejects(
    inspectRestoredState(
      () => {},
      () => ({ ...db, releaseId: "other" }),
    ),
  );
  let passes = 0;
  await assert.rejects(
    inspectRestoredState(
      () => {
        if (++passes === 2)
          throw Error("alias changed during database inspection");
      },
      () => db,
    ),
    /alias changed/u,
  );
});

test("the terminal step executes the verifier under the production review and release lock", () => {
  const workflow = readFileSync(
    new URL("../../" + proofWorkflow, import.meta.url),
    "utf8",
  );
  assert.ok(workflow.includes("environment: production"));
  assert.ok(workflow.includes("group: production-schema-deployment"));
  assert.ok(workflow.includes("name: " + proofJob));
  assert.ok(workflow.includes("name: " + proofStep));
  assert.ok(
    workflow.includes(
      "run: node scripts/production/reconcile-dec6-rollback.mjs",
    ),
  );
  assert.ok(
    workflow.includes(
      'git worktree add --detach "$RUNNER_TEMP/dec6-release-source" ' +
        incident.source,
    ),
  );
  assert.doesNotMatch(workflow, /: write\b|continue-on-error|always\(\)/u);
});
