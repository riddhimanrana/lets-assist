import { beforeEach, describe, expect, mock, test } from "bun:test";

const actor = "fb1824f0-0000-4000-8000-000000000001";
const input = {
  applicantId: actor,
  name: "  Local Organizer  ",
  email: "  person@local.test ",
  reason: " We will organize weekend pantry shifts. ",
};
type Row = { status: boolean | null; created_at: string };
let user: string | null = actor;
let trusted: boolean | null = false;
let readFailed = false;
let row: Row | null = null;
let insertCount = 0;
let insertFailure: string | null = null;
let race: "denied" | "approved" | "pending" | null = null;
let loseReceipt = false;
let notifyCount = 0;
let notifyFailed = false;
const invalidations: string[] = [];
const db = {
  rpc: async (name: string, args: unknown) => {
    expect(name).toBe("is_trusted_member");
    expect(args).toEqual({ p_user: actor });
    return { data: trusted, error: trusted === null ? { code: "safe" } : null };
  },
  from: (table: string) => {
    expect(table).toBe("trusted_member");
    return {
      select: (projection: string) => {
        expect(projection).toBe("status,created_at");
        return {
          eq: (column: string, id: string) => {
            expect([column, id]).toEqual(["user_id", actor]);
            return {
              maybeSingle: async () => ({
                data: row,
                error: readFailed ? { code: "safe" } : null,
              }),
            };
          },
        };
      },
      insert: async (values: Record<string, unknown>) => {
        insertCount++;
        expect(values).toEqual({
          id: actor,
          user_id: actor,
          status: null,
          name: "Local Organizer",
          email: "person@local.test",
          reason: input.reason.trim(),
        });
        if (insertFailure) return { error: { code: insertFailure } };
        if (race)
          row = {
            status: race === "pending" ? null : race === "approved",
            created_at: "2026-01-02",
          };
        if (row) return { error: { code: "23505" } };
        row = { status: null, created_at: "2026-01-01" };
        return { error: loseReceipt ? { code: "08006" } : null };
      },
    };
  },
};
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({ user: user ? { id: user } : null, error: null }),
}));
mock.module("@/lib/supabase/server", () => ({ createClient: async () => db }));
mock.module("next/cache", () => ({
  revalidatePath: (path: string) => invalidations.push(path),
}));
mock.module("@/services/admin-notifications", () => ({
  notifyAdminsBatched: async (event: unknown) => {
    notifyCount++;
    expect(event).toEqual({
      type: "trusted_member_application",
      applicationId: actor,
      applicantName: "Local Organizer",
      applicantEmail: "person@local.test",
    });
    if (notifyFailed) throw new Error("Fictional notification failure");
  },
}));
mock.module("@/lib/safe-console", () => ({
  safeConsole: { error: () => undefined },
}));
const { submitTrustedMember } = await import("./actions");
const { readTrustedAccess } = await import("@/lib/organization/trusted-access");
type Client = Parameters<typeof readTrustedAccess>[0];
beforeEach(() => {
  user = actor;
  trusted = false;
  readFailed = false;
  row = null;
  insertCount = 0;
  insertFailure = null;
  race = null;
  loseReceipt = false;
  notifyCount = 0;
  notifyFailed = false;
  invalidations.length = 0;
});
describe("organizer application", () => {
  test("a signed-out or switched session cannot submit", async () => {
    user = null;
    expect((await submitTrustedMember(input)).error).toContain("Sign in");
    user = "another-person";
    expect((await submitTrustedMember(input)).error).toContain(
      "account changed",
    );
    expect(insertCount).toBe(0);
  });
  test("validation rejects whitespace, malformed contacts and excessive lengths before writing", async () => {
    for (const invalid of [
      { name: "     " },
      { email: "a@x" },
      { reason: " ".repeat(50) },
      { reason: "a".repeat(501) },
    ]) {
      expect(
        (await submitTrustedMember({ ...input, ...invalid })).error,
      ).toBeTruthy();
    }
    expect(insertCount).toBe(0);
  });
  test("simultaneous submissions produce one application and one reviewer notification", async () => {
    const outcomes = await Promise.all([
      submitTrustedMember(input),
      submitTrustedMember(input),
    ]);
    expect(outcomes.map((result) => result.existing).sort()).toEqual([
      false,
      true,
    ]);
    expect(insertCount).toBe(2);
    expect(notifyCount).toBe(1);
    expect(invalidations).toContain("/admin/trusted-members");
    expect(invalidations).toContain("/organization/create");
  });
  test("a repeated request cannot change the details being reviewed", async () => {
    expect(await submitTrustedMember(input)).toEqual({
      success: true,
      state: "pending",
      existing: false,
    });
    expect(
      await submitTrustedMember({ ...input, name: "Replacement" }),
    ).toEqual({ success: true, state: "pending", existing: true });
    expect(insertCount).toBe(1);
    expect(notifyCount).toBe(1);
  });
  test("the database decision wins a collision with an applicant", async () => {
    race = "approved";
    expect((await submitTrustedMember(input)).state).toBe("approved");
    row = null;
    race = "denied";
    expect((await submitTrustedMember(input)).error).toContain(
      "wasn’t approved",
    );
    expect(notifyCount).toBe(0);
  });
  test("a lost reply is recovered by reading the existing request", async () => {
    loseReceipt = true;
    expect((await submitTrustedMember(input)).error).toContain("confirm");
    expect((await submitTrustedMember(input)).existing).toBe(true);
    expect(insertCount).toBe(1);
    expect(notifyCount).toBe(0);
  });
  test("a notification failure does not invalidate a saved application", async () => {
    notifyFailed = true;
    expect((await submitTrustedMember(input)).success).toBe(true);
    expect((await submitTrustedMember(input)).existing).toBe(true);
    expect(notifyCount).toBe(1);
  });
  test("an unrelated constraint violation or unavailable database cannot produce a receipt", async () => {
    for (insertFailure of ["23505", "42501", "23514"]) {
      expect((await submitTrustedMember(input)).error).toContain("confirm");
    }
    expect(notifyCount).toBe(0);
    expect(invalidations).toHaveLength(0);
  });
  test("an absent application, a pending decision and a failed read stay distinct", async () => {
    const read = async () => readTrustedAccess(db as unknown as Client, actor);
    expect((await read()).state).toBe("new");
    row = { status: null, created_at: "2026-01-02" };
    expect(await read()).toEqual({
      state: "pending",
      submittedAt: "2026-01-02",
    });
    readFailed = true;
    expect((await read()).state).toBe("unavailable");
    expect((await submitTrustedMember(input)).error).toContain("confirm");
    trusted = true;
    expect((await read()).state).toBe("approved");
    readFailed = false;
    trusted = null;
    expect((await read()).state).toBe("unavailable");
    row = { status: true, created_at: "2026-01-02" };
    expect((await read()).state).toBe("approved");
    expect(insertCount).toBe(0);
  });
});
