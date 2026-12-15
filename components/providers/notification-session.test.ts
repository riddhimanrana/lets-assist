import { expect, mock, test } from "bun:test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  claimNotificationToasts,
  startNotificationSession,
} from "./notification-session";

const owner = crypto.randomUUID();
const id = crypto.randomUUID();
const other = crypto.randomUUID();

function fixture() {
  const dbCalls: Array<{ method: string; params: URLSearchParams }> = [];
  const claimed = new Set<string>();
  const pending = Promise.withResolvers<void>();
  const handlers = new Map<string, (payload: unknown) => void>();
  const emit = (event: string, value: object) =>
    handlers.get(event)?.({ new: value });
  let onStatus = (_status: string) => {};
  const channel = {
    on(
      _: string,
      filter: { event: string; filter: string },
      callback: (payload: unknown) => void,
    ) {
      expect(filter.filter).toBe("user_id=eq." + owner);
      handlers.set(filter.event, callback);
      return this;
    },
    subscribe(cb: (status: string) => void) {
      onStatus = cb;
      return this;
    },
  };
  const db = createClient("https://fixture.invalid", "test", {
    auth: {
      persistSession: false,
      detectSessionInUrl: false,
      autoRefreshToken: false,
    },
    global: {
      fetch: Object.assign(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = new URL(input instanceof Request ? input.url : input);
          const params = url.searchParams;
          const method = init?.method ?? "GET";
          dbCalls.push({ method, params });
          if (method === "HEAD") {
            const first = dbCalls.length === 1;
            if (first) await pending.promise;
            return new Response(null, {
              headers: { "Content-Range": first ? "*/11" : "*/3" },
            });
          }
          if (method !== "PATCH") throw new Error("unexpected query");
          const ids = (params.get("id") ?? "").slice(4, -1).split(",");
          const result = ids
            .filter((key) => !claimed.has(key))
            .map((key) => {
              claimed.add(key);
              return {
                id: key,
                title: "Notice",
                body: "Fixture",
                severity: "info",
                action_url: null,
              };
            });
          return Response.json(result);
        },
        { preconnect: () => {} },
      ),
    },
  });
  const removeChannel = mock(async () => "ok" as const);
  const client = {
    from: db.from.bind(db),
    channel: () => channel,
    removeChannel,
  } as unknown as Pick<SupabaseClient, "from" | "channel" | "removeChannel">;
  const onCount = mock((_count: number) => {});
  const onRefresh = mock((_changes: ReadonlyMap<string, boolean>) => {});
  const onToasts = mock((_items: unknown[]) => {});
  const onFailure = mock(() => {});
  return {
    dbCalls,
    pending,
    emit,
    removeChannel,
    status: (s: string) => onStatus(s),
    options: {
      db: client,
      userId: owner,
      onCount,
      onRefresh,
      onToasts,
      onFailure,
    },
  };
}

test("a duplicate realtime burst causes one scoped claim and ignores late or foreign counts", async () => {
  const { dbCalls, pending, emit, options, removeChannel } = fixture();
  const session = startNotificationSession(options);
  try {
    for (let i = 0; i < 100; i++) {
      emit("INSERT", { user_id: owner, id, read: false });
      emit("INSERT", { user_id: other, id: other, read: false });
      emit("UPDATE", { user_id: owner, id });
    }
    session.refresh();
    await Bun.sleep(160);
    pending.resolve();
    await Bun.sleep(5);
    expect(options.onCount.mock.calls).toEqual([[3]]);
    expect(options.onFailure).not.toHaveBeenCalled();
    expect(options.onRefresh).toHaveBeenCalledTimes(1);
    expect(options.onToasts).toHaveBeenCalledTimes(1);
    expect(dbCalls.filter((c) => c.method === "HEAD")).toHaveLength(2);
    for (const call of dbCalls) {
      expect(call.params.get("user_id")).toBe("eq." + owner);
      expect(call.params.get("read")).toBe("eq.false");
    }
    const writes = dbCalls.filter((c) => c.method === "PATCH");
    expect(writes).toHaveLength(1);
    expect(writes[0].params.get("id")).toBe("in.(" + id + ")");
    expect(writes[0].params.get("or")).toBe(
      "(displayed.is.null,displayed.eq.false)",
    );
  } finally {
    session.close();
  }
  expect(removeChannel).toHaveBeenCalledTimes(1);
});
test("after account change neither a late read nor queued inserts touch the new badge or inbox", async () => {
  const { dbCalls, pending, emit, options } = fixture();
  const session = startNotificationSession(options);
  emit("INSERT", { user_id: owner, id, read: false });
  await Bun.sleep(2);
  session.close();
  pending.resolve();
  emit("UPDATE", { user_id: owner, id });
  session.refresh();
  await Bun.sleep(125);
  expect(dbCalls).toHaveLength(1);
  expect(options.onCount).not.toHaveBeenCalled();
  expect(options.onToasts).not.toHaveBeenCalled();
  expect(options.onRefresh).not.toHaveBeenCalled();
  expect(options.onFailure).not.toHaveBeenCalled();
});
test("subsequent reconnects refresh a possibly stale count without replaying alerts", async () => {
  const { status, pending, options } = fixture();
  const session = startNotificationSession(options);
  try {
    pending.resolve();
    status("SUBSCRIBED");
    await Bun.sleep(10);
    expect(options.onCount.mock.calls).toEqual([[11]]);
    status("TIMED_OUT");
    status("SUBSCRIBED");
    await Bun.sleep(160);
    expect(options.onRefresh).toHaveBeenCalledTimes(1);
    expect(options.onCount.mock.calls).toEqual([[11], [3]]);
    expect(options.onToasts).not.toHaveBeenCalled();
  } finally {
    session.close();
  }
});
test("only the winning tab gets a receipt and empty or excessive batches make no request", async () => {
  const { dbCalls, options } = fixture();
  const signal = new AbortController().signal;
  const claim = (ids: string[]) =>
    claimNotificationToasts(options.db, owner, ids, signal);
  expect(await claim([])).toEqual([]);
  expect(await claim(Array(101).fill(id))).toEqual([]);
  expect(dbCalls).toHaveLength(0);
  const receipts = await Promise.all([claim([id]), claim([id])]);
  expect(receipts.flat().map((item) => item.id)).toEqual([id]);
});

test("a pending badge read cannot override an optimistic read receipt", async () => {
  const { pending, options } = fixture();
  const session = startNotificationSession(options);
  try {
    session.invalidateCount();
    pending.resolve();
    await Bun.sleep(5);
    expect(options.onCount).not.toHaveBeenCalled();
    session.refresh();
    await Bun.sleep(160);
    expect(options.onCount.mock.calls).toEqual([[3]]);
  } finally {
    session.close();
  }
});

test("one coalesced read batch only carries the current owner’s latest state", async () => {
  const { emit, options, pending } = fixture();
  const session = startNotificationSession(options);
  try {
    const manual = crypto.randomUUID();
    emit("UPDATE", { user_id: owner, id, read: false });
    emit("UPDATE", { user_id: owner, id, read: true });
    emit("UPDATE", { user_id: other, id, read: false });
    emit("UPDATE", { user_id: owner, id: other, displayed: true });
    session.refresh([manual]);
    pending.resolve();
    await Bun.sleep(160);
    expect(options.onRefresh.mock.calls).toEqual([
      [
        new Map([
          [id, true],
          [manual, true],
        ]),
      ],
    ]);
    session.refresh();
    await Bun.sleep(160);
    expect(options.onRefresh.mock.calls[1]).toEqual([new Map()]);
  } finally {
    session.close();
  }
});
