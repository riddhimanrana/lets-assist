import { describe, expect, test } from "bun:test";
import { TZDate } from "@date-fns/tz";
import { renderToStaticMarkup } from "react-dom/server";

import {
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@/lib/table/legacy";
import { MemberDetailsBody } from "./MemberDetailsBody";
import { assignableMemberRoles } from "./MemberRowMenu";
import { MembersTable } from "./MembersTable";
import { buildMemberColumns } from "./members-columns";
import {
  filterMembers,
  formatHours,
  getMemberName,
  memberHoursWindow,
  type OrganizationMember,
} from "./members-shared";

const student: OrganizationMember = {
  id: "membership",
  user_id: "student",
  role: "member",
  joined_at: "2026-01-01T00:00:00Z",
  profiles: [
    {
      full_name: "Zoë  Rivera",
      username: "zrivera",
      email: "private@example.test",
    },
  ],
};
const directory = {
  membership: {
    email: "club@example.test",
    status: "active",
    lastActivityAt: null,
  },
};
const staff: OrganizationMember = {
  ...student,
  id: "leader",
  user_id: "advisor",
  role: "staff",
  profiles: { username: "advisor" },
};
const members = [student, staff];

describe("member search and management", () => {
  test("search accepts pasted names, usernames and email from the staff directory only", () => {
    for (const query of [
      "  ZOE  Rivera ",
      "@ZRivera",
      "zrivera",
      "club@EXAMPLE",
    ]) {
      expect(filterMembers(members, query, "all", "all", directory)).toEqual([
        student,
      ]);
    }
    for (const email of ["private@example", "club@example"]) {
      expect(filterMembers(members, email, "all", "all", {})).toEqual([]);
    }
    expect(filterMembers(members, " ", "staff", "all", directory)).toEqual([
      staff,
    ]);
    expect(filterMembers(members, "", "all", "active", directory)).toEqual([
      student,
    ]);
    expect(
      filterMembers(members, "zoë", "member", "inactive", directory),
    ).toEqual([]);
    expect(getMemberName(staff)).toBe("advisor");
    expect(getMemberName({ profiles: [] })).toBe("Private member");
  });

  test("role controls require a known actor, another account and an eligible target", () => {
    const roles = (
      viewerRole: string,
      currentUserId: string | undefined,
      member: OrganizationMember,
    ) => assignableMemberRoles({ viewerRole, currentUserId, member });
    expect(roles("admin", undefined, student)).toEqual([]);
    expect(roles("admin", student.user_id, student)).toEqual([]);
    expect(roles("member", "other", student)).toEqual([]);
    expect(roles("staff", "other", staff)).toEqual([]);
    expect(roles("staff", "other", student)).toEqual(["staff", "member"]);
    expect(roles("admin", "other", staff)).toContain("admin");
  });
});

describe("hours periods", () => {
  test("single-day and multi-day selections include the final local day across daylight saving", () => {
    const zone = "America/Los_Angeles";
    const from = new TZDate(2026, 2, 8, 16, 30, zone);
    const to = new TZDate(2026, 2, 9, 23, 59, zone);
    expect(memberHoursWindow(undefined)).toBeUndefined();
    const single = memberHoursWindow({ from })!;
    expect(single.from.getTime()).toBe(Date.parse("2026-03-08T08:00:00Z"));
    expect(single.to.getTime()).toBe(Date.parse("2026-03-09T07:00:00Z"));
    expect(memberHoursWindow({ from, to })!.to.getTime()).toBe(
      Date.parse("2026-03-10T07:00:00Z"),
    );
    expect(formatHours(1.999)).toBe("2h");
  });

  test("a pending or failed request never offers stale hours or downloads", () => {
    const detail = (loading: boolean, error: string | null, demo = false) =>
      renderToStaticMarkup(
        <MemberDetailsBody
          joinedAt={student.joined_at}
          totalHours={7}
          events={[
            {
              id: "event",
              projectTitle: "Fictional creek cleanup",
              eventDate: student.joined_at,
              hours: 7,
              isCertified: true,
              organizationName: "Synthetic club",
            },
          ]}
          loading={loading}
          error={error}
          onRetry={() => {}}
          demo={demo}
          dateRange={{ from: new Date(student.joined_at) }}
          onDateRangeChange={() => {}}
          isExporting={false}
          onExport={() => {}}
        />,
      );
    const failed = detail(false, "Could not load");
    expect(failed).toContain("Retry details");
    for (const html of [failed, detail(true, null)]) {
      expect(html).not.toContain("Fictional creek cleanup");
      expect(html).not.toContain("7h");
      expect(html).not.toContain("No events yet");
      expect(html).not.toContain("Export data");
    }
    const ready = detail(false, null);
    expect(ready).toContain("Clear dates");
    expect(ready).toContain("Export data");
    expect(ready).toContain("/certificates/event");
    expect(detail(false, null, true)).not.toContain("/certificates/event");
  });
});

function RosterTable({
  staffAccess,
  searching = false,
  hoursUnavailable = true,
}: {
  staffAccess: boolean;
  searching?: boolean;
  hoursUnavailable?: boolean;
}) {
  const table = useReactTable({
    data: searching ? [] : members,
    columns: buildMemberColumns({
      viewerRole: staffAccess ? "staff" : "member",
      currentUserId: "other",
      canViewHours: staffAccess,
      showDirectory: staffAccess,
      memberHours: { student: { totalHours: 17, eventCount: 5 } },
      loadingHours: false,
      hoursUnavailable,
      directory,
      loadingDirectory: false,
      processingMember: null,
      onViewHours: () => {},
      onUpdateRole: () => {},
      onRemove: () => {},
    }),
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getSortedRowModel: getSortedRowModel(),
    state: { sorting: [{ id: "member", desc: false }] },
  });
  return (
    <MembersTable
      table={table}
      hasFilters={searching}
      searchingDirectory={searching}
      onClearFilters={() => {}}
    />
  );
}

test("students can sort names without rendering staff controls, contact fields or hours", () => {
  const html = renderToStaticMarkup(<RosterTable staffAccess={false} />);
  expect(html).toContain('aria-sort="ascending"');
  expect(html.indexOf("@advisor")).toBeLessThan(html.indexOf("@zrivera"));
  expect(html).not.toContain("Actions for");
  expect(html).not.toContain("Hours");
  expect(html).not.toContain("@example.test");
  const staffHtml = renderToStaticMarkup(<RosterTable staffAccess />);
  expect(staffHtml).toContain("club@example.test");
  expect(staffHtml).toContain("Actions for");
  expect(staffHtml).toContain('aria-label="Unavailable"');
  expect(staffHtml).not.toContain("17h");
  const pending = renderToStaticMarkup(<RosterTable staffAccess searching />);
  expect(pending).toContain("Searching member emails");
  expect(pending).not.toContain("No members match");
});

test("each member has one staff contact, one hours action and one menu across layouts", () => {
  const html = renderToStaticMarkup(
    <RosterTable staffAccess hoursUnavailable={false} />,
  );
  expect(html.match(/club@example\.test/g)).toHaveLength(1);
  expect(html).not.toContain("private@example.test");
  expect(html.match(/Actions for Zoë {2}Rivera/g)).toHaveLength(1);
  expect(html.match(/View hours for Zoë {2}Rivera/g)).toHaveLength(1);
  expect(html).toContain("17h");
});
