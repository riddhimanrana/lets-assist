import { expect, test } from "bun:test";
import { resolve } from "node:path";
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
