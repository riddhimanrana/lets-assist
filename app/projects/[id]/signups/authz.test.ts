import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  activeOrganizationRole,
  canManageProjectAccess,
} from "@/lib/projects/management-access";

/**
 * The signups surface reads its roster with the admin client, so its gate is
 * the only thing standing between an organization member and a project's
 * volunteer contact details. It must therefore apply exactly the policy that
 * gates moderating the roster: canManageProjectAccess plus an active
 * membership. The structural tests pin the call sites so a future edit cannot
 * quietly reintroduce a role-name shortcut; the decision table pins what that
 * policy actually decides.
 */

const rosterLoaderSource = readFileSync(
  join(import.meta.dir, "actions.ts"),
  "utf8",
);
const attendanceLoaderSource = readFileSync(
  join(import.meta.dir, "../attendance/roster-read.ts"),
  "utf8",
);
const projectGate = readFileSync(
  join(import.meta.dir, "../roster-project.ts"),
  "utf8",
);
const accessPolicy = readFileSync(
  join(import.meta.dir, "../server/access-helpers.ts"),
  "utf8",
);
const cancellationSource = readFileSync(
  join(import.meta.dir, "../server/cancellation.ts"),
  "utf8",
);

const CREATOR = "creator-1";
const OTHER = "user-2";

function canReadRoster(input: {
  role?: string | null;
  status?: string | null;
  canBeManagedByStaff?: boolean | null;
}) {
  return canManageProjectAccess({
    creatorId: CREATOR,
    userId: OTHER,
    organizationRole: activeOrganizationRole(
      input.role === undefined
        ? null
        : { role: input.role, status: input.status },
    ),
    canBeManagedByStaff: input.canBeManagedByStaff ?? null,
  });
}

describe("organizer roster loader authorization", () => {
  test("gates the admin-client read on the canonical policy", () => {
    for (const source of [rosterLoaderSource, attendanceLoaderSource]) {
      expect(source).toContain("getAdminClient");
      expect(source).toContain('from "../roster-project"');
      expect(source).toContain(
        "await authorizedProject(admin, projectId, user.id)",
      );
    }
    expect(projectGate).toContain(
      "await canUserManageProject(await createClient(), project, userId)",
    );
    expect(accessPolicy).toContain("canManageProjectAccess({");
    expect(accessPolicy).toContain("activeOrganizationRole(membership)");
  });

  test("selects the staff flag and the membership status it decides on", () => {
    expect(projectGate).toContain(
      '"id, creator_id, organization_id, can_be_managed_by_staff"',
    );
    expect(accessPolicy).toContain('.select("role, status")');
  });

  test("keeps no role-name shortcut that would bypass the staff flag", () => {
    for (const source of [
      rosterLoaderSource,
      attendanceLoaderSource,
      projectGate,
      accessPolicy,
    ]) {
      expect(source).not.toContain('["admin", "staff"]');
      expect(source).not.toMatch(/role\s*===\s*["']staff["']/u);
    }
  });

  test("rejection prechecks active management before the server transaction", () => {
    expect(cancellationSource).toContain(
      'supabase.rpc("reject_project_signup"',
    );
    expect(cancellationSource).toContain("p_signup_id: canonicalSignupId");
    expect(cancellationSource).toContain(
      "await canUserManageProject(supabase, project, user.id)",
    );
    expect(cancellationSource).toContain("hasSuperAdminMetadata(user)");
    expect(cancellationSource).not.toContain("p_expected_user_id");
    expect(cancellationSource).not.toContain("p_expected_project_id");
    expect(cancellationSource).not.toMatch(/status:\s*["']rejected["']/u);
  });

  test("the compatibility notification action cannot address a recipient", () => {
    expect(cancellationSource).not.toMatch(
      /from\s+["']@\/services\/notifications(?:-server)?["']/u,
    );
    expect(cancellationSource).toMatch(
      /createRejectionNotification\([\s\S]*?return rejectSignupTransactionally\(signupId\)/u,
    );
  });
});

describe("who may read a project's signup roster", () => {
  test("the creator may, with no membership at all", () => {
    expect(
      canManageProjectAccess({
        creatorId: CREATOR,
        userId: CREATOR,
        organizationRole: null,
        canBeManagedByStaff: false,
      }),
    ).toBe(true);
  });

  test("an active org admin may, regardless of the staff flag", () => {
    expect(canReadRoster({ role: "admin", status: "active" })).toBe(true);
    expect(
      canReadRoster({
        role: "admin",
        status: "active",
        canBeManagedByStaff: false,
      }),
    ).toBe(true);
  });

  test("active staff may only while the project opted in", () => {
    expect(
      canReadRoster({
        role: "staff",
        status: "active",
        canBeManagedByStaff: true,
      }),
    ).toBe(true);
    expect(
      canReadRoster({
        role: "staff",
        status: "active",
        canBeManagedByStaff: false,
      }),
    ).toBe(false);
    expect(canReadRoster({ role: "staff", status: "active" })).toBe(false);
  });

  test("a membership that is not active may not, whatever its role", () => {
    for (const status of ["invited", "inactive", "pending", null]) {
      expect(
        canReadRoster({ role: "admin", status, canBeManagedByStaff: true }),
      ).toBe(false);
      expect(
        canReadRoster({ role: "staff", status, canBeManagedByStaff: true }),
      ).toBe(false);
    }
  });

  test("plain members and non-members may not", () => {
    expect(
      canReadRoster({
        role: "member",
        status: "active",
        canBeManagedByStaff: true,
      }),
    ).toBe(false);
    expect(canReadRoster({ canBeManagedByStaff: true })).toBe(false);
  });
});
