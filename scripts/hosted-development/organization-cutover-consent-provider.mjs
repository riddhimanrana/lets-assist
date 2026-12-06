import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { GOOGLE_EVENT_ID_PATTERN } from "../../lib/google-calendar-identifiers.ts";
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
        ...(method === "GET" && { "Cache-Control": "no-cache" }),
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
  const current = await request(
    url + "?fields=kind,id,summary,dataOwner",
    "GET",
    undefined,
    allowMissing,
  );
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

class RemovalPending extends Error {}

async function googleStep(report, label, action) {
  try {
    await action();
  } catch (error) {
    // Provider errors may include IDs, row values or tokens. Only report our
    // fixed operation name and a numeric status supplied by the transport.
    const status = error?.status;
    const http =
      Number.isInteger(status) && status >= 100 && status <= 599
        ? ` (HTTP ${status})`
        : "";
    report(
      error instanceof RemovalPending ? "Pending" : "Failed",
      label + http,
    );
    throw error;
  }
  report("Passed", label);
}

export async function verifyGoogleRemoval(request, url, pause = delay) {
  const limit = 15 * 60_000;
  let elapsed = 0,
    wait = 1000;
  for (;;) {
    try {
      if ((await request(url, "GET", undefined, true)) === null) return;
    } catch (error) {
      if (!(
        error?.status === 429 ||
        (error?.status >= 500 && error?.status <= 599)
      ))
        throw error;
    }
    if (elapsed >= limit) break;
    const ms = Math.min(wait, limit - elapsed);
    await pause(ms);
    elapsed += ms;
    wait = Math.min(60_000, wait * 2);
  }
  throw new RemovalPending(
    "Google still returns the run-owned resource or has not confirmed its absence.",
  );
}

export async function removeGoogleFixtureResource({
  request,
  url,
  readUrl,
  claim,
  release,
  pause,
}) {
  // A prior request may have committed even when its response was lost. Only
  // the process that obtains the durable claim may send the delete.
  if (claim()) {
    try {
      await request(url, "DELETE", undefined, true);
    } catch (error) {
      if ([400, 401, 403, 405, 422, 429].includes(error?.status)) {
        release();
        throw error;
      }
      // Reconcile an unknown outcome with GET, including network errors and 5xx.
    }
  }
  await verifyGoogleRemoval(request, readUrl, pause);
}

const printReceipt = (status, label) => console.info(`${status} — ${label}`);

export async function cleanupGoogleConsent(f, email, report = printReceipt) {
  assert.equal(testEmail(email), f.consentAccount);
  const bindings = await readProductBindings(f);
  const { read, write } = stateQueries(f);
  const table = "organization_cutover_rehearsal_owner.google_fixture";
  const where = `WHERE digest='${f.consent.digest}'`;
  const current = JSON.parse(
    read(`SELECT row_to_json(s) FROM ${table} s ${where}`),
  );
  const dest = recordedCalendar(f);
  await settleGoogleOperations([
    dest &&
      googleStep(report, "Run-owned Google Calendar removal", async () => {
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
        if (!url) return;
        await removeGoogleFixtureResource({
          request,
          url,
          readUrl: url + "?fields=kind,id,dataOwner",
          claim: () =>
            write(
              `UPDATE ${table} SET calendar_deleting=true ${where} AND NOT calendar_deleting RETURNING 1`,
            ) === "1",
          release: () =>
            write(`UPDATE ${table} SET calendar_deleting=false ${where}`),
        });
      }),
    current.sheet_requested &&
      googleStep(report, "Run-owned Google Sheet removal", async () => {
        const request = await providerClient(
          f,
          "sheets",
          bindings.organization_sheets,
          email,
        );
        if (current.sheet_deleting) {
          assert.match(current.sheet_id, idPattern);
          await verifyGoogleRemoval(
            request,
            `${drive}/${current.sheet_id}?fields=id,trashed`,
          );
          return;
        }
        const ids = await ownedSheets(f, request);
        assert.equal(
          ids.length,
          1,
          "A prior Sheet creation needs reconciliation.",
        );
        const [id] = ids;
        assert.ok(!current.sheet_id || current.sheet_id === id);
        const url = `${drive}/${id}`;
        await removeGoogleFixtureResource({
          request,
          url,
          readUrl: url + "?fields=id,trashed",
          claim: () =>
            write(
              `UPDATE ${table} SET sheet_id='${id}',sheet_deleting=true ${where} AND NOT sheet_deleting RETURNING 1`,
            ) === "1",
          release: () =>
            write(
              `UPDATE ${table} SET sheet_deleting=false ${where} AND sheet_id='${id}'`,
            ),
        });
      }),
  ]);
}

async function settleGoogleOperations(operations) {
  const results = await Promise.allSettled(operations);
  const errors = results
    .filter((result) => result.status === "rejected")
    .map((result) => result.reason);
  if (errors.length)
    throw new AggregateError(errors, "Google verification did not finish.");
}

export async function withGoogleCleanup(
  exercise,
  cleanup,
  report = printReceipt,
) {
  const failures = [];
  for (const [operation, label] of [
    [exercise, "Google fixture setup and sync verification"],
    [cleanup, "Google fixture cleanup"],
  ]) {
    try {
      await operation();
    } catch (error) {
      report("Failed", label);
      failures.push(error);
    }
  }
  if (failures.length)
    throw new AggregateError(failures, "Google rehearsal did not finish.");
}

export async function withProductConsent(env, f, run, report = printReceipt) {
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
  async function exercise() {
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
        report,
      }),
    );
  }
  await withGoogleCleanup(
    exercise,
    () => cleanupGoogleConsent(f, email, report),
    report,
  );
}

export async function verifyProductWorkerWrites(
  {
    f,
    origin,
    cron,
    sheetApi,
    calApi,
    id,
    tab,
    url,
    title,
    report = printReceipt,
  },
  workerFetch = fetch,
) {
  for (const type of ["sheet", "calendar"]) {
    await googleStep(
      report,
      type === "sheet"
        ? "Sheets worker and database receipt"
        : "Calendar worker and database receipt",
      async () => {
        const response = await workerFetch(
          `${origin}/api/cron/organization-${type}-sync`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${cron}` },
            redirect: "error",
            signal: AbortSignal.timeout(120000),
          },
        );
        if (response.status !== 200)
          throw Object.assign(new Error("Worker request failed."), {
            status: response.status,
          });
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
      },
    );
  }
  await settleGoogleOperations([
    googleStep(
      report,
      "Fictional project row read back from Google Sheets",
      async () => {
        const values = await sheetApi(
          `${sheets}/${id}/values/${encodeURIComponent(`'${tab.replaceAll("'", "''")}'!A1:Z100`)}`,
        );
        assert.ok(
          values.values?.some((row) => row.includes(title)),
          "The new fictional project was missing from the provider Sheet.",
        );
      },
    ),
    googleStep(
      report,
      "Fictional event read back from Google Calendar",
      async () => {
        const record = checked(
          await f.admin
            .from("organization_calendar_events")
            .select("event_id")
            .match({
              organization_id: f.organizationId,
              source_kind: "project_schedule",
              source_id: f.projectId,
              occurrence_key: "oneTime",
            })
            .single(),
        );
        assert.match(record?.event_id, GOOGLE_EVENT_ID_PATTERN);
        const event = await calApi(
          `${url}/events/${encodeURIComponent(record.event_id)}?fields=id,status,summary`,
        );
        assert.ok(
          event.id === record.event_id &&
            ["confirmed", "tentative"].includes(event.status) &&
            event.summary === title,
          "The committed event did not match the fictional project on its recorded calendar.",
        );
      },
    ),
  ]);
}
