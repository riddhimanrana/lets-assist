import assert from "node:assert/strict";
import { encrypt } from "../../lib/encryption.ts";
import {
  GOOGLE_CALENDAR_APP_CREATED_SCOPE,
  GOOGLE_DRIVE_FILE_SCOPE,
} from "../../lib/auth/google-oauth-scopes.ts";

const sheets = "https://sheets.googleapis.com/v4/spreadsheets";
const calendars = "https://www.googleapis.com/calendar/v3/calendars";
const drive = "https://www.googleapis.com/drive/v3/files";

export function verifyWorker(body, organizationId) {
  if (
    body.processed !== 1 ||
    body.deferredOrganizations !== 0 ||
    body.discoveryIncomplete ||
    body.results?.length !== 1 ||
    body.results[0]?.organizationId !== organizationId ||
    body.results[0].success !== true
  )
    throw new Error(
      "Worker did not successfully process exactly the opted-in organization.",
    );
}

export async function withGoogleFixtures(env, fixture, run) {
  const accessToken = env.CUTOVER_GOOGLE_ACCESS_TOKEN;
  if (!accessToken)
    throw new Error("A short-lived test Google access token is required.");
  const metadata = await fetch("https://oauth2.googleapis.com/tokeninfo", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
    },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!metadata.ok) throw new Error("Google did not verify the test token.");
  const info = await metadata.json();
  const scopes = new Set((info.scope ?? "").split(" "));
  const allowed = new Set([
    GOOGLE_CALENDAR_APP_CREATED_SCOPE,
    GOOGLE_DRIVE_FILE_SCOPE,
    "openid",
    "email",
    "profile",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
  ]);
  if (
    !scopes.has(GOOGLE_DRIVE_FILE_SCOPE) ||
    !scopes.has(GOOGLE_CALENDAR_APP_CREATED_SCOPE) ||
    ![...scopes].every((scope) => allowed.has(scope)) ||
    !(Number(info.expires_in) > 600)
  )
    throw new Error(
      "Google test token lacks the required created-file scopes, grants excess access, or is about to expire.",
    );
  const token = {
    access_token: accessToken,
    scope: info.scope,
    expires_in: Number(info.expires_in),
  };
  async function google(url, method = "GET", body) {
    const reply = await fetch(url, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(20000),
      headers: {
        Authorization: `Bearer ${token.access_token}`,
        "Content-Type": "application/json",
      },
      body: body && JSON.stringify(body),
    });
    if (!reply.ok)
      throw new Error(
        `Google rehearsal request failed (HTTP ${reply.status}).`,
      );
    return reply.status === 204 ? null : reply.json();
  }
  const profile = await google(
    "https://openidconnect.googleapis.com/v1/userinfo",
  );
  if (
    profile.email_verified !== true ||
    !env.CUTOVER_GOOGLE_TEST_EMAIL ||
    profile.email !== env.CUTOVER_GOOGLE_TEST_EMAIL
  )
    throw new Error("Google test account identity mismatch.");
  const title = `Lets Assist fictional cutover ${fixture.organizationId}`;
  const tab = "Member Hours";
  let sheet, calendar;
  // No operator-supplied file/calendar ID. Mutations and cleanup apply only to
  // resources returned by this run's creates with fresh ownership readback.
  try {
    console.info(`Creating two test-account resources titled "${title}".`);
    const created = await google(sheets, "POST", {
      properties: { title },
      sheets: [{ properties: { title: tab } }],
    });
    assert.equal(created.properties?.title, title);
    assert.match(created.spreadsheetId, /^[a-zA-Z0-9_-]+$/u);
    sheet = created.spreadsheetId;
    console.info(`Created fictional spreadsheet ${sheet}.`);
    const cal = await google(calendars, "POST", {
      summary: title,
      timeZone: "UTC",
    });
    assert.equal(cal.summary, title);
    assert.match(cal.id, /^[a-z0-9]+@group\.calendar\.google\.com$/iu);
    calendar = cal.id;
    console.info(`Created fictional calendar ${calendar}.`);
    const access = encrypt(token.access_token);
    for (const type of ["sheets", "calendar"]) {
      const result = await fixture.admin.rpc(
        "save_google_oauth_connection_for_binding",
        {
          p_user_id: fixture.coordinator.id,
          p_provider: "google",
          p_access_token: access,
          // Only the short-lived test access token enters the disposable DB.
          p_refresh_token: encrypt(""),
          p_token_expires_at: new Date(
            Date.now() + token.expires_in * 1000,
          ).toISOString(),
          p_calendar_email: profile.email,
          p_granted_scopes: token.scope,
          p_connection_type: type,
          p_purpose: `organization_${type}`,
          p_organization_id: fixture.organizationId,
          p_plugin_key: null,
          p_requested_capability: null,
          p_identity_email: null,
          p_identity_verified_at: null,
        },
      );
      assert.ok(!result.error, "Could not bind the run-scoped Google grant.");
    }
    const config = {
      organization_id: fixture.organizationId,
      created_by: fixture.coordinator.id,
      auto_sync: true,
    };
    assert.ok(
      !(
        await fixture.admin.from("organization_sheet_syncs").insert({
          ...config,
          sheet_id: sheet,
          sheet_url: `https://docs.google.com/spreadsheets/d/${sheet}/edit`,
          tab_name: tab,
          report_type: "project-summary",
        })
      ).error,
    );
    assert.ok(
      !(
        await fixture.admin.from("organization_calendar_syncs").insert({
          ...config,
          calendar_id: calendar,
          calendar_email: profile.email,
        })
      ).error,
    );
    await run(async (origin, cron) => {
      for (const type of ["sheet", "calendar"]) {
        const reply = await fetch(
          `${origin}/api/cron/organization-${type}-sync`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${cron}` },
            redirect: "error",
            signal: AbortSignal.timeout(120000),
          },
        );
        assert.equal(reply.status, 200, `Opted-in ${type} worker failed.`);
        verifyWorker(await reply.json(), fixture.organizationId);
        const saved = await fixture.admin
          .from(`organization_${type}_syncs`)
          .select("last_synced_at,auto_sync")
          .eq("organization_id", fixture.organizationId)
          .single();
        assert.ok(
          !saved.error && saved.data.auto_sync && saved.data.last_synced_at,
        );
      }
      const rows = await google(
        `${sheets}/${sheet}/values/${encodeURIComponent("'Member Hours'!A1:Z100")}`,
      );
      assert.ok(
        rows.values?.some((row) => row.includes(fixture.projectTitle)),
        "Synthetic project missing in provider sheet readback.",
      );
      const events = await google(
        `${calendars}/${encodeURIComponent(calendar)}/events`,
      );
      assert.equal(
        events.items?.filter(
          (event) =>
            event.summary === fixture.projectTitle &&
            event.status !== "cancelled",
        ).length,
        1,
        "Expected exactly one fictional provider calendar event.",
      );
    });
  } finally {
    const cleaned = await Promise.allSettled([
      (async () => {
        if (!calendar) return;
        const url = `${calendars}/${encodeURIComponent(calendar)}`;
        const current = await google(url);
        assert.ok(current.id === calendar && current.summary === title);
        await google(url, "DELETE");
      })(),
      (async () => {
        if (!sheet) return;
        const url = `${drive}/${sheet}`;
        const current = await google(url + "?fields=id,name,ownedByMe");
        assert.ok(
          current.id === sheet &&
            current.ownedByMe === true &&
            current.name === title,
        );
        await google(url, "DELETE");
      })(),
    ]);
    assert.ok(
      cleaned.every((r) => r.status === "fulfilled"),
      "Google fixture cleanup requires reconciliation.",
    );
  }
}
