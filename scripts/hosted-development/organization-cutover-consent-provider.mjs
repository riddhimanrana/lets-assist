import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { boundQueries } from "./organization-cutover-branch.mjs";
import { checked } from "./organization-cutover-fixtures.mjs";
import {
  checkBinding,
  testEmail,
  readProductBindings,
  uuid,
} from "./organization-cutover-consent-state.mjs";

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

const sheets = "https://sheets.googleapis.com/v4/spreadsheets";
const drive = "https://www.googleapis.com/drive/v3/files";
const calendar = "https://www.googleapis.com/calendar/v3/calendars";
const scope = {
  sheets: "https://www.googleapis.com/auth/drive.file",
  calendar: "https://www.googleapis.com/auth/calendar.app.created",
};
const sheetProperties = "id,name,mimeType,appProperties,ownedByMe,trashed";
const idPattern = /^[A-Za-z0-9_-]+$/u;
const calendarPattern = /^[a-z0-9]+@group\.calendar\.google\.com$/iu;

function stateQueries(f) {
  const { databaseUrl } = f.consent.branch;
  const queries = boundQueries(databaseUrl);
  return {
    read: (sql) => queries.readQuery(databaseUrl, sql),
    write: (sql) => queries.writeQuery(databaseUrl, sql),
  };
}
async function providerClient(f, kind, binding, email) {
  checkBinding(binding, scope[kind], email);
  assert.ok(
    Date.parse(binding.expires) > Date.now() + 120000 ||
      process.env.GOOGLE_CLIENT_SECRET,
    "The test grant is expiring. Reconnect on the run-owned consent app before dispatch.",
  );
  const branch = f.consent.branch;
  process.env.NEXT_PUBLIC_SUPABASE_URL = branch.url;
  process.env.SUPABASE_SECRET_KEY = branch.service;
  process.env.ENCRYPTION_KEY = f.consent.encryption;
  assert.ok(!process.env.ENCRYPTION_KEYRING, "Unexpected test keyring.");
  const { getGoogleAccessTokenForUser } =
    await import("../../services/calendar.ts");
  const access = await getGoogleAccessTokenForUser(f.coordinator.id, true, {
    expectedBinding: {
      organizationId: f.organizationId,
      pluginKey: null,
      purpose: `organization_${kind}`,
    },
    connectionType: kind,
    requiredScopes: [scope[kind]],
  });
  assert.ok(access, "Reconnect Google from the run-owned fixture settings.");
  async function request(url, method = "GET", body, allowMissing = false) {
    assert.ok(
      [
        "sheets.googleapis.com",
        "www.googleapis.com",
        "openidconnect.googleapis.com",
      ].includes(new URL(url).hostname),
    );
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${access}`,
        ...(body && { "Content-Type": "application/json" }),
      },
      body: body && JSON.stringify(body),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
    if (allowMissing && [404, 410].includes(response.status)) return null;
    if (!response.ok) {
      const error = new Error(
        `Run-owned Google request failed (HTTP ${response.status}).`,
      );
      error.status = response.status;
      throw error;
    }
    if (method === "DELETE") return null;
    const data = await response.json();
    assert.ok(
      data,
      "Google returned an empty resource without an absence receipt.",
    );
    return data;
  }
  const identity = await request(
    "https://www.googleapis.com/oauth2/v2/userinfo",
  );
  assert.ok(
    identity.verified_email === true && identity.email === email,
    "The Google identity differs from the designated test account.",
  );
  return request;
}

export function checkedSheet(file, lease) {
  assert.match(file?.id, idPattern);
  assert.ok(
    file.ownedByMe === true &&
      file.mimeType === "application/vnd.google-apps.spreadsheet" &&
      file.name === `Lets Assist cutover ${lease}` &&
      file.appProperties?.letsAssistCutover === lease &&
      file.trashed === false,
    "The spreadsheet does not have this run's private creation marker.",
  );
  return file.id;
}
export async function ownedSheets(f, request) {
  const lease = uuid(f.consent.lease);
  const params = new URLSearchParams({
    q: `trashed=false and 'me' in owners and appProperties has { key='letsAssistCutover' and value='${lease}' }`,
    spaces: "drive",
    pageSize: "2",
    fields: `incompleteSearch,nextPageToken,files(${sheetProperties})`,
  });
  const result = await request(`${drive}?${params}`);
  assert.ok(
    !result.nextPageToken &&
      !result.incompleteSearch &&
      Array.isArray(result.files) &&
      result.files.length <= 1,
    "Run-owned Sheet reconciliation is incomplete.",
  );
  return result.files.map((x) => checkedSheet(x, lease));
}
async function provisionSheet(f, request) {
  const { read, write } = stateQueries(f),
    table = "organization_cutover_rehearsal_owner.google_fixture";
  const prior = await ownedSheets(f, request);
  if (prior.length) {
    assert.equal(
      read(
        `SELECT sheet_requested FROM ${table} WHERE digest='${f.consent.digest}'`,
      ),
      "t",
      "Unexpected pre-existing Drive marker.",
    );
    return prior[0];
  }
  // Commit the reservation before the provider call. An uncertain create can
  // be reconciled by its private Drive property, but cannot be issued twice.
  const reserved = write(
    `UPDATE ${table} SET sheet_requested=true WHERE digest='${f.consent.digest}' AND NOT sheet_requested RETURNING 1`,
  );
  assert.equal(
    reserved,
    "1",
    "An earlier Sheet creation needs provider reconciliation.",
  );
  const lease = f.consent.lease;
  let file;
  try {
    file = await request(
      `${drive}?fields=${encodeURIComponent(sheetProperties)}`,
      "POST",
      {
        name: `Lets Assist cutover ${lease}`,
        mimeType: "application/vnd.google-apps.spreadsheet",
        appProperties: { letsAssistCutover: lease },
      },
    );
  } catch (error) {
    if ([400, 401, 403, 404].includes(error.status)) {
      // These responses rejected the create. A timeout or 5xx keeps its reservation.
      write(
        `UPDATE ${table} SET sheet_requested=false WHERE digest='${f.consent.digest}' AND sheet_id IS NULL`,
      );
    }
    throw error;
  }
  const id = checkedSheet(file, lease);
  write(
    `UPDATE ${table} SET sheet_id='${id}' WHERE digest='${f.consent.digest}' AND sheet_requested`,
  );
  assert.equal(
    read(`SELECT sheet_id FROM ${table} WHERE digest='${f.consent.digest}'`),
    id,
  );
  return id;
}
function recordedCalendar(f) {
  return JSON.parse(
    stateQueries(f)
      .read(`SELECT COALESCE((SELECT json_build_object('id',calendar_id,'state',state,'owner',owner_user_id,'previous',previous_calendar_id)
    FROM app_private.organization_calendar_destinations WHERE organization_id='${uuid(f.organizationId)}'), 'null'::json)`),
  );
}
export async function calendarIdentity(f, request, dest, allowMissing = false) {
  assert.ok(
    dest?.state === "ready" &&
      !dest.previous &&
      dest.owner === f.coordinator.id,
    "The fixture's Calendar creation receipt is incomplete.",
  );
  assert.match(dest.id, calendarPattern);
  const url = `${calendar}/${encodeURIComponent(dest.id)}`;
  const current = await request(url, "GET", undefined, allowMissing);
  if (current) {
    // Google sets dataOwner only for secondary calendars. This check uses
    // the same app-created-calendar permission as the worker itself.
    assert.ok(
      current.kind === "calendar#calendar" &&
        current.id === dest.id &&
        current.summary === `Let's Assist — ${f.name} Volunteering` &&
        current.dataOwner === testEmail(f.consentAccount),
      "The Calendar does not match the recorded test destination and owner.",
    );
  }
  return current ? url : null;
}

export async function verifyGoogleRemoval(request, url, pause = delay) {
  // A successful delete can precede the resource disappearing from reads.
  for (const waitMs of [
    0, 1000, 3000, 8000, 16000, 32000, 60000, 120000, 120000,
  ]) {
    if (waitMs) await pause(waitMs);
    if ((await request(url, "GET", undefined, true)) === null) return;
  }
  throw new Error(
    "Google still returns the run-owned resource after deletion.",
  );
}

export async function cleanupGoogleConsent(f, email) {
  assert.equal(testEmail(email), f.consentAccount);
  const bindings = await readProductBindings(f);
  const { read, write } = stateQueries(f);
  const table = "organization_cutover_rehearsal_owner.google_fixture";
  const current = JSON.parse(
    read(
      `SELECT row_to_json(s) FROM ${table} s WHERE digest='${f.consent.digest}'`,
    ),
  );
  const dest = recordedCalendar(f);
  const results = await Promise.allSettled([
    (async () => {
      if (!dest) return;
      const request = await providerClient(
        f,
        "calendar",
        bindings.organization_calendar,
        email,
      );
      const url = await calendarIdentity(
        f,
        request,
        dest,
        current.calendar_deleting,
      );
      if (url) {
        write(
          `UPDATE ${table} SET calendar_deleting=true WHERE digest='${f.consent.digest}'`,
        );
        await request(url, "DELETE");
        await verifyGoogleRemoval(request, url);
      }
    })(),
    (async () => {
      if (!current.sheet_requested) return;
      const request = await providerClient(
        f,
        "sheets",
        bindings.organization_sheets,
        email,
      );
      const ids = await ownedSheets(f, request);
      if (!ids.length) {
        assert.ok(
          current.sheet_id && current.sheet_deleting,
          "A prior Sheet create or delete requires reconciliation.",
        );
        await verifyGoogleRemoval(
          request,
          `${drive}/${current.sheet_id}?fields=id`,
        );
        return;
      }
      const [id] = ids;
      assert.ok(!current.sheet_id || current.sheet_id === id);
      write(
        `UPDATE ${table} SET sheet_id='${id}',sheet_deleting=true WHERE digest='${f.consent.digest}'`,
      );
      await request(`${drive}/${id}`, "DELETE");
      await verifyGoogleRemoval(request, `${drive}/${id}?fields=id`);
    })(),
  ]);
  for (const result of results)
    if (result.status === "rejected") throw result.reason;
}

export async function withProductConsent(env, f, run) {
  const email = env.CUTOVER_GOOGLE_TEST_EMAIL;
  assert.equal(testEmail(email), f.consentAccount);
  const bindings = await readProductBindings(f);
  const sheetApi = await providerClient(
    f,
    "sheets",
    bindings.organization_sheets,
    email,
  );
  const calApi = await providerClient(
    f,
    "calendar",
    bindings.organization_calendar,
    email,
  );
  const expected = uuid(f.organizationId);
  assert.equal(
    stateQueries(f).read(
      `SELECT NOT EXISTS (SELECT 1 FROM public.organization_calendar_syncs WHERE organization_id <> '${expected}') AND NOT EXISTS (SELECT 1 FROM public.organization_sheet_syncs WHERE organization_id <> '${expected}')`,
    ),
    "t",
    "An additional organization is configured on the disposable branch.",
  );
  const dest = recordedCalendar(f);
  const url = await calendarIdentity(f, calApi, dest);
  try {
    const id = await provisionSheet(f, sheetApi);
    const info = await sheetApi(
      `${sheets}/${id}?fields=spreadsheetId,sheets(properties(title))`,
    );
    assert.equal(info.spreadsheetId, id);
    const tab = info.sheets[0]?.properties?.title;
    assert.ok(tab);
    const config = {
      organization_id: f.organizationId,
      created_by: f.coordinator.id,
      auto_sync: true,
      last_synced_at: null,
    };
    checked(
      await f.admin.from("organization_sheet_syncs").upsert(
        {
          ...config,
          sheet_id: id,
          sheet_url: `https://docs.google.com/spreadsheets/d/${id}/edit`,
          report_type: "project-summary",
          tab_name: tab,
        },
        { onConflict: "organization_id" },
      ),
    );
    const c = checked(
      await f.admin
        .from("organization_calendar_syncs")
        .update({ auto_sync: true, last_synced_at: null })
        .match({
          organization_id: f.organizationId,
          calendar_id: dest.id,
          created_by: f.coordinator.id,
        })
        .select("organization_id"),
    );
    assert.equal(c.length, 1);
    const title = `${f.projectTitle} ${randomUUID().slice(0, 8)}`;
    checked(
      await f.admin
        .from("projects")
        .update({ title })
        .match({ id: f.projectId, organization_id: f.organizationId })
        .select("id")
        .single(),
    );
    await run((origin, cron) =>
      verifyProductWorkerWrites({
        f,
        origin,
        cron,
        sheetApi,
        calApi,
        id,
        tab,
        url,
        title,
      }),
    );
  } finally {
    await cleanupGoogleConsent(f, email);
  }
}

export async function verifyProductWorkerWrites(
  { f, origin, cron, sheetApi, calApi, id, tab, url, title },
  workerFetch = fetch,
) {
  for (const type of ["sheet", "calendar"]) {
    const response = await workerFetch(
      `${origin}/api/cron/organization-${type}-sync`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${cron}` },
        redirect: "error",
        signal: AbortSignal.timeout(120000),
      },
    );
    assert.equal(response.status, 200);
    verifyWorker(await response.json(), f.organizationId);
    const receipt = checked(
      await f.admin
        .from(`organization_${type}_syncs`)
        .select("auto_sync,last_synced_at")
        .match({
          organization_id: f.organizationId,
          created_by: f.coordinator.id,
        })
        .single(),
    );
    assert.ok(
      receipt.auto_sync === true &&
        Number.isFinite(Date.parse(receipt.last_synced_at)),
    );
  }
  const values = await sheetApi(
    `${sheets}/${id}/values/${encodeURIComponent(`'${tab.replaceAll("'", "''")}'!A1:Z100`)}`,
  );
  assert.ok(
    values.values?.some((row) => row.includes(title)),
    "The new fictional project was missing from the provider Sheet.",
  );
  const events = await calApi(`${url}/events?q=${encodeURIComponent(title)}`);
  assert.equal(
    events.items?.filter(
      (event) => event.status !== "cancelled" && event.summary === title,
    ).length,
    1,
  );
}
