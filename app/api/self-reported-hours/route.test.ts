import { beforeEach, describe, expect, mock, test } from "bun:test";
import { certificateToDashboardExport } from "@/lib/certificates/dashboard-export";

import { createClient } from "@supabase/supabase-js";
let authorized = true;
let account = "viewer";
let unavailable = false;
let requiresMfa = false;
const inserted: Record<string, unknown>[] = [];
const writes: Array<{ method: string; url: URL }> = [];
const db = createClient("https://fixture.invalid", "test", {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
    detectSessionInUrl: false,
  },
  global: {
    fetch: Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input);
        const method = init?.method ?? "GET";
        writes.push({ url, method });
        const selected = (row: Record<string, unknown>) =>
          Object.fromEntries(
            (url.searchParams.get("select") ?? "")
              .split(",")
              .map((key) => [key, row[key]]),
          );
        if (method === "POST") {
          const row = JSON.parse(String(init?.body));
          row.id ??= crypto.randomUUID();
          if (inserted.some((other) => other.id === row.id))
            return Response.json(
              { code: "23505", message: "duplicate" },
              { status: 409 },
            );
          inserted.push(row);
          return Response.json(selected(row), { status: 201 });
        }
        const matches = inserted.filter((row) =>
          [...url.searchParams].every(
            ([key, value]) =>
              key === "select" || value === "eq." + String(row[key]),
          ),
        );
        if (method === "DELETE")
          for (const row of matches) inserted.splice(inserted.indexOf(row), 1);
        return Response.json(matches.map(selected));
      },
      { preconnect: () => {} },
    ),
  },
});
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async (options: unknown) => {
    expect(options).toEqual({ sensitive: true, checkMfa: true });
    return {
      user:
        authorized && !requiresMfa && !unavailable
          ? { id: account, email: "viewer@example.test" }
          : null,
      error: unavailable ? new Error("private account details") : null,
      requiresMfa,
    };
  },
}));
mock.module("@/lib/supabase/server", () => ({ createClient: async () => db }));
const { POST } = await import("./route");
const { DELETE } = await import("./[id]/route");
const remove = (id: string) =>
  DELETE(
    new Request("http://localhost/api/self-reported-hours/" + id, {
      method: "DELETE",
    }),
    { params: Promise.resolve({ id }) },
  );
const input = {
  title: "Cleanup",
  creatorName: "Supervisor",
  date: "2026-10-06",
  startTime: "09:00",
  endTime: "10:00",
  timeZone: "America/Los_Angeles",
};
const request = (body: string, key?: string) =>
  new Request("http://localhost/api/self-reported-hours", {
    method: "POST",
    headers: key ? { "Idempotency-Key": key } : {},
    body,
  });

describe("self-reported hours route", () => {
  beforeEach(() => {
    authorized = true;
    account = "viewer";
    unavailable = false;
    requiresMfa = false;
    writes.length = 0;
    inserted.length = 0;
  });
  test("stores validated UTC instants on the authenticated user's uncertified record", async () => {
    const response = await POST(
      request(
        JSON.stringify({ ...input, user_id: "forged", is_certified: true }),
      ),
    );
    expect(response.status).toBe(200);
    expect(inserted[0]).toMatchObject({
      user_id: "viewer",
      event_start: "2026-10-06T16:00:00.000Z",
      event_end: "2026-10-06T17:00:00.000Z",
      event_timezone: "America/Los_Angeles",
      is_certified: false,
      type: "self-reported",
    });
  });
  test("retains a New York wall clock and local date through the persisted export row", async () => {
    const response = await POST(
      request(
        JSON.stringify({
          ...input,
          date: "2026-10-12",
          startTime: "23:00",
          endTime: "23:45",
          timeZone: "America/New_York",
          event_timezone: "America/Los_Angeles",
        }),
      ),
    );
    expect(response.status).toBe(200);
    expect(inserted[0]).toMatchObject({
      project_id: null,
      event_timezone: "America/New_York",
      event_start: "2026-10-13T03:00:00.000Z",
      event_end: "2026-10-13T03:45:00.000Z",
    });
    const row = certificateToDashboardExport(
      { id: "fictional", ...inserted[0] },
      "viewer@example.test",
    );
    expect(row.date).toBe("2026-10-12");
    expect(row.startTime).toBe("11:00 PM EDT");
    expect(row.endTime).toBe("11:45 PM EDT");
    expect(row.type).toBe("self-reported");
  });
  test("malformed JSON and invalid field types return 400 without a write", async () => {
    expect((await POST(request("invalid json"))).status).toBe(400);
    expect(
      (await POST(request(JSON.stringify({ ...input, title: 123 })))).status,
    ).toBe(400);
    expect(inserted).toEqual([]);
  });
  test("a wall time that happens twice returns its explanation and writes nothing", async () => {
    const response = await POST(
      request(
        JSON.stringify({
          ...input,
          date: "2026-11-01",
          startTime: "01:30",
          endTime: "02:30",
          timeZone: "America/Los_Angeles",
        }),
      ),
    );
    expect(response.status).toBe(400);
    // The hours form shows this `error` as the toast description.
    expect(await response.json()).toEqual({
      error:
        "That time happens twice on this date because clocks change. Enter a time before 1:00 AM or after 2:00 AM, or split the entry.",
    });
    expect(inserted).toEqual([]);
  });
  test("requires authentication before parsing a write", async () => {
    authorized = false;
    expect((await POST(request(JSON.stringify(input)))).status).toBe(401);
    expect(inserted).toEqual([]);
  });
  test("concurrent retries of a submission return the same scoped receipt and never overwrite another entry", async () => {
    const key = crypto.randomUUID();
    const payload = JSON.stringify({ ...input, description: "private notes" });
    const [initial, retry] = await Promise.all([
      POST(request(payload, key)),
      POST(request(payload, key)),
    ]);
    expect(initial.status).toBe(200);
    expect(retry.status).toBe(200);
    const receipt = await initial.json();
    expect(await retry.json()).toEqual(receipt);
    expect(receipt.certificate).not.toHaveProperty("description");
    expect(inserted).toHaveLength(1);
    expect(
      (await POST(request(JSON.stringify({ ...input, title: "Changed" }), key)))
        .status,
    ).toBe(409);
    expect(inserted[0].project_title).toBe(input.title);
    account = "another";
    expect((await POST(request(payload, key))).status).toBe(200);
    expect(inserted[0].id).not.toBe(inserted[1].id);
  });
  test("rejects malformed keys and oversized bodies before the database", async () => {
    expect((await POST(request(JSON.stringify(input), "invalid"))).status).toBe(
      400,
    );
    const large = JSON.stringify({ ...input, description: "x".repeat(45_000) });
    expect((await POST(request(large))).status).toBe(413);
    const spoof = request(large);
    spoof.headers.set("Content-Length", "12");
    expect((await POST(spoof)).status).toBe(413);
    expect(writes).toHaveLength(0);
  });
  test("requires a verified, active account for both writes", async () => {
    for (const state of ["inactive", "mfa", "error"]) {
      authorized = state !== "inactive";
      requiresMfa = state === "mfa";
      unavailable = state === "error";
      const expected = state === "inactive" ? 401 : state === "mfa" ? 403 : 503;
      expect((await POST(request("invalid"))).status).toBe(expected);
      expect((await remove(crypto.randomUUID())).status).toBe(expected);
    }
    expect(writes).toHaveLength(0);
  });
  test("one guarded delete handles missing, foreign and verified certificates without exposing existence", async () => {
    expect((await remove("invalid")).status).toBe(400);
    expect(writes).toHaveLength(0);
    await POST(request(JSON.stringify(input), crypto.randomUUID()));
    const id = String(inserted[0].id);
    account = "another";
    expect((await remove(id)).status).toBe(404);
    account = "viewer";
    inserted[0].type = "verified";
    expect((await remove(id)).status).toBe(404);
    inserted[0].type = "self-reported";
    inserted[0].is_certified = true;
    expect((await remove(id)).status).toBe(404);
    expect(inserted).toHaveLength(1);
    inserted[0].is_certified = false;
    expect((await remove(id)).status).toBe(200);
    expect((await remove(id)).status).toBe(404);
    expect(inserted).toHaveLength(0);
    expect(writes.slice(1).map((r) => r.method)).toEqual(
      Array(5).fill("DELETE"),
    );
  });
});
