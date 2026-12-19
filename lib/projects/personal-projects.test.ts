import { expect, test } from "bun:test";
import {
  createdProjectCards,
  volunteerProjectCards,
  type CreatedSummary,
  type ProjectSummary,
  type VolunteerSignupRow,
} from "./personal-projects";

const window = {
  startTime: "09:00",
  endTime: "12:00",
  volunteers: 2,
  name: "Set up",
};
const event: ProjectSummary = {
  id: "supply",
  title: "School supply drive",
  location: "Town Hall",
  creator_id: "owner",
  created_at: "2026-03-01T12:00:00Z",
  status: "upcoming",
  workflow_status: "published",
  organization: { name: "Riverside", logo_url: null },
  event_type: "multiDay",
  project_timezone: "America/Los_Angeles",
  schedule: {
    multiDay: [
      { date: "2026-03-07", slots: [window] },
      { date: "2026-03-08", slots: [{ ...window, name: "Welcome desk" }] },
      { date: "2026-03-09", slots: [{ ...window, name: "Teardown" }] },
    ],
  },
  published: { "2026-03-07-0": true },
};
const now = new Date("2026-03-08T17:00:00Z");
function signup(
  id: string,
  project: ProjectSummary = event,
): VolunteerSignupRow {
  return {
    id: "signup-" + id,
    status: "approved",
    schedule_id: id,
    projects: project,
  };
}
const creator = new Map([["owner", { name: "Individual", logo: null }]]);
test("one current shift wins over a more recent signup and a published past shift", () => {
  const [card] = volunteerProjectCards(
    [signup("2-0"), signup("0-0"), signup("2026-03-08-1-0")],
    creator,
    now,
  );
  expect(card.host?.name).toBe("Riverside");
  expect(card.status).toBe("in-progress");
  expect(card.date).toContain("Mar 8, 2026");
  expect(card.date).toContain("9:00 AM");
  expect(card.shiftName).toBe("Welcome desk");
  expect(card.otherShifts).toBe(2);
  expect(card).not.toHaveProperty("schedule");
  expect(card).not.toHaveProperty("published");
  expect(card).not.toHaveProperty("creator_id");
});
test("the user's last shift can be over before the project ends", () => {
  const first = signup("0-0");
  const award = {
    signup_id: first.id,
    project_id: event.id,
    schedule_id: "2026-03-07-0-0",
    type: "verified",
  };
  const [card] = volunteerProjectCards(
    [{ ...first, certificates: [award] }],
    creator,
    now,
  );
  expect(card).not.toHaveProperty("certificates");
  for (const invalid of [
    { ...award, signup_id: "other" },
    { ...award, type: "self-reported" },
    { ...award, schedule_id: "1-0" },
    { ...award, project_id: "other" },
  ]) {
    expect(
      volunteerProjectCards(
        [{ ...first, certificates: [invalid] }],
        creator,
        now,
      )[0].areHoursPublished,
    ).toBe(false);
  }
  const [later] = volunteerProjectCards(
    [{ ...first, certificates: [award] }, signup("1-0")],
    creator,
    new Date("2026-03-09T05:00:00Z"),
  );
  expect(later.shiftName).toBe("Welcome desk");
  expect(later.areHoursPublished).toBe(false);
  expect(card.status).toBe("completed");
  expect(card.areHoursPublished).toBe(true);
  expect(
    volunteerProjectCards([signup("day-0-slot-0")], creator, now)[0]
      .areHoursPublished,
  ).toBe(false);
  expect(
    volunteerProjectCards(
      [signup("1-0")],
      creator,
      new Date("2026-03-08T19:00:00Z"),
    )[0].status,
  ).toBe("completed");
});
test("a future assignment stays upcoming, and a cancelled event overrides all shifts", () => {
  const future = signup("2026-03-09-0", { ...event, organization: [] });
  const [next, cancelled] = volunteerProjectCards(
    [
      signup("1-0", { ...event, id: "other", status: "cancelled" }),
      { ...future, status: "pending" },
      { ...future, projects: [] },
    ],
    creator,
    now,
  );
  expect(next.host?.name).toBe("Individual");
  expect(next.status).toBe("upcoming");
  expect(next.signupStatus).toBe("pending");
  expect(next.date).toContain("Mar 9, 2026");
  expect(cancelled.status).toBe("cancelled");
});
test("unresolvable signup ids and missing organization joins do not invent times or identities", () => {
  const legacy = signup("unknown", { ...event, organization: null });
  const [card] = volunteerProjectCards([legacy], new Map(), now);
  expect(card.host).toBeNull();
  expect(card.date).toBe("Check shift time in project");
  const [known] = volunteerProjectCards([legacy, signup("2-0")], creator, now);
  expect(known.shiftName).toBe("Teardown");
  expect(known.otherShifts).toBe(0);
});
test("created projects show aggregate signups, keep unavailable counts distinct, and sort drafts first", () => {
  const row: CreatedSummary = {
    ...event,
    confirmed: [{ count: 1223 }],
    pending: [{ count: 0 }],
  };
  const [draft, live] = createdProjectCards(
    [
      row,
      {
        ...row,
        id: "draft",
        workflow_status: "draft",
        confirmed: [],
        pending: null,
      },
    ],
    now,
    () => "",
  );
  expect(draft.id).toBe("draft");
  expect(draft.confirmed).toBeNull();
  expect(draft.pending).toBeNull();
  expect(live.confirmed).toBe(1223);
  expect(live.pending).toBe(0);
  expect(live.date).toContain("Mar 8, 2026");
  expect(live).not.toHaveProperty("recurrence_rule");
});
