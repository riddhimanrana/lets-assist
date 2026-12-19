import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { ActivityChart } from "./ActivityChart";
import {
  customPeriod,
  goalPeriods,
  periodProgress,
  readGoals,
} from "./goal-progress";

test("the school year anchors each semester, with June through August for summer", () => {
  const fall = goalPeriods(new Date(2026, 7, 1));
  expect(fall.lifetime).toEqual({ label: "Lifetime" });
  expect(fall.custom).toEqual({ label: "Custom date range" });
  expect(goalPeriods(new Date(2027, 0, 3))).toEqual(fall);
  expect(goalPeriods(new Date(2027, 6, 31))).toEqual(fall);
  expect(fall["current-year"]).toMatchObject({
    from: "2026-08-01",
    to: "2027-07-31",
  });
  expect(fall["spring-semester"].from).toBe("2027-01-01");
  expect(fall["summer-semester"].to).toBe("2027-08-31");
  expect(goalPeriods(new Date(2027, 7, 1))["current-year"].from).toBe(
    "2027-08-01",
  );
  expect(customPeriod({ from: new Date(2026, 7, 1) })).toBeNull();
});

test("period results include the last project day, count distinct projects and exclude self-reports", () => {
  const project = {
    project_id: "p",
    hours: 1.25,
    type: "platform" as const,
    event_start: "2027-01-01T03:00:00Z",
    event_timezone: "Asia/Tokyo",
    projects: { project_timezone: "America/New_York" },
  };
  const period = customPeriod({
    from: new Date(2026, 11, 31),
    to: new Date(2026, 11, 31),
  })!;
  expect(
    periodProgress(
      [
        project,
        project,
        { ...project, project_id: null },
        { ...project, type: "self-reported" },
        { ...project, projects: undefined },
        { ...project, event_start: "2027-01-01T05:00:00Z" },
      ],
      period,
    ),
  ).toEqual({ hours: 3.75, events: 1 });
});

test("missing or invalid goal data cannot be silently overwritten as a zero goal", () => {
  expect(readGoals(null)).toBeNull();
  for (const value of [
    undefined,
    {},
    { hours_goal: -1, events_goal: 2 },
    { hours_goal: 1, events_goal: "2" },
    { hours_goal: Infinity, events_goal: 0 },
  ])
    expect(readGoals(value)).toBeUndefined();
  expect(readGoals({ hours_goal: 7, events_goal: 2 })).toEqual({
    hours_goal: 7,
    events_goal: 2,
  });
});

test("monthly activity exposes values without hover or JavaScript", () => {
  const html = renderToStaticMarkup(
    createElement(ActivityChart, {
      data: [
        { month: "Jan", hours: 0 },
        { month: "Feb", hours: 1.5 },
        { month: "Mar", hours: 3 },
      ],
    }),
  );
  expect(html).toContain("Monthly verified hours");
  expect(html).toContain("1h 30m");
  expect(html).toContain("height:50%");
  expect(html).toContain("height:100%");
  expect(
    renderToStaticMarkup(
      createElement(ActivityChart, { data: [{ month: "Jan", hours: 0 }] }),
    ),
  ).toContain("No verified hours in this period");
});
