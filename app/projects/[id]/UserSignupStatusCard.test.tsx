import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Project, Signup } from "@/types";
import type { VolunteerCertificate } from "@/lib/projects/volunteer-attendance-duration";
import { UserSignupStatusCard } from "./UserSignupStatusCard";
import { initialSignupSlide, getSignupStatuses } from "./user-dashboard-status";

const signup = {
  id: "signup",
  project_id: "project",
  user_id: "volunteer",
  status: "attended",
  schedule_id: "oneTime",
  check_in_time: "2026-09-20T09:00:00Z",
  check_out_time: "2026-09-20T12:00:00Z",
  attendance_intervals: [
    { checkIn: "2026-09-20T09:00:00Z", checkOut: "2026-09-20T09:30:00Z" },
    { checkIn: "2026-09-20T11:30:00Z", checkOut: "2026-09-20T12:00:00Z" },
  ],
} as Signup;
const certificate: VolunteerCertificate = {
  id: "certificate",
  signup_id: signup.id,
  project_id: "project",
  schedule_id: "oneTime",
  type: "verified",
  credited_minutes: 61,
  event_start: signup.check_in_time,
  event_end: signup.check_out_time,
};

function renderCard(
  published: boolean,
  award?: VolunteerCertificate,
  complete = true,
  volunteer = signup,
  now = new Date("2026-09-21T12:00:00Z"),
) {
  const project = {
    id: "project",
    title: "Fictional volunteering",
    project_timezone: "UTC",
    event_type: "oneTime",
    verification_method: "manual",
    published: { oneTime: published },
    schedule: {
      oneTime: { date: "2026-09-20", startTime: "09:00", endTime: "12:00" },
    },
  } as unknown as Project;
  const [status] = getSignupStatuses(
    [volunteer],
    project,
    now,
    award ? { signup: award } : {},
  );
  expect(status).toBeDefined();
  return renderToStaticMarkup(
    <UserSignupStatusCard
      status={status!}
      project={project}
      certificate={award}
      certificateReadComplete={complete}
      onScan={() => {}}
    />,
  );
}

test("old check-in links select only an existing recorded session without reordering the viewer’s signups", () => {
  const past = {
    renderState: "postEventHours" as const,
    sessionStartTime: new Date("2026-09-20T09:00:00Z"),
  };
  const cards = [
    { ...past, signup },
    { ...past, signup: { ...signup, id: "second", schedule_id: "Food drive" } },
    {
      ...past,
      signup: {
        ...signup,
        id: "third",
        schedule_id: "Welcome",
        check_in_time: null,
        check_out_time: null,
      },
    },
  ];
  const index = (query: string) =>
    initialSignupSlide(cards, new URLSearchParams(query));
  expect(index("checkedIn=true&schedule=Food+drive")).toBe(1);
  expect(index("checkedIn=true&schedule=Welcome")).toBe(0);
  expect(index("checkedIn=true&schedule=missing")).toBe(0);
  expect(index("checkedIn=true&schedule=Food+drive&schedule=oneTime")).toBe(0);
  expect(index("checkedIn=false&schedule=Food+drive")).toBe(0);
  expect(index("checkedIn=true&checkedIn=true&schedule=Food+drive")).toBe(0);
  expect(index("schedule=Food+drive")).toBe(0);
  expect(cards.map(({ signup }) => signup.id)).toEqual([
    "signup",
    "second",
    "third",
  ]);
});

test("show a live check-in or the soonest confirmed shift ahead of history by default", () => {
  const params = new URLSearchParams();
  const next = {
    renderState: "reminder" as const,
    signup: {
      ...signup,
      status: "approved" as const,
      check_in_time: null,
      check_out_time: null,
    },
    sessionStartTime: new Date("2026-10-02T09:00:00Z"),
  };
  const past = {
    renderState: "postEventHours" as const,
    signup,
    sessionStartTime: new Date("2026-09-20T09:00:00Z"),
  };
  const active = {
    ...past,
    renderState: "checkedIn" as const,
    signup: { ...signup, check_out_time: null },
  };
  const open = { ...next, renderState: "checkInOpen" as const };
  expect(
    initialSignupSlide(
      [
        past,
        next,
        { ...next, sessionStartTime: new Date("2026-10-01T09:00:00Z") },
      ],
      params,
    ),
  ).toBe(2);
  expect(initialSignupSlide([past, next, open], params)).toBe(2);
  expect(initialSignupSlide([past, next, open, active], params)).toBe(3);
  expect(
    initialSignupSlide([past, next, open, { ...active, signup }], params),
  ).toBe(2);
});

test("confirmed shifts stay visible further than a day out and use the organizer's check-in method", () => {
  const upcoming = {
    ...signup,
    status: "approved" as const,
    check_in_time: null,
    check_out_time: null,
    attendance_intervals: [],
  };
  const html = renderCard(
    false,
    undefined,
    true,
    upcoming,
    new Date("2026-08-20T09:00:00Z"),
  );
  expect(html).toContain("Upcoming session");
  expect(html).toContain("Check in with the organizer when you arrive.");
  expect(html).not.toContain("Attendance confirmed");
  expect(html).not.toContain("2 hours");
  expect(html).not.toContain("Session progress");
});

const duringSession = new Date("2026-09-20T10:30:00Z");

test("a current check-in shows the project clock and links to the volunteer dashboard", () => {
  const html = renderCard(
    false,
    undefined,
    true,
    { ...signup, check_out_time: null },
    duringSession,
  );
  expect(html).toContain("Attendance confirmed");
  expect(html).toContain("1h 30m remaining");
  expect(html).toContain("Session progress: 50%");
  expect(html).toContain('href="/dashboard"');
  expect(html).not.toMatch(/<a\b[^>]*role="button"/);
  expect(html).not.toContain("Checked out at");
});

test("leaving early shows checkout and removes the running clock", () => {
  const html = renderCard(
    false,
    undefined,
    true,
    { ...signup, check_out_time: "2026-09-20T10:00:00Z" },
    duringSession,
  );
  expect(html).toContain("Attendance completed");
  expect(html).toContain("Checked out at");
  expect(html).not.toContain("Session progress");
  expect(html).not.toContain("remaining");
  expect(html).not.toContain("View certificate");
});

test("recorded attendance without timestamps does not invent an active check-in", () => {
  const html = renderCard(
    false,
    undefined,
    true,
    {
      ...signup,
      check_in_time: null,
      check_out_time: null,
      attendance_intervals: [],
    },
    duringSession,
  );
  expect(html).toContain("Attended");
  expect(html).not.toContain("Checked in");
  expect(html).not.toContain("Session progress");
  expect(html).not.toContain("Your time is recorded");
});

test("published card displays the award snapshot instead of its attendance envelope", () => {
  const html = renderCard(true, certificate);
  expect(html).toContain("1h 1m");
  expect(html).toContain("/certificates/certificate");
  expect(html).not.toMatch(/<a\b[^>]*role="button"/);
  expect(html).not.toContain("3h");
});

test("unpublished card excludes the gap between reviewed visits", () => {
  const html = renderCard(false);
  expect(html).toContain("1h");
  expect(html).not.toContain("3h");
});

test("a missing award stays unavailable instead of inventing credit or a certificate link", () => {
  for (const complete of [false, true]) {
    const html = renderCard(true, undefined, complete);
    expect(html).toContain(complete ? "Award unavailable" : "Loading award");
    expect(html).not.toContain("/certificates/");
    expect(html).not.toContain("Volunteer hours published");
    expect(html).not.toContain("finalized");
    expect(html).not.toContain("3h");
  }
});

test("a different volunteer's certificate cannot fill a missing award", () => {
  for (const changed of [
    { signup_id: "other" },
    { project_id: "other" },
    { schedule_id: "another-shift" },
    { type: "self-reported" },
  ]) {
    const html = renderCard(true, { ...certificate, ...changed });
    expect(html).toContain("Award unavailable");
    expect(html).not.toContain("1h 1m");
    expect(html).not.toContain("/certificates/");
  }
});

test("an approved signup without attendance does not become a verified award when a session is published", () => {
  const volunteer = {
    ...signup,
    status: "approved",
    check_in_time: null,
    check_out_time: null,
    attendance_intervals: [],
  } as Signup;
  const html = renderCard(true, undefined, true, volunteer);
  expect(html).toContain("No attendance recorded");
  expect(html).not.toContain("/certificates/");
  expect(html).not.toContain("Volunteer hours published");
  expect(html).not.toContain("48 hours");
});

test("signup-only sessions have no attendance or publication warnings after the shift", () => {
  const project = {
    id: "project",
    event_type: "oneTime",
    verification_method: "signup-only",
    published: { oneTime: true },
    schedule: {
      oneTime: { date: "2026-09-20", startTime: "09:00", endTime: "12:00" },
    },
  } as unknown as Project;
  expect(
    getSignupStatuses(
      [
        {
          ...signup,
          status: "approved",
          check_in_time: null,
          check_out_time: null,
        },
      ],
      project,
      new Date("2026-09-30T12:00:00Z"),
      {},
    ),
  ).toEqual([]);
});
