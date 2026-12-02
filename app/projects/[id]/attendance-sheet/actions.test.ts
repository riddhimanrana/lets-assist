import { beforeEach, expect, mock, test } from "bun:test";

// The action reads signup answers through a server-only module.
mock.module("server-only", () => ({}));

const projectId = "a1100000-0000-4000-8000-000000000001";
const requestId = "a1200000-0000-4000-8000-000000000001";
const sheetIds = [
  "a1300000-0000-4000-8000-000000000001",
  "a1300000-0000-4000-8000-000000000002",
];
const sessions = ["morning", "afternoon"].map((id) => ({ id, label: id }));
const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
const reads: Array<{ table: string; filters: Record<string, string> }> = [];
let failedTable = "";
let failedSheet = "";
let accessCalls = 0;
let revokeAfterReads = false;
let denied = false;
let rpcFailure = false;
let largeRoster = false;
let answerFailure = false;
/** Signup answers by signup id, as stored in project_signups.response_data. */
let answers: Record<string, unknown> = {};
/** Rows of a prepared sheet; the default is one signup per page of results. */
let preparedRows: Array<{
  row_kind: "signup" | "walk_in" | "continuation";
  printed_name: string;
  signup_id: string | null;
}> | null = null;
const answerReads: string[][] = [];
const signupFormSchema = {
  version: 1,
  sections: [
    {
      fields: [
        {
          key: "unit",
          label: "Student or adult?",
          type: "select",
          options: [
            { value: "students", label: "Students" },
            { value: "adults", label: "Adults" },
          ],
        },
        { key: "nickname", label: "Nickname", type: "text" },
      ],
    },
  ],
};
const admin = {
  rpc: async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    return rpcFailure
      ? { data: null, error: { message: "transaction rolled back" } }
      : {
          data: (args.p_schedule_ids as string[]).map((scheduleId) => ({
            sheet_id:
              sheetIds[
                sessions.findIndex((session) => session.id === scheduleId)
              ],
            schedule_id: scheduleId,
          })),
          error: null,
        };
  },
  from: (table: string) => {
    const filters: Record<string, string> = {};
    const query = {
      select: () => query,
      eq: (key: string, value: string) => {
        filters[key] = value;
        return query;
      },
      order: () => query,
      in: async (column: string, ids: string[]) => {
        expect(table).toBe("project_signups");
        expect(column).toBe("id");
        reads.push({ table, filters: { ...filters } });
        answerReads.push(ids);
        return answerFailure
          ? { data: null, error: { code: "fictional_answer_failure" } }
          : {
              data: ids.map((id) => ({ id, response_data: answers[id] })),
              error: null,
            };
      },
      single: async () => {
        reads.push({ table, filters: { ...filters } });
        if (failedTable === table && failedSheet === filters.id)
          return { data: null, error: { message: "read unavailable" } };
        return {
          data: {
            id: filters.id,
            project_title: "Fictional project",
            project_timezone: "UTC",
            starts_at: "2020-09-18T09:00:00Z",
            ends_at: "2020-09-18T12:00:00Z",
          },
          error: null,
        };
      },
      range: async (start: number) => {
        reads.push({ table, filters: { ...filters } });
        if (failedTable === table && failedSheet === filters.sheet_id)
          return { data: null, error: { message: "read unavailable" } };
        const count = largeRoster && start === 0 ? 500 : 1;
        const rows =
          preparedRows?.slice(start, start + 500) ??
          Array.from({ length: count }, (_, offset) => ({
            row_kind: "signup",
            printed_name: "Fictional volunteer",
            signup_id: `signup-${start + offset + 1}`,
          }));
        return {
          data: rows.map((row, offset) => ({
            row_reference: (start + offset).toString(16).padStart(12, "0"),
            row_number: start + offset + 1,
            ...row,
          })),
          error: null,
        };
      },
    };
    return query;
  },
};
mock.module("@/lib/attendance/print-manifest", () => ({
  attendancePrintSessions: () => sessions,
  requireAttendancePrintAccess: async () => {
    accessCalls++;
    return denied || (revokeAfterReads && accessCalls > 1)
      ? null
      : {
          admin,
          userId: "fictional-manager",
          project: { id: projectId, signup_form_schema: signupFormSchema },
        };
  },
}));
const { createAttendancePrintSheets } = await import("./actions");
const input = {
  projectId,
  requestId,
  scheduleIds: sessions.map((session) => session.id),
  blankRows: 10,
  continuationRows: 4,
};
beforeEach(() => {
  calls.length = reads.length = answerReads.length = accessCalls = 0;
  failedTable = failedSheet = "";
  denied = revokeAfterReads = rpcFailure = largeRoster = false;
  answerFailure = false;
  answers = {};
  preparedRows = null;
});

test("selected sessions are prepared with one scoped atomic request", async () => {
  const result = await createAttendancePrintSheets(input);
  expect(calls).toEqual([
    {
      name: "create_attendance_print_sheets",
      args: {
        p_project_id: projectId,
        p_schedule_ids: ["morning", "afternoon"],
        p_actor_id: "fictional-manager",
        p_blank_rows: 10,
        p_continuation_rows: 4,
        p_request_id: requestId,
      },
    },
  ]);
  expect(
    "sheets" in result && result.sheets.map((sheet) => sheet.sheetReference),
  ).toEqual(sheetIds);
  expect(reads.every((read) => read.filters.project_id === projectId)).toBe(
    true,
  );
  expect(accessCalls).toBe(2);
});
for (const table of [
  "project_attendance_print_sheets",
  "project_attendance_print_rows",
]) {
  test(`a later ${table} read failure retries the same durable request`, async () => {
    failedTable = table;
    failedSheet = sheetIds[1];
    expect(await createAttendancePrintSheets(input)).toHaveProperty("error");
    failedTable = failedSheet = "";
    const retry = await createAttendancePrintSheets(input);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual(calls[0]);
    expect(
      "sheets" in retry && retry.sheets.map((sheet) => sheet.sheetReference),
    ).toEqual(sheetIds);
  });
}
test("atomic preparation failure returns no partial sheets and reads no manifests", async () => {
  rpcFailure = true;
  const result = await createAttendancePrintSheets(input);
  expect(result).toHaveProperty("error");
  expect(result).not.toHaveProperty("sheets");
  expect(reads).toEqual([]);
});
test("revoked access suppresses loaded roster names", async () => {
  revokeAfterReads = true;
  expect(await createAttendancePrintSheets(input)).toEqual({
    error: "You no longer have permission to print this roster.",
  });
});
test("denied managers and unavailable sessions cannot create manifests", async () => {
  denied = true;
  expect(await createAttendancePrintSheets(input)).toHaveProperty("error");
  denied = false;
  expect(
    await createAttendancePrintSheets({ ...input, scheduleIds: ["unknown"] }),
  ).toHaveProperty("error");
  expect(calls).toEqual([]);
});
test("complete bounded pagination retains rows after the first page", async () => {
  largeRoster = true;
  const result = await createAttendancePrintSheets(input);
  expect(
    "sheets" in result && result.sheets.map((sheet) => sheet.rows.length),
  ).toEqual([501, 501]);
});
test("legacy callers can omit the new request key", async () => {
  const { requestId: omitted, ...legacyInput } = input;
  expect(omitted).toBe(requestId);
  expect(await createAttendancePrintSheets(legacyInput)).toHaveProperty(
    "sheets",
  );
  expect(calls[0].args.p_request_id).toMatch(/^[0-9a-f-]{36}$/);
});

test("ungrouped sheets carry no group and read no signup answers", async () => {
  const result = await createAttendancePrintSheets(input);
  expect("sheets" in result && result.sheets[0].rows).toEqual([
    {
      rowReference: "000000000000",
      rowNumber: 1,
      rowKind: "signup",
      name: "Fictional volunteer",
    },
  ]);
  expect(answerReads).toEqual([]);
  expect(reads.some((read) => read.table === "project_signups")).toBe(false);
});
test("grouped sheets carry each signup's printed group label", async () => {
  preparedRows = [
    {
      row_kind: "signup",
      printed_name: "First volunteer",
      signup_id: "by-value",
    },
    {
      row_kind: "signup",
      printed_name: "Second volunteer",
      signup_id: "by-label",
    },
    { row_kind: "signup", printed_name: "Third volunteer", signup_id: "stale" },
    {
      row_kind: "signup",
      printed_name: "Fourth volunteer",
      signup_id: "blank",
    },
    { row_kind: "walk_in", printed_name: "", signup_id: null },
  ];
  answers = {
    "by-value": { unit: "students", nickname: "Fictional nickname" },
    "by-label": { unit: "Adults" },
    stale: { unit: "Venturers" },
    blank: null,
  };
  const result = await createAttendancePrintSheets({
    ...input,
    scheduleIds: ["morning"],
    groupFieldKey: "unit",
  });
  expect("sheets" in result && result.sheets[0].rows).toEqual([
    {
      rowReference: "000000000000",
      rowNumber: 1,
      rowKind: "signup",
      name: "First volunteer",
      group: "students",
    },
    {
      rowReference: "000000000001",
      rowNumber: 2,
      rowKind: "signup",
      name: "Second volunteer",
      group: "adults",
    },
    // An answer that is no longer an option never becomes a heading.
    {
      rowReference: "000000000002",
      rowNumber: 3,
      rowKind: "signup",
      name: "Third volunteer",
      group: "",
    },
    {
      rowReference: "000000000003",
      rowNumber: 4,
      rowKind: "signup",
      name: "Fourth volunteer",
      group: "",
    },
    {
      rowReference: "000000000004",
      rowNumber: 5,
      rowKind: "walk_in",
      name: "",
    },
  ]);
  expect(answerReads).toEqual([["by-value", "by-label", "stale", "blank"]]);
  // Grouping changes what is read back, never what the database snapshots.
  expect(calls[0].args).not.toHaveProperty("p_group_field_key");
  expect(Object.keys(calls[0].args).sort()).toEqual([
    "p_actor_id",
    "p_blank_rows",
    "p_continuation_rows",
    "p_project_id",
    "p_request_id",
    "p_schedule_ids",
  ]);
  expect(reads.every((read) => read.filters.project_id === projectId)).toBe(
    true,
  );
  // Signup ids and free-text answers stay on the server.
  expect(JSON.stringify(result)).not.toContain("by-value");
  expect(JSON.stringify(result)).not.toContain("Fictional nickname");
});
test("signup answers for a large roster are read in bounded batches", async () => {
  largeRoster = true;
  const result = await createAttendancePrintSheets({
    ...input,
    scheduleIds: ["morning"],
    groupFieldKey: "unit",
  });
  expect("sheets" in result && result.sheets[0].rows).toHaveLength(501);
  expect(answerReads.map((ids) => ids.length)).toEqual([200, 200, 101]);
  expect(new Set(answerReads.flat()).size).toBe(501);
});
test("a grouping question that cannot split a roster is refused before preparing", async () => {
  for (const groupFieldKey of ["removed-question", "nickname"]) {
    expect(
      await createAttendancePrintSheets({ ...input, groupFieldKey }),
    ).toEqual({
      error:
        "That grouping question is no longer on the signup form. Reload and try again.",
    });
  }
  expect(calls).toEqual([]);
  expect(reads).toEqual([]);
});
test("a failed answer read returns an error instead of ungrouped sheets", async () => {
  answerFailure = true;
  const result = await createAttendancePrintSheets({
    ...input,
    groupFieldKey: "unit",
  });
  expect(result).toEqual({
    error: "Could not load the signup answers. Please try again.",
  });
  expect(result).not.toHaveProperty("sheets");
  // The prepared request is durable, so a retry reuses it.
  answerFailure = false;
  const retry = await createAttendancePrintSheets({
    ...input,
    groupFieldKey: "unit",
  });
  expect(retry).toHaveProperty("sheets");
  expect(calls[1]).toEqual(calls[0]);
});
test("malformed grouping input is rejected without checking access", async () => {
  for (const extra of [
    { groupFieldKey: "" },
    { groupFieldKey: "k".repeat(201) },
    { sort: "last_name" },
  ]) {
    expect(
      await createAttendancePrintSheets({
        ...input,
        ...extra,
      } as typeof input),
    ).toEqual({ error: "Choose sessions and valid blank row counts." });
  }
  expect(accessCalls).toBe(0);
  expect(calls).toEqual([]);
});
