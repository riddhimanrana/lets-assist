import { expect, mock, test } from "bun:test";
import { createClient } from "@supabase/supabase-js";
import {
  createNotificationInbox,
  notificationPage,
} from "./notification-inbox-query";
import type { Notification } from "./notification-format";

const origin = "https://lets-assist.com";
const time = "2026-12-15T08:09:01.009877+00:00";
const row = (index: number): Notification => ({
  id: "34000000-0000-4000-9000-" + String(1000 - index).padStart(12, "0"),
  created_at: time,
  type: "general",
  read: false,
  severity: "info",
  title: "Fixture " + index,
  body: "Fictional",
  action_url: index === 1 ? "//outside.invalid" : "/dashboard",
});

function fixture() {
  const reads: URL[] = [];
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
          expect(new Headers(init?.headers).get("prefer") ?? "").not.toContain(
            "count=exact",
          );
          reads.push(url);
          return Response.json(
            Array.from({ length: reads.length === 1 ? 11 : 1 }, (_, i) =>
              row(i + (reads.length - 1) * 10),
            ),
          );
        },
        { preconnect: () => {} },
      ),
    },
  });
  return { reads, db };
}

test("the inbox needs no exact counts and preserves microsecond and id ordering across pages", async () => {
  const { reads, db } = fixture();
  const { signal } = new AbortController();
  const first = await notificationPage(db, "viewer", undefined, signal, origin);
  expect(first.more).toBe(true);
  expect(first.rows).toHaveLength(10);
  expect(first.rows[1].action_url).toBeNull();
  expect(first.rows[0].action_url).toBe("/dashboard");
  const next = await notificationPage(
    db,
    "viewer",
    first.rows[9],
    signal,
    origin,
  );
  expect(next.more).toBe(false);
  expect(next.rows[0].id).toBe(row(10).id);
  for (const url of reads) {
    expect(url.searchParams.get("select")).not.toContain("*");
    expect(url.searchParams.get("order")).toBe(
      "created_at.desc.nullslast,id.desc",
    );
    expect(url.searchParams.get("user_id")).toBe("eq.viewer");
    expect(url.searchParams.get("limit")).toBe("11");
  }
  expect(reads[1].searchParams.get("or")).toBe(
    `(created_at.lt.${time},and(created_at.eq.${time},id.lt.${row(9).id}),created_at.is.null)`,
  );
});
test("null dates have a stable last page and invalid input cannot alter the filter", async () => {
  const { reads, db } = fixture();
  const { signal } = new AbortController();
  await notificationPage(
    db,
    "owner",
    { ...row(1), created_at: null },
    signal,
    origin,
  );
  expect(reads[0].searchParams.get("or")).toBe(
    `(and(created_at.is.null,id.lt.${row(1).id}))`,
  );
  await expect(
    notificationPage(db, "owner", { ...row(1), id: "bad,id" }, signal, origin),
  ).rejects.toThrow("Invalid");
  await expect(
    notificationPage(
      db,
      "owner",
      { ...row(1), created_at: "bad,date" },
      signal,
      origin,
    ),
  ).rejects.toThrow("Invalid");
  await expect(
    notificationPage(db, "", undefined, signal, origin),
  ).rejects.toThrow("Sign in");
  expect(reads).toHaveLength(1);
});
test("closing an inbox cancels late rows and suppresses concurrent requests", async () => {
  const deferred = Promise.withResolvers<{
    rows: Notification[];
    more: boolean;
  }>();
  let signal: AbortSignal | undefined;
  const query = mock(async (_: unknown, s: AbortSignal) => {
    signal = s;
    return deferred.promise;
  });
  const publish = mock(() => {});
  const inbox = createNotificationInbox(query, publish);
  expect(query).not.toHaveBeenCalled();
  const pending = inbox.next();
  await inbox.next();
  expect(query).toHaveBeenCalledTimes(1);
  inbox.close();
  expect(signal?.aborted).toBe(true);
  deferred.resolve({ rows: [row(1)], more: false });
  await pending;
  await inbox.next();
  expect(publish).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledTimes(1);
});
test("a failed continuation retains existing rows and retries the same cursor without duplication", async () => {
  const cursors: Array<string | undefined> = [];
  const states: Array<{ rows: Notification[]; error: boolean }> = [];
  const inbox = createNotificationInbox(
    async (cursor) => {
      cursors.push(cursor?.id);
      if (cursors.length === 2) throw new Error("offline");
      return cursor
        ? { rows: [row(1), row(2)], more: false }
        : { rows: [row(1)], more: true };
    },
    (s) => states.push(s),
  );
  await inbox.next();
  await inbox.next();
  expect(states.at(-1)?.error).toBe(true);
  expect(states.at(-1)?.rows).toEqual([row(1)]);
  await inbox.next();
  await inbox.next();
  expect(cursors).toEqual([undefined, row(1).id, row(1).id]);
  expect(states.at(-1)?.rows).toEqual([row(1), row(2)]);
  expect(states.at(-1)?.error).toBe(false);
});

test("realtime refresh keeps both pages mounted, updates read state, and can recover a failed refresh", async () => {
  let calls = 0;
  const states: Array<{
    rows: Notification[];
    loading: boolean;
    error: boolean;
  }> = [];
  const inbox = createNotificationInbox(
    async (cursor, _signal, limit) => {
      calls++;
      if (calls === 3) throw new Error("temporary");
      const start = cursor ? 10 : 0;
      if (calls > 2) {
        expect(cursor).toBeUndefined();
        expect(limit).toBe(13);
      }
      const all = Array.from({ length: 13 }, (_, i) => ({
        ...row(i),
        read: calls > 3,
      }));
      return {
        rows: all.slice(start, start + limit),
        more: start + limit < all.length,
      };
    },
    (s) => states.push(s),
  );
  await inbox.next();
  await inbox.next();
  expect(states.at(-1)?.rows).toHaveLength(13);
  await inbox.refresh();
  expect(states.at(-1)?.error).toBe(true);
  await inbox.next();
  expect(states.slice(3).every((s) => s.rows.length === 13)).toBe(true);
  expect(states.at(-1)?.rows.every((item) => item.read)).toBe(true);
  expect(states.at(-1)?.error).toBe(false);
  expect(calls).toBe(4);
  inbox.close();
});

test("a burst during pagination reconciles the new depth once, without overlapping reads", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls: number[] = [];
  const inbox = createNotificationInbox(
    async (cursor, _signal, limit) => {
      calls.push(limit);
      if (cursor) await gate;
      return {
        rows: Array.from({ length: limit }, (_, i) =>
          row(i + (cursor ? 10 : 0)),
        ),
        more: true,
      };
    },
    () => {},
  );
  await inbox.next();
  const next = inbox.next();
  await Promise.all([inbox.refresh(), inbox.refresh(), inbox.refresh()]);
  expect(calls).toEqual([10, 10]);
  release();
  await next;
  expect(calls).toEqual([10, 10, 20]);
  inbox.close();
});

test("a thousand loaded notices cost one page per refresh, preserving read receipts and the older cursor", async () => {
  let all = Array.from({ length: 1000 }, (_, index) => row(index));
  const calls: number[] = [];
  let shown: Notification[] = [];
  let more = true;
  const inbox = createNotificationInbox(
    async (cursor, _signal, limit) => {
      calls.push(limit);
      const from = cursor
        ? all.findIndex((item) => item.id === cursor.id) + 1
        : 0;
      return {
        rows: all.slice(from, from + limit),
        more: from + limit < all.length,
      };
    },
    (result) => {
      shown = result.rows;
      more = result.more;
    },
  );
  for (let i = 0; i < 100; i++) await inbox.next();
  expect(shown).toHaveLength(1000);
  expect(more).toBe(false);
  calls.length = 0;
  const updated = row(678).id;
  for (let turn = 0; turn < 4; turn++) {
    all = [row(-turn - 1), ...all];
    await inbox.refresh(new Map([[updated, true]]));
    expect(shown.map((item) => item.id)).toEqual(
      all.slice(0, 1000).map((item) => item.id),
    );
    expect(shown.find((item) => item.id === updated)?.read).toBe(true);
    expect(more).toBe(true);
  }
  expect(calls).toEqual([100, 100, 100, 100]);
  await inbox.next();
  expect(shown.map((item) => item.id)).toEqual(all.map((item) => item.id));
  expect(more).toBe(false);
  inbox.close();
});
test("a disconnected inbox never joins two windows across a gap", async () => {
  let all = Array.from({ length: 120 }, (_, index) => row(index));
  let shown: Notification[] = [];
  let more = false;
  const inbox = createNotificationInbox(
    async (cursor, _signal, limit) => {
      const from = cursor
        ? all.findIndex((item) => item.id === cursor.id) + 1
        : 0;
      return {
        rows: all.slice(from, from + limit),
        more: from + limit < all.length,
      };
    },
    (result) => {
      shown = result.rows;
      more = result.more;
    },
  );
  for (let i = 0; i < 12; i++) await inbox.next();
  all = [
    ...Array.from({ length: 150 }, (_, index) => row(index - 150)),
    ...all,
  ];
  await inbox.refresh();
  expect(shown).toEqual(all.slice(0, 100));
  expect(more).toBe(true);
  await inbox.next();
  expect(shown).toEqual(all.slice(0, 110));
  inbox.close();
});

test("a confirmed mark-all reconciles more than 1,000 loaded rows without marking a new arrival", async () => {
  let all = Array.from({ length: 1210 }, (_, i) => row(i - 300));
  let shown: Notification[] = [];
  let requests = 0;
  const inbox = createNotificationInbox(
    async (cursor, _signal, limit) => {
      requests++;
      const offset = cursor
        ? all.findIndex((item) => item.id === cursor.id) + 1
        : 0;
      return {
        rows: all.slice(offset, offset + limit),
        more: offset + limit < all.length,
      };
    },
    (result) => {
      shown = result.rows;
    },
  );
  for (let i = 0; i < 121; i++) await inbox.next();
  expect(shown.length).toBe(1210);
  const commit = inbox.captureMarkAll();
  expect(shown.some((item) => item.read)).toBe(false);
  const arrival = row(-301);
  all = [arrival, ...all.map((item) => ({ ...item, read: true }))];
  await inbox.refresh();
  expect(shown.at(-1)?.read).toBe(false);
  commit();
  expect(shown.filter((item) => !item.read)).toEqual([arrival]);
  expect(requests).toBe(122);
  const stale = inbox.captureMarkAll();
  inbox.close();
  stale();
  expect(shown[0].read).toBe(false);
});
