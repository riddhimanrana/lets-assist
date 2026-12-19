import { beforeEach, expect, mock, test } from "bun:test";

const id = "10000000-0000-4000-8000-000000000071";
const token = "10000000-0000-4000-8000-000000000072";
const projectId = "10000000-0000-4000-8000-000000000073";
const slot = { id: "slot", project_id: projectId, schedule_id: "oneTime" };
const event = {
  id: projectId,
  title: "Pantry restock",
  event_type: "oneTime",
  project_timezone: "America/Los_Angeles",
  schedule: {
    oneTime: {
      date: "2099-06-01",
      startTime: "09:00",
      endTime: "11:00",
      volunteers: 3,
    },
  },
};
let project: typeof event | null = event;
let rows = [slot];
let exactCount = 1;
let rotated = false;
let confirmed = false;
let writes: unknown[] = [];
let invalidated: string[] = [];
let outcome = "confirmed";
let failure: unknown = null;

mock.module("next/cache", () => ({
  revalidatePath: (path: string) => invalidated.push(path),
}));
mock.module("@/lib/anonymous-signup-access", () => ({
  getAnonymousSignupAccessRecord: async (input: {
    anonymousSignupId: string;
    token: string;
  }) => {
    if (rotated || input.anonymousSignupId !== id || input.token !== token)
      return { data: null, error: "Anonymous signup access denied" };
    return {
      data: {
        id,
        project_id: projectId,
        confirmed_at: confirmed ? "2099-01-01" : null,
        linked_user_id: null,
      },
      error: null,
    };
  },
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    from: (table: string) => {
      expect(table).toBe("project_signups");
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        limit: async () => ({ data: rows, error: null, count: exactCount }),
      };
      return query;
    },
  }),
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: project, error: null }),
        }),
      }),
    }),
  }),
}));

const actual = await import("@/lib/projects/signup-capacity");
const { AnonymousSignupWaiverError } = actual;
mock.module("@/lib/projects/signup-capacity", () => ({
  ...actual,
  confirmAnonymousSignupWithCapacity: async (
    guest: string,
    review: unknown,
  ) => {
    writes.push({ guest, review });
    return { data: { outcome }, error: failure };
  },
}));
const { confirmGuestReview, readGuestReview } = await import("./review");

beforeEach(() => {
  project = event;
  rows = [slot];
  exactCount = 1;
  confirmed = false;
  rotated = false;
  writes = [];
  invalidated = [];
  outcome = "confirmed";
  failure = null;
});

async function pending() {
  const result = await readGuestReview(id, token);
  if (result.state !== "pending") throw new Error("Expected a review.");
  return result;
}

test("a preview only reads, and the explicit action submits exactly what was shown", async () => {
  const review = await pending();
  expect(review.slots[0].label).toMatch(/9:00/);
  expect(review.slots[0].label).toMatch(/PDT/);
  expect(writes).toEqual([]);
  expect(await confirmGuestReview(id, token, review)).toEqual({
    state: "confirmed",
  });
  expect(writes).toEqual([
    { guest: id, review: { projectId, token, slots: { slot: "oneTime" } } },
  ]);
  expect(invalidated).toContain("/projects/" + projectId + "/signups");
  rows = [];
  exactCount = 0;
  confirmed = true;
  expect(await confirmGuestReview(id, token, review)).toEqual({
    state: "confirmed",
  });
  expect(writes).toHaveLength(1);
});

test("the review covers new pending shifts even on a previously confirmed profile", async () => {
  confirmed = true;
  expect((await pending()).slots).toHaveLength(1);
});

test("stale credentials, changed shifts and incomplete or cross-project reads never reach the write", async () => {
  const review = await pending();
  for (const change of [
    () => {
      rotated = true;
    },
    () => {
      project = null;
    },
    () => {
      project = {
        ...event,
        schedule: {
          oneTime: { ...event.schedule.oneTime, startTime: "10:00" },
        },
      };
    },
    () => {
      rows = [{ ...slot, project_id: "different" }];
    },
    () => {
      rows = [{ ...slot, id: "different" }];
    },
    () => {
      exactCount = 1001;
    },
  ]) {
    rotated = false;
    project = event;
    rows = [slot];
    exactCount = 1;
    change();
    expect((await confirmGuestReview(id, token, review)).state).toBe("error");
  }
  expect(writes).toHaveLength(0);
  expect(invalidated).toHaveLength(0);
});

test("a waiver refusal stays visible even with an apparent success payload", async () => {
  const review = await pending();
  for (const code of [
    "waiver_evidence_invalid",
    "pending_signups_changed",
    "waiver_check_failed",
  ] as const) {
    const error = new AnonymousSignupWaiverError(code);
    failure = error;
    expect(await confirmGuestReview(id, token, review)).toEqual({
      state: "error",
      message: error.message,
    });
  }
  expect(invalidated).toEqual([]);
});

test("capacity, closure, rotated links and ambiguous results never imply confirmation", async () => {
  const review = await pending();
  for (outcome of [
    "slot_full",
    "project_closed",
    "invalid_link",
    "invalid_slot",
    "unknown",
  ])
    expect((await confirmGuestReview(id, token, review)).state).toBe("error");
  outcome = "confirmed";
  failure = new Error("provider details");
  const result = await confirmGuestReview(id, token, review);
  expect(result.state).toBe("error");
  expect(JSON.stringify(result)).not.toContain("provider details");
  expect(invalidated).toEqual([]);
});

test("the sentences are fixed, say nothing was confirmed, and say what to do", () => {
  const invalid = new AnonymousSignupWaiverError("waiver_evidence_invalid");
  expect(invalid.message).toBe(
    "Your signup was not confirmed. The signed waiver on file cannot be placed on this project's waiver document. Ask the organizer to correct the waiver, then sign it again to finish signing up.",
  );

  for (const code of [
    "pending_signups_changed",
    "waiver_check_failed",
  ] as const) {
    const message = new AnonymousSignupWaiverError(code).message;
    expect(message).toMatch(/nothing was confirmed/u);
    expect(message).toMatch(/retry/u);
    expect(message).not.toMatch(/organizer/u);
  }
});
