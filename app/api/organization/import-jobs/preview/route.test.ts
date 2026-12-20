import { beforeEach, expect, mock, test } from "bun:test";
import { contactImportError } from "@/lib/organization/contact-import-parser";

let role: string | null = "admin";
let signedIn = true;
const reads = new Set<string>();
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({ user: signedIn ? { id: "organizer" } : null }),
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from(name: string) {
      expect(name).toBe("organization_members");
      const read = {
        select: () => read,
        eq(key: string, value: string) {
          reads.add(key + "=" + value);
          return read;
        },
        maybeSingle: async () => ({
          data: role ? { role, status: "active" } : null,
          error: null,
        }),
      };
      return read;
    },
  }),
}));
const { POST } = await import("./route");
function preview(csv: string) {
  const body = new FormData();
  body.set("organizationId", "school");
  body.set("file", new File([csv], "roster.csv", { type: "text/csv" }));
  return POST(
    new Request("http://localhost/api/organization/import-jobs/preview", {
      method: "POST",
      body,
    }),
  );
}
beforeEach(() => {
  role = "admin";
  signedIn = true;
  reads.clear();
});
test("access is checked before parsing and no invitation writer is needed", async () => {
  signedIn = false;
  expect((await preview("")).status).toBe(401);
  expect(reads.size).toBe(0);
  signedIn = true;
  for (const viewer of [null, "member", "staff"]) {
    role = viewer;
    expect((await preview("")).status).toBe(403);
  }
  expect([...reads].sort()).toEqual([
    "organization_id=school",
    "status=active",
    "user_id=organizer",
  ]);
});
test("a private preview samples unique mailboxes and row numbers without exposing imported profile data", async () => {
  const valid = Array.from(
    { length: 12 },
    (_, i) => `student${i}@example.org,Private Name,Personal Note`,
  );
  const result = await preview(
    [
      "email,name,notes",
      ...valid,
      "BAD,Wrong,Other",
      "STUDENT0@example.org,Duplicate,More",
    ].join("\n"),
  );
  expect(result.status).toBe(200);
  expect(result.headers.get("cache-control")).toContain("no-store");
  const value = await result.json();
  expect(value.summary).toMatchObject({
    validRows: 12,
    duplicateRows: 1,
    invalidRows: 2,
  });
  expect(value.sample).toHaveLength(10);
  expect(value.sample[0]).toEqual({
    rowNumber: 2,
    email: "student0@example.org",
  });
  expect(value.invalidRowNumbers).toEqual([14, 15]);
  expect(JSON.stringify(value)).not.toMatch(
    /BAD|Private|Personal|Other|Duplicate/,
  );
});
test("ambiguous columns give actionable feedback and low-level parser errors stay private", async () => {
  const result = await preview(
    "email,email address\na@example.org,b@example.org",
  );
  expect(result.status).toBe(400);
  expect((await result.json()).error).toContain("Multiple email columns");
  expect(contactImportError(new Error("secret data"))).not.toContain("secret");
});
