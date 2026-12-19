import { beforeEach, expect, mock, test } from "bun:test";
import { createClient } from "@supabase/supabase-js";

const actor = "13000000-0000-4000-8000-000000000001";
const email = "organizer@local.test";
const request = {
  id: "13000000-0000-4000-8000-000000000002",
  actor,
  section: "idea",
  title: "  Map  ",
  feedback: "   Show bus stops. ",
};
const stored = {
  id: request.id,
  user_id: actor,
  email,
  section: "idea",
  title: "Map",
  feedback: "Show bus stops.",
  purpose: "general",
};
let auth: {
  user: { id: string; email: string } | null;
  requiresMfa?: boolean;
  error?: Error;
};
let quota: "ok" | "denied" | "error";
let replies: "ok" | "lost" | "failed" | "unreadable";
let calls: unknown[];
let charged: unknown[];
let writes: unknown[];
let reads: URL[];
let existing: typeof stored | null;
mock.module("server-only", () => ({}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async (options: unknown) => {
    calls.push(options);
    return auth;
  },
}));
mock.module("next/headers", () => ({ headers: async () => new Headers() }));
mock.module("@/lib/ai/parse-project-rate-limit-config", () => ({
  getRequestIp: () => "192.0.2.15",
}));
mock.module("@/lib/ai/rate-limit", () => ({
  consumeAiQuota: async (input: unknown) => {
    charged.push(input);
    if (quota === "error") throw new Error("fixture unavailable");
    return { allowed: quota === "ok" };
  },
}));
const db = createClient("https://fixture.invalid", "synthetic", {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
  db: { retry: false },
  global: {
    fetch: Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input);
        if (!url.pathname.endsWith("/feedback"))
          throw Error("Unexpected table");
        if (init?.method === "POST") {
          const row = JSON.parse(String(init.body));
          writes.push(row);
          if (existing)
            return Response.json(
              { code: "23505", message: "duplicate" },
              { status: 409 },
            );
          if (replies !== "failed") existing = row;
          if (replies !== "ok")
            throw new Error("Transport failed at fictional.internal.test");
          return Response.json({ id: request.id }, { status: 201 });
        }
        reads.push(url);
        if (replies === "unreadable")
          return Response.json(
            { code: "42501", message: "sensitive fixture" },
            { status: 403 },
          );
        return Response.json(existing ? [existing] : []);
      },
      { preconnect: () => {} },
    ),
  },
});
mock.module("@/lib/supabase/server", () => ({ createClient: async () => db }));
const { saveGeneralFeedback } = await import("./general");

beforeEach(() => {
  auth = { user: { id: actor, email } };
  quota = "ok";
  replies = "ok";
  existing = null;
  calls = [];
  reads = [];
  charged = [];
  writes = [];
});
test("uses the fresh session address and omits URL, referrer, browser and profile details", async () => {
  expect(await saveGeneralFeedback(request)).toEqual({ status: "saved" });
  expect(calls).toEqual([{ sensitive: true, checkMfa: true }]);
  expect(charged).toEqual([
    {
      feature: "general-feedback",
      windowSeconds: 3600,
      buckets: [
        { scope: "user", identifier: actor, limit: 20 },
        { scope: "ip", identifier: "192.0.2.15", limit: 60 },
      ],
    },
  ]);
  expect(writes).toEqual([stored]);
  expect(Object.fromEntries(reads[0].searchParams)).toEqual({
    select: "id,section,title,feedback",
    user_id: "eq." + actor,
    id: "eq." + request.id,
    purpose: "eq.general",
  });
});
test("forged addresses, private page addresses and malformed submissions never reach Auth or the database", async () => {
  for (const overrides of [
    { email: "other@local.test" },
    { metadata: { url: "/reset-password/example" } },
    { page_path: "/contact?private=yes" },
    { actor: "no" },
    { section: "staff" },
    { id: null },
    { title: "  " },
    { feedback: "  " },
    { title: "a".repeat(101) },
    { feedback: "a".repeat(2001) },
  ])
    expect(
      (await saveGeneralFeedback({ ...request, ...overrides })).status,
    ).toBe("blocked");
  expect(calls).toHaveLength(0);
  expect(reads).toHaveLength(0);
  expect(writes).toHaveLength(0);
});
test("lost auth, an account change and pending MFA cannot write a previous account's draft", async () => {
  for (const invalid of [
    { user: null },
    { user: { id: request.id, email } },
    { ...auth, requiresMfa: true },
    { ...auth, error: new Error("auth outage") },
  ]) {
    auth = invalid;
    expect((await saveGeneralFeedback(request)).status).toBe("blocked");
  }
  expect(reads).toHaveLength(0);
  expect(charged).toHaveLength(0);
  expect(writes).toHaveLength(0);
});
test("a lost commit response is confirmed once and replay does not spend more quota", async () => {
  replies = "lost";
  expect(await saveGeneralFeedback(request)).toEqual({ status: "saved" });
  expect(reads).toHaveLength(2);
  expect(await saveGeneralFeedback(request)).toEqual({ status: "saved" });
  expect(charged).toHaveLength(1);
  expect(writes).toEqual([stored]);
  expect(
    (await saveGeneralFeedback({ ...request, feedback: "Different" })).status,
  ).toBe("blocked");
  expect(writes).toHaveLength(1);
});
test("concurrent attempts converge on the same receipt without overwriting a message", async () => {
  const results = await Promise.all([
    saveGeneralFeedback(request),
    saveGeneralFeedback(request),
  ]);
  expect(results).toEqual([{ status: "saved" }, { status: "saved" }]);
  expect(existing as typeof stored | null).toEqual(stored);
  expect(new Set(writes.map((row) => JSON.stringify(row))).size).toBe(1);
});
test("quota and read failures do not create a record, and unknown results never claim success", async () => {
  quota = "denied";
  expect((await saveGeneralFeedback(request)).status).toBe("blocked");
  quota = "error";
  expect((await saveGeneralFeedback(request)).status).toBe("blocked");
  quota = "ok";
  replies = "unreadable";
  const denied = await saveGeneralFeedback(request);
  expect(denied.status).toBe("uncertain");
  expect(JSON.stringify(denied)).not.toContain("sensitive fixture");
  expect(writes).toHaveLength(0);
  replies = "failed";
  const failed = await saveGeneralFeedback(request);
  expect(failed.status).toBe("uncertain");
  expect(JSON.stringify(failed)).not.toContain("fictional.internal.test");
  expect(existing).toBeNull();
  replies = "ok";
  expect(await saveGeneralFeedback(request)).toEqual({ status: "saved" });
  expect(writes).toEqual([stored, stored]);
});
