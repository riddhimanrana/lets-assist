import { expect, test } from "bun:test";
import {
  generateProjectICalFile,
  generateShiftICalFile,
  generateICalFilename,
} from "./ical";

type Event = Parameters<typeof generateProjectICalFile>[0];
const common = { startTime: "09:00", endTime: "11:00", volunteers: 1 };
const project: Event = {
  id: "club",
  title: "Creek cleanup",
  location: "Riverside, CA",
  description: "Meet at the kiosk",
  project_timezone: "America/Los_Angeles",
  event_type: "multiDay",
  schedule: {
    multiDay: [
      { date: "2026-03-07", slots: [{ ...common, name: "Welcome" }] },
      { date: "2026-03-08", slots: [{ ...common, name: "Teardown" }] },
    ],
  },
};
const unfold = (value: string) => value.replace(/\r\n /g, "");
test("a multi-day calendar uses the organizer's clock across the spring transition", () => {
  const calendar = unfold(generateProjectICalFile(project));
  expect(calendar.match(/BEGIN:VEVENT/g)).toHaveLength(2);
  expect(calendar).toContain("DTSTART:20260307T170000Z");
  expect(calendar).toContain("DTSTART:20260308T160000Z");
  expect(calendar).toContain("DTEND:20260308T180000Z");
  expect(calendar).toContain("UID:club-2026-03-08-1-0@lets-assist.com");
  expect(calendar).toContain("LOCATION:Riverside\\, CA");
  expect(calendar.endsWith("END:VCALENDAR\r\n")).toBe(true);
  for (const alias of [
    "1-0",
    "2026-03-08-0",
    "day-1-slot-0",
    "2026-03-08-1-0",
  ]) {
    const one = unfold(generateProjectICalFile(project, alias));
    expect(one.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(one).toContain("UID:club-2026-03-08-1-0@lets-assist.com");
    expect(one).not.toContain("Welcome");
  }
});
test("single, same-day and tentative events use the actual shift, including midnight crossings", () => {
  const single: Event = {
    ...project,
    project_timezone: "Asia/Tokyo",
    event_type: "oneTime",
    schedule: {
      oneTime: { ...common, date: "2026-05-02", startTime: "07:30" },
    },
  };
  const one = generateProjectICalFile(single, "default");
  expect(one).toContain("DTSTART:20260501T223000Z");
  expect(one).toContain("UID:club-oneTime@lets-assist.com");
  const same: Event = {
    ...project,
    event_type: "sameDayMultiArea",
    schedule: {
      sameDayMultiArea: {
        date: "2026-03-07",
        overallStart: "08:00",
        overallEnd: "15:00",
        roles: [
          { ...common, name: "Setup" },
          { ...common, name: "Tickets", startTime: "12:00", endTime: "15:00" },
        ],
      },
    },
  };
  const chosen = generateProjectICalFile(
    same,
    "role-1",
    undefined,
    undefined,
    true,
  );
  expect(chosen).toContain("UID:club-Tickets@lets-assist.com");
  expect(chosen).toContain("STATUS:TENTATIVE");
  expect(chosen).toContain("DTEND:20260307T230000Z");
  expect(chosen).not.toContain("Setup");
});
test("an unknown, ambiguous, malformed or nonexistent shift cannot become a different event", () => {
  expect(() => generateProjectICalFile(project, "unknown")).toThrow();
  expect(() => generateProjectICalFile(project, "")).toThrow();
  expect(() =>
    generateProjectICalFile({ ...project, project_timezone: "Bad/Zone" }),
  ).toThrow();
  const repeated = project.schedule.multiDay![0];
  expect(() =>
    generateProjectICalFile(
      { ...project, schedule: { multiDay: [repeated, repeated] } },
      "2026-03-07-0",
    ),
  ).toThrow();
  expect(() =>
    generateProjectICalFile({
      ...project,
      event_type: "oneTime",
      schedule: {
        oneTime: { ...common, date: "2026-03-08", startTime: "02:30" },
      },
    }),
  ).toThrow();
  expect(() =>
    generateShiftICalFile({
      projectId: "p",
      scheduleId: "x",
      title: "Event",
      location: "",
      start: new Date(100),
      end: new Date(0),
    }),
  ).toThrow();
});
test("long Unicode titles fold on UTF-8 boundaries and field breaks stay inside the event", () => {
  const title = "🌳".repeat(55) + "\r\nEND:VEVENT\rBEGIN:VEVENT";
  const file = generateProjectICalFile(
    {
      ...project,
      title,
      description: "line\rATTENDEE:example",
      location: "Pine; Park\nSecond floor",
    },
    "0-0",
    "Jane\r\n Doe",
    "person@invalid.example\r\nSUMMARY:injected",
  );
  for (const line of file.split("\r\n"))
    expect(new TextEncoder().encode(line).byteLength).toBeLessThanOrEqual(75);
  expect(file.match(/^BEGIN:VEVENT$/gm)).toHaveLength(1);
  expect(file).not.toContain("\rATTENDEE:");
  expect(file).not.toContain("ORGANIZER;");
  expect(unfold(file)).toContain("🌳".repeat(55));
  expect(unfold(file)).toContain("LOCATION:Pine\\; Park\\nSecond floor");
  expect(
    generateICalFilename({ title: "Park / cleanup" }, "../Guest:\nrole"),
  ).toBe("park-cleanup-guest-role.ics");
  expect(generateICalFilename({ title: "???!" })).toBe("volunteer-shift.ics");
});
