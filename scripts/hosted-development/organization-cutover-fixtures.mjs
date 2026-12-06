import assert from "node:assert/strict";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

export function checked(result) {
  if (result.error) throw new Error("Fictional fixture request failed.");
  return result.data;
}

export function client(url, key) {
  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export async function createFixtures(branch) {
  const admin = client(branch.url, branch.service);
  const organizationId = randomUUID(),
    projectId = randomUUID(),
    signupId = randomUUID();
  const suffix = organizationId.slice(0, 8);
  const username = `cutover-${suffix}`;
  const password = randomBytes(30).toString("base64url");
  async function createUser(role, metadata = {}) {
    const email = `cutover.${role}.${suffix}@local.test`;
    const user = checked(
      await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          username: `cu-${role}-${suffix}`,
          full_name: `Fictional ${role}`,
          ...metadata,
        },
      }),
    ).user;
    return { id: user.id, email, password };
  }
  const coordinator = await createUser("coordinator");
  const legacy = await createUser("legacy");
  const invited = await createUser("invited");
  const inactive = await createUser("inactive");
  const name = `Fictional organization ${suffix}`;
  checked(
    await admin.from("organizations").insert({
      id: organizationId,
      name,
      username,
      type: "school",
      join_code: String(randomInt(100000, 1000000)),
    }),
  );
  checked(
    await admin.from("organization_members").insert([
      {
        organization_id: organizationId,
        user_id: coordinator.id,
        role: "admin",
        status: "active",
      },
      {
        organization_id: organizationId,
        user_id: legacy.id,
        role: "member",
        status: "active",
      },
      {
        organization_id: organizationId,
        user_id: inactive.id,
        role: "admin",
        status: "inactive",
      },
    ]),
  );
  const link = checked(
    await admin.rpc("manage_organization_staff_invite", {
      p_actor: coordinator.id,
      p_organization: organizationId,
      p_operation: "generate",
      p_expires_days: 7,
    }),
  );
  assert.ok(link.success && link.token);
  const staff = await createUser("staff", {
    pending_staff_token: link.token,
    pending_staff_org_username: username,
  });
  const legacyToken = randomUUID(),
    inviteToken = randomUUID();
  checked(
    await admin.from("organization_invitations").insert(
      [
        [legacy.email, legacyToken],
        [invited.email, inviteToken],
      ].map(([email, token]) => ({
        organization_id: organizationId,
        email,
        token,
        role: "staff",
        invited_by: coordinator.id,
      })),
    ),
  );
  const projectTitle = `Fictional attendance ${suffix}`;
  const date = new Date().toISOString().slice(0, 10);
  checked(
    await admin.from("projects").insert({
      id: projectId,
      creator_id: coordinator.id,
      organization_id: organizationId,
      title: projectTitle,
      description: "Fictional project for organization cutover",
      location: "Fictional park",
      event_type: "oneTime",
      verification_method: "manual",
      schedule: {
        oneTime: {
          date,
          startTime: "00:00",
          endTime: "23:59",
          volunteers: 3,
        },
      },
      status: "in-progress",
      workflow_status: "published",
      project_timezone: "UTC",
      visibility: "unlisted",
      waiver_required: false,
    }),
  );
  checked(
    await admin.from("project_signups").insert({
      id: signupId,
      project_id: projectId,
      user_id: invited.id,
      schedule_id: "oneTime",
      status: "approved",
    }),
  );
  return {
    admin,
    organizationId,
    name,
    username,
    projectId,
    projectTitle,
    signupId,
    coordinator,
    legacy,
    invited,
    staff,
    inactive,
    legacyToken,
    inviteToken,
    staffToken: link.token,
    recipient: `cutover.mail.${suffix}@local.test`,
  };
}

export async function members(f, user) {
  return checked(
    await f.admin
      .from("organization_members")
      .select("role,status")
      .eq("organization_id", f.organizationId)
      .eq("user_id", user.id),
  );
}

export async function invitation(f, email) {
  return checked(
    await f.admin
      .from("organization_invitations")
      .select(
        "status,accepted_by,email_delivery_status,last_email_attempt_at,last_email_sent_at,email_message_id,email_transport",
      )
      .eq("organization_id", f.organizationId)
      .eq("email", email)
      .single(),
  );
}

export async function signedClient(branch, user) {
  const session = client(branch.url, branch.publishable);
  const signed = checked(
    await session.auth.signInWithPassword({
      email: user.email,
      password: user.password,
    }),
  );
  assert.equal(signed.user.id, user.id);
  return session;
}

export async function verifyStorage(branch, f) {
  const session = await signedClient(branch, f.coordinator);
  const key = `project_waivers/${f.projectId}/${randomUUID()}.pdf`;
  const bytes = Buffer.from("%PDF-1.4\n% Fictional waiver\n%%EOF\n");
  checked(
    await session.storage
      .from("waiver-uploads")
      .upload(key, bytes, { contentType: "application/pdf", upsert: false }),
  );
  const saved = checked(
    await f.admin.storage.from("waiver-uploads").download(key),
  );
  assert.deepEqual(Buffer.from(await saved.arrayBuffer()), bytes);
  checked(await session.storage.from("waiver-uploads").remove([key]));
}

export async function verifyGuard(f) {
  const write = await f.admin
    .from("organization_invitations")
    .update({ status: "cancelled" })
    .eq("token", f.inviteToken)
    .select("id");
  assert.equal(
    write.error?.code,
    "55006",
    "Expected a database hold on the real PostgREST invitation write.",
  );
  assert.equal((await invitation(f, f.invited.email)).status, "pending");
}

export async function verifyInactive(branch, f) {
  const actor = await signedClient(branch, f.inactive);
  const where = { organization_id: f.organizationId };
  assert.deepEqual(
    checked(
      await actor.from("organization_invitations").select("id").match(where),
    ),
    [],
  );
  const denied = await actor
    .from("organization_invitations")
    .insert({ ...where, email: "cutover.denied@local.test", role: "staff" });
  assert.equal(denied.error?.code, "42501");
  assert.deepEqual(
    checked(
      await actor
        .from("organization_calendar_events")
        .select("id")
        .match(where),
    ),
    [],
  );
}
