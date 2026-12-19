import { beforeEach, describe, test, expect, mock } from "bun:test";
import { initialQuery } from "../components/FeedbackTabModel";

const actor = "99f4e4ee-115d-4299-80a5-238aa9c2db5d";
const id = "99f4e4ee-115d-4299-80a5-238aa9c2db5e";
const version = actor + ":" + id + ":123:1";
const item = {
  version,
  id,
  title: "Event list",
  section: "idea",
  feedback: "Add a calendar",
  email: "fixture@local.test",
  rating: null,
  profiles: null,
  created_at: "2026-12-15T00:00:00Z",
  truncated: false,
  moderation_status: "pending",
  moderation_reviewed_at: null,
} as const;
const counts = { total: 1, pending: 1, flagged: 0, approved: 0, archived: 0 };
const snapshot = { page: 1, pageSize: 25, matched: 1, counts, items: [item] };
const calls: Array<[string, Record<string, unknown>]> = [];
let admin = true;
let userId: string | undefined = actor;
let opened = 0;
let next: unknown = snapshot;
let failure = false;
mock.module("./auth", () => ({
  checkSuperAdmin: async () => ({ isAdmin: admin, userId }),
}));
mock.module("next/navigation", () => ({
  redirect: (url: string) => {
    throw Error("redirect " + url);
  },
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => {
    opened += 1;
    return {
      rpc: async (name: string, args: Record<string, unknown>) => {
        calls.push([name, args]);
        if (next instanceof Error) throw next;
        return {
          data: next,
          error: failure ? { message: "sensitive provider details" } : null,
        };
      },
    };
  },
}));
const { getAllFeedback, deleteFeedback, updateFeedbackModerationStatus } =
  await import("./feedback");
const approved = { feedbackId: id, version, status: "approved" as const };

beforeEach(() => {
  admin = true;
  userId = actor;
  opened = 0;
  calls.length = 0;
  failure = false;
  next = snapshot;
});

describe("administrator feedback inbox", () => {
  for (const denial of ["demoted", "missing user"]) {
    test(`${denial} cannot open the private client or mutate the queue`, async () => {
      if (denial === "demoted") admin = false;
      else userId = undefined;
      await expect(getAllFeedback()).rejects.toThrow("redirect /not-found");
      expect(await deleteFeedback(id, version)).toHaveProperty("error");
      expect(await updateFeedbackModerationStatus(approved)).toHaveProperty(
        "error",
      );
      expect(opened).toBe(0);
    });
  }
  test("one server-bound lookup handles search, filter and a clamped last page", async () => {
    expect(
      await getAllFeedback({
        ...initialQuery,
        page: 41,
        search: "  10% / garden  ",
        type: "idea",
        status: "pending",
      }),
    ).toEqual({ page: 1, pageSize: 25, matched: 1, counts, data: [item] });
    expect(calls).toEqual([
      [
        "admin_feedback_page",
        {
          p_actor: actor,
          p_search: "10% / garden",
          p_type: "idea",
          p_status: "pending",
          p_order: "pending_first",
          p_page: 41,
        },
      ],
    ]);
  });
  test("a genuine empty page is a success", async () => {
    next = {
      ...snapshot,
      matched: 0,
      items: [],
      counts: { ...counts, pending: 0, total: 0 },
    };
    expect(await getAllFeedback()).toMatchObject({ data: [], matched: 0 });
  });
  for (const [name, bad] of [
    ["empty response", null],
    ["lost item", { ...snapshot, items: [] }],
    [
      "duplicate ids",
      {
        ...snapshot,
        counts: { ...counts, total: 2, pending: 2 },
        matched: 2,
        items: [item, item],
      },
    ],
    ["wrong count", { ...snapshot, counts: { ...counts, flagged: 1 } }],
    ["wrong page", { ...snapshot, page: 2 }],
    [
      "private data",
      {
        ...snapshot,
        items: [{ ...item, metadata: { cookie: "should never be returned" } }],
      },
    ],
    ["missing version", { ...snapshot, items: [{ ...item, version: null }] }],
    [
      "unexpected status",
      { ...snapshot, items: [{ ...item, moderation_status: "quarantined" }] },
    ],
    ["timeout", Error("sensitive provider details")],
  ] as const)
    test(`rejects ${name} without reporting an empty queue`, async () => {
      next = bad;
      expect(await getAllFeedback()).toEqual({
        error: "We couldn’t load feedback. Please try again.",
      });
    });
  test("status and type must match the request", async () => {
    expect(
      await getAllFeedback({ ...initialQuery, status: "flagged" }),
    ).toHaveProperty("error");
    expect(
      await getAllFeedback({ ...initialQuery, type: "issue" }),
    ).toHaveProperty("error");
  });
  test("malformed input cannot reach a privileged client", async () => {
    for (const input of [
      { page: 0 },
      { page: Infinity },
      { search: "x".repeat(121) },
      { p_actor: id },
      { status: "delete" },
    ])
      expect(
        await getAllFeedback({
          ...initialQuery,
          ...input,
        } as typeof initialQuery),
      ).toHaveProperty("error");
    for (const input of [
      { status: "delete" },
      { version: null },
      { feedbackId: "" },
      { userId: id },
      { notes: "x".repeat(2001) },
    ])
      expect(
        await updateFeedbackModerationStatus({
          ...approved,
          ...input,
        } as typeof approved),
      ).toHaveProperty("error");
    expect(await deleteFeedback(id)).toHaveProperty("error");
    expect(opened).toBe(0);
  });
  test("an explicit version, signed-in actor and trimmed private note reach the decision", async () => {
    next = "saved";
    expect(
      await updateFeedbackModerationStatus({
        ...approved,
        notes: "  Checked  ",
      }),
    ).toEqual({ success: true });
    next = "deleted";
    expect(await deleteFeedback(id, version)).toEqual({ success: true });
    const expected = { p_actor: actor, p_feedback_id: id, p_version: version };
    expect(calls).toEqual([
      [
        "review_platform_feedback",
        { ...expected, p_action: "approved", p_notes: "Checked" },
      ],
      [
        "review_platform_feedback",
        { ...expected, p_action: "delete", p_notes: null },
      ],
    ]);
  });
  for (const outcome of [
    "changed",
    "absent",
    "truncated",
    "unexpected",
    null,
    Error("sensitive provider details"),
  ]) {
    test(`a decision that returns ${String(outcome)} never becomes success`, async () => {
      next = outcome;
      for (const result of [
        await updateFeedbackModerationStatus(approved),
        await deleteFeedback(id, version),
      ]) {
        expect(result).toHaveProperty("error");
        expect(JSON.stringify(result)).not.toContain("provider details");
      }
    });
  }
  test("a read or write error takes precedence over contradictory data", async () => {
    failure = true;
    expect(await getAllFeedback()).toHaveProperty("error");
    next = "saved";
    expect(await updateFeedbackModerationStatus(approved)).toHaveProperty(
      "error",
    );
    failure = false;
    expect(await deleteFeedback(id, version)).toHaveProperty("error");
    next = "deleted";
    expect(await updateFeedbackModerationStatus(approved)).toHaveProperty(
      "error",
    );
  });
});
