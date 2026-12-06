import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { loginWithEmail } from "../../tests/e2e/csf/helpers.ts";
import {
  checked,
  invitation,
  members,
  verifyStorage,
} from "./organization-cutover-fixtures.mjs";
import { candidateOrigin, legacyOrigin } from "./organization-cutover-http.mjs";

const invitePath = (token) => `/organization/join/invite?token=${token}`;
const acceptButton = (page) =>
  page.getByRole("button", { name: "Accept Invitation", exact: true });
const welcome = (page, f) =>
  page.getByRole("heading", { name: `Welcome to ${f.name}!` });
const activeStaff = [{ role: "staff", status: "active" }];

async function login(browser, origin, user, path) {
  const context = await browser.newContext({ baseURL: origin });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  await loginWithEmail(page, user.email, path);
  return page;
}

async function importEmail(context, origin, f, email) {
  const response = await context.request.post(
    origin + "/api/organization/import-jobs",
    {
      timeout: 240000,
      maxRedirects: 0,
      multipart: {
        organizationId: f.organizationId,
        role: "member",
        file: {
          name: "fictional.csv",
          mimeType: "text/csv",
          buffer: Buffer.from(
            `email,full_name\n${email},Fictional Volunteer\n`,
          ),
        },
      },
    },
  );
  return { status: response.status(), body: await response.json() };
}

async function mail(f) {
  const url = new URL("http://127.0.0.1:8025/api/v1/search");
  url.searchParams.set("query", `to:${f.recipient}`);
  const response = await fetch(url, { redirect: "error" });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.messages?.length, 1);
  const [message] = result.messages;
  assert.deepEqual(
    message.To.map((to) => to.Address),
    [f.recipient],
  );
  assert.ok(message.MessageID, "Mailpit did not record an SMTP Message-ID.");
  return message.MessageID.replace(/^<|>$/gu, "");
}

export async function legacyDrain(browser, f, relay) {
  const joined = await login(
    browser,
    legacyOrigin,
    f.legacy,
    invitePath(f.legacyToken),
  );
  const sender = await login(browser, legacyOrigin, f.coordinator, "/home");
  const observer = await login(
    browser,
    candidateOrigin,
    f.coordinator,
    "/home",
  );
  const legacy = relay.hold("legacy"),
    email = relay.hold("email");
  // Observe the real invocations while both terminal PATCHes are in flight.
  // Always release the latches, including after a failed assertion.
  const accepting = acceptButton(joined)
    .click()
    .then(() => expect(welcome(joined, f)).toBeVisible({ timeout: 180000 }));
  const sending = importEmail(sender.context(), legacyOrigin, f, f.recipient);
  const settled = Promise.all([accepting, sending]);
  // Register a rejection handler immediately while waiting for both latches.
  const endedEarly = settled.then(() => {
    throw new Error("Legacy work finished before the drain barrier.");
  });
  try {
    const barrier = Promise.all([legacy.entered, email.entered]);
    let timeout;
    try {
      await Promise.race([
        barrier,
        endedEarly,
        new Promise((_, reject) => {
          timeout = setTimeout(
            () =>
              reject(
                new Error(
                  "Legacy operation did not reach its settlement boundary.",
                ),
              ),
            160000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
    assert.deepEqual(await members(f, f.legacy), activeStaff);
    assert.equal((await invitation(f, f.legacy.email)).status, "pending");
    const claimed = await invitation(f, f.recipient);
    assert.equal(claimed.email_delivery_status, "pending");
    assert.ok(claimed.last_email_attempt_at && !claimed.last_email_sent_at);
    const messageId = await mail(f);
    const refused = await importEmail(
      observer.context(),
      candidateOrigin,
      f,
      "deferred.import@local.test",
    );
    assert.equal(refused.status, 503);
    assert.ok(
      refused.body.success === false && /paused/iu.test(refused.body.error),
    );
    assert.deepEqual(
      checked(
        await f.admin
          .from("organization_invitations")
          .select("id")
          .eq("email", "deferred.import@local.test"),
      ),
      [],
    );
    legacy.release();
    email.release();
    const [, sent] = await settled;
    assert.equal(sent.status, 200);
    assert.ok(sent.body.success && sent.body.directResult?.successful === 1);
    const after = await invitation(f, f.recipient);
    assert.equal(after.last_email_attempt_at, claimed.last_email_attempt_at);
    assert.equal(after.last_email_sent_at, claimed.last_email_attempt_at);
    assert.ok(
      after.email_delivery_status === "sent" &&
        after.email_transport === "mailpit",
    );
    assert.equal(after.email_message_id.replace(/^<|>$/gu, ""), messageId);
    assert.equal(await mail(f), messageId);
    assert.equal(legacy.calls, 1);
    assert.equal(email.calls, 1);
    assert.deepEqual(await members(f, f.legacy), activeStaff);
    const receipt = await invitation(f, f.legacy.email);
    assert.ok(
      receipt.status === "accepted" && receipt.accepted_by === f.legacy.id,
    );
  } finally {
    legacy.release();
    email.release();
    await Promise.allSettled([settled, endedEarly]);
  }
}

async function savedStaffLogin(browser, f, expected) {
  const context = await browser.newContext({ baseURL: candidateOrigin });
  try {
    const page = await context.newPage();
    await page.goto("/login?redirect=%2Fhome");
    const form = page.locator('form[data-hydrated="true"]');
    await expect(
      form.getByText("Secure check ready", { exact: true }),
    ).toBeVisible({ timeout: 60000 });
    await form.getByRole("textbox", { name: "Email" }).fill(f.staff.email);
    await form.getByLabel("Password").fill(f.staff.password);
    await form.getByRole("button", { name: "Login", exact: true }).click();
    await page.waitForURL(
      (url) =>
        url.origin === candidateOrigin &&
        url.searchParams.get("invite_status") === expected,
      { timeout: 90000 },
    );
    const metadata = checked(await f.admin.auth.admin.getUserById(f.staff.id))
      .user.user_metadata;
    if (expected === "paused") {
      // Keep bearer-like staff tokens out of assertion output.
      assert.ok(
        metadata.pending_staff_token === f.staffToken &&
          metadata.pending_staff_org_username === f.username,
      );
      assert.deepEqual(await members(f, f.staff), []);
    } else {
      assert.ok(
        !metadata.pending_staff_token && !metadata.pending_staff_org_username,
      );
      assert.deepEqual(await members(f, f.staff), activeStaff);
    }
  } finally {
    await context.close();
  }
}

export async function pausedInvitation(browser, f) {
  const invited = await login(
    browser,
    candidateOrigin,
    f.invited,
    invitePath(f.inviteToken),
  );
  await acceptButton(invited).click();
  await expect(
    invited.getByText(
      /organization membership changes are temporarily paused/i,
    ),
  ).toBeVisible({ timeout: 60000 });
  assert.deepEqual(await members(f, f.invited), []);
  assert.equal((await invitation(f, f.invited.email)).status, "pending");
  await invited.context().close();
}

export async function guardedTraffic(browser, branch, f) {
  await pausedInvitation(browser, f);
  await savedStaffLogin(browser, f, "paused");
  await verifyStorage(branch, f);
  const organizer = await login(
    browser,
    candidateOrigin,
    f.coordinator,
    `/projects/${f.projectId}/attendance`,
  );
  await organizer
    .getByRole("button", { name: "Check in", exact: true })
    .click();
  await expect
    .poll(
      async () => {
        const entry = checked(
          await f.admin
            .from("project_signups")
            .select("check_in_time,status")
            .eq("id", f.signupId)
            .single(),
        );
        return entry.status === "attended" && !!entry.check_in_time;
      },
      { timeout: 60000 },
    )
    .toBe(true);
}

export async function reopenedTraffic(browser, f, relay) {
  await savedStaffLogin(browser, f, "success");
  const invited = await login(
    browser,
    candidateOrigin,
    f.invited,
    invitePath(f.inviteToken),
  );
  const retry = await invited.context().newPage();
  await retry.goto(invitePath(f.inviteToken));
  await acceptButton(retry).waitFor();
  const admin = await login(
    browser,
    candidateOrigin,
    f.coordinator,
    `/organization/${f.username}/settings?section=invitations`,
  );
  const gate = relay.hold("cancel");
  await admin
    .getByRole("button", { name: `Actions for ${f.invited.email}` })
    .click();
  await admin
    .getByRole("menuitem", { name: "Cancel invitation", exact: true })
    .click();
  try {
    let timer;
    try {
      await Promise.race([
        gate.entered,
        new Promise((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error("Cancellation did not reach its conditional write."),
              ),
            60000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    await acceptButton(invited).click();
    await expect(welcome(invited, f)).toBeVisible({ timeout: 60000 });
    gate.release();
    await expect(
      admin.getByText(/couldn.t cancel this invitation/i),
    ).toBeVisible({ timeout: 60000 });
    await acceptButton(retry).click();
    await expect(welcome(retry, f)).toBeVisible({ timeout: 60000 });
    assert.deepEqual(await members(f, f.invited), activeStaff);
    const receipt = await invitation(f, f.invited.email);
    assert.ok(
      receipt.status === "accepted" && receipt.accepted_by === f.invited.id,
    );
    assert.equal(gate.calls, 1);
  } finally {
    gate.release();
  }
}
