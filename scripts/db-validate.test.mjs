import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  existsSync,
  readFileSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(new URL("./db-validate.sh", import.meta.url));
function validate(files, { args = [], contents = {}, link } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "csf-migration-lint-"));
  try {
    mkdirSync(join(cwd, "supabase/migrations"), { recursive: true });
    for (const name of files)
      writeFileSync(
        join(cwd, "supabase/migrations", name),
        contents[name] ?? "-- Synthetic migration\nSELECT 1;\n",
      );
    if (link) symlinkSync(files[0], join(cwd, "supabase/migrations", link));
    const bin = join(cwd, "bin");
    mkdirSync(bin);
    for (const command of [
      "bun",
      "supabase",
      "docker",
      "basename",
      "head",
      "grep",
    ])
      writeFileSync(
        join(bin, command),
        '#!/bin/sh\ntouch "$PWD/external-command-called"\nexit 91\n',
        { mode: 0o700 },
      );
    const result = spawnSync("bash", [script, ...args], {
      cwd,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      encoding: "utf8",
    });
    assert.equal(
      existsSync(join(cwd, "external-command-called")),
      false,
      "file validation must not invoke providers, package scripts or per-file programs",
    );
    return result;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
test("migration validation is non-mutating and does not claim replay proof", () => {
  const result = validate(["20260906000000_synthetic.sql"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No database was changed/);
  assert.match(result.stdout, /Replay and security checks were not run/);
});
test("invalid migration names fail without database access", () => {
  assert.equal(validate(["invalid.sql"]).status, 1);
});
test("duplicate migration versions fail without database access", () => {
  assert.equal(
    validate(["20260906000000_one.sql", "20260906000000_two.sql"]).status,
    1,
  );
});
test("the default summary and detailed list agree on the first five lines", () => {
  const withHeader = "20260906000000_header.sql";
  const late = "20260906000001_late.sql";
  const files = [withHeader, late];
  const contents = {
    [withHeader]: "\n\n\n\n-- fifth line without a trailing newline",
    [late]: "SELECT 1;\n\n\n\n\n-- sixth line\n",
  };
  const result = validate(files, { contents });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /2 migration files/);
  assert.match(result.stdout, /1 missing description comment/);
  assert.doesNotMatch(result.stdout, /20260906/);
  const detailed = validate(files, { contents, args: ["--verbose"] });
  assert.equal(detailed.status, 0, detailed.stderr);
  assert.match(detailed.stdout, /20260906000001_late.sql.*missing description/);
  assert.doesNotMatch(detailed.stdout, /header.sql.*missing description/);
});
test("empty inventories, symlinks, misnamed extensions and unknown options fail", () => {
  const file = "20260906000000_synthetic.sql";
  assert.equal(validate([]).status, 1);
  assert.equal(validate([file], { link: "20260906000001_link.sql" }).status, 1);
  assert.equal(validate([file, "20260906000001_invalid.SQL"]).status, 1);
  assert.equal(validate([file], { args: ["--reset"] }).status, 2);
});
test("the scripts guide distinguishes file validation from database replay", () => {
  const guide = readFileSync(new URL("./README.md", import.meta.url), "utf8");
  assert.match(
    guide,
    /This command does not reset a database, replay migrations/,
  );
  assert.match(guide, /bun run db:test:redesign/);
  assert.doesNotMatch(
    guide,
    /Migration replay successful|Tests migration replay with local reset/,
  );
});
