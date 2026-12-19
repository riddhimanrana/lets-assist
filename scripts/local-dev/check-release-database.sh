#!/usr/bin/env bash
# Exercise the committed 740 -> 741 -> 742 -> 748 -> 749 -> 750 release controllers against
# one newly allocated local database. No existing stack or URL is accepted.
set -euo pipefail
umask 077
if (( $# )); then
  echo "Usage: bun run check:release-db" >&2
  exit 2
fi
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
cd "$root"
command -v psql >/dev/null || { echo "psql is required." >&2; exit 1; }
tmp="$(node -e 'process.stdout.write(require("node:fs").realpathSync(require("node:os").tmpdir()))')"
run="rl$(node -e 'process.stdout.write(require("node:crypto").randomBytes(7).toString("hex"))')"
fixture="$(mktemp -d "$tmp/lets-assist-release-test-XXXXXXXX")"
stack="$fixture/lets-assist-csf-browser-$run"
finish() {
  local result=$?
  trap - EXIT
  if [[ -e "$stack" || -L "$stack" ]]; then
    if ! bash "$root/scripts/local-dev/stop-dvhs-csf-isolated-stack.sh" --delete-workdir "$stack"; then
      echo "Release rehearsal cleanup incomplete. Preserved $fixture for inspection." >&2
      exit 1
    fi
  fi
  rm -rf -- "$fixture/supabase"
  rmdir "$fixture"
  exit "$result"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Copy only the reviewed prefix, config and templates. Keep
# the live checkout append-only and the generated directory free of dotenv.
node --input-type=module - "$fixture" <<'NODE'
import {copyFileSync,lstatSync,mkdirSync,readdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";
const target = join(process.argv[2], "supabase");
const prefix = readdirSync("supabase/migrations")
  .filter(name => /^\d{14}_.+\.sql$/u.test(name) && name.slice(0,14) <= "20261020031605").sort();
if (prefix.length !== 740 || !prefix.at(-1).startsWith("20261020031605_")) {
  throw new Error("The 740 migration fixture is incomplete.");
}
for(const dir of ["migrations","seeds","templates"]) mkdirSync(join(target,dir),{recursive:true});
// The default seed defines seven local-only RPCs. They must never enter the
// historical release catalog. Use a no-op seed only in this disposable copy.
writeFileSync(join(target,"seeds/local-only.sql"), "-- Unseeded release rehearsal.\n", {flag:"wx"});
for (const name of ["config.toml",
  ...readdirSync("supabase/templates").filter(name=>name.endsWith(".html")).map(name=>"templates/"+name),
  ...prefix.map(name=>"migrations/"+name)]) {
  const file = join("supabase",name);
  if (!lstatSync(file).isFile()) throw new Error("Expected a regular file: "+name);
  copyFileSync(file,join(target,name));
}
NODE

unset CSF_ISOLATED_BASE_PORT CSF_ISOLATED_WORK_DIR CSF_ISOLATED_RUN_ID
unset ORGANIZATION_CUTOVER_TEST_WORKDIR HOURS_CLASSIFIER_TEST_WORKDIR REVIEWED_FORWARD_TEST_WORKDIR
(
  cd "$fixture"
  export CSF_ISOLATED_WORK_DIR="$stack" CSF_ISOLATED_RUN_ID="$run"
  export CSF_ISOLATED_APP_PORT="${CSF_ISOLATED_APP_PORT:-33613}"
  export CSF_ISOLATED_ANALYTICS_MODE=disabled CSF_ISOLATED_STUDIO_MODE=disabled
  bash "$root/scripts/local-dev/start-dvhs-csf-isolated-stack.sh"
)
ORGANIZATION_CUTOVER_TEST_WORKDIR="$stack" node --test scripts/production/organization-cutover-db-postgres.test.mjs
HOURS_CLASSIFIER_TEST_WORKDIR="$stack" node --test scripts/production/hours-classifier-postgres.test.mjs
REVIEWED_FORWARD_TEST_WORKDIR="$stack" node --test scripts/production/reviewed-forward-postgres.test.mjs
