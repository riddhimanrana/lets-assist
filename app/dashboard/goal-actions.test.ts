import { beforeEach, expect, mock, test } from "bun:test";
import { createClient } from "@supabase/supabase-js";
mock.module("server-only", () => ({}));
const { goalSnapshot } = await import("./_components/goal-snapshot");

const userId = crypto.randomUUID();
let profile: unknown;
let mfa = false;
let error = false;
let authId = userId;
let concurrent = false;
let changedAfterWrite = false;
const calls: string[] = [];
const db = createClient("https://fixture.invalid", "synthetic", {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
  global: {
    fetch: Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input);
        expect(url.pathname).toBe("/rest/v1/profiles");
        expect(url.searchParams.get("id")).toBe("eq." + userId);
        const method = init?.method ?? "GET";
        calls.push(method);
        if (method === "GET") {
          expect(url.searchParams.get("select")).toBe("volunteer_goals");
          return Response.json([{ volunteer_goals: profile }]);
        }
        expect(method).toBe("PATCH");
        if (profile === null)
          expect(url.searchParams.get("or")).toBe(
            "(volunteer_goals.is.null,volunteer_goals.eq.null)",
          );
        else
          expect(url.searchParams.get("volunteer_goals")).toBe(
            "eq." + JSON.stringify(profile),
          );
        if (concurrent) return Response.json([]);
        profile = JSON.parse(String(init?.body)).volunteer_goals;
        return Response.json([
          {
            id: userId,
            volunteer_goals: changedAfterWrite
              ? { hours_goal: 123, events_goal: 123 }
              : profile,
          },
        ]);
      },
      { preconnect: () => {} },
    ),
  },
});
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async (options: unknown) => {
    expect(options).toEqual({ sensitive: true, checkMfa: true });
    return {
      user: { id: authId },
      requiresMfa: mfa,
      error: error ? { status: 503 } : null,
    };
  },
}));
mock.module("@/lib/supabase/server", () => ({ createClient: async () => db }));
const { saveVolunteerGoal } = await import("./goal-actions");
const edit = () => ({
  userId,
  revision: goalSnapshot(profile)?.revision ?? null,
  change: { type: "hours" as const, value: 35 },
});
beforeEach(() => {
  profile = null;
  calls.length = 0;
  mfa = error = concurrent = changedAfterWrite = false;
  authId = userId;
});

test("updates one goal, preserves extra fields privately and deduplicates a lost receipt", async () => {
  profile = { hours_goal: 5, events_goal: 4, legacy: { note: "keep private" } };
  const input = edit();
  const result = await saveVolunteerGoal(input);
  const snapshot = goalSnapshot(profile);
  if (!snapshot) throw new Error("Expected a saved goal document");
  expect(result).toEqual({ status: "saved", snapshot });
  expect(JSON.stringify(result)).not.toContain("private");
  expect(profile).toEqual({
    hours_goal: 35,
    events_goal: 4,
    legacy: { note: "keep private" },
  });
  expect(await saveVolunteerGoal(input)).toEqual(result);
  expect(calls).toEqual(["GET", "PATCH", "GET"]);
});
test("new goals require a still-unset row", async () => {
  expect((await saveVolunteerGoal(edit())).status).toBe("saved");
  expect(profile).toEqual({ hours_goal: 35, events_goal: 0 });
});
test("damaged data requires explicit repair and retains valid targets and unrelated fields", async () => {
  profile = { hours_goal: "bad", events_goal: 7, version: 5 };
  expect(goalSnapshot(profile)?.values).toBeNull();
  expect((await saveVolunteerGoal(edit())).status).toBe("invalid");
  const input = { ...edit(), change: { type: "repair" as const } };
  expect((await saveVolunteerGoal(input)).status).toBe("saved");
  expect(profile).toEqual({ hours_goal: 0, events_goal: 7, version: 5 });
  expect((await saveVolunteerGoal(input)).status).toBe("conflict");
  expect(
    (await saveVolunteerGoal({ ...edit(), change: { type: "repair" } })).status,
  ).toBe("invalid");
  expect(calls.filter((c) => c === "PATCH")).toHaveLength(1);
});
test("a changed revision or a race at the write cannot overwrite another editor", async () => {
  const stale = edit();
  profile = { hours_goal: 12, events_goal: 3 };
  expect((await saveVolunteerGoal(stale)).status).toBe("conflict");
  expect(calls).toEqual(["GET"]);
  concurrent = true;
  expect((await saveVolunteerGoal(edit())).status).toBe("conflict");
  expect(profile).toEqual({ hours_goal: 12, events_goal: 3 });
});
test("a different returned value never reports success", async () => {
  changedAfterWrite = true;
  expect((await saveVolunteerGoal(edit())).status).toBe("unavailable");
});
test("invalid numbers, other users, pending MFA and auth outages never reach a profile", async () => {
  for (const value of [-1, 3.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(
      (
        await saveVolunteerGoal({
          ...edit(),
          change: { type: "events", value },
        })
      ).status,
    ).toBe("invalid");
  }
  authId = crypto.randomUUID();
  expect((await saveVolunteerGoal(edit())).status).toBe("unauthorized");
  authId = userId;
  mfa = true;
  expect((await saveVolunteerGoal(edit())).status).toBe("unauthorized");
  mfa = false;
  error = true;
  expect((await saveVolunteerGoal(edit())).status).toBe("unavailable");
  expect(calls).toEqual([]);
});
