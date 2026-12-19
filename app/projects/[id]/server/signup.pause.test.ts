import { beforeEach, expect, mock, test } from "bun:test";

const writes: unknown[] = [];
const refreshed: string[] = [];
let allowed = false;
let receipt: unknown = null;
let failure = false;
mock.module("server-only", () => ({}));
mock.module("next/cache", () => ({
  revalidatePath: (path: string) => refreshed.push(path),
}));
mock.module("@/lib/safe-console", () => ({ safeConsole: { error: () => {} } }));
mock.module("./access", () => ({
  canCurrentUserManageProject: async (id: string) =>
    id === "project" && allowed,
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => ({
      update: (value: unknown) => ({
        eq: (key: string, id: string) => ({
          select: (columns: string) => ({
            maybeSingle: async () => {
              writes.push({ table, value, key, id, columns });
              return {
                data: receipt,
                error: failure ? { code: "denied" } : null,
              };
            },
          }),
        }),
      }),
    }),
  }),
}));
const { togglePauseSignups: pause } = await import("./signup-availability");
beforeEach(() => {
  writes.length = 0;
  refreshed.length = 0;
  receipt = null;
  allowed = false;
  failure = false;
});
test("requires management and an explicit boolean before writing", async () => {
  expect((await pause("project", true)).error).toBeDefined();
  allowed = true;
  expect((await pause("other", false)).error).toBeDefined();
  expect(
    (await pause("project", "false" as unknown as boolean)).error,
  ).toBeDefined();
  expect(writes).toEqual([]);
});
test("a missing, mismatched or errored update does not announce a change", async () => {
  allowed = true;
  for (const value of [
    null,
    { id: "other", pause_signups: true },
    { id: "project", pause_signups: false },
  ]) {
    receipt = value;
    expect((await pause("project", true)).error).toBeDefined();
  }
  receipt = { id: "project", pause_signups: true };
  failure = true;
  expect((await pause("project", true)).error).toBeDefined();
  expect(refreshed).toEqual([]);
});
test("a matching receipt supports safe repeat requests and revalidates both surfaces", async () => {
  allowed = true;
  for (const state of [true, true, false]) {
    receipt = { id: "project", pause_signups: state };
    expect(await pause("project", state)).toEqual({ success: true });
    expect(writes.at(-1)).toEqual({
      table: "projects",
      value: { pause_signups: state },
      key: "id",
      id: "project",
      columns: "id, pause_signups",
    });
  }
  expect(refreshed).toEqual(
    Array(3).fill(["/projects/project", "/projects/project/signups"]).flat(),
  );
});
