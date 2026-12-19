import { describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { Organization, Project } from "@/types";

mock.module("next/navigation", () => ({
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  useSearchParams: () => new URLSearchParams(),
}));
mock.module("@/app/organization/actions", () => ({
  previewOrganizationJoin: async () => {
    throw new Error("Rendering must not check a join code");
  },
  joinOrganization: async () => {
    throw new Error("Rendering must not join an organization");
  },
  leaveOrganization: async () => {
    throw new Error("Rendering must not leave an organization");
  },
}));
mock.module("@/app/organization/create/actions", () => ({
  getOrganizationJoinCode: async () => {
    throw new Error("Rendering must not read the join code");
  },
  regenerateJoinCode: async () => {
    throw new Error("Rendering must not regenerate a code");
  },
}));
mock.module("@/app/organization/[id]/server/setup-checklist-mutations", () => ({
  setOrganizationSetupChecklistDismissed: async () => {
    throw new Error("Rendering must not dismiss the checklist");
  },
}));

const { default: OrganizationHeader } = await import("./OrganizationHeader");
const { OrganizationOverviewTab } = await import("./OrganizationOverviewTab");
const { default: OrganizationSetupChecklist } =
  await import("./OrganizationSetupChecklist");
const { default: ProjectsTab } =
  await import("@/app/organization/[id]/ProjectsTab");
const { Tabs } = await import("@/components/ui/tabs");

const organization = {
  id: "org-1",
  name: "Fictional Food Bank",
  username: "fictional-food-bank",
  description: "We run weekend food drives.",
  website: "example.org",
  type: "nonprofit",
  verified: true,
} as Organization & { website?: string | null };

function project(overrides: Partial<Project>): Project {
  return {
    id: "project-1",
    title: "Weekend food drive",
    description: "<p>Sort and pack donations.</p>",
    location: "Community hall",
    event_type: "oneTime",
    schedule: {
      oneTime: {
        date: "2099-03-14",
        startTime: "09:00",
        endTime: "12:00",
        volunteers: 10,
      },
    },
    status: "upcoming",
    created_at: "2020-01-02T00:00:00.000Z",
    ...overrides,
  } as Project;
}

const header = (props: {
  userRole: string | null;
  compact?: boolean;
  showInviteAction?: boolean;
  showProjectAction?: boolean;
  headingLevel?: 1 | 2;
}) =>
  renderToStaticMarkup(
    <OrganizationHeader
      organization={organization}
      memberCount={12}
      {...props}
    />,
  );

const inTabs = (node: ReactElement) =>
  renderToStaticMarkup(<Tabs value="overview">{node}</Tabs>);

describe("organization header", () => {
  test("shows identity and one meta line", () => {
    const html = header({ userRole: null });
    expect(html).toContain("Fictional Food Bank");
    expect(html).toContain("Verified organization");
    expect(html).toContain("Nonprofit");
    expect(html).toContain("@fictional-food-bank");
    expect(html).toContain('href="https://example.org"');
    expect(html).toContain("12 listed members");
    expect(header({ userRole: "member" })).toContain("12 members");
  });

  test("one primary action per role, with Join as a button and New project as a link", () => {
    for (const compact of [false, true]) {
      for (const userRole of [null, "member", "staff", "admin"]) {
        const html = header({ userRole, compact });
        const primary = (html.match(/<(?:button|a)\b[^>]*>/gu) ?? []).filter(
          (tag) => tag.includes("bg-primary "),
        );
        if (userRole === "member") {
          expect(primary).toHaveLength(0);
          continue;
        }
        expect(primary).toHaveLength(1);
        if (userRole === null) {
          expect(primary[0]).toStartWith("<button");
          expect(html).toContain("Join");
        } else {
          expect(primary[0]).toStartWith("<a ");
          expect(primary[0]).toContain('href="/projects/create?org=org-1"');
          expect(primary[0]).not.toContain('role="button"');
          expect(html).not.toContain(">Join<");
        }
      }
    }
  });

  test("a visitor gets Join and Share, and no member menu", () => {
    const html = header({ userRole: null });
    expect(html).toContain("Join");
    expect(html).toContain("Share");
    expect(html).not.toContain("New project");
    expect(html).not.toContain("Invite");
    expect(html).not.toContain("More organization actions");
  });

  test("a member gets Share and the menu that holds Leave", () => {
    const html = header({ userRole: "member" });
    expect(html).toContain("Share");
    expect(html).toContain('aria-label="More organization actions"');
    expect(html).not.toContain("New project");
    expect(html).not.toContain("Invite");
    expect(html).not.toContain(">Join<");
  });

  test("staff get New project but not Invite", () => {
    const html = header({ userRole: "staff" });
    expect(html).toContain('href="/projects/create?org=org-1"');
    expect(html).not.toMatch(/<a\b[^>]*role="button"/);
    expect(html).toContain("New project");
    expect(html).not.toContain("Invite");
  });

  test("an admin gets New project, Invite, Share and the menu", () => {
    const html = header({ userRole: "admin" });
    expect(html).toContain("New project");
    expect(html).toContain("Invite");
    expect(html).toContain("Share");
    expect(html).toContain('aria-label="More organization actions"');
  });

  test("the compact variant honours hidden Invite and New project", () => {
    const html = header({
      userRole: "admin",
      compact: true,
      showInviteAction: false,
      showProjectAction: false,
    });
    expect(html).toContain("Fictional Food Bank");
    expect(html).toContain("Share");
    expect(html).toContain('aria-label="More organization actions"');
    expect(html).not.toContain("New project");
    expect(html).not.toContain("Invite");
  });

  for (const compact of [false, true]) {
    const layout = compact ? "compact" : "generic";

    test(`the ${layout} header names the organization in one h1 by default`, () => {
      const html = header({ userRole: "admin", compact });
      expect(html.match(/<h1\b/gu)).toHaveLength(1);
      expect(html).not.toMatch(/<h2\b/u);
      expect(html).toMatch(/<h1\b[^>]*>(?:<span[^>]*>)?Fictional Food Bank/u);
    });

    test(`the ${layout} header moves that name to an h2 when embedded`, () => {
      const html = header({ userRole: "admin", compact, headingLevel: 2 });
      expect(html.match(/<h2\b/gu)).toHaveLength(1);
      expect(html).not.toMatch(/<h1\b/u);
      expect(html).toMatch(/<h2\b[^>]*>(?:<span[^>]*>)?Fictional Food Bank/u);

      // Only the tag changes: same classes, name, verified mark and actions.
      const asH1 = header({ userRole: "admin", compact }).replace(
        /(<\/?)h1\b/gu,
        "$1h2",
      );
      expect(html).toBe(asH1);
    });
  }
});

// Source check only: the mock section pulls in charts, dialogs and the tab
// module graph, so nothing renders it in a unit process yet.
describe("landing organization mock", () => {
  test("asks the header for an h2 and stays on the generic layout", () => {
    const section = readFileSync(
      new URL(
        "../../app/(landing)/_components/OrgToolingSection.tsx",
        import.meta.url,
      ),
      "utf8",
    );
    const usage = section.slice(
      section.indexOf("<OrganizationHeader"),
      section.indexOf("<OrganizationTabs"),
    );
    expect(usage).toContain("headingLevel={2}");
    expect(usage).not.toContain("compact");
  });

  test("the example retains its fictional identity without a dead website link or verified mark", async () => {
    const { mockOrganization: sample } =
      await import("@/app/(landing)/_components/organization-demo-data");
    expect(sample).toMatchObject({
      website: null,
      verified: false,
      name: "San Ramon City Alliance",
      username: "sanramon",
      logo_url: "/logos/sanramon.jpg",
    });
    expect(sample.description).toContain(
      "no connection to the City of San Ramon",
    );
    expect(JSON.stringify(sample)).not.toContain(".gov");
  });

  test("the demo stays identifiable without the repeated fictional banner", () => {
    const intro = readFileSync(
      new URL(
        "../../app/(landing)/_components/OrgToolingIntro.tsx",
        import.meta.url,
      ),
      "utf8",
    );
    expect(intro).not.toContain("Fictional organization demo");
    expect(intro).toContain("Interactive organization demo");
    expect(intro).toContain("Your organization dashboard");
    expect(intro).not.toContain("SignUpGenius");
  });
});

describe("organization overview tab", () => {
  const overview = (props: {
    projects: Project[];
    userRole: string | null;
    projectsHref?: string;
    currentUserId?: string;
    organizerTools?: boolean;
    showProjectSummary?: boolean;
    memberCount?: number | null;
    totalHours?: number | null;
    demoAdminToolsContent?: ReactElement;
  }) =>
    inTabs(
      <OrganizationOverviewTab
        organization={organization}
        organizationCreatedLabel="January 1, 2025"
        memberCount={12}
        totalHours={48.5}
        pluginOverviewExtensions={[]}
        {...props}
      />,
    );

  test("organizers can reach setup, email and management for their own group", () => {
    const html = overview({
      projects: [
        project({
          organization_id: "org-1",
          visibility: "unlisted",
          pause_signups: true,
        }),
      ],
      currentUserId: "viewer",
      userRole: "admin",
      organizerTools: true,
    });
    for (const path of [
      "settings?section=plugins",
      "settings?section=integrations",
      "settings?section=invitations",
      "outreach",
    ]) {
      expect(html).toContain(
        `href="/organization/fictional-food-bank/${path}"`,
      );
    }
    for (const path of ["attendance", "hours", "signups"])
      expect(html).toContain(`href="/projects/project-1/${path}"`);
    expect(html).toContain("Unlisted · Signups paused");
    expect(html).toContain("Mar 14, 2099");
  });

  test("management is scoped to creator, admin, or eligible staff", () => {
    const display = (
      role: string,
      canDelegate: boolean,
      group = "org-1",
      creator = "other",
    ) =>
      overview({
        projects: [
          project({
            organization_id: group,
            creator_id: creator,
            can_be_managed_by_staff: canDelegate,
          }),
        ],
        currentUserId: "viewer",
        userRole: role,
      });
    const shortcut = "/projects/project-1/signups";
    expect(display("staff", false)).not.toContain(shortcut);
    expect(display("member", true)).not.toContain(shortcut);
    expect(display("staff", true)).toContain(shortcut);
    expect(display("member", false, "org-1", "viewer")).toContain(shortcut);
    expect(display("admin", true, "different")).not.toContain(shortcut);
    expect(display("admin", true)).not.toContain("Organizer tools");
  });

  test("private stats and plugin-owned project views never appear as zero", () => {
    const html = overview({
      projects: [],
      showProjectSummary: false,
      memberCount: null,
      totalHours: null,
      userRole: null,
    });
    expect(html).not.toContain(">Members<");
    expect(html).not.toContain("0.0h");
    expect(html).not.toContain("No projects to display");
    expect(html).not.toContain(">Upcoming<");
  });

  test("leads with the stats strip and hides Cancelled at zero", () => {
    const html = overview({
      projects: [project({})],
      userRole: null,
      projectsHref: "?tab=projects",
    });
    for (const label of [
      "Listed members",
      "Verified hours",
      "12 months · public projects",
      "Projects",
      "Upcoming",
      "Completed",
    ]) {
      expect(html).toContain(label);
    }
    expect(html).toContain("48.5h");
    expect(html).not.toContain("Cancelled");
    expect(html).not.toContain("Last 6 months");
  });

  test("counts cancelled projects once there are any", () => {
    const html = overview({
      projects: [project({}), project({ id: "p2", status: "cancelled" })],
      userRole: null,
    });
    expect(html).toContain("Cancelled");
  });

  test("keeps completed and cancelled badges compact beside recent project titles", () => {
    const html = overview({
      projects: [
        project({ id: "completed", status: "completed" }),
        project({ id: "cancelled", status: "cancelled" }),
      ],
      userRole: null,
    });
    expect(
      html.match(/data-slot="item-actions"[^>]*class="[^"]*shrink-0/g) ?? [],
    ).toHaveLength(2);
    const badges = [
      ...html.matchAll(/<span[^>]*data-slot="badge"[^>]*>[\s\S]*?<\/span>/gu),
    ].map((match) => match[0]);
    expect(badges).toHaveLength(2);
    for (const badge of badges) {
      const names = /class="([^"]*)"/u.exec(badge)?.[1].split(/\s+/u) ?? [];
      expect(names).toEqual(
        expect.arrayContaining(["whitespace-nowrap", "shrink-0", "py-0"]),
      );
      // Quiet flat status tints, never the glossy primary badge.
      expect(badge).not.toContain("--button-primary-gloss");
      expect(badge).not.toContain("--control-gloss");
      expect(badge).toContain('aria-hidden="true"');
    }
    // The fixture date is in the future, so its status derives as Upcoming.
    expect(badges[0]).toContain('data-variant="info"');
    expect(badges[0]).toContain("Upcoming");
    expect(badges[1]).toContain('data-variant="destructive"');
    expect(badges[1]).toContain("bg-destructive/10");
    expect(badges[1]).toContain("Cancelled");
  });

  test("a long recent project title shrinks instead of wrapping the status", () => {
    const html = overview({
      projects: [
        project({
          title: "Supercalifragilisticexpialidociousfoodbankdriveweekend",
          status: "completed",
        }),
      ],
      userRole: null,
    });
    const row = /<a[^>]*data-slot="item"[^>]*>/u.exec(html)?.[0] ?? "";
    const names = /class="([^"]*)"/u.exec(row)?.[1].split(/\s+/u) ?? [];
    expect(names).toContain("flex-nowrap");
    expect(names).not.toContain("flex-wrap");
    expect(html).toContain("wrap-break-word");
  });

  test("lists recent projects with a link to the full list", () => {
    const html = overview({
      projects: [project({})],
      userRole: null,
      projectsHref: "?tab=projects",
    });
    expect(html).toContain('href="/projects/project-1"');
    expect(html).toContain("Weekend food drive");
    expect(html).toContain("Community hall");
    expect(html).toContain('href="?tab=projects"');
    expect(html).toContain("View all");
  });

  // Whether a long title reads in full beside the badge at 320 and 390 is a
  // browser measurement. This holds the classes that allow it.
  test("a recent project title wraps to two lines on a phone", () => {
    const html = overview({
      projects: [project({ title: "Downtown Summer Market Support" })],
      userRole: null,
    });
    const title =
      /<span class="([^"]*)">Downtown Summer Market Support<\/span>/u.exec(
        html,
      );
    expect(title).not.toBeNull();
    const names = (title?.[1] ?? "").split(/\s+/u);

    expect(names).toEqual(
      expect.arrayContaining(["min-w-0", "line-clamp-2", "sm:line-clamp-1"]),
    );
    expect(names).not.toContain("truncate");
    // The row is still a link to the project, with its location under it.
    expect(html).toContain('href="/projects/project-1"');
    expect(html).toContain("Community hall");
  });

  test("shows an empty state, with New project only for staff and admins", () => {
    const visitor = overview({ projects: [], userRole: null });
    expect(visitor).toContain("No projects to display");
    expect(visitor).not.toContain("New project");

    const staff = overview({ projects: [], userRole: "staff" });
    expect(staff).toContain("No projects to display");
    expect(staff).toContain('href="/projects/create?org=org-1"');
  });

  test("keeps About and drops the role action card", () => {
    const html = overview({ projects: [], userRole: "admin" });
    expect(html).toContain("We run weekend food drives.");
    expect(html).toContain("January 1, 2025");
    for (const removed of [
      "Admin Tools",
      "Staff Actions",
      "Member Actions",
      "Apply for Verification",
      "Quick Stats",
    ]) {
      expect(html).not.toContain(removed);
    }
  });

  test("keeps the demo admin slot for admins only", () => {
    const slot = <button type="button">Demo marketplace</button>;
    expect(
      overview({
        projects: [],
        userRole: "admin",
        demoAdminToolsContent: slot,
      }),
    ).toContain("Demo marketplace");
    expect(
      overview({
        projects: [],
        userRole: "member",
        demoAdminToolsContent: slot,
      }),
    ).not.toContain("Demo marketplace");
  });
});

describe("organization projects tab", () => {
  const tab = (props: {
    projects: Project[];
    userRole: string | null;
    showCreateAction?: boolean;
  }) => renderToStaticMarkup(<ProjectsTab organizationId="org-1" {...props} />);

  test("shows the event date rather than the created date", () => {
    const html = tab({ projects: [project({})], userRole: null });
    expect(html).toContain("Mar 14, 2099");
    expect(html).not.toContain("Created");
    expect(html).not.toContain("2020");
    expect(html).toContain("Sort and pack donations.");
    expect(html).toContain("1 project");
  });

  test("survives a project with a malformed schedule", () => {
    const html = tab({
      projects: [project({ schedule: {} as Project["schedule"] })],
      userRole: null,
    });
    expect(html).toContain("Weekend food drive");
    expect(html).toContain("Community hall");
  });

  test("labels the status filter in full words with counts", () => {
    const html = tab({ projects: [project({})], userRole: null });
    for (const label of [
      "All",
      "Upcoming",
      "In progress",
      "Completed",
      "Cancelled",
    ]) {
      expect(html).toContain(label);
    }
    expect(html).toContain('aria-label="Filter projects by status"');
    expect(html).toContain('aria-label="Search projects"');
  });

  test("leaves New project to the page header unless asked to show it", () => {
    const projects = [project({})];
    expect(tab({ projects, userRole: "admin" })).not.toContain("New project");
    expect(
      tab({ projects, userRole: "admin", showCreateAction: true }),
    ).toContain("New project");
    expect(
      tab({ projects, userRole: "member", showCreateAction: true }),
    ).not.toContain("New project");
  });

  test("offers New project in the empty state to staff and admins only", () => {
    const visitor = tab({ projects: [], userRole: null });
    expect(visitor).toContain("No projects to display");
    expect(visitor).not.toContain("New project");
    expect(tab({ projects: [], userRole: "staff" })).toContain(
      'href="/projects/create?org=org-1"',
    );
  });
});

describe("organization setup checklist", () => {
  test("keeps progress, the steps and the dismiss control", () => {
    const html = renderToStaticMarkup(
      <OrganizationSetupChecklist
        organizationId="org-1"
        checklist={{
          shouldShow: true,
          isComplete: false,
          completedCount: 1,
          totalCount: 3,
          items: [
            {
              id: "details",
              title: "Add organization details",
              description: "Logo, description and type.",
              href: "/organization/fictional-food-bank/settings",
              complete: true,
            },
            {
              id: "invite",
              title: "Invite your team",
              description: "Invite staff.",
              href: "/organization/fictional-food-bank/settings?section=invitations",
              complete: false,
            },
            {
              id: "project",
              title: "Create a project",
              description: "Publish your first project.",
              href: "/projects/create?org=org-1",
              complete: false,
            },
          ],
        }}
      />,
    );
    expect(html).toContain('id="organization-setup-heading"');
    expect(html).toContain('aria-labelledby="organization-setup-heading"');
    expect(html).toContain("1 of 3 done");
    expect(html).toContain('aria-label="Hide the setup checklist"');
    expect(html).toContain(
      'aria-label="Setup progress: 1 of 3 steps complete"',
    );
    expect(html).toContain('href="/organization/fictional-food-bank/settings"');
    expect(html.match(/aria-current="step"/gu)).toHaveLength(1);
    expect(html).toContain("Not started");
    expect(html).toContain("Complete");
  });
});
