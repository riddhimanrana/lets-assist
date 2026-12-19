import { beforeEach, expect, mock, test } from "bun:test";
import type { ComponentProps, ReactElement } from "react";
import type AnonymousSignupClient from "./AnonymousSignupClient";

type Props = ComponentProps<typeof AnonymousSignupClient>;
const project = {
  id: "visible",
  title: "Fictional cleanup",
  status: "active",
  waiver_required: true,
  published: { b: true },
  schedule: {},
  event_type: "multiDay",
};
const slot = (id: string) => ({
  id,
  project_id: "visible",
  created_at: "2026-01-03T01:02:03Z",
  schedule_id: id,
  status: "attended",
  check_in_time: null,
  check_out_time: null,
  certificates: [
    {
      id: "unverified",
      type: "self-reported",
      project_id: "visible",
      schedule_id: id,
    },
    {
      id: "wrong-project",
      type: "verified",
      project_id: "wrong",
      schedule_id: id,
    },
    {
      id: "wrong-shift",
      type: "verified",
      project_id: "visible",
      schedule_id: "other",
    },
    {
      id: "award-" + id,
      type: "verified",
      project_id: "visible",
      schedule_id: id,
    },
  ],
  waiver: [{ signed_at: "2026-01-01", signature_text: "private-evidence" }],
});
const fixture = () => ({
  id: "guest",
  project_id: project.id,
  name: "A guest",
  email: "guest@example.test",
  linked_user_id: null as string | null,
  slots: ["b", "a", "c"].map(slot),
});
let guest = fixture();
let visible = true;
let unavailable: "error" | "throw" | "missing" | "deleted" | null = null;
const calls: string[] = [];
const columns: string[] = [];
const account = {
  email: "other@example.test",
  email_confirmed_at: null as string | null,
};
mock.module("next/navigation", () => ({
  notFound() {
    throw new Error("missing");
  },
  redirect(url: string) {
    throw new Error("redirect:" + url);
  },
}));
mock.module("./AnonymousSignupClient", () => ({ default: () => null }));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    from(table: string) {
      calls.push("admin:" + table);
      const filters = new Map<string, string>();
      return {
        select(projection: string) {
          columns.push(projection);
          return this;
        },
        eq(key: string, value: string) {
          filters.set(key, value);
          return this;
        },
        maybeSingle() {
          return {
            error: null,
            data:
              filters.get("id") === "guest" && filters.get("token") === "valid"
                ? guest
                : null,
          };
        },
      };
    },
    auth: {
      admin: {
        getUserById: async (id: string) => {
          calls.push("account:" + id);
          if (unavailable === "throw") throw new Error("synthetic outage");
          if (unavailable === "missing")
            return { data: { user: null }, error: null };
          if (unavailable === "deleted")
            return {
              data: { user: null },
              error: { code: "user_not_found", status: 404 },
            };
          if (unavailable === "error")
            return { data: { user: account }, error: { status: 503 } };
          return { data: { user: account }, error: null };
        },
      },
    },
  }),
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from(table: string) {
      calls.push("viewer:" + table);
      return {
        select(projection: string) {
          columns.push(projection);
          return this;
        },
        eq(key: string, id: string) {
          expect([key, id]).toEqual(["id", "visible"]);
          return this;
        },
        single() {
          return { data: visible ? project : null, error: null };
        },
      };
    },
  }),
}));
const { default: Page } = await import("./page");
const load = async (token: string | string[] = "valid") =>
  (
    (await Page({
      params: Promise.resolve({ id: "guest" }),
      searchParams: Promise.resolve({ token }),
    })) as ReactElement<Props>
  ).props;

beforeEach(() => {
  calls.length = columns.length = 0;
  guest = fixture();
  visible = true;
  unavailable = null;
  account.email = "other@example.test";
  account.email_confirmed_at = null;
});

test("two scoped reads suffice even for many waiver slots and only issued certificates leave the server", async () => {
  guest.slots.push(...Array.from({ length: 100 }, (_, i) => slot("z" + i)));
  const props = await load(" valid ");
  expect(calls).toEqual(["admin:anonymous_signups", "viewer:projects"]);
  expect(columns[0]).toContain(
    "waiver_signatures_signup_project_fkey(signed_at)",
  );
  expect(columns[0]).toContain(
    "certificates_signup_id_fkey(id,type,project_id,schedule_id)",
  );
  expect(columns.join(" ")).not.toMatch(
    /\*|token|calendar_event|storage_path|signature_text|response_data|volunteer_comment/u,
  );
  expect(props.slots).toHaveLength(103);
  expect(props.project).not.toHaveProperty("schedule");
  expect(props.project).not.toHaveProperty("published");
  expect(props.slots[0].project_signup_id).toBe("a");
  expect(props.slots[0].certificateId).toBeUndefined();
  expect(props.slots[1].certificateId).toBe("award-b");
  expect(props.slots[1].waiverSignature).toEqual({ signed_at: "2026-01-01" });
  expect(JSON.stringify(props)).not.toMatch(
    /wrong-project|wrong-shift|unverified|private-evidence|award-a/u,
  );
});

test("ambiguous tokens stop before a query and wrong tokens never resolve a project", async () => {
  await expect(load(["first", "second"])).rejects.toThrow("missing");
  await expect(load("  ")).rejects.toThrow("missing");
  expect(calls).toEqual([]);
  await expect(load("other")).rejects.toThrow("missing");
  expect(calls).toEqual(["admin:anonymous_signups"]);
});

test("cross-project slots, hidden projects and transferred profiles fail closed", async () => {
  guest.slots[0].project_id = "other";
  await expect(load()).rejects.toThrow("missing");
  expect(calls).toEqual(["admin:anonymous_signups"]);
  guest = fixture();
  visible = false;
  guest.linked_user_id = "private-id";
  await expect(load()).rejects.toThrow("missing");
  expect(calls).not.toContain("account:private-id");
  guest.slots = [];
  await expect(load()).rejects.toThrow("redirect:/dashboard");
});

test("guest access cannot expose linked account IDs or a different account address", async () => {
  guest.linked_user_id = "private-id";
  const props = await load();
  expect(props.hasLinkedAccount).toBe(true);
  expect(props.verificationEmail).toBeNull();
  expect(JSON.stringify(props)).not.toMatch(/private-id|other@example/u);
  account.email = "GUEST@example.test";
  expect((await load()).verificationEmail).toBe(guest.email);
  account.email_confirmed_at = "2026-01-01";
  expect((await load()).verificationEmail).toBeNull();
});

test("unavailable account verification keeps the token receipt usable without exposing a linked account", async () => {
  guest.linked_user_id = "private-id";
  for (const failure of ["throw", "error"] as const) {
    unavailable = failure;
    const props = await load();
    expect(props.slots.length).toBeGreaterThan(0);
    expect(props.hasLinkedAccount).toBe(true);
    expect(props.verificationEmail).toBeNull();
    expect(props.linkedAccountVerified).toBeNull();
    expect(JSON.stringify(props)).not.toMatch(
      /private-id|other@example|synthetic outage/u,
    );
  }
});

test("a deleted or missing account never confirms an active link or exposes its identity", async () => {
  guest.linked_user_id = "private-id";
  for (const failure of ["missing", "deleted"] as const) {
    unavailable = failure;
    const props = await load();
    expect(props.slots.length).toBeGreaterThan(0);
    expect(props.hasLinkedAccount).toBe(false);
    expect(props.linkedAccountVerified).toBe(false);
    expect(props.verificationEmail).toBeNull();
    expect(JSON.stringify(props)).not.toMatch(
      /private-id|other@example|user_not_found/u,
    );
  }
});
