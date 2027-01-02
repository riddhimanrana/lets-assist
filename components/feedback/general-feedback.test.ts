import { beforeEach, expect, mock, test } from "bun:test";

type Row = Record<string, string | null>;
let rows: Row[];
let confirmed: Row | null;
let lost: boolean;
const query = {
  insert: async (row: Row) => {
    if (rows.some((prev) => prev.id === row.id))
      return { error: { code: "23505" } };
    rows.push(row);
    if (lost) throw new Error("Response lost");
    return { error: null };
  },
  select: () => query,
  eq: () => query,
  single: async () => ({ data: confirmed, error: null }),
};
mock.module("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => {
      expect(table).toBe("feedback");
      return query;
    },
  }),
}));
const { createFeedbackWriter } = await import("./general-feedback");
const input = {
  userId: "fixture",
  email: "team@example.test",
  section: "idea" as const,
  title: "Calendar",
  message: "  Support calendars.  ",
};

beforeEach(() => {
  rows = [];
  confirmed = null;
  lost = false;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      location: { href: "https://lets-assist.com/contact?code=secret#private" },
    },
  });
});

test("overlapping submits create one record and remove sensitive navigation details", async () => {
  const save = createFeedbackWriter();
  await Promise.all([save(input), save(input)]);
  expect(rows).toHaveLength(1);
  expect(rows[0].page_path).toBe("/contact");
  expect(rows[0].feedback).toBe("Support calendars.");
  expect(rows[0]).not.toHaveProperty("metadata");
  expect(JSON.stringify(rows)).not.toContain("secret");
});

test("a retry after a lost response requires a matching visible row", async () => {
  const save = createFeedbackWriter();
  lost = true;
  await expect(save(input)).rejects.toThrow("Response lost");
  lost = false;
  await expect(save(input)).rejects.toEqual({ code: "23505" });
  confirmed = { ...rows[0], user_id: "other" };
  await expect(save(input)).rejects.toEqual({ code: "23505" });
  confirmed = { ...rows[0], feedback: "different" };
  await expect(save(input)).rejects.toEqual({ code: "23505" });
  confirmed = rows[0];
  await save(input);
  expect(rows).toHaveLength(1);
  await save({ ...input, message: "A different message" });
  expect(rows).toHaveLength(2);
  expect(rows[0].id).not.toBe(rows[1].id);
});

test("a private page contributes no path to feedback", async () => {
  window.location.href =
    "https://lets-assist.com/organization/private-club/join?code=secret";
  await createFeedbackWriter()(input);
  expect(rows[0].page_path).toBeNull();
});
