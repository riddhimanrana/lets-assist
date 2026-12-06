import { expect, test } from "bun:test";
import { relative, resolve } from "node:path";
import {
  databaseTestFiles,
  partitionDatabaseTests,
} from "./database-shards.mjs";

test("all actual SQL tests run exactly once across isolated shards", () => {
  const files = databaseTestFiles(
    resolve(import.meta.dir, "../../supabase/tests"),
  );
  expect(files.length).toBeGreaterThan(400);
  const groups = partitionDatabaseTests(files, 2);
  expect(groups.flat().sort()).toEqual(files.map((file) => file.path).sort());
  expect(new Set(groups.flat()).size).toBe(files.length);
  expect(partitionDatabaseTests([...files].reverse(), 2)).toEqual(groups);
  const weights = groups.map((group) =>
    files
      .filter((file) => group.includes(file.path))
      .reduce((sum, file) => sum + file.size, 0),
  );
  expect(Math.abs(weights[0] - weights[1])).toBeLessThanOrEqual(
    Math.max(...files.map((file) => file.size)),
  );
});

test("invalid shard counts fail closed", () => {
  for (const count of [0, -1, 1.5, NaN, 17])
    expect(() => partitionDatabaseTests([], count)).toThrow();
});

test("the two slow SQL scale tests use separate databases when available", () => {
  const root = resolve(import.meta.dir, "../../supabase/tests");
  const files = databaseTestFiles(root);
  const scaleFiles = [
    "csf_automatic_application_scale.test.sql",
    "csf_contact_collision_lookup_scale.test.sql",
  ].map((name) => resolve(root, "database", name));
  for (let count = 1; count <= 16; count++) {
    const groups = partitionDatabaseTests(files, count);
    const indices = scaleFiles.map((path) =>
      groups.findIndex((group) => group.includes(path)),
    );
    expect(indices).not.toContain(-1);
    expect(new Set(indices).size).toBe(Math.min(count, scaleFiles.length));
    expect(groups.flat().sort()).toEqual(files.map((file) => file.path).sort());
  }
  const relativePath = (path) => relative(process.cwd(), path);
  const relativeFiles = files.map((file) => ({
    ...file,
    path: relativePath(file.path),
  }));
  expect(partitionDatabaseTests(relativeFiles, 2)).toEqual(
    partitionDatabaseTests(files, 2).map((group) => group.map(relativePath)),
  );
});

test("other files retain deterministic greedy size balancing", () => {
  const files = [
    { path: "/unknown/a.sql", size: 8 },
    { path: "/unknown/b.sql", size: 5 },
    { path: "/unknown/csf_contact_collision_lookup_scale.test.sql", size: 2 },
    { path: "/unknown/d.sql", size: 1 },
  ];
  expect(partitionDatabaseTests(files, 2)).toEqual([
    [files[0].path],
    [files[1].path, files[2].path, files[3].path],
  ]);
  expect(partitionDatabaseTests(files, 16).length).toBe(16);
});
