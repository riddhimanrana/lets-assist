import { afterAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";

const hash = (v: string) => createHash("sha256").update(v).digest("hex");
const signup = "00000000-0000-4000-8000-000000000001";
const fixture = {
  id: signup,
  project_id: "p",
  organization_id: "o",
  guest: {
    id: "g",
    project_id: "p",
    email: "guest@example.test",
    token: "fixture-only",
  },
  project: { id: "p", organization_id: "o" },
};
const leaf = hash(JSON.stringify(["g", "guest@example.test", signup]));
const proof = [leaf, ...["a", "b", "c", "d"].map(hash)];
const current = await import("@/lib/projects/late-guest-receipt");
mock.module("@/lib/projects/late-guest-receipt", () => ({
  ...current,
  receiptProject: hash("p/o"),
  reviewedLeaves: (v: unknown) =>
    Array.isArray(v) &&
    v.length === 5 &&
    current.batchDigest(v) === current.batchDigest(proof),
}));
mock.module("server-only", () => ({}));
let row: typeof fixture | null;
let filters: string[] = [];
let calls = 0;
let delivery: { outcome: string; transport: string; messageId: string };
const query = {
  select() {
    return this;
  },
  eq(k: string, v: unknown) {
    filters.push(k + "=" + v);
    return this;
  },
  is(k: string, v: unknown) {
    return this.eq(k, v);
  },
  lte(k: string, v: unknown) {
    return this.eq(k, v);
  },
  not(k: string, op: string, v: unknown) {
    return this.eq(k, op + " " + v);
  },
  async maybeSingle() {
    return { data: row, error: null };
  },
};
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({ from: () => query }),
}));
mock.module("@/services/email", () => ({
  shouldUseMailpitTransport: () => false,
  sendEmail: async (message: { to: string; idempotencyKey: string }) => {
    expect(message.to).toBe("guest@example.test");
    expect(message.idempotencyKey).toBe("anonymous-signup/" + signup);
    calls++;
    return delivery;
  },
}));
const { POST } = await import("./route");
const env = {
  VERCEL_ENV: process.env.VERCEL_ENV,
  CRON_SECRET: process.env.CRON_SECRET,
};
beforeEach(() => {
  process.env.VERCEL_ENV = "production";
  process.env.CRON_SECRET = "fictional-worker";
  mock.restore();
  spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-09T19:00:00Z"));
  calls = 0;
  filters = [];
  row = structuredClone(fixture);
  delivery = {
    outcome: "accepted",
    transport: "resend",
    messageId: "synthetic-provider-id",
  };
});
afterAll(() => {
  mock.restore();
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});
function call(leaves = proof, secret = "fictional-worker") {
  return POST(
    new Request("https://example.test/api/operations/late-guest-receipt", {
      method: "POST",
      headers: { authorization: "Bearer " + secret },
      body: JSON.stringify({ signup, leaves }),
    }),
  );
}
test("only the authorized production operation may reach the database", async () => {
  expect((await call(proof, "wrong")).status).toBe(401);
  expect((await call([])).status).toBe(400);
  process.env.VERCEL_ENV = "preview";
  expect((await call()).status).toBe(404);
  process.env.VERCEL_ENV = "production";
  spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-11T00:00:00Z"));
  expect((await call()).status).toBe(404);
  expect(filters).toHaveLength(0);
  expect(calls).toBe(0);
});
test("requires current confirmation, consent, signup state and tenant match", async () => {
  row = null;
  expect((await call()).status).toBe(409);
  expect(filters).toContain("guest.email_opt_out_at=null");
  expect(filters).toContain("guest.confirmed_at=is null");
  expect(filters).toContain("guest.linked_user_id=null");
  expect(filters).toContain("status=approved");
  row = structuredClone(fixture);
  row.organization_id = "wrong";
  expect((await call()).status).toBe(409);
  row = structuredClone(fixture);
  row.guest.email = "changed@example.test";
  expect((await call()).status).toBe(409);
  expect(calls).toBe(0);
});
test("returns only a hashed acceptance receipt; uncertain outcomes never look accepted", async () => {
  const response = await call();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    receipt: hash("synthetic-provider-id"),
  });
  delivery.outcome = "unknown_outcome";
  expect((await call()).status).toBe(502);
});
