import { beforeEach, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { publishedProjectHref } from "@/lib/projects/outreach";

const projectId = "11111111-1111-4111-8111-111111111111";
const org = "22222222-2222-4222-8222-222222222222";
const viewer = "organizer";
type Row = Partial<Record<string, string | null>>;
let project: Row;
let membership: Row;
let user: { id: string } | null;

mock.module("server-only", () => ({}));
mock.module("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from(table: string) {
      const row =
        table === "projects"
          ? project
          : table === "organization_members"
            ? membership
            : null;
      if (!row) throw new Error(`Unexpected table ${table}`);
      const filters = new Map<string, unknown>();
      return {
        select() {
          return this;
        },
        eq(field: string, value: unknown) {
          filters.set(field, value);
          return this;
        },
        maybeSingle: async () => ({
          data: [...filters].every(([field, value]) => row[field] === value)
            ? row
            : null,
          error: null,
        }),
      };
    },
  }),
}));

const { default: PublishedProjectPage } = await import("./page");
const load = (query: { org?: string; audience?: string | string[] } = {}) =>
  PublishedProjectPage({
    params: Promise.resolve({ id: projectId }),
    searchParams: Promise.resolve(query),
  });

beforeEach(() => {
  user = { id: viewer };
  project = {
    id: projectId,
    title: "Fictional cleanup",
    organization_id: org,
    workflow_status: "published",
  };
  membership = {
    user_id: viewer,
    organization_id: org,
    status: "active",
    role: "admin",
  };
});

describe("organization email after publication", () => {
  test("the finish page takes the published project's ID and preselects only the requested groups", async () => {
    const href = publishedProjectHref(projectId, org, [
      "attendees",
      "contacts",
      "contacts",
      "unknown",
    ]);
    const url = new URL(href, "https://example.org");
    expect(url.pathname).toBe(`/projects/${projectId}/published`);
    expect(url.searchParams.getAll("audience")).toEqual([
      "attendees",
      "contacts",
    ]);
    const html = renderToStaticMarkup(
      await load({
        org: url.searchParams.get("org")!,
        audience: url.searchParams.getAll("audience"),
      }),
    );
    expect(html).toContain(`action="/organization/${org}/outreach"`);
    expect(html).toContain('method="get"');
    expect(html).toContain(`name="project" value="${projectId}"`);
    const boxes = (html.match(/<input\b[^>]*>/gu) ?? []).filter((input) =>
      input.includes('name="audience"'),
    );
    expect(boxes).toHaveLength(3);
    expect(
      boxes
        .filter((box) => box.includes('checked=""'))
        .map((box) => box.match(/value="([^"]+)"/u)?.[1]),
    ).toEqual(["attendees", "contacts"]);
    expect(html).toContain("Review email");
    expect(html).toContain(`href="/projects/${projectId}"`);
  });

  test("an idempotent retry cannot reuse choices from another organization's project", async () => {
    const html = renderToStaticMarkup(
      await load({ org: "other", audience: "members" }),
    );
    expect(html).toContain(`action="/organization/${org}/outreach"`);
    expect(html).not.toMatch(/<input\b[^>]*checked=""/u);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Review email/u);
  });

  test("staff, members, former admins, other organizations' admins and signed-out visitors return to the project", async () => {
    for (const changes of [
      { role: "staff" },
      { role: "member" },
      { status: "inactive" },
      { status: "invited" },
      { organization_id: "another-org" },
      { user_id: "another-user" },
    ]) {
      const saved = membership;
      membership = { ...membership, ...changes };
      await expect(load({ org, audience: "members" })).rejects.toThrow(
        `redirect:/projects/${projectId}`,
      );
      membership = saved;
    }
    user = null;
    await expect(load()).rejects.toThrow(`redirect:/projects/${projectId}`);
  });

  test("personal and unpublished projects never offer outreach, even with a supplied organization", async () => {
    expect(publishedProjectHref(projectId, null, ["contacts"])).toBe(
      `/projects/${projectId}`,
    );
    for (const changes of [
      { organization_id: null },
      { workflow_status: "draft" },
      { workflow_status: "pending_review" },
    ]) {
      const saved = project;
      project = { ...project, ...changes };
      await expect(load({ org, audience: "contacts" })).rejects.toThrow(
        `redirect:/projects/${projectId}`,
      );
      project = saved;
    }
  });
});
