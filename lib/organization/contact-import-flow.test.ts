import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { createClient } from "@supabase/supabase-js";
import type { ContactImportReview } from "@/types/contact-import";

const group = "group";
const actor = "admin";
const existing = "existing@local.test";
const submitted = "invited@local.test";
const newEmail = "new@local.test";
const fixture =
  "email,Full name,Phone\nnew@local.test,New Example,12345\nNEW@local.test,Duplicate,\ninvalid,Invalid,\nexisting@local.test,Existing,\ninvited@local.test,Invited,";

type Row = Record<string, unknown>;
const jobs = "organization_contact_import_jobs";
const rows = "organization_contact_import_rows";
const members = "organization_members";
const invitations = "organization_invitations";
const previousMode = process.env.CONTACT_IMPORT_USE_JOBS;
const previousEnrollment = process.env.ORGANIZATION_ENROLLMENT_MODE;
let source: Record<string, Row[]>;
let writeCount = 0;
let sequence = 0;
let failedCount: number | null = null;
let failedPage = false;
let loseRowReceipt = false;
let loseInsertReceipt = false;
const deliveries: string[] = [];
let accept = true;

function handle(url: URL, options: RequestInit) {
  const name = url.pathname.split("/").at(-1)!;
  const table = source[name];
  if (!table) throw Error("Unexpected table " + name);
  const method = options.method ?? "GET";
  const headers = new Headers(options.headers);
  const params = url.searchParams;
  const object = headers.get("Accept")?.includes("pgrst.object");
  const filtered = table.filter((entry) => {
    for (const [column, expression] of params) {
      if (
        expression.startsWith("eq.") &&
        String(entry[column]) !== expression.slice(3)
      )
        return false;
      if (
        expression.startsWith("gt.") &&
        String(entry[column]) <= expression.slice(3)
      )
        return false;
      if (
        expression.startsWith("in.(") &&
        !expression.slice(4, -1).split(",").includes(String(entry[column]))
      )
        return false;
    }
    return true;
  });
  let selected = filtered.slice(
    0,
    Number(params.get("limit") ?? filtered.length),
  );
  let count = filtered.length;
  if (
    method === "HEAD" &&
    failedCount &&
    params.get("status") === "eq.pending"
  ) {
    return new Response(null, { status: failedCount });
  }
  if (failedPage && name === members && params.has("id")) {
    return Response.json(
      { message: "private test query failed" },
      { status: 400 },
    );
  }
  if (method === "POST" || method === "PATCH") {
    writeCount++;
    const body = JSON.parse(String(options.body));
    if (method === "POST") {
      const values = Array.isArray(body) ? body : [body];
      selected = values.map((value) => ({
        id: "record-" + ++sequence,
        status: "pending",
        token: "not-for-browser",
        email_delivery_status: "pending",
        updated_at: new Date(1000 * sequence).toISOString(),
        ...value,
      }));
      table.push(...selected);
      count = selected.length;
      if (name === jobs && loseInsertReceipt)
        return Response.json(
          { message: "private error", code: "unconfirmed" },
          { status: 500 },
        );
    } else {
      if (name === rows && loseRowReceipt) {
        loseRowReceipt = false;
        return Response.json({ message: "private error" }, { status: 400 });
      }
      for (const row of selected)
        Object.assign(row, body, {
          updated_at: new Date(1000 * ++sequence).toISOString(),
        });
    }
  }
  const output = object ? (selected[0] ?? null) : selected;
  return new Response(method === "HEAD" ? null : JSON.stringify(output), {
    status: 200,
    headers: {
      "content-type": "application/json",
      "content-range": `0-${Math.max(0, count - 1)}/${count}`,
    },
  });
}

// Use the actual PostgREST query builder against synthetic rows. No HTTP
// request or provider call is allowed to leave this test.
const supabase = createClient("https://fixture.invalid", "synthetic-only", {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
  global: {
    fetch: (async (input, options) =>
      handle(new URL(String(input)), options ?? {})) as typeof fetch,
  },
});
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => supabase,
}));
let needsChallenge = false;
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async (options?: { sensitive?: boolean; checkMfa?: boolean }) =>
    needsChallenge && options?.sensitive && options.checkMfa
      ? { user: null, requiresMfa: true }
      : { user: { id: actor } },
}));
mock.module("@/lib/organization/invitation-delivery", () => ({
  deliverInvitation: async ({
    invitationId,
    email,
  }: {
    invitationId: string;
    email: { to: string };
  }) => {
    deliveries.push(email.to);
    const invitation = source[invitations].find(
      (item) => item.id === invitationId,
    )!;
    invitation.email_delivery_status = accept ? "sent" : "pending";
    return accept
      ? { success: true }
      : { success: false, error: "Invitation delivery is unconfirmed." };
  },
}));
const { GET: readJob } =
  await import("@/app/api/organization/import-jobs/[jobId]/route");
const { POST: processJob } =
  await import("@/app/api/organization/import-jobs/[jobId]/process/route");
const { POST: preview } =
  await import("@/app/api/organization/import-jobs/preview/route");
const { POST: submit, GET: list } =
  await import("@/app/api/organization/import-jobs/route");
const {
  processContactImportJobBatch: processBatch,
  getContactImportJobStatus: readStatus,
} = await import("./contact-import-jobs");
const {
  bulkInviteMembers,
  cancelInvitations,
  deleteInvitations,
  getOrganizationInvitations,
} = await import("@/app/organization/[id]/admin/server/invitations");

beforeEach(() => {
  needsChallenge = false;
  source = {
    [members]: [
      {
        id: "000",
        user_id: actor,
        role: "admin",
        status: "active",
        organization_id: group,
        profiles: { email: existing },
      },
    ],
    [invitations]: [
      {
        id: "000",
        email: submitted,
        status: "pending",
        organization_id: group,
      },
    ],
    organizations: [
      { id: group, name: "Fictional club", username: "fictional" },
    ],
    profiles: [{ id: actor, full_name: "Fictional Admin" }],
    [rows]: [],
    [jobs]: [],
  };
  sequence = writeCount = deliveries.length = 0;
  accept = true;
  failedCount = null;
  failedPage = loseRowReceipt = loseInsertReceipt = false;
  process.env.ORGANIZATION_ENROLLMENT_MODE = "open";
  delete process.env.CONTACT_IMPORT_USE_JOBS;
});

afterEach(() => {
  if (previousMode === undefined) delete process.env.CONTACT_IMPORT_USE_JOBS;
  else process.env.CONTACT_IMPORT_USE_JOBS = previousMode;
  if (previousEnrollment === undefined)
    delete process.env.ORGANIZATION_ENROLLMENT_MODE;
  else process.env.ORGANIZATION_ENROLLMENT_MODE = previousEnrollment;
});

function upload({
  key,
  content = fixture,
  role = "member",
  duration = "1_month",
}: { key?: string; content?: string; role?: string; duration?: string } = {}) {
  const form = new FormData();
  form.set("organizationId", group);
  form.set("role", role);
  form.set("invitationDuration", duration);
  form.set("file", new File([content], "invites.csv", { type: "text/csv" }));
  if (key !== undefined) form.set("reviewKey", key);
  return new Request("https://fixture.invalid/import-jobs", {
    method: "POST",
    body: form,
  });
}

async function review(content = fixture): Promise<ContactImportReview> {
  const result = await preview(upload({ content }));
  const body = await result.json();
  expect(body).toMatchObject({ success: true });
  return body.review;
}

test("an unfinished MFA challenge blocks import previews, submission, job history and processing", async () => {
  needsChallenge = true;
  const request = new Request(
    "https://fixture.invalid/import-jobs?organizationId=group",
  );
  const details = {
    params: Promise.resolve({ jobId: "10000000-0000-4000-8000-000000000099" }),
  };
  const file = upload();
  const responses = [
    await preview(file),
    await submit(upload({ key: "fictional" })),
    await list(request),
    await readJob(request, details),
    await processJob(new Request(request, { method: "POST" }), details),
  ];
  expect(responses.map((response) => response.status)).toEqual([
    401, 401, 401, 401, 401,
  ]);
  expect(file.bodyUsed).toBe(false);
  expect(writeCount).toBe(0);
  expect(deliveries).toEqual([]);
});

test("review is read-only, separates duplicate and invalid rows, and excludes unrelated contact fields", async () => {
  const data = await review();
  expect(data).toMatchObject({
    eligible: 1,
    existingMembers: 1,
    pendingInvitations: 1,
    summary: { validRows: 3, totalRows: 5, duplicateRows: 1, invalidRows: 2 },
    includesExtraFields: true,
  });
  expect(data.sample).toEqual([
    { email: newEmail, fullName: "New Example", rowNumber: 2 },
  ]);
  expect(data.skipped.map((r) => r.rowNumber)).toEqual([3, 4, 5, 6]);
  expect(JSON.stringify(data)).not.toContain("12345");
  expect(JSON.stringify(data)).not.toContain(existing);
  expect(writeCount).toBe(0);
  expect(deliveries).toEqual([]);
});

test("confirmation detects a stale file, audience, role or expiry before any writes", async () => {
  const key = (await review()).reviewKey;
  for (const change of [
    { role: "staff" },
    { duration: "1_week" },
    { content: fixture.replace("12345", "12346") },
  ]) {
    expect((await submit(upload({ key, ...change }))).status).toBe(409);
  }
  source[invitations] = [];
  expect((await submit(upload({ key }))).status).toBe(409);
  expect(writeCount).toBe(0);
  expect(deliveries).toEqual([]);
});

test("active administration and the enrollment hold apply to review, import, listing and pasted addresses", async () => {
  const key = (await review()).reviewKey;
  source[members][0].status = "inactive";
  expect((await preview(upload())).status).toBe(403);
  expect((await submit(upload({ key }))).status).toBe(403);
  expect(
    (
      await list(
        new Request("https://fixture.invalid/import-jobs?organizationId=group"),
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await bulkInviteMembers({
        organizationId: group,
        emails: [newEmail],
        role: "member",
      })
    ).successful,
  ).toBe(0);
  source[members][0].status = "active";
  process.env.ORGANIZATION_ENROLLMENT_MODE = "paused";
  expect((await preview(upload())).status).toBe(503);
  expect(writeCount).toBe(0);
});

test("eligibility includes both sources beyond row 1,000 and refuses a failed page", async () => {
  for (let i = 1; i <= 1001; i++) {
    const id = String(i).padStart(4, "0");
    const email = `account${i}@local.test`;
    source[members].push({ id, organization_id: group, profiles: { email } });
    source[invitations].push({
      id,
      organization_id: group,
      status: "pending",
      email: "invite" + email,
    });
  }
  const file =
    "email\naccount1001@local.test\ninviteaccount1001@local.test\nnew@local.test";
  expect(await review(file)).toMatchObject({
    eligible: 1,
    existingMembers: 1,
    pendingInvitations: 1,
  });
  failedPage = true;
  expect((await submit(upload({ content: file }))).status).toBe(409);
  expect(writeCount).toBe(0);
});

test("direct imports and pasted lists send once per eligible address and refuse a stale retry", async () => {
  const key = (await review()).reviewKey;
  const result = await (await submit(upload({ key }))).json();
  expect(result).toMatchObject({
    success: true,
    mode: "direct",
    directResult: { total: 1, successful: 1 },
  });
  expect(JSON.stringify(result)).not.toContain("not-for-browser");
  expect((await submit(upload({ key }))).status).toBe(409);
  const pasted = await bulkInviteMembers({
    organizationId: group,
    emails: [
      existing,
      submitted,
      newEmail,
      "one@local.test",
      "ONE@local.test",
      "bad.email",
    ],
    role: "member",
  });
  expect(pasted).toMatchObject({ successful: 1, failed: 5 });
  expect(deliveries).toEqual([newEmail, "one@local.test"]);
});

async function queue(content = fixture) {
  process.env.CONTACT_IMPORT_USE_JOBS = "true";
  const key = (await review(content)).reviewKey;
  const result = await (await submit(upload({ key, content }))).json();
  expect(result.success).toBe(true);
  return { supabase, jobId: result.job.id, userId: actor, batchSize: 1 };
}

test("two workers cannot send or count the same queued contact twice", async () => {
  const request = await queue("email\na@local.test\nb@local.test");
  const claims = await Promise.all([
    processBatch(request),
    processBatch(request),
  ]);
  expect(claims.filter((c) => c.success)).toHaveLength(1);
  expect(deliveries).toEqual(["a@local.test"]);
  expect((await processBatch(request)).job).toMatchObject({
    status: "completed",
    processed_rows: 2,
    successful_invites: 2,
  });
  expect((await processBatch(request)).batch?.processed).toBe(0);
  expect(deliveries).toEqual(["a@local.test", "b@local.test"]);
});

test("a fresh claim cannot be reclaimed while the first worker is delivering", async () => {
  const request = await queue();
  source[jobs][0].status = "processing";
  source[jobs][0].updated_at = new Date().toISOString();
  expect((await processBatch(request)).success).toBe(false);
  expect(deliveries).toEqual([]);
});

test("a missing row or revoked admin blocks saved work before dispatch", async () => {
  const request = await queue();
  source[members][0].status = "inactive";
  expect((await readStatus(request)).success).toBe(false);
  expect((await processBatch(request)).success).toBe(false);
  source[members][0].status = "active";
  source[rows][0].organization_id = "other";
  expect((await processBatch(request)).success).toBe(false);
  expect(deliveries).toEqual([]);
});

for (const responseStatus of [200, 403])
  test(`an absent pending count (HTTP ${responseStatus}) cannot complete a queued import`, async () => {
    const request = await queue();
    failedCount = responseStatus;
    expect((await processBatch(request)).success).toBe(false);
    expect(source[jobs][0].status).toBe("processing");
    failedCount = null;
    expect((await processBatch(request)).job).toMatchObject({
      status: "completed",
      processed_rows: 1,
      successful_invites: 1,
    });
    expect(deliveries).toEqual([newEmail]);
  });

for (const accepted of [true, false]) {
  test(`interrupted row receipts recover without redispatch when provider acceptance is ${accepted}`, async () => {
    const request = await queue();
    accept = accepted;
    loseRowReceipt = true;
    expect((await processBatch(request)).success).toBe(false);
    expect((await processBatch(request)).job).toMatchObject({
      status: "completed",
      successful_invites: accepted ? 1 : 0,
      failed_invites: accepted ? 0 : 1,
    });
    expect(deliveries).toEqual([newEmail]);
  });
}

test("an uncertain job insert never falls back to a direct send", async () => {
  process.env.CONTACT_IMPORT_USE_JOBS = "true";
  loseInsertReceipt = true;
  const result = await (await submit(upload())).json();
  expect(result.success).toBe(false);
  expect(result.error).not.toContain("private error");
  expect(deliveries).toEqual([]);
});

test("bulk cancellation verifies returned IDs and never overwrites acceptance or another group", async () => {
  const ids = [1, 2, 3].map((n) => "0de12000-0000-4000-8000-00000000000" + n);
  const fixtures = ids.map((id, index) => ({
    id,
    status: index === 1 ? "accepted" : "pending",
    organization_id: index === 2 ? "another" : group,
  }));
  source[invitations] = fixtures;
  const request = { organizationId: group, invitationIds: ids };
  expect(await cancelInvitations(request)).toMatchObject({
    success: false,
    cancelled: 1,
  });
  expect(fixtures.map((row) => row.status)).toEqual([
    "cancelled",
    "accepted",
    "pending",
  ]);
  expect((await cancelInvitations(request)).cancelled).toBe(0);
  const before = writeCount;
  expect((await deleteInvitations(request)).success).toBe(false);
  expect(writeCount).toBe(before);
});

test("inactive administrators cannot read or cancel the history", async () => {
  source[members][0].status = "inactive";
  expect((await getOrganizationInvitations(group)).error).toContain(
    "administrator",
  );
  const denied = await cancelInvitations({
    organizationId: group,
    invitationIds: ["0de12000-0000-4000-8000-000000000001"],
  });
  expect(denied).toMatchObject({ success: false, cancelled: 0 });
  expect(writeCount).toBe(0);
});

test("malformed status and wildcard-only email searches cannot turn into unfiltered queries", async () => {
  expect(
    (await getOrganizationInvitations(group, "unknown" as "all")).error,
  ).toContain("filters");
  expect(
    (await getOrganizationInvitations(group, "all", 1, 10, "*")).error,
  ).toContain("wildcard");
});
