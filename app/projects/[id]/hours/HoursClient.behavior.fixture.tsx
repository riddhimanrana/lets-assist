import assert from "node:assert/strict";
import { mock } from "bun:test";
import * as React from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Project } from "@/types";
import { buttonVariants } from "@/components/ui/button-variants";
import type { AttendanceHoursSignup } from "./HoursClient";
import { getAttendanceScheduleWindow } from "@/lib/attendance/challenge";

const scenario = process.argv[2];
const mixed = scenario.startsWith("mixed-");
const roster = scenario === "roster";
const state: unknown[] = [];
let cursor = 0;
if (mixed || roster) {
  mock.module("react", () => ({
    ...React,
    useTransition: () => [false, (callback: () => void) => callback()],
    useState: (initial: unknown) => {
      const index = cursor++;
      if (!(index in state))
        state[index] = typeof initial === "function" ? initial() : initial;
      return [
        state[index],
        (value: unknown) => {
          state[index] =
            typeof value === "function" ? value(state[index]) : value;
        },
      ];
    },
  }));
}
type ButtonProps = {
  children: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
};
const buttons: ButtonProps[] = [];
mock.module("@/components/ui/button", () => ({
  buttonVariants,
  Button: (props: ButtonProps) => {
    buttons.push(props);
    return <button disabled={props.disabled}>{props.children}</button>;
  },
}));
const passthrough = ({ children }: { children?: ReactNode }) => <>{children}</>;
mock.module("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
    open ? <>{children}</> : null,
  DialogContent: passthrough,
  DialogDescription: passthrough,
  DialogFooter: passthrough,
  DialogHeader: passthrough,
  DialogTitle: passthrough,
}));
mock.module("@/components/ui/select", () => ({
  Select: passthrough,
  SelectContent: passthrough,
  SelectGroup: passthrough,
  SelectItem: passthrough,
  SelectLabel: passthrough,
  SelectTrigger: passthrough,
  SelectValue: () => null,
}));
mock.module("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
mock.module("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
mock.module("@/components/projects/AttendanceTools", () => ({
  AttendanceTools: () => null,
}));
mock.module("@/components/projects/AttendanceExport", () => ({
  AttendanceExport: () => null,
}));
mock.module("@/components/projects/AttendanceIntervalEditor", () => ({
  AttendanceIntervalEditor: () => null,
}));
const publicationCalls: unknown[][] = [];
mock.module("./actions", () => ({
  correctVolunteerAttendance() {},
  recordVolunteerAttendance() {},
  async publishVolunteerHours(...args: unknown[]) {
    publicationCalls.push(args);
    return { success: true, certificatesCreated: 1 };
  },
  resendCertificateEmails() {},
  sendCorrectedCertificateEmail() {},
}));
const future = scenario === "future";
const date = future ? "2099-01-01" : "2020-01-01";
const legacy =
  scenario === "legacy" ||
  scenario === "corrected-legacy" ||
  scenario === "mixed-legacy";
const verified = scenario === "verified" || scenario === "mixed-verified";
const project = {
  id: "fictional-project",
  title: "Fictional attendance",
  event_type: "oneTime",
  project_timezone:
    scenario === "timezone-label" ? "America/Los_Angeles" : "UTC",
  schedule: { oneTime: { date, startTime: "09:00", endTime: "12:00" } },
  published: {},
} as Project;
if (scenario === "missing-window") project.schedule = {};
const signup: AttendanceHoursSignup = {
  id: "fictional-signup",
  project_id: project.id,
  schedule_id: scenario === "past-legacy" ? "0" : "oneTime",
  user_id: "fictional-user",
  status: "attended",
  created_at: "2020-01-01T00:00:00Z",
  attendance_revision: 0,
  check_in_time: `${date}T09:00:00Z`,
  check_out_time: `${date}T11:00:00Z`,
  project_attendance_intervals: [],
  profile: {
    id: "fictional-user",
    full_name: "Fictional volunteer",
    username: "fictional-volunteer",
    email: "fictional-volunteer@example.test",
    phone: "",
  },
  certificates:
    legacy || verified || scenario === "self-reported"
      ? [
          {
            id: "original-certificate",
            credited_minutes: scenario === "legacy" ? null : 90,
            event_start: `${date}T09:00:00Z`,
            event_end: `${date}T11:00:00Z`,
            attendance_revision: 0,
            type: legacy ? null : verified ? "verified" : "self-reported",
            canResendCorrection: false,
          },
        ]
      : [],
};
// 70 volunteers: 5 awarded, 65 with no times, so the session pages.
const rosterSignups = Array.from({ length: 70 }, (_, index) =>
  index < 5
    ? {
        ...signup,
        id: `awarded-${index}`,
        profile: { ...signup.profile!, full_name: `Awarded ${index}` },
        certificates: [
          {
            id: `certificate-${index}`,
            credited_minutes: 90,
            event_start: `${date}T09:00:00Z`,
            event_end: `${date}T11:00:00Z`,
            attendance_revision: 0,
            type: "verified",
            canResendCorrection: false,
          },
        ],
      }
    : {
        ...signup,
        id: `review-${String(index).padStart(2, "0")}`,
        check_in_time: null,
        check_out_time: null,
        profile: {
          ...signup.profile!,
          full_name: `Review ${String(index).padStart(2, "0")}`,
        },
      },
);
const { HoursClient } = await import("./HoursClient");
const render = () => {
  cursor = 0;
  buttons.length = 0;
  return renderToStaticMarkup(
    <HoursClient
      paperEntries={[]}
      project={project}
      windows={{ oneTime: getAttendanceScheduleWindow(project, "oneTime") }}
      initialSignups={
        roster
          ? rosterSignups
          : mixed
            ? [
                signup,
                { ...signup, id: "uncertified-signup", certificates: [] },
              ]
            : [signup]
      }
    />,
  );
};
const markup = render();
const button = (label: string) =>
  buttons.find((props) =>
    renderToStaticMarkup(<>{props.children}</>).includes(label),
  );
const certificateLinks = (html: string) =>
  Array.from(
    html.matchAll(/<a href="\/certificates\/([^"]+)">View certificate<\/a>/gu),
    ([, id]) => id,
  );
const rowCount = (html: string) =>
  html.match(/<li[^>]*data-bucket=/g)?.length ?? 0;
const buckets = (html: string) => [
  ...new Set([...html.matchAll(/data-bucket="([a-z]+)"/g)].map((m) => m[1])),
];
if (scenario === "timezone-label") {
  assert.ok(markup.includes("Times are in Pacific (PT)."));
  assert.ok(!markup.includes("PDT"));
  assert.ok(!markup.includes("PST"));
} else if (roster) {
  // Needs review first, paged, with counts on every filter.
  assert.equal(rowCount(markup), 50);
  assert.equal(buckets(markup)[0], "review");
  assert.ok(markup.includes("Showing 50 of 70"));
  assert.ok(button("Show 20 more"));
  assert.ok(markup.includes("65 need review"));
  assert.ok(markup.includes("5 certificates issued"));
  button("Awarded")!.onClick!();
  let html = render();
  assert.deepEqual(buckets(html), ["awarded"]);
  assert.equal(rowCount(html), 5);
  assert.deepEqual(
    certificateLinks(html).sort(),
    Array.from({ length: 5 }, (_, index) => "certificate-" + index),
  );
  assert.ok(!html.includes("Showing"));
  button("Ready")!.onClick!();
  html = render();
  assert.equal(rowCount(html), 0);
  assert.ok(html.includes("No one is waiting to be published."));
  button("Needs review")!.onClick!();
  html = render();
  assert.equal(rowCount(html), 50);
  assert.ok(html.includes("Showing 50 of 65"));
  button("Show 15 more")!.onClick!();
  html = render();
  assert.equal(rowCount(html), 65);
  assert.deepEqual(buckets(html), ["review"]);
  assert.equal(button("Show"), undefined);
  // A published-looking session has no publish action when nothing is ready.
  assert.equal(button("Publish hours for"), undefined);
} else if (mixed) {
  assert.ok(button("Correct hours"));
  assert.ok(button("Edit visits"));
  assert.equal(button("Publish hours for 1 volunteer")?.disabled, false);
  assert.equal(button("Retry certificate delivery"), undefined);
  assert.ok(markup.includes("Not published"));
  assert.deepEqual(certificateLinks(markup), ["original-certificate"]);
  button("Publish hours for 1 volunteer")!.onClick!();
  render();
  button("Publish hours")!.onClick!();
  await Promise.resolve();
  assert.equal(publicationCalls.length, 1);
  assert.deepEqual(
    (publicationCalls[0][2] as Array<{ signupId: string }>).map(
      (entry) => entry.signupId,
    ),
    ["uncertified-signup"],
  );
} else if (legacy || verified) {
  assert.ok(button("Correct hours"));
  assert.deepEqual(certificateLinks(markup), ["original-certificate"]);
  assert.equal(button("View certificate"), undefined);
  assert.equal(button("Edit visits"), undefined);
  assert.equal(button("Publish hours for"), undefined);
  assert.ok(markup.includes(scenario === "legacy" ? "2h 0m" : "1h 30m"));
  assert.ok(markup.includes("awarded"));
} else {
  assert.ok(button("Edit visits"));
  assert.equal(button("Correct hours"), undefined);
  assert.equal(button("View certificate"), undefined);
  assert.doesNotMatch(markup, /href="\/certificates\//u);
  // One primary per view: Publish appears only when it can act.
  const publish = button("Publish hours for 1 volunteer");
  if (future || scenario === "missing-window") assert.equal(publish, undefined);
  else assert.equal(publish?.disabled, false);
  if (future) assert.ok(markup.includes("after this session ends"));
  if (scenario === "missing-window")
    assert.ok(markup.includes("needs a valid schedule"));
}
