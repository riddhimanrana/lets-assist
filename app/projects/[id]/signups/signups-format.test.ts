import { expect, test } from "bun:test";
import {
  filterRoster,
  groupRoster,
  initialRosterFilters,
  rosterPage,
  type OrganizerSignup,
  type SignupProject,
} from "./signups-format";
import { volunteerContact } from "./volunteer-contact";

const slot = { startTime: "16:00", endTime: "18:00", volunteers: 10 };
const project = {
  id: "p",
  title: "Food pantry",
  status: "upcoming",
  event_type: "multiDay",
  project_timezone: "America/Los_Angeles",
  pause_signups: false,
  verification_method: "manual",
  waiver_required: true,
  enable_volunteer_comments: false,
  schedule: {
    multiDay: [
      { date: "2032-03-14", slots: [{ ...slot, name: "Late shift" }] },
      { date: "2032-02-10", slots: [{ ...slot, name: "Earlier shift" }] },
    ],
  },
} as SignupProject;
const row: OrganizerSignup = {
  id: "one",
  created_at: "2032-01-01T00:00:00Z",
  user_id: "volunteer",
  anonymous_id: null,
  schedule_id: "day-0-slot-0",
  status: "approved",
  profile: {
    full_name: "Fictional González",
    username: "fictional1",
    email: "fictional+test@example.com",
  },
};
const guest: OrganizerSignup = {
  ...row,
  id: "two",
  user_id: null,
  anonymous_id: "a",
  profile: undefined,
  schedule_id: "1-0",
  anonymous_signup: {
    id: "a",
    name: "Local Tést",
    email: "guest@example.com",
    confirmed_at: row.created_at,
  },
};

test("organizes roster by project-local time and canonical shift without mutating rows", () => {
  const pending = {
    ...row,
    id: "pending",
    schedule_id: "2032-03-14-0",
    status: "pending" as const,
  };
  const groups = groupRoster(project, [
    row,
    guest,
    pending,
    { ...row, id: "orphan", schedule_id: "__proto__" },
  ]);
  expect(groups.map((group) => group.id)).toEqual([
    "shift:2032-02-10-1-0",
    "shift:2032-03-14-0-0",
    "unknown:__proto__",
  ]);
  expect(groups[0].label).toContain("Earlier shift · Feb 10, 2032");
  expect(groups[1].label).toMatch(/Mar 14, 2032.*4:00.*6:00.*PDT/);
  expect(groups[2].label).toEqual("Check shift · __proto__");
  expect(
    filterRoster(groups, { ...initialRosterFilters, shift: groups[1].id })
      .matched,
  ).toEqual([pending, row]);
  expect(
    filterRoster(groups, { ...initialRosterFilters, sort: "desc" }).groups[1]
      .rows,
  ).toEqual([row, pending]);
  expect(groups[1].rows).toEqual([row, pending]);
  expect(row.schedule_id).toBe("day-0-slot-0");
});

test("literal role names take precedence and ambiguous dates do not merge people into a shift", () => {
  const roles = {
    ...project,
    event_type: "sameDayMultiArea",
    schedule: {
      sameDayMultiArea: {
        date: "2032-03-14",
        roles: [
          { ...slot, name: "Greeter" },
          { ...slot, name: "role-0" },
          { ...slot, name: "__proto__" },
        ],
      },
    },
  } as SignupProject;
  const literal = groupRoster(roles, [
    { ...row, schedule_id: "role-0" },
    { ...guest, schedule_id: "__proto__" },
  ]);
  expect(literal.map((group) => group.id).sort()).toEqual([
    "shift:__proto__",
    "shift:role-0",
  ]);
  const first = project.schedule.multiDay![0];
  const ambiguous = groupRoster(
    { ...project, schedule: { multiDay: [first, first] } },
    [{ ...row, schedule_id: "2032-03-14-0" }],
  );
  expect(ambiguous[0].label).toMatch(/^Check shift/);
});

test("matches registered and guest contacts without surfacing cancelled or rejected missing waivers", () => {
  const cancelled = {
    ...row,
    id: "gone",
    status: "cancelled" as const,
    profile: undefined,
  };
  const signed = {
    ...row,
    id: "signed",
    status: "attended" as const,
    waiver_signature: {
      id: "s",
      created_at: "",
      signature_type: "typed",
      signer_name: "Fictional",
      signed_at: "",
      signature_payload: null,
    },
  };
  const groups = groupRoster(project, [
    row,
    guest,
    cancelled,
    signed,
    { ...guest, id: "denied", status: "rejected" },
  ]);
  for (const query of [
    "gonzalez",
    "@fictional1",
    "FICTIONAL+TEST@EXAMPLE.COM",
  ]) {
    expect(
      filterRoster(groups, {
        ...initialRosterFilters,
        status: "approved",
        query,
      }).matched,
    ).toEqual([row]);
  }
  expect(
    filterRoster(groups, {
      ...initialRosterFilters,
      query: "local test",
      status: "active",
    }).matched,
  ).toEqual([guest]);
  expect(
    filterRoster(groups, { ...initialRosterFilters, status: "missing" })
      .matched,
  ).toEqual([guest, row]);
  expect(
    filterRoster(groups, { ...initialRosterFilters, status: "cancelled" })
      .matched,
  ).toEqual([cancelled]);
});

test("paging never splits the audience or creates repeated rows at shift boundaries", () => {
  const rows = Array.from({ length: 107 }, (_, i) => ({
    ...(i % 2 === 0 ? guest : row),
    id: "id" + i,
  }));
  const { matched, groups } = filterRoster(
    groupRoster(project, rows),
    initialRosterFilters,
  );
  const pages = [0, 1, 2, 3].map((i) =>
    rosterPage(groups, i).flatMap((group) => group.rows),
  );
  expect(pages.map((page) => page.length)).toEqual([40, 40, 27, 0]);
  expect(pages.flat()).toEqual(matched);
  expect(new Set(pages.flat().map((item) => item.id)).size).toBe(107);
  expect(volunteerContact(matched, "Pantry").recipients).toHaveLength(2);
});

test("Bcc includes only distinct eligible contacts with a matching confirmed guest profile and safe headers", () => {
  const contact = volunteerContact(
    [
      row,
      { ...guest, status: "attended" },
      {
        ...row,
        profile: { ...row.profile!, email: "  FICTIONAL+test@example.com  " },
      },
      { ...row, status: "cancelled" },
      { ...row, status: "rejected" },
      { ...guest, status: "pending" },
      { ...guest, anonymous_id: "different" },
      {
        ...guest,
        anonymous_signup: { ...guest.anonymous_signup!, confirmed_at: null },
      },
      { ...row, profile: undefined },
      {
        ...row,
        profile: {
          ...row.profile!,
          email: "x@example.com\r\nbcc:other@example.com",
        },
      },
      {
        ...row,
        profile: { ...row.profile!, email: "x@example.com,other@example.com" },
      },
      { ...row, profile: { ...row.profile!, email: "invalid" } },
    ],
    "Delivery & sorting\r\nBcc: injected@example.com",
  );
  expect(contact.recipients).toEqual([
    "fictional+test@example.com",
    "guest@example.com",
  ]);
  expect(contact.skipped).toBe(9);
  expect(contact.duplicates).toBe(1);
  const draft = new URL(contact.href!);
  expect(draft.pathname).toBe("");
  expect([...draft.searchParams.keys()]).toEqual(["bcc", "subject"]);
  expect(draft.searchParams.get("bcc")).toBe(contact.recipients.join(","));
  expect(draft.searchParams.get("subject")).toBe(
    "Delivery & sorting Bcc: injected@example.com",
  );
});

test("empty lists never open drafts and long lists can be copied without truncation", () => {
  expect(
    volunteerContact([{ ...row, status: "cancelled" }], "Shift").href,
  ).toBeNull();
  const contact = volunteerContact(
    Array.from({ length: 250 }, (_, i) => ({
      ...row,
      profile: { ...row.profile!, email: "person" + i + "@example.com" },
    })),
    "Shift",
  );
  expect(contact.recipients).toHaveLength(250);
  expect(contact.href).toBeNull();
});
