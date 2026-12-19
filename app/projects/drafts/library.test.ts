import { expect, test } from "bun:test";
import { readDraftLibrary, readRecentDrafts } from "./library";

const id = (n: number) =>
  `aaaabbbb-0001-4000-8000-${String(n).padStart(12, "0")}`;
type Client = Parameters<typeof readDraftLibrary>[0];

function mockDatabase(size: number, unreachable = false) {
  const rows = Array.from({ length: size }, (_, index) => ({
    id: id(index),
    title: "Saved draft",
    form_title: `  Planned shift ${index}  `,
    updated_at: new Date(Date.UTC(2026, 0, 1, 1, index)).toISOString(),
    event_type: "oneTime",
    one_time: "2099-05-22",
    organization_id:
      index === 0
        ? "bad),id.gt.0"
        : index === 1
          ? "personal"
          : id(index % 201).toUpperCase(),
    description: "<p>Park</p><p>cleanup</p>",
    location: " Riverside ",
    privateTag: "not-for-the-browser",
  }));
  const fields: string[] = [];
  const pages: string[] = [];
  const lookups: string[][] = [];
  const db = {
    from(table: string) {
      let after = "";
      let count = false;
      let limit = 0;
      let latest = false;
      let owner = "";
      const query = {
        select(projection: string, options?: { count?: string }) {
          fields.push(projection);
          count = options?.count === "exact";
          return query;
        },
        eq(field: string, value: string) {
          expect(field).toBe("user_id");
          owner = value;
          return query;
        },
        gt(field: string, cursor: string) {
          expect(field).toBe("id");
          after = cursor;
          return query;
        },
        order(field: string) {
          if (field === "updated_at") latest = true;
          return query;
        },
        limit(n: number) {
          limit = n;
          return query;
        },
        async in(field: string, keys: string[]) {
          expect(table).toBe("organizations");
          expect(field).toBe("id");
          lookups.push(keys);
          if (unreachable) return { error: { code: "42501" }, data: null };
          return {
            error: null,
            data: keys
              .filter((k) => k !== id(4))
              .map((k) => ({ id: k, name: "Group " + k.slice(-3) })),
          };
        },
        then(resolve: (r: unknown) => void) {
          expect(table).toBe("project_drafts");
          expect(owner).toBe("viewer");
          pages.push(after);
          const ordered = latest ? rows.toReversed() : rows;
          resolve({
            error: null,
            data: ordered.filter((r) => r.id > after).slice(0, limit),
            count: count ? size : null,
          });
        },
      };
      return query;
    },
  } as unknown as Client;
  return { db, fields, pages, lookups };
}

test("the library follows all owner-scoped cursors, batches valid organization ids and returns only small previews", async () => {
  const { db, fields, pages, lookups } = mockDatabase(1021);
  const drafts = await readDraftLibrary(db, "viewer");
  expect(pages).toEqual(["", id(249), id(499), id(749), id(999)]);
  expect(lookups.map((batch) => batch.length)).toEqual([75, 75, 51]);
  expect(new Set(lookups.flat()).size).toBe(201);
  expect(lookups.flat().every((key) => key.startsWith("aaaabbbb-"))).toBe(true);
  expect(drafts).toHaveLength(1021);
  expect(drafts?.[0]).toMatchObject({
    id: id(1020),
    title: "Planned shift 1020",
    description: "Park cleanup",
    location: "Riverside",
    schedule: "May 22, 2099",
    organization: { name: "Group 015" },
  });
  expect(drafts?.at(-1)?.organization?.name).toBe("Organization unavailable");
  expect(drafts?.at(-2)?.organization).toBeNull();
  expect(drafts?.at(-5)?.organization?.name).toBe("Organization unavailable");
  expect(fields.join(",")).not.toMatch(
    /\*|(?:^|,)draft_data(?:,|$)|waiver|attachment/u,
  );
  expect(JSON.stringify(drafts)).not.toContain("not-for-the-browser");
});

test("the editor asks for twelve recent previews, with a total and no description or organization fetch", async () => {
  const { db, fields, pages, lookups } = mockDatabase(1021);
  const result = await readRecentDrafts(db, "viewer");
  expect(result?.total).toBe(1021);
  expect(result?.items).toHaveLength(12);
  expect(result?.items[0].id).toBe(id(1020));
  expect(fields.join(",")).not.toMatch(
    /\*|description|waiver|attachment|schedule(?:,|$)/u,
  );
  expect(pages).toEqual([""]);
  expect(lookups).toHaveLength(0);
});

test("a failed name lookup never labels an organization project as personal", async () => {
  expect(await readDraftLibrary(mockDatabase(3, true).db, "viewer")).toBeNull();
});
