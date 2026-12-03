import { beforeEach, expect, mock, test } from "bun:test";

let allowed = true;
let rpcError: { code: string; message: string } | null = null;
let rpcData: unknown = "updated";
let scanRows: Array<{ committed_signup_id: string; outcome: string }> = [];
let issuanceResult: {
  issued: number;
  emailsSent: number;
  errors: string[];
  deliveryDurable: boolean;
};
const issuanceCalls: unknown[] = [];
const certificateReads: string[][] = [];
const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
mock.module("./access", () => ({
  requirePaperScanAccess: async () =>
    allowed
      ? {
          ok: true,
          userId: "fictional-organizer",
          project: {
            title: "Fictional project",
            project_timezone: "UTC",
            published: { oneTime: true },
          },
          admin: {
            rpc: async (name: string, args: Record<string, unknown>) => {
              calls.push({ name, args });
              return { data: rpcData, error: rpcError };
            },
            from: (table: string) => {
              if (table === "certificates")
                return {
                  select: () => ({
                    in: (_column: string, ids: string[]) => ({
                      or: async () => {
                        certificateReads.push(ids);
                        return { count: 1, error: null };
                      },
                    }),
                  }),
                };
              if (table === "project_paper_scan_rows") {
                let outcomes: string[] | undefined;
                const query = {
                  select: () => query,
                  eq: () => query,
                  in: (column: string, values: string[]) => {
                    expect(column).toBe("outcome");
                    outcomes = values;
                    return query;
                  },
                  not: () => query,
                  then: (
                    resolve: (result: { data: typeof scanRows }) => unknown,
                  ) =>
                    resolve({
                      data: scanRows.filter(
                        (row) => !outcomes || outcomes.includes(row.outcome),
                      ),
                    }),
                };
                return query;
              }
              if (table !== "project_paper_scan_batches")
                throw new Error(`Unexpected read from ${table}`);
              const query = {
                select: () => query,
                eq: () => query,
                single: async () => ({
                  data: {
                    id: "fictional-batch",
                    schedule_id: "oneTime",
                    status: "committed",
                  },
                }),
              };
              return query;
            },
          },
        }
      : { ok: false, error: "Not authorized" },
}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => null,
}));
mock.module("@/lib/supabase/admin", () => ({ getAdminClient: () => null }));
mock.module("@/lib/projects/hours-publication-email-service", () => ({
  drainPublicationEmails: async () => {},
  loadDurablePublicationForRetry: async () => {},
}));
mock.module("../hours/certificate-issuance", () => ({
  getPublishStateKey: () => "oneTime",
  issueCertificatesForSignups: async (input: unknown) => {
    issuanceCalls.push(input);
    return issuanceResult;
  },
}));
const { updatePaperScanRow, commitPaperScanBatch, retryPaperScanCertificates } =
  await import("./actions");

const input = {
  projectId: "f1111111-1111-4111-8111-111111111111",
  batchId: "f2222222-2222-4222-8222-222222222222",
  rowId: "f3333333-3333-4333-8333-333333333333",
  patch: { decision: "exclude" as const, expectedRevision: 4 },
};
beforeEach(() => {
  allowed = true;
  rpcError = null;
  rpcData = "updated";
  scanRows = [];
  issuanceResult = {
    issued: 1,
    emailsSent: 1,
    errors: [],
    deliveryDurable: true,
  };
  issuanceCalls.length = 0;
  certificateReads.length = 0;
  calls.length = 0;
});

test("review accepts database timestamps with numeric offsets and rejects unzoned times", async () => {
  const checkInTime = "2026-12-03T09:00:00-08:00";
  const checkOutTime = "2026-12-03T18:00:00+00:00";
  const patch = {
    checkInTime,
    checkOutTime,
    attendanceIntervals: [{ checkIn: checkInTime, checkOut: checkOutTime }],
    expectedRevision: 4,
  };
  expect(await updatePaperScanRow({ ...input, patch })).toEqual({
    success: true,
  });
  expect(calls[0].args.p_patch).toEqual(patch);
  expect(
    await updatePaperScanRow({
      ...input,
      patch: { checkInTime: "2026-12-03T09:00:00" },
    }),
  ).toEqual({ error: "Invalid row update." });
});

test("a concurrent saved-roster exclusion returns an actionable message", async () => {
  rpcError = {
    code: "22023",
    message: "saved attendance must remain included",
  };
  expect(await updatePaperScanRow(input)).toEqual({
    error: "This row already has saved attendance. Review it to make changes.",
  });
  expect(calls).toEqual([
    {
      name: "update_paper_scan_review_row",
      args: {
        p_project_id: input.projectId,
        p_batch_id: input.batchId,
        p_row_id: input.rowId,
        p_actor_id: "fictional-organizer",
        p_patch: input.patch,
      },
    },
  ]);
});

test("stale review revisions still tell the coordinator to reload", async () => {
  rpcError = {
    code: "PT409",
    message: "review row changed; refresh before saving",
  };
  expect(await updatePaperScanRow(input)).toEqual({
    error: "This row changed in another window. Reload before editing.",
  });
});

test("consumed source edits direct the coordinator to the combined row", async () => {
  rpcError = { code: "22023", message: "attendance row already combined" };
  expect(await updatePaperScanRow(input)).toEqual({
    error: "This row was combined into another row. Edit the combined row.",
  });
});

test("engine serialization failures are not presented as stale review revisions", async () => {
  rpcError = { code: "40001", message: "could not serialize access" };
  expect(await updatePaperScanRow(input)).toEqual({
    error: "Could not save the row.",
  });
});

test("unrelated database details are not returned to the browser", async () => {
  rpcError = { code: "22023", message: "unrelated internal detail" };
  expect(await updatePaperScanRow(input)).toEqual({
    error: "Could not save the row.",
  });
});

test("revoked organizer access does not call the privileged update", async () => {
  allowed = false;
  expect(await updatePaperScanRow(input)).toEqual({ error: "Not authorized" });
  expect(calls).toEqual([]);
});

test("an allowed unsaved row still saves its decision", async () => {
  expect(await updatePaperScanRow(input)).toEqual({ success: true });
  expect(calls).toHaveLength(1);
});

test("an interrupted commit keeps its request for replay and a database refusal lets the organizer edit", async () => {
  const commit = {
    projectId: input.projectId,
    batchId: input.batchId,
    rowIds: [input.rowId],
    allowOverCapacity: false,
    idempotencyKey: "f6666666-6666-4666-8666-666666666666",
  };
  for (const code of ["", "08006", "40003", "PGRST003"]) {
    rpcError = { code, message: "fictional transport error" };
    expect(await commitPaperScanBatch(commit)).toEqual({
      error: "The save result is unknown. Check your last save.",
      uncertain: true,
    });
  }
  rpcError = { code: "22023", message: "fictional database refusal" };
  expect(await commitPaperScanBatch(commit)).toEqual({
    error:
      "Attendance could not be saved. Check the updated review and try again.",
  });
});

test("reconciling a saved roster reports existing attendance without issuing credit or delivery", async () => {
  rpcData = [
    {
      row_id: input.rowId,
      outcome: "skipped",
      signup_id: "f4444444-4444-4444-8444-444444444444",
      anonymous_id: "f5555555-5555-4555-8555-555555555555",
      user_id: null,
      over_capacity: false,
      detail: "reconciled_existing_attendance",
    },
  ];
  expect(
    await commitPaperScanBatch({
      projectId: input.projectId,
      batchId: input.batchId,
      rowIds: [input.rowId],
      allowOverCapacity: false,
      idempotencyKey: "f6666666-6666-4666-8666-666666666666",
    }),
  ).toEqual({
    success: true,
    created: 0,
    updated: 0,
    rosterOnly: 0,
    reconciled: 1,
    overCapacity: 0,
    failed: [],
    certificatesIssued: 0,
    certificateErrors: [],
    notificationsQueued: 0,
  });
  expect(calls).toHaveLength(1);
  expect(calls[0].name).toBe("commit_paper_signup_batch");
  expect(issuanceCalls).toEqual([]);
});

test("a reconciled-only batch cannot issue an award through certificate retry", async () => {
  scanRows = [{ committed_signup_id: "existing-signup", outcome: "skipped" }];
  expect(
    await retryPaperScanCertificates({
      projectId: input.projectId,
      batchId: input.batchId,
    }),
  ).toEqual({ success: true, certificatesIssued: 0, certificateErrors: [] });
  expect(issuanceCalls).toEqual([]);
});

test("certificate retries include primary attendance and omit reconciled references", async () => {
  scanRows = [
    { committed_signup_id: "primary-signup", outcome: "signup_updated" },
    { committed_signup_id: "reconciled-signup", outcome: "skipped" },
  ];
  expect(
    await retryPaperScanCertificates({
      projectId: input.projectId,
      batchId: input.batchId,
    }),
  ).toEqual({ success: true, certificatesIssued: 1, certificateErrors: [] });
  expect(issuanceCalls).toEqual([
    {
      projectId: input.projectId,
      scheduleId: "oneTime",
      signupIds: ["primary-signup"],
      actorId: "fictional-organizer",
    },
  ]);
});

test("a tracked replay that issues nothing new is a completed retry, not a failure", async () => {
  scanRows = [
    { committed_signup_id: "primary-signup", outcome: "signup_updated" },
  ];
  issuanceResult = {
    issued: 0,
    emailsSent: 1,
    errors: [],
    deliveryDurable: true,
  };
  expect(
    await retryPaperScanCertificates({
      projectId: input.projectId,
      batchId: input.batchId,
    }),
  ).toEqual({ success: true, certificatesIssued: 0, certificateErrors: [] });
});

test("a replay with no delivery ledger keeps the operator on the explicit resend path", async () => {
  scanRows = [
    { committed_signup_id: "primary-signup", outcome: "signup_updated" },
  ];
  issuanceResult = {
    issued: 0,
    emailsSent: 0,
    errors: [],
    deliveryDurable: false,
  };
  expect(
    await retryPaperScanCertificates({
      projectId: input.projectId,
      batchId: input.batchId,
    }),
  ).toEqual({
    success: true,
    certificatesIssued: 0,
    certificateErrors: ["certificate_delivery_retry_required"],
  });
});

test("an untracked historical award stays an explicit review error beside new awards", async () => {
  scanRows = [
    { committed_signup_id: "primary-signup", outcome: "signup_updated" },
    { committed_signup_id: "legacy-signup", outcome: "signup_created" },
  ];
  issuanceResult = {
    issued: 1,
    emailsSent: 1,
    errors: ["certificate_delivery_review_required"],
    deliveryDurable: false,
  };
  expect(
    await retryPaperScanCertificates({
      projectId: input.projectId,
      batchId: input.batchId,
    }),
  ).toEqual({
    success: true,
    certificatesIssued: 1,
    certificateErrors: ["certificate_delivery_review_required"],
  });
});

test("a mixed batch reports the unresolved historical award without losing the valid result", async () => {
  const validRow = "f7777777-7777-4777-8777-777777777777";
  const validSignup = "f8888888-8888-4888-8888-888888888888";
  rpcData = [
    {
      row_id: input.rowId,
      outcome: "failed",
      signup_id: null,
      anonymous_id: null,
      user_id: null,
      over_capacity: false,
      detail: "unlinked_platform_award_requires_reconciliation",
    },
    {
      row_id: validRow,
      outcome: "signup_updated",
      signup_id: validSignup,
      anonymous_id: null,
      user_id: "fictional-volunteer",
      over_capacity: false,
      detail: null,
    },
  ];
  expect(
    await commitPaperScanBatch({
      projectId: input.projectId,
      batchId: input.batchId,
      rowIds: [input.rowId, validRow],
      allowOverCapacity: false,
      idempotencyKey: "f6666666-6666-4666-8666-666666666666",
    }),
  ).toEqual({
    success: true,
    created: 0,
    updated: 1,
    rosterOnly: 0,
    reconciled: 0,
    overCapacity: 0,
    failed: [
      {
        rowId: input.rowId,
        detail: "unlinked_platform_award_requires_reconciliation",
      },
    ],
    certificatesIssued: 1,
    certificateErrors: [],
    notificationsQueued: 0,
  });
  expect(certificateReads).toEqual([[validSignup]]);
  expect(issuanceCalls).toEqual([]);
});
