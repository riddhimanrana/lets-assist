import { beforeEach, describe, expect, mock, test } from "bun:test";

type RpcResult = { data: unknown; error: { code: string } | null };
let allowed = true;
/** What the single-row RPC answers for a row; "updated" unless set. */
let outcomes: Record<string, RpcResult | Error> = {};
const accessChecks: string[] = [];
const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
mock.module("./access", () => ({
  requirePaperScanAccess: async (requestedProjectId: string) => {
    accessChecks.push(requestedProjectId);
    return allowed
      ? {
          ok: true,
          userId: "fictional-organizer",
          project: { id: requestedProjectId },
          admin: {
            rpc: async (name: string, args: Record<string, unknown>) => {
              calls.push({ name, args });
              const result = outcomes[String(args.p_row_id)];
              if (result instanceof Error) throw result;
              return (
                result ?? {
                  data: "updated",
                  error: null,
                }
              );
            },
          },
        }
      : { ok: false, error: "Not authorized to manage this project." };
  },
}));
const { bulkUpdatePaperScanRows } = await import("./bulk-actions");

const projectId = "e6000000-0000-4000-8000-000000000001";
const batchId = "e6000000-0000-4000-8000-000000000002";
const rowId = (index: number) =>
  `e6000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const IN = "2020-09-18T09:05:00.000Z";
const END = "2020-09-18T12:00:00.000Z";
const send = (updates: unknown[], extra: Record<string, unknown> = {}) =>
  bulkUpdatePaperScanRows({
    projectId,
    batchId,
    updates,
    ...extra,
  } as Parameters<typeof bulkUpdatePaperScanRows>[0]);
const patches = () => calls.map((call) => call.args.p_patch);
const invalid = { error: "Invalid bulk review request." };

beforeEach(() => {
  allowed = true;
  outcomes = {};
  accessChecks.length = calls.length = 0;
});

describe("bulkUpdatePaperScanRows patches", () => {
  test("bulk interval corrections accept stored numeric UTC offsets", async () => {
    const attendanceIntervals = [
      {
        checkIn: "2020-09-18T02:05:00-07:00",
        checkOut: "2020-09-18T12:00:00+00:00",
      },
    ];
    expect(
      await send([
        { rowId: rowId(1), expectedRevision: 1, attendanceIntervals },
      ]),
    ).toEqual({ updated: [rowId(1)], conflicts: [], failed: [] });
    expect(patches()[0]).toMatchObject({ attendanceIntervals });
  });
  test("confirming a line acknowledges the review, confirms identity and includes it", async () => {
    expect(
      await send([{ rowId: rowId(1), expectedRevision: 4, confirm: true }]),
    ).toEqual({ updated: [rowId(1)], conflicts: [], failed: [] });
    expect(calls).toEqual([
      {
        name: "update_paper_scan_review_row",
        args: {
          p_batch_id: batchId,
          p_project_id: projectId,
          p_row_id: rowId(1),
          p_actor_id: "fictional-organizer",
          p_patch: {
            expectedRevision: 4,
            reviewAcknowledged: true,
            identityConfirmed: true,
            decision: "include",
          },
        },
      },
    ]);
    expect(accessChecks).toEqual([projectId]);
  });

  test("a reason for times outside the session travels with the confirmation", async () => {
    await send([
      {
        rowId: rowId(1),
        expectedRevision: 2,
        confirm: true,
        timeExceptionReason: "  Arrived early or stayed late  ",
      },
    ]);
    expect(patches()).toEqual([
      {
        expectedRevision: 2,
        timeExceptionReason: "Arrived early or stayed late",
        reviewAcknowledged: true,
        identityConfirmed: true,
        decision: "include",
      },
    ]);
  });

  test("filling a time out sends the visits and their first and last times, and nothing else", async () => {
    await send([
      {
        rowId: rowId(1),
        expectedRevision: 7,
        attendanceIntervals: [{ checkIn: IN, checkOut: END }],
      },
    ]);
    // Filling a time is never a confirmation or an identity decision.
    expect(patches()).toEqual([
      {
        expectedRevision: 7,
        attendanceIntervals: [{ checkIn: IN, checkOut: END }],
        checkInTime: IN,
        checkOutTime: END,
      },
    ]);
  });

  test("several visits keep the first time in and the last time out", async () => {
    const visits = [
      { checkIn: IN, checkOut: "2020-09-18T10:00:00.000Z" },
      { checkIn: "2020-09-18T10:30:00.000Z", checkOut: null },
    ];
    await send([
      { rowId: rowId(1), expectedRevision: 0, attendanceIntervals: visits },
    ]);
    expect(patches()).toEqual([
      {
        expectedRevision: 0,
        attendanceIntervals: visits,
        checkInTime: IN,
        checkOutTime: null,
      },
    ]);
  });

  test("a decision alone changes only the decision", async () => {
    await send([
      { rowId: rowId(1), expectedRevision: 3, decision: "exclude" },
      { rowId: rowId(2), expectedRevision: 5, decision: "include" },
    ]);
    expect(patches()).toEqual([
      { expectedRevision: 3, decision: "exclude" },
      { expectedRevision: 5, decision: "include" },
    ]);
  });

  test("withdrawing a confirmation clears both checks without choosing a decision", async () => {
    await send([{ rowId: rowId(1), expectedRevision: 3, confirm: false }]);
    expect(patches()).toEqual([
      {
        expectedRevision: 3,
        reviewAcknowledged: false,
        identityConfirmed: false,
      },
    ]);
  });

  test("a confirmed line is always included, whatever decision came with it", async () => {
    await send([
      {
        rowId: rowId(1),
        expectedRevision: 3,
        confirm: true,
        decision: "exclude",
      },
    ]);
    expect(patches()).toEqual([
      {
        expectedRevision: 3,
        decision: "include",
        reviewAcknowledged: true,
        identityConfirmed: true,
      },
    ]);
  });

  test("each line is sent in order with its own expected revision", async () => {
    const result = await send(
      [9, 2, 5].map((revision, index) => ({
        rowId: rowId(index + 1),
        expectedRevision: revision,
        confirm: true,
      })),
    );
    expect(result).toEqual({
      updated: [rowId(1), rowId(2), rowId(3)],
      conflicts: [],
      failed: [],
    });
    expect(
      calls.map((call) => [
        call.args.p_row_id,
        (call.args.p_patch as { expectedRevision: number }).expectedRevision,
      ]),
    ).toEqual([
      [rowId(1), 9],
      [rowId(2), 2],
      [rowId(3), 5],
    ]);
    expect(accessChecks).toHaveLength(1);
  });
});

describe("bulkUpdatePaperScanRows outcomes", () => {
  const five = [1, 2, 3, 4, 5].map((index) => ({
    rowId: rowId(index),
    expectedRevision: 1,
    confirm: true,
  }));

  test("a line edited elsewhere is reported as a conflict and the rest still save", async () => {
    outcomes[rowId(2)] = { data: null, error: { code: "PT409" } };
    expect(await send(five)).toEqual({
      updated: [rowId(1), rowId(3), rowId(4), rowId(5)],
      conflicts: [rowId(2)],
      failed: [],
    });
    expect(calls).toHaveLength(5);
  });

  test("other errors and unexpected results are failures, never successes", async () => {
    outcomes[rowId(1)] = { data: null, error: { code: "40001" } };
    outcomes[rowId(3)] = { data: "not_found", error: null };
    outcomes[rowId(4)] = { data: null, error: null };
    // A conflict that also returned data is still a conflict.
    outcomes[rowId(5)] = { data: "updated", error: { code: "PT409" } };
    expect(await send(five)).toEqual({
      updated: [rowId(2)],
      conflicts: [rowId(5)],
      failed: [rowId(1), rowId(3), rowId(4)],
    });
    expect(calls).toHaveLength(5);
  });

  test("an error alongside an updated result is not counted as saved", async () => {
    outcomes[rowId(1)] = { data: "updated", error: { code: "XX000" } };
    expect(await send(five.slice(0, 1))).toEqual({
      updated: [],
      conflicts: [],
      failed: [rowId(1)],
    });
  });

  test("a batch that left review stops the run with an error", async () => {
    outcomes[rowId(3)] = { data: "not_review", error: null };
    expect(await send(five)).toEqual({
      updated: [rowId(1), rowId(2)],
      conflicts: [],
      failed: [],
      error: "This batch is no longer in review.",
    });
    expect(calls.map((call) => call.args.p_row_id)).toEqual([
      rowId(1),
      rowId(2),
      rowId(3),
    ]);
  });

  test("a lost RPC response preserves earlier acknowledgments", async () => {
    outcomes[rowId(3)] = new Error("connection lost");
    expect(await send(five)).toEqual({
      updated: [rowId(1), rowId(2)],
      conflicts: [],
      failed: [],
      error:
        "The last change could not be confirmed. Refresh before trying again.",
    });
    expect(calls).toHaveLength(3);
  });

  test("revoked access changes nothing", async () => {
    allowed = false;
    expect(await send(five)).toEqual({
      error: "Not authorized to manage this project.",
    });
    expect(calls).toEqual([]);
    expect(accessChecks).toEqual([projectId]);
  });
});

describe("bulkUpdatePaperScanRows validation", () => {
  const update = (index: number) => ({
    rowId: rowId(index),
    expectedRevision: 1,
    confirm: true,
  });

  test("accepts sixty lines and rejects more", async () => {
    const sixty = Array.from({ length: 60 }, (_, index) => update(index + 1));
    const accepted = await send(sixty);
    expect("updated" in accepted && accepted.updated).toHaveLength(60);
    calls.length = accessChecks.length = 0;
    expect(await send([...sixty, update(61)])).toEqual(invalid);
    expect(await send([])).toEqual(invalid);
    expect(calls).toEqual([]);
    expect(accessChecks).toEqual([]);
  });

  test("rejects unknown keys at every level", async () => {
    for (const result of [
      await send([update(1)], { actorId: "someone-else" }),
      await send([{ ...update(1), name: "Changed Name" }]),
      await send([{ ...update(1), matchSignupId: rowId(9) }]),
      await send([{ ...update(1), identityConfirmed: true }]),
      await send([
        {
          rowId: rowId(1),
          expectedRevision: 1,
          attendanceIntervals: [{ checkIn: IN, checkOut: END, minutes: 600 }],
        },
      ]),
    ])
      expect(result).toEqual(invalid);
    expect(calls).toEqual([]);
    expect(accessChecks).toEqual([]);
  });

  test("rejects malformed identifiers and revisions", async () => {
    for (const result of [
      await send([{ ...update(1), rowId: "row-1" }]),
      await send([{ ...update(1), expectedRevision: -1 }]),
      await send([{ ...update(1), expectedRevision: 1.5 }]),
      await send([{ rowId: rowId(1), confirm: true }]),
      await send([update(1)], { batchId: "batch" }),
      await send([update(1)], { projectId: "project" }),
    ])
      expect(result).toEqual(invalid);
    expect(calls).toEqual([]);
  });

  test("rejects malformed decisions, reasons and visits", async () => {
    const visits = (attendanceIntervals: unknown) => ({
      rowId: rowId(1),
      expectedRevision: 1,
      attendanceIntervals,
    });
    for (const result of [
      await send([{ ...update(1), decision: "pending" }]),
      await send([{ ...update(1), confirm: "yes" }]),
      await send([{ ...update(1), timeExceptionReason: "   " }]),
      await send([{ ...update(1), timeExceptionReason: "r".repeat(1001) }]),
      await send([visits([])]),
      await send([
        visits(
          Array.from({ length: 21 }, () => ({ checkIn: IN, checkOut: END })),
        ),
      ]),
      await send([visits([{ checkIn: "9:05 AM", checkOut: END }])]),
      await send([visits([{ checkIn: IN }])]),
      await send([visits([{ checkIn: "2020-09-18T09:05", checkOut: END }])]),
    ])
      expect(result).toEqual(invalid);
    expect(calls).toEqual([]);
  });
});
