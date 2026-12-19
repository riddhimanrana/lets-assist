import { expect, mock, test } from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  filterOrganizations,
  indexOrganizations,
  initialDirectoryFilters,
} from "@/lib/organization/directory";

mock.module("server-only", () => ({}));
const { readOrganizationDirectory, readDirectoryMemberships } =
  await import("./directory-read");

function directory(off = false) {
  const reads: string[] = [];
  const club = {
    id: "riverside",
    name: "Café Riverside",
    username: "riverside",
    description: "Food rescue",
    type: "school",
    show_members_publicly: true,
    public_member_count: 5,
    verified: true,
    created_at: "2026-01-02",
  };
  const groups = [
    club,
    {
      ...club,
      id: "garden",
      username: "garden",
      name: "Community Garden",
      description: "Plant vegetables",
      type: "nonprofit",
      verified: false,
      created_at: "2026-03-02",
      show_members_publicly: false,
      public_member_count: 0,
    },
    {
      ...club,
      id: "chapter",
      username: "dvhs-csf",
      name: "Demo chapter",
      created_at: "2026-02-02",
    },
  ];
  const seats = [
    {
      id: "1",
      organization_id: "riverside",
      role: "staff",
      status: "active",
      user_id: "viewer",
    },
    {
      id: "2",
      organization_id: "garden",
      role: "admin",
      status: "inactive",
      user_id: "viewer",
    },
    {
      id: "3",
      organization_id: "garden",
      role: "admin",
      status: "active",
      user_id: "other",
    },
    {
      id: "4",
      organization_id: "chapter",
      role: "member",
      status: "active",
      user_id: "viewer",
    },
  ];
  const client = {
    from(table: string) {
      reads.push(table);
      let data: Record<string, unknown>[] =
        table === "organization_public_read_model" ? groups : seats;
      const query = {
        select(value: string) {
          expect(value).not.toMatch(/\*|domain|join_code|invitation|token/u);
          return query;
        },
        eq(k: string, v: string) {
          data = data.filter((row) => row[k] === v);
          return query;
        },
        order() {
          data = [...data].sort((a, b) =>
            String(a.id).localeCompare(String(b.id)),
          );
          return query;
        },
        limit() {
          return query;
        },
        then(resolve: (value: unknown) => void) {
          resolve({
            data,
            count: data.length,
            error: off ? { code: "offline" } : null,
          });
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { client, reads };
}

test("one card read and one active membership read suffice without exposing another viewer's roles", async () => {
  const { client, reads } = directory();
  const [cards, seats] = await Promise.all([
    readOrganizationDirectory(client, false),
    readDirectoryMemberships(client, "viewer"),
  ]);
  expect(reads).toEqual([
    "organization_public_read_model",
    "organization_members",
  ]);
  expect(cards.find((org) => org.id === "garden")?.memberCount).toBeNull();
  expect(cards.find((org) => org.id === "riverside")?.memberCount).toBe(5);
  const index = indexOrganizations(cards, seats);
  const find = (options: Partial<typeof initialDirectoryFilters>) =>
    filterOrganizations(index, { ...initialDirectoryFilters, ...options });
  expect(find({}).userOrgs.map((row) => row.org.id)).toEqual([
    "chapter",
    "riverside",
  ]);
  expect(find({}).otherOrgs.map((row) => row.org.id)).toEqual(["garden"]);
  expect(find({ managing: true }).userOrgs.map((row) => row.org.id)).toEqual([
    "riverside",
  ]);
  expect(find({ managing: true }).otherOrgs).toEqual([]);
  expect(find({ verified: true }).otherOrgs).toEqual([]);
  expect(find({ search: " cafe " }).userOrgs[0].org.name).toBe(
    "Café Riverside",
  );
  expect(find({ search: "@garden" }).otherOrgs[0].org.id).toBe("garden");
  expect(find({ search: "@vegetables" }).otherOrgs).toEqual([]);
  expect(
    find({
      search: "educational",
      type: "school",
      sort: "oldest",
    }).userOrgs.map((row) => row.org.id),
  ).toEqual(["riverside", "chapter"]);
  expect(find({ search: "cafe", type: "nonprofit" }).userOrgs).toEqual([]);
  expect(cards.map((row) => row.id)).toEqual([
    "chapter",
    "garden",
    "riverside",
  ]);
});

test("a dedicated chapter fixture is filtered in the read and a failed lookup cannot masquerade as empty", async () => {
  expect(
    (await readOrganizationDirectory(directory().client, true)).map(
      (row) => row.username,
    ),
  ).toEqual(["dvhs-csf"]);
  const offline = directory(true).client;
  await expect(readOrganizationDirectory(offline, false)).rejects.toThrow();
  await expect(readDirectoryMemberships(offline, "viewer")).rejects.toThrow();
});
