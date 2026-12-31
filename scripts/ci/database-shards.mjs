import { readdirSync, statSync } from "node:fs";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// In CI run 47609269021 these took 128s and 180s on the same runner.
// Place them first so each gets a separate database, then balance by file size.
const databaseDir = fileURLToPath(
  new URL("../../supabase/tests/database/", import.meta.url),
);
const applicationScale = join(
  databaseDir,
  "csf_automatic_application_scale.test.sql",
);
const contactScale = join(
  databaseDir,
  "csf_contact_collision_lookup_scale.test.sql",
);
const scaleTests = new Set([applicationScale, contactScale]);

export function partitionDatabaseTests(files, count) {
  if (!Number.isInteger(count) || count < 1 || count > 16)
    throw new Error("Invalid database shard count");
  const groups = Array.from({ length: count }, () => ({ size: 0, files: [] }));
  for (const file of [...files].sort(
    (a, b) =>
      Number(scaleTests.has(resolve(b.path))) -
        Number(scaleTests.has(resolve(a.path))) ||
      b.size - a.size ||
      a.path.localeCompare(b.path),
  )) {
    const group = groups.reduce((best, next) =>
      next.size < best.size ? next : best,
    );
    group.files.push(file.path);
    group.size += file.size;
  }
  // Shard 1 also runs the lock, seed and cron checks. Move the slower
  // application group as a unit so size ties still break the same way.
  if (
    count === 2 &&
    groups[0].files.some((path) => resolve(path) === applicationScale) &&
    groups[1].files.some((path) => resolve(path) === contactScale)
  ) {
    groups.reverse();
  }
  return groups.map((group) => group.files.sort());
}

export function databaseTestFiles(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return { path, size: statSync(path).size };
    });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const shard = Number(process.argv[2]);
  const count = Number(process.argv[3]);
  if (!Number.isInteger(shard) || shard < 1 || shard > count)
    throw new Error("Invalid database shard index");
  const workdir = process.env.CSF_ISOLATED_WORK_DIR;
  if (!workdir) throw new Error("An owned isolated stack is required");
  const health = spawnSync(
    "node",
    ["scripts/local-dev/dv-local-env.mjs", "--csf-health"],
    { stdio: "inherit" },
  );
  if (health.status !== 0) process.exit(health.status ?? 1);
  const files = partitionDatabaseTests(
    databaseTestFiles(resolve("supabase/tests")),
    count,
  )[shard - 1];
  if (!files.length) throw new Error("Refusing an empty database shard");
  console.log(`Database shard ${shard}/${count}: ${files.length} SQL files`);
  const result = spawnSync(
    "supabase",
    ["test", "db", ...files, "--workdir", workdir],
    { stdio: "inherit" },
  );
  process.exit(result.status ?? 1);
}
