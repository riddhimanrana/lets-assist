// Run locally with the authorized Supabase CLI session. The receipt directory
// must be new and outside the checkout. Only branch.json goes into the
// platform-acceptance CUTOVER_BRANCH_BUNDLE secret. Never log its contents.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import {
  assertOwner,
  boundQueries,
  credentials,
  provisionBranch,
  removeOwnedBranch,
  validateCredentials,
} from "./organization-cutover-branch.mjs";

const label = /^org-cutover-[a-f0-9]{12}-[a-f0-9]{16}$/u;
function authority(owner) {
  assert.match(owner.sha, /^[a-f0-9]{40}$/u);
  assert.match(owner.name, label);
  assert.ok(owner.name.startsWith(`org-cutover-${owner.sha.slice(0, 12)}-`));
  return assertOwner(owner.provider, owner.name);
}
function digest(owner, nonce) {
  assert.match(nonce, /^[0-9a-f]{64}$/u);
  return createHash("sha256")
    .update(
      JSON.stringify([
        owner.sha,
        owner.name,
        owner.provider.id,
        owner.provider.project_ref,
        owner.expires,
        nonce,
      ]),
    )
    .digest("hex");
}

// Only a current, independently verified lease authorizes fixture sign-in.
const fixtureLeases = new WeakMap();

export function verifyLease(env, bundle, read) {
  const lease = verifyBranchLease(env, bundle, read, false);
  fixtureLeases.set(Object.freeze(lease.branch), bundle.owner.expires);
  return lease;
}

export function requireFixtureLease(branch) {
  if (!(fixtureLeases.get(branch) > Date.now()))
    throw new Error(
      "Fixture sign-in requires a current verified branch lease.",
    );
}

// Cleanup can resume after an outage outlives the credential lease. Its caller
// must independently establish current provider ownership from the local receipt.
export function verifyLeaseForCleanup(env, bundle, read) {
  return verifyBranchLease(env, bundle, read, true);
}

function verifyBranchLease(env, bundle, read, cleanupOnly) {
  const { owner, nonce, info } = bundle;
  const resource = authority(owner);
  if (
    env.GITHUB_SHA !== owner.sha ||
    env.BRANCH_ID !== resource.id ||
    env.BRANCH_REF !== resource.project_ref ||
    !Number.isSafeInteger(owner.expires) ||
    owner.expires <= 0 ||
    (!cleanupOnly && owner.expires <= Date.now()) ||
    owner.expires > Date.now() + 24 * 3600000
  )
    throw new Error("Expired lease or independent dispatch identity mismatch.");
  const branch = validateCredentials(resource, info);
  const seal = digest(owner, nonce);
  // The provider-authenticated owner installed this unique value on the
  // database it had just verified. A new session must find it before writes.
  const query = read ?? boundQueries(branch.databaseUrl).readQuery;
  const proof = query(
    branch.databaseUrl,
    `SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname='organization_cutover_rehearsal_owner' AND pg_catalog.pg_get_userbyid(n.nspowner)=current_user AND pg_catalog.obj_description(n.oid,'pg_namespace')='${seal}');`,
  );
  assert.equal(
    proof,
    "t",
    "The branch database did not confirm the owner's exact lease.",
  );
  return { branch, resource };
}

function saveReceipt(dir, owner) {
  const temporary = join(dir, `receipt-${randomUUID()}.tmp`);
  writeFileSync(temporary, JSON.stringify(owner), { mode: 0o600, flag: "wx" });
  renameSync(temporary, join(dir, "receipt.json"));
}

// Publish removal intent before reading the consent receipt. The consent owner
// writes its intent before checking this marker, so simultaneous starts cannot
// both proceed without observing each other.
export function prepareBranchRemoval(dir, owner) {
  const branch = authority(owner);
  try {
    writeFileSync(join(dir, "branch-removal-started.json"), "{}\n", {
      flag: "wx",
      mode: 0o600,
    });
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
  }
  let consent;
  try {
    consent = JSON.parse(
      readFileSync(join(dir, "consent-started.json"), "utf8"),
    );
  } catch (err) {
    if (err.code === "ENOENT") return;
    throw err;
  }
  assert.ok(
    consent.branchId === branch.id &&
      consent.branchRef === branch.project_ref &&
      consent.sha === owner.sha &&
      /^[a-f0-9]{64}$/u.test(consent.digest),
    "The Google consent receipt does not belong to this rehearsal.",
  );
  const cleanup = JSON.parse(
    readFileSync(join(dir, "google-cleanup.json"), "utf8"),
  );
  assert.ok(
    cleanup.cleaned === true &&
      cleanup.branchId === consent.branchId &&
      cleanup.branchRef === consent.branchRef &&
      cleanup.sha === consent.sha &&
      cleanup.digest === consent.digest,
    "Google fixture cleanup must be verified before deleting this branch.",
  );
}

async function provision(dir, sha) {
  assert.match(sha, /^[a-f0-9]{40}$/u);
  const name = `org-cutover-${sha.slice(0, 12)}-${randomBytes(8).toString("hex")}`;
  mkdirSync(dir, { mode: 0o700 }); // refuse to reuse an existing receipt
  const owner = { sha, name, expires: Date.now() + 12 * 3600000 };
  saveReceipt(dir, owner);
  console.info(
    `Requesting disposable branch ${name}. Private receipt directory: ${dir}`,
  );
  try {
    const verified = await provisionBranch(name, (created) => {
      owner.provider = created;
      saveReceipt(dir, owner);
    });
    owner.provider = verified;
    const info = credentials(verified);
    const { databaseUrl } = validateCredentials(verified, info);
    const nonce = randomBytes(32).toString("hex");
    const queries = boundQueries(databaseUrl);
    assert.equal(
      queries.readQuery(
        databaseUrl,
        "SELECT NOT EXISTS(SELECT 1 FROM auth.users) AND NOT EXISTS(SELECT 1 FROM storage.objects)",
      ),
      "t",
    );
    queries.writeQuery(
      databaseUrl,
      `BEGIN; CREATE SCHEMA organization_cutover_rehearsal_owner; REVOKE ALL ON SCHEMA organization_cutover_rehearsal_owner FROM PUBLIC, anon, authenticated, service_role; COMMENT ON SCHEMA organization_cutover_rehearsal_owner IS '${digest(owner, nonce)}'; COMMIT;`,
    );
    const bundle = { owner, nonce, info };
    verifyLease(
      {
        GITHUB_SHA: sha,
        BRANCH_ID: verified.id,
        BRANCH_REF: verified.project_ref,
      },
      bundle,
    );
    writeFileSync(join(dir, "branch.json"), JSON.stringify(bundle), {
      mode: 0o600,
      flag: "wx",
    });
    saveReceipt(dir, owner);
    console.info(
      JSON.stringify({
        branch_id: verified.id,
        branch_ref: verified.project_ref,
        branch_name: name,
        sha,
      }),
    );
  } catch (error) {
    if (owner.provider) {
      prepareBranchRemoval(dir, owner);
      await removeOwnedBranch(owner.provider);
    } else
      console.error(
        `No confirmed creation receipt for ${name}. Check the provider and private receipt in ${dir} before retrying.`,
      );
    throw error;
  }
}

async function cleanup(dir) {
  const receipt = JSON.parse(readFileSync(join(dir, "receipt.json"), "utf8"));
  const owned = authority(receipt);
  prepareBranchRemoval(dir, receipt);
  await removeOwnedBranch(owned);
  rmSync(join(dir, "branch.json"), { force: true });
  saveReceipt(dir, { ...receipt, removedAt: new Date().toISOString() });
  console.info(`Provider confirmed removal of disposable branch ${owned.id}.`);
}

export function verifyRunIdentity(run, owner, id) {
  assert.ok(
    String(run.id) === id &&
      run.head_sha === owner.sha &&
      run.head_branch === "development" &&
      run.event === "workflow_dispatch" &&
      [
        ".github/workflows/rehearse-organization-cutover.yml",
        ".github/workflows/platform-hosted-development.yml",
      ].includes(run.path) &&
      run.display_title ===
        `Rehearse organization cutover ${owner.provider.id}`,
  );
}

// cleanup-after-run is safe to restart. A failure to inspect GitHub is never
// treated as a terminal run, and an ambiguous branch deletion is reconciled
// from the durable provider receipt when the operator reruns cleanup.
async function cleanupAfterRun(dir, id) {
  assert.match(id, /^[1-9]\d*$/u);
  const owner = JSON.parse(readFileSync(join(dir, "receipt.json"), "utf8"));
  authority(owner);
  for (let i = 0; i < 540; i++) {
    const raw = execFileSync(
      "gh",
      ["api", `repos/riddhimanrana/lets-assist/actions/runs/${id}`],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    const run = JSON.parse(raw);
    verifyRunIdentity(run, owner, id);
    if (run.status === "completed") return cleanup(dir);
    await delay(20000);
  }
  throw new Error("Rehearsal has not reached a terminal state.");
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  let phase = "arguments";
  try {
    const [op, arg, input] = process.argv.slice(2);
    const dir = resolve(realpathSync(dirname(resolve(arg))), basename(arg));
    const checkout = realpathSync(
      execFileSync("git", ["rev-parse", "--show-toplevel"], {
        encoding: "utf8",
      }).trim(),
    );
    assert.ok(
      dir !== checkout && !dir.startsWith(checkout + sep),
      "Keep owner receipts outside the repository.",
    );
    phase = op;
    if (op === "provision") await provision(dir, input);
    else {
      const stat = lstatSync(dir);
      assert.ok(
        stat.isDirectory() &&
          !stat.isSymbolicLink() &&
          stat.uid === process.getuid() &&
          (stat.mode & 0o077) === 0,
      );
      if (op === "cleanup") await cleanup(dir);
      else if (op === "cleanup-after-run") await cleanupAfterRun(dir, input);
      else throw new Error("Unknown ownership operation.");
    }
  } catch {
    console.error(
      `Organization cutover owner operation failed (${phase}). Reconcile the local private receipt and Supabase branch before retrying. Usage: provision <new-private-directory> <development-sha> | cleanup-after-run <directory> <workflow-run-id> | cleanup <directory>.`,
    );
    process.exitCode = 1;
  }
}
