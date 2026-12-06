import assert from "node:assert/strict";
import test from "node:test";
import {
  selectConsentAppEnvironment,
  selectOAuthEnvironment,
  readPreparedConsent,
} from "./organization-cutover-consent.mjs";
import {
  consentDigest,
  checkBinding,
} from "./organization-cutover-consent-state.mjs";
import {
  ownedSheets,
  checkedSheet,
  calendarIdentity,
  verifyGoogleRemoval,
  removeGoogleFixtureResource,
  withGoogleCleanup,
} from "./organization-cutover-consent-provider.mjs";

const oauth = {
  GOOGLE_CLIENT_ID: "1111-example.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "fictional-test-secret",
  GOOGLE_REDIRECT_URI: "http://localhost:3000/api/google/oauth/callback",
};
const lease = "11111111-2222-4333-abcd-999999999999",
  f = {
    consent: { lease },
    name: "Fictional organization 12345678",
    coordinator: { id: lease },
  };
const account = "fixture@example.test";
test("cleanup waits for a fresh absence receipt without sending another delete", async () => {
  const url = "https://www.googleapis.com/calendar/v3/calendars/test";
  let reads = 0;
  const pauses = [];
  await verifyGoogleRemoval(
    async (...args) => {
      assert.deepEqual(args, [url, "GET", undefined, true]);
      return ++reads < 3 ? { id: "test" } : null;
    },
    url,
    async (ms) => pauses.push(ms),
  );
  assert.equal(reads, 3);
  assert.equal(pauses.length, 2);
  await assert.rejects(
    verifyGoogleRemoval(
      async () => ({ id: "test" }),
      url,
      async () => {},
    ),
    /still returns the run-owned resource/,
  );
  await assert.rejects(
    verifyGoogleRemoval(async () => {
      throw new Error("access denied");
    }, url),
    /access denied/,
  );
});
test("a recorded deletion resumes with fresh reads only, including visibility beyond six minutes", async () => {
  const url = "https://www.googleapis.com/calendar/v3/calendars/test";
  let waited = 0;
  const methods = [];
  await removeGoogleFixtureResource({
    url,
    readUrl: url + "?fields=id",
    claim: () => false,
    request: async (target, method, _body, allowMissing) => {
      methods.push(method);
      assert.equal(target, url + "?fields=id");
      assert.equal(allowMissing, true);
      return waited > 8 * 60_000 ? null : { id: "test" };
    },
    pause: async (ms) => {
      waited += ms;
    },
  });
  assert.ok(methods.length > 1 && methods.every((method) => method === "GET"));
});
test("an uncertain delete is verified without replay, and a rejected request releases its claim", async () => {
  const url = "https://www.googleapis.com/drive/v3/files/test";
  let deletes = 0,
    claimed = false;
  const opts = {
    url,
    readUrl: url + "?fields=id",
    claim: () => {
      const wasClaimed = claimed;
      claimed = true;
      return !wasClaimed;
    },
    release: () => {
      claimed = false;
    },
    pause: async () => {},
  };
  const denied = Object.assign(new Error("private error"), { status: 403 });
  await assert.rejects(
    removeGoogleFixtureResource({
      ...opts,
      request: async () => {
        throw denied;
      },
    }),
    { status: 403 },
  );
  assert.equal(claimed, false);
  const request = async (target, method) => {
    if (method === "DELETE") {
      deletes++;
      assert.equal(target, url);
      throw new Error("lost response");
    }
    assert.equal(target, opts.readUrl);
    return null;
  };
  await removeGoogleFixtureResource({ ...opts, request });
  await removeGoogleFixtureResource({ ...opts, request });
  assert.equal(claimed, true);
  assert.equal(deletes, 1);
});
test("worker readback and cleanup errors are preserved separately", async () => {
  const errors = [new Error("readback failed"), new Error("cleanup failed")];
  const labels = [];
  await assert.rejects(
    withGoogleCleanup(
      async () => {
        throw errors[0];
      },
      async () => {
        throw errors[1];
      },
      (status, label) => labels.push([status, label]),
    ),
    (e) =>
      e instanceof AggregateError &&
      e.errors[0] === errors[0] &&
      e.errors[1] === errors[1],
  );
  assert.deepEqual(labels, [
    ["Failed", "Google fixture setup and sync verification"],
    ["Failed", "Google fixture cleanup"],
  ]);
});
const file = {
  id: "sample_owned_sheet",
  name: `Lets Assist cutover ${lease}`,
  appProperties: { letsAssistCutover: lease },
  ownedByMe: true,
  trashed: false,
  mimeType: "application/vnd.google-apps.spreadsheet",
};
test("local app receives only the configured web client and exact product loopback callback", () => {
  assert.deepEqual(
    selectOAuthEnvironment({
      ...oauth,
      RESEND_API_KEY: "unused",
      SUPABASE_SECRET_KEY: "unrelated",
      GOOGLE_APPLICATION_CREDENTIALS: "unused",
    }),
    oauth,
  );
  for (const uri of [
    "http://localhost:4112/api/google/oauth/callback",
    "https://dev.lets-assist.com/api/google/oauth/callback",
    "http://localhost:3000/collect",
  ])
    assert.throws(() =>
      selectOAuthEnvironment({ ...oauth, GOOGLE_REDIRECT_URI: uri }),
    );
});
test("the loopback consent login uses the Development widget with its direct branch backend", () => {
  const branch = { url: "https://fictional-branch.supabase.co" };
  const siteKey = "0x4AAAAAAAAAAAAAAAAAAAAA";
  const input = {
    ...oauth,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: siteKey,
    NEXT_PUBLIC_SITE_URL: "https://unrelated.example",
    NEXT_PUBLIC_SUPABASE_URL: "https://unrelated.example",
    NEXT_PUBLIC_TURNSTILE_BYPASS: "true",
    TURNSTILE_BYPASS: "true",
    TURNSTILE_SECRET_KEY: "private-verification-key",
  };
  assert.deepEqual(selectConsentAppEnvironment(input, branch), {
    ...oauth,
    NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
    NEXT_PUBLIC_SUPABASE_URL: branch.url,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: siteKey,
  });
  for (const key of [undefined, "", "1x00000000000000000000AA", "not a key"]) {
    assert.throws(
      () =>
        selectConsentAppEnvironment(
          { ...input, NEXT_PUBLIC_TURNSTILE_SITE_KEY: key },
          branch,
        ),
      /approved Development widget that allows localhost/,
    );
  }
});
test("fixture receipt binds the account, identities, checkout and provider branch", async () => {
  const bundle = { owner: { sha: "a".repeat(40), provider: { id: lease } } },
    other = structuredClone(bundle),
    fixture = { coordinator: f.coordinator, consentAccount: account };
  const digest = consentDigest(bundle, fixture);
  other.owner.sha = "b".repeat(40);
  assert.notEqual(digest, consentDigest(other, fixture));
  assert.notEqual(
    digest,
    consentDigest(bundle, { ...fixture, consentAccount: "other@example.test" }),
  );
  assert.equal(await readPreparedConsent({}, null), null);
});
test("exact purpose metadata requires the selected account and app-created scope", () => {
  const calendar = "https://www.googleapis.com/auth/calendar.app.created",
    sheets = "https://www.googleapis.com/auth/drive.file";
  const row = {
    is_active: true,
    granted_scopes: `email ${calendar}`,
    calendar_email: account,
  };
  checkBinding(row, calendar, account);
  for (const change of [
    { is_active: false },
    { calendar_email: "wrong@example.test" },
    { granted_scopes: sheets },
    { granted_scopes: `${calendar} https://www.googleapis.com/auth/drive` },
  ]) {
    assert.throws(() => checkBinding({ ...row, ...change }, calendar, account));
  }
});
test("only the marked, owned spreadsheet can be selected or removed", async () => {
  for (const change of [
    { appProperties: {} },
    { ownedByMe: false },
    { trashed: true },
    { name: "Other sheet" },
    { id: "folder/path" },
  ])
    assert.throws(() => checkedSheet({ ...file, ...change }, lease));
  const seen = [];
  assert.deepEqual(
    await ownedSheets(f, async (url) => {
      seen.push(new URL(url));
      return { files: [file] };
    }),
    [file.id],
  );
  assert.match(seen[0].searchParams.get("q"), /appProperties has/);
  for (const list of [
    { nextPageToken: "more", files: [file] },
    { files: [file, file] },
    { incompleteSearch: true, files: [] },
  ])
    await assert.rejects(ownedSheets(f, async () => list));
});
test("calendar deletion requires its exact created destination, unchanged title and owner", async () => {
  const id = "123abcd@group.calendar.google.com",
    dest = { state: "ready", owner: lease, id, previous: null };
  const summary = `Let's Assist — ${f.name} Volunteering`;
  const fixture = { ...f, consentAccount: account };
  const calendar = {
    kind: "calendar#calendar",
    id,
    summary,
    dataOwner: account,
  };
  const calls = [];
  const read = async (url) => {
    calls.push(url);
    return calendar;
  };
  const url = await calendarIdentity(fixture, read, dest);
  assert.equal(
    url,
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(id)}`,
  );
  for (const changed of [
    { state: "unknown_outcome" },
    { previous: id },
    { owner: "other" },
    { id: "primary" },
  ])
    await assert.rejects(
      calendarIdentity(fixture, read, { ...dest, ...changed }),
    );
  assert.deepEqual(calls, [url + "?fields=kind,id,summary,dataOwner"]);
  for (const changed of [
    { dataOwner: "another@example.test" },
    { dataOwner: undefined },
    { kind: "calendar#calendarListEntry" },
    { summary: "Renamed" },
    { id: "other" },
  ])
    await assert.rejects(
      calendarIdentity(
        fixture,
        async () => ({ ...calendar, ...changed }),
        dest,
      ),
    );
});
test("worker receipts and matching contents on both new Google targets are required", async () => {
  const { verifyProductWorkerWrites } =
    await import("./organization-cutover-consent-provider.mjs");
  const title = "Fictional attendance run-1",
    id = "test",
    url = "https://www.googleapis.com/calendar/v3/calendars/test",
    calls = [];
  const builder = {
    select() {
      return this;
    },
    match() {
      return this;
    },
    async single() {
      return {
        data: { auto_sync: true, last_synced_at: "2026-12-04T20:00:00Z" },
      };
    },
  };
  const eventId = "la0001234";
  let eventRecord = { event_id: eventId };
  const projectId = "22222222-2222-4333-abcd-999999999999";
  const fixture = {
    ...f,
    projectId,
    organizationId: lease,
    admin: {
      from(table) {
        if (table !== "organization_calendar_events") return builder;
        return {
          select(columns) {
            assert.equal(columns, "event_id");
            return this;
          },
          match(conditions) {
            assert.deepEqual(conditions, {
              organization_id: lease,
              source_kind: "project_schedule",
              source_id: projectId,
              occurrence_key: "oneTime",
            });
            return this;
          },
          async single() {
            return { data: eventRecord };
          },
        };
      },
    },
  };
  const run = {
    f: fixture,
    title,
    id,
    url,
    origin: "http://127.0.0.1:4112",
    cron: "synthetic",
    tab: "Sheet1",
    sheetApi: async () => ({ values: [[title]] }),
    calApi: async (target) => {
      assert.equal(
        target,
        url + "/events/" + eventId + "?fields=id,status,summary",
      );
      return { id: eventId, status: "confirmed", summary: title };
    },
  };
  const response = async (url, options) => {
    calls.push(url);
    assert.equal(options.method, "POST");
    return Response.json({
      processed: 1,
      deferredOrganizations: 0,
      discoveryIncomplete: false,
      results: [{ organizationId: lease, success: true }],
    });
  };
  const receipts = [];
  await verifyProductWorkerWrites(
    { ...run, report: (status, label) => receipts.push([status, label]) },
    response,
  );
  assert.deepEqual(receipts.sort(), [
    ["Passed", "Calendar worker and database receipt"],
    ["Passed", "Fictional event read back from Google Calendar"],
    ["Passed", "Fictional project row read back from Google Sheets"],
    ["Passed", "Sheets worker and database receipt"],
  ]);
  assert.equal(calls.length, 2);
  await assert.rejects(
    verifyProductWorkerWrites(
      { ...run, sheetApi: async () => ({ values: [["Before release"]] }) },
      response,
    ),
  );
  await assert.rejects(
    verifyProductWorkerWrites(
      {
        ...run,
        calApi: async () => ({
          id: eventId,
          summary: title,
          status: "cancelled",
        }),
      },
      response,
    ),
  );
  for (const change of [
    { id: "different-id" },
    { summary: "different project" },
  ]) {
    await assert.rejects(
      verifyProductWorkerWrites(
        {
          ...run,
          calApi: async () => ({
            id: eventId,
            status: "confirmed",
            summary: title,
            ...change,
          }),
        },
        response,
      ),
    );
  }
  const failed = [];
  const providersDenied = {
    ...run,
    report: (status, label) => failed.push([status, label]),
    sheetApi: async () => {
      throw Object.assign(new Error("never log private rows"), { status: 401 });
    },
    calApi: async () => {
      throw Object.assign(new Error("never log OAuth secrets"), {
        status: 403,
      });
    },
  };
  await assert.rejects(verifyProductWorkerWrites(providersDenied, response));
  assert.deepEqual(failed.filter(([status]) => status === "Failed").sort(), [
    ["Failed", "Fictional event read back from Google Calendar (HTTP 403)"],
    ["Failed", "Fictional project row read back from Google Sheets (HTTP 401)"],
  ]);
  eventRecord = null;
  let unexpectedRead = false;
  await assert.rejects(
    verifyProductWorkerWrites(
      {
        ...run,
        calApi: async () => {
          unexpectedRead = true;
        },
      },
      response,
    ),
  );
  assert.equal(unexpectedRead, false);
  await assert.rejects(
    verifyProductWorkerWrites(run, async () =>
      Response.json({ processed: 0, results: [] }),
    ),
  );
});
