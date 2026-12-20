import { beforeEach, expect, mock, test } from "bun:test";
import { createClient } from "@supabase/supabase-js";
import { render } from "react-email";
import type { SendEmailParams } from "@/services/email";

const organizationId = "10000000-0000-4000-8000-000000000001";
const actorId = "10000000-0000-4000-8000-000000000002";
const id = "10000000-0000-4000-8000-000000000003";
const token = "10000000-0000-4000-8000-000000000004";
const name = "Example <Club>";
const email = "student+tag@example.test";
const requests: {
  method: string;
  table: string;
  query: URLSearchParams;
  body: Record<string, unknown>;
}[] = [];
const messages: SendEmailParams[] = [];
let inactive = false;
let failLookup = false;
let failInsert = false;
let failSend = false;
let failRead = false;
let uncertain = false;
let newerInvitation = false;
let failedReceipt = false;
let recipientMembership: { role: string; status: string } | null = null;
let invitationRole = "staff";
let invitationStatus = "expired";
const jobId = "10000000-0000-4000-8000-000000000005";
const rowId = "10000000-0000-4000-8000-000000000006";

const client = createClient(
  "https://fictional.example.test",
  "fictional-public-key",
  {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (async (input, init) => {
        const req = new Request(input, init);
        const { pathname, searchParams: query } = new URL(req.url);
        const table = pathname.split("/").pop()!;
        const method = req.method;
        const body = req.body ? await req.json() : {};
        requests.push({ method, table, query, body });
        const json = (data: unknown) => Response.json(data);
        const error = (code: string) =>
          Response.json(
            { code, message: "DO_NOT_EXPOSE_INTERNAL_ERROR" },
            { status: 400 },
          );
        if (table === "organization_members") {
          if (query.get("user_id")) {
            const row = {
              role: "admin",
              status: inactive ? "inactive" : "active",
            };
            return query.get("status") === "eq.active"
              ? json(inactive ? [] : [row])
              : json(row);
          }
          if (failLookup) return error("DB_ERROR");
          return json([
            ...(recipientMembership
              ? [{ ...recipientMembership, profiles: { email } }]
              : []),
            { status: "active", profiles: { email: "MEMBER@example.test" } },
            {
              status: "inactive",
              profiles: { email: "inactive@example.test" },
            },
          ]);
        }
        if (table === "profiles") return json({ full_name: "Fixture Admin" });
        if (table === "organizations")
          return json({ id: organizationId, name, username: "fictional-club" });
        if (table === "organization_contact_import_jobs")
          return json({
            id: jobId,
            organization_id: organizationId,
            created_by: actorId,
            role: "member",
            status: "pending",
            valid_rows: 1,
            processed_rows: 0,
            successful_invites: 0,
            failed_invites: 0,
            ...body,
          });
        if (table === "organization_contact_import_rows") {
          if (method === "HEAD")
            return new Response(null, { headers: { "Content-Range": "*/0" } });
          if (method === "PATCH")
            return failedReceipt ? error("DB_ERROR") : json([{ id: rowId }]);
          return json([
            {
              id: rowId,
              email,
              row_number: 2,
              full_name: "Student",
              profile_data: { full_name: "Student" },
            },
          ]);
        }
        if (table !== "organization_invitations")
          return error("UNEXPECTED_RELATION");
        if (method === "POST")
          return failInsert ? error("23505") : json({ id, token });
        if (method === "PATCH") return json([{ id }]);
        if (query.get("id")?.startsWith("eq."))
          return json({
            id,
            email,
            token,
            organization_id: organizationId,
            role: invitationRole,
            status: invitationStatus,
            organization: { name, username: "fictional-club" },
            last_email_attempt_at: "2025-01-01T00:00:00Z",
            email_delivery_status: uncertain ? "pending" : "sent",
            invitation_duration: "1_week",
          });
        if (
          query.get("status") === "eq.pending" &&
          query.get("email")?.startsWith("in.")
        ) {
          return json([
            ...(newerInvitation
              ? [{ email, expires_at: "2099-01-01T00:00:00Z" }]
              : []),
            {
              email: "pending@example.test",
              expires_at: "2099-01-01T00:00:00Z",
            },
            {
              email: "expired@example.test",
              expires_at: "2020-01-01T00:00:00Z",
            },
          ]);
        }
        if (failRead) return error("DB_ERROR");
        return Response.json([{ id, email, role: "member" }], {
          headers: { "Content-Range": "0-0/1" },
        });
      }) as typeof fetch,
    },
  },
);

mock.module("@/lib/supabase/server", () => ({
  createClient: async () => client,
}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({ user: { id: actorId } }),
}));
mock.module("@/services/email", () => ({
  sendEmail: async (message: SendEmailParams) => {
    messages.push(message);
    if (failSend) throw new Error("Ambiguous provider timeout");
    return {
      outcome: "accepted",
      success: true,
      messageId: "fixture-message",
      transport: "resend",
    };
  },
}));

const {
  bulkInviteMembers,
  resendInvitation,
  getOrganizationInvitations,
  cancelInvitations,
  deleteInvitations,
} = await import("./invitations");
const { importContactsDirectFromFile, processContactImportJobBatch } =
  await import("@/lib/organization/contact-import-jobs");
beforeEach(() => {
  requests.length = messages.length = 0;
  inactive = failLookup = failInsert = failSend = failRead = uncertain = false;
  newerInvitation = failedReceipt = false;
  recipientMembership = null;
  invitationRole = "staff";
  invitationStatus = "expired";
});
const send = (emails: string[], role: "staff" | "member" = "member") =>
  bulkInviteMembers({ organizationId, emails, role });
const inserts = () => requests.filter((r) => r.method === "POST");
const updates = () => requests.filter((r) => r.method === "PATCH");

test("manual invitations normalize, skip existing members and pending links, and send one private email", async () => {
  const result = await send([
    "  " + email.toUpperCase() + " ",
    email,
    "member@example.test",
    "inactive@example.test",
    "pending@example.test",
    "expired@example.test",
    "bad@@example.test",
  ]);
  expect(result).toMatchObject({ total: 7, successful: 1, failed: 6 });
  expect(result.results[1].error).toContain("Duplicate");
  expect(result.results[2].error).toContain("Already a member");
  expect(result.results[3].error).toContain("inactive");
  expect(result.results[4].error).toContain("Already invited");
  expect(result.results[5].error).toContain("expired");
  expect(result.results[6].error).toContain("Invalid");
  expect(inserts()).toHaveLength(1);
  expect(inserts()[0].body).toMatchObject({
    organization_id: organizationId,
    email,
    role: "member",
    invitation_duration: "1_month",
    invited_by: actorId,
  });
  expect(updates().map((r) => r.body.email_delivery_status)).toEqual([
    "pending",
    "sent",
  ]);
  expect(messages).toHaveLength(1);
  expect(messages[0].to).toBe(email);
  expect(messages[0].idempotencyKey).toStartWith(
    `organization-invitation/${id}/`,
  );
  const html = await render(messages[0].react!);
  expect(html).toContain("Example &lt;Club&gt;");
  expect(html).toContain("Fixture Admin");
  expect(html).toContain("email address that received");
  expect(html).toContain("Review invitation");
  expect(html).toContain(`/organization/join/invite?token=${token}`);
  expect(html).toContain("UTC");
  expect(html).not.toContain("inactive@example.test");
  expect(JSON.stringify(result)).not.toContain(token);
  const roster = requests.find((r) => r.query.has("profiles.email"));
  expect(roster?.query.get("organization_id")).toBe(`eq.${organizationId}`);
  expect(roster?.query.get("profiles.email")).toContain(email);
});

test("invalid input and inactive admin access never write or contact a provider", async () => {
  expect((await send([email], "admin" as "member")).successful).toBe(0);
  expect(
    (
      await send([
        "a@example.test,other@example.test",
        "x@invalid",
        12 as unknown as string,
      ])
    ).successful,
  ).toBe(0);
  inactive = true;
  expect((await send([email])).successful).toBe(0);
  expect((await resendInvitation(id)).success).toBe(false);
  expect((await getOrganizationInvitations(organizationId)).error).toBeTruthy();
  expect(
    (await cancelInvitations({ organizationId, invitationIds: [id] })).success,
  ).toBe(false);
  const file = await importContactsDirectFromFile({
    supabase: client,
    organizationId,
    userId: actorId,
    role: "member",
    file: new File(["email\na@example.test"], "contacts.csv"),
  });
  expect(file.success).toBe(false);
  expect([...inserts(), ...updates(), ...messages]).toHaveLength(0);
});

test("read failures fail closed and concurrent duplicate inserts have safe guidance", async () => {
  failLookup = true;
  const first = await send([email]);
  expect(first.results[0].error).toContain("check existing");
  expect(inserts()).toHaveLength(0);
  failLookup = false;
  failInsert = true;
  const second = await send([email]);
  expect(second.results[0].error).toContain("Already invited");
  expect(JSON.stringify(second)).not.toContain("DO_NOT_EXPOSE");
  expect(messages).toHaveLength(0);
});

test("an ambiguous original send retains its id and blocks a new send even after expiry", async () => {
  failSend = true;
  const result = await send([email]);
  expect(result.results[0]).toMatchObject({ success: false, invitationId: id });
  expect(result.results[0].error).toContain("unconfirmed");
  expect(updates()).toHaveLength(1);
  uncertain = true;
  expect((await resendInvitation(id)).success).toBe(false);
  expect(messages).toHaveLength(1);
});

test("renewal uses the original recipient and token and only renews on a confirmed provider response", async () => {
  expect(await resendInvitation(id, "1_month")).toEqual({ success: true });
  const html = await render(messages[0].react!);
  expect(html).toContain("Staff member");
  expect(html).toContain(`/organization/join/invite?token=${token}`);
  expect(messages[0].to).toBe(email);
  const [claim, settlement] = updates();
  expect(claim.body).not.toHaveProperty("expires_at");
  expect(settlement.body).toMatchObject({
    status: "pending",
    invitation_duration: "1_month",
    email_delivery_status: "sent",
  });
  expect(settlement.query.get("status")).toBe("eq.expired");
});

test("joining by code preserves the existing staff reminder without changing membership", async () => {
  recipientMembership = { role: "member", status: "active" };
  invitationStatus = "pending";
  expect((await send([email], "staff")).successful).toBe(0);
  expect(messages).toHaveLength(0);
  expect(await resendInvitation(id)).toEqual({ success: true });
  expect(messages).toHaveLength(1);
  expect(messages[0].to).toBe(email);
  expect(await render(messages[0].react!)).toContain(`invite?token=${token}`);
  expect(inserts()).toHaveLength(0);
  expect(updates()).toHaveLength(2);
  for (const { table, query, body } of updates()) {
    expect(table).toBe("organization_invitations");
    expect(query.get("id")).toBe("eq." + id);
    expect(query.get("status")).toBe("eq.pending");
    expect(body).not.toHaveProperty("role");
  }
});

test("an existing member only qualifies for an outstanding staff promotion", async () => {
  invitationStatus = "pending";
  for (const [role, status] of [
    ["staff", "active"],
    ["admin", "active"],
    ["member", "inactive"],
    ["member", "pending"],
  ]) {
    recipientMembership = { role, status };
    expect((await resendInvitation(id)).success).toBe(false);
  }
  invitationRole = "member";
  recipientMembership = { role: "member", status: "active" };
  expect((await resendInvitation(id)).success).toBe(false);
  expect([...messages, ...updates(), ...inserts()]).toHaveLength(0);
});

test("an expired link cannot displace a newer pending invitation", async () => {
  recipientMembership = { role: "member", status: "active" };
  newerInvitation = true;
  const result = await resendInvitation(id);
  expect(result.success).toBe(false);
  expect(result.error).toContain("Already invited");
  expect(requests.some(({ query }) => query.get("id") === "neq." + id)).toBe(
    true,
  );
  expect(messages).toHaveLength(0);
  expect(updates()).toHaveLength(0);
});

test("queued imports retain job attribution and settle only the scoped pending row", async () => {
  const result = await processContactImportJobBatch({
    supabase: client,
    jobId,
    userId: actorId,
  });
  expect(result.success).toBe(true);
  expect(result.batch).toEqual({
    processed: 1,
    invited: 1,
    skipped: 0,
    failed: 0,
  });
  expect(result.job).toMatchObject({
    status: "completed",
    successful_invites: 1,
  });
  expect(inserts()[0].body.import_job_id).toBe(jobId);
  const receipt = updates().find(
    (r) => r.table === "organization_contact_import_rows",
  )!;
  expect(receipt.body).toMatchObject({ status: "invited", invitation_id: id });
  expect(Object.fromEntries(receipt.query)).toMatchObject({
    organization_id: "eq." + organizationId,
    job_id: "eq." + jobId,
    id: "eq." + rowId,
    status: "eq.pending",
  });
  expect(messages).toHaveLength(1);
});

test("a failed receipt after provider acceptance does not report a completed file", async () => {
  failedReceipt = true;
  const result = await processContactImportJobBatch({
    supabase: client,
    jobId,
    userId: actorId,
  });
  expect(result.success).toBe(false);
  expect(result.error).toContain("Check invitation history");
  expect(messages).toHaveLength(1);
  expect(updates().some((r) => r.body.status === "completed")).toBe(false);
});

test("direct files retain contact fields and report rejected rows even when no email qualifies", async () => {
  const run = (rows: string) =>
    importContactsDirectFromFile({
      supabase: client,
      organizationId,
      userId: actorId,
      role: "member",
      file: new File(["email,name,phone\n" + rows], "roster.csv", {
        type: "text/csv",
      }),
    });
  const zero = await run("bad,Example,000");
  expect(zero.parseSummary?.invalidRows).toBe(1);
  expect(zero.directResult.total).toBe(0);
  expect(messages).toHaveLength(0);
  const result = await run(
    email + ",Student,000\n" + email + ",Student,000\nbad,Example,000",
  );
  expect(result.parseSummary).toMatchObject({
    validRows: 1,
    invalidRows: 2,
    duplicateRows: 1,
  });
  expect(result.directResult.successful).toBe(1);
  expect(inserts()[0].body.invited_full_name).toBe("Student");
  expect(inserts()[0].body.invited_profile_data).toMatchObject({
    full_name: "Student",
  });
  expect(messages).toHaveLength(1);
});

test("history filters on the server without transferring links, profile metadata or provider IDs", async () => {
  const result = await getOrganizationInvitations(
    organizationId,
    "attention",
    1,
    200,
    " STU_dent ",
  );
  expect(result.total).toBe(1);
  const query = requests.at(-1)!.query;
  expect(query.get("organization_id")).toBe("eq." + organizationId);
  expect(query.get("limit")).toBe("50");
  expect(query.get("email_delivery_status")).toBe("neq.sent");
  expect(query.get("email")).toBe("ilike.%STU\\_dent%");
  expect(query.get("select")).not.toMatch(
    /\*|token|invited_phone|profile_data|email_message_id|invited_by/,
  );
  failRead = true;
  expect((await getOrganizationInvitations(organizationId)).error).toContain(
    "Could not load",
  );
});

test("cancellation affects only pending rows in this organization and counts returned rows", async () => {
  const result = await cancelInvitations({
    organizationId,
    invitationIds: [id, id, "other"],
  });
  expect(result).toEqual({ success: true, cancelled: 1 });
  expect(updates()[0].body).toEqual({ status: "cancelled" });
  expect(updates()[0].query.get("organization_id")).toBe(
    "eq." + organizationId,
  );
  expect(updates()[0].query.get("status")).toBe("eq.pending");
  expect(updates()[0].query.get("id")).toBe(`in.(${id},other)`);
  expect(
    (await deleteInvitations({ organizationId, invitationIds: [id] })).success,
  ).toBe(false);
  expect(requests.some((r) => r.method === "DELETE")).toBe(false);
});
