import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { readNotificationPreferences } from "./preferences";
import type { PreferenceEdit, StoredPreferences } from "./preference-store";

const accountId = "12345678-1234-4567-8321-000000000001";
let actor: string | null;
let row: StoredPreferences;
let writes: Record<string, unknown>[];
let failure: "read" | "save" | "ack" | null;
const client = {
  from(table: string) {
    expect(table).toBe("notification_settings");
    let patch: Record<string, unknown> | null = null;
    let insert = false;
    const filters: Record<string, unknown> = {};
    const q = {
      select: (fields: string) => {
        expect(fields.split(",").sort()).toEqual(
          Object.keys(readNotificationPreferences({})).sort(),
        );
        return q;
      },
      update: (values: Record<string, unknown>) => {
        patch = values;
        return q;
      },
      upsert: (values: Record<string, unknown>, options: unknown) => {
        expect(options).toEqual({
          onConflict: "user_id",
          ignoreDuplicates: true,
        });
        expect(values.user_id).toBe(accountId);
        insert = true;
        const { user_id: _id, ...rest } = values;
        patch = rest;
        return q;
      },
      eq: (k: string, v: unknown) => {
        filters[k] = v;
        return q;
      },
      is: (k: string, v: null) => {
        filters[k] = v;
        return q;
      },
      maybeSingle: async () => {
        if (!insert) expect(filters.user_id).toBe(accountId);
        if (!patch)
          return {
            data: row,
            error: failure === "read" ? new Error("internal details") : null,
          };
        writes.push(patch);
        if (failure === "save")
          return { data: null, error: new Error("internal details") };
        if (
          insert
            ? !!row
            : !row ||
              !Object.entries(filters).every(
                ([key, value]) =>
                  key === "user_id" ||
                  row?.[key as keyof NonNullable<StoredPreferences>] === value,
              )
        )
          return { data: null, error: null };
        row = { ...(row ?? readNotificationPreferences({})), ...patch };
        if (failure === "ack") throw new Error("response lost");
        return { data: row, error: null };
      },
    };
    return q;
  },
};
mock.module("server-only", () => ({}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({
    user: actor ? { id: actor } : null,
    error: null,
  }),
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => client,
}));
const { saveNotificationPreferences: save } = await import("./actions");
const { loadPreferences } = await import("./preference-store");
const all = readNotificationPreferences({});
const edit = (desired: Partial<typeof all>): PreferenceEdit => ({
  accountId,
  original: row,
  desired: { ...readNotificationPreferences(row ?? {}), ...desired },
});
beforeEach(() => {
  actor = accountId;
  row = { ...all };
  writes = [];
  failure = null;
});
afterAll(() => mock.restore());
test("only an exact signed-in account and boolean preference set can be submitted", async () => {
  const attempt = edit({ general: false });
  for (actor of [null, "different-user"])
    expect(await save(attempt)).toEqual({ ok: false, reason: "account" });
  actor = accountId;
  expect(
    await save({
      ...attempt,
      desired: { ...all, extra: true },
    } as PreferenceEdit),
  ).toEqual({ ok: false, reason: "invalid" });
  expect(
    await save({
      ...attempt,
      desired: { ...all, general: "yes" },
    } as unknown as PreferenceEdit),
  ).toEqual({ ok: false, reason: "invalid" });
  expect(await save(edit({}))).toEqual({ ok: false, reason: "invalid" });
  expect(writes).toEqual([]);
});
test("a newer feedback and global email opt-out survives a general preference change", async () => {
  const attempt = edit({ general: false });
  row = { ...all, email_notifications: false, feedback_requests: false };
  expect(await save(attempt)).toEqual({
    ok: true,
    row: { ...row, general: false },
  });
  expect(writes).toEqual([{ general: false }]);
});
test("changing a legacy project preference preserves its inherited feedback choice", async () => {
  for (const original of [true, false]) {
    row = { ...all, project_updates: original, feedback_requests: null };
    expect(await save(edit({ project_updates: !original }))).toMatchObject({
      ok: true,
      row: { feedback_requests: original, project_updates: !original },
    });
  }
});
test("concurrent edits to a coupled legacy setting are rejected without overwriting an unsubscribe", async () => {
  row = { ...all, feedback_requests: null };
  const attempt = edit({ project_updates: false });
  row = { ...all, feedback_requests: false };
  expect(await save(attempt)).toEqual({ ok: false, reason: "conflict" });
  expect(row).toEqual({ ...all, feedback_requests: false });
});
test("a lost acknowledgment replays without changing a newer unrelated preference", async () => {
  failure = "ack";
  const attempt = edit({ organization_updates: false });
  expect(await save(attempt)).toEqual({ ok: false, reason: "unavailable" });
  failure = null;
  row = { ...all, organization_updates: false, general: false };
  expect(await save(attempt)).toEqual({ ok: true, row });
  expect(row.general).toBe(false);
});
test("an absent row is created once, and conflicting concurrent initialization preserves the first choice", async () => {
  row = null;
  const first = edit({ general: false });
  const second = edit({ project_updates: false });
  expect(await save(first)).toMatchObject({
    ok: true,
    row: { general: false },
  });
  expect(await save(second)).toEqual({ ok: false, reason: "conflict" });
  expect(await loadPreferences(client as never, accountId)).toEqual({
    ...all,
    general: false,
  });
});
test("provider failures never expose internals or show enabled defaults", async () => {
  failure = "save";
  expect(await save(edit({ general: false }))).toEqual({
    ok: false,
    reason: "unavailable",
  });
  failure = "read";
  await expect(loadPreferences(client as never, accountId)).rejects.toThrow(
    "Could not read notification preferences.",
  );
});
