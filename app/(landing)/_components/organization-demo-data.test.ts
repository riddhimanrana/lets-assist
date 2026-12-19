import { expect, test } from "bun:test";
import { scheduleWindow } from "@/lib/projects/schedule-time";
import { getProjectStatus } from "@/utils/project";
import {
  buildOrganizationDemo,
  mockMembers,
  mockOrganization,
} from "./organization-demo-data";

for (const anchor of ["2026-12-31", "2027-03-14", "2027-11-07", "2028-02-29"]) {
  test(`the sample organization keeps its projects, hours, and certificates consistent on ${anchor}`, () => {
    const now = new Date(anchor + "T15:00:00Z");
    const {
      mockProjects,
      demoMemberDetails,
      demoMemberHours,
      demoReportSummary,
    } = buildOrganizationDemo(anchor);
    expect(demoReportSummary.totalProjects).toBe(mockProjects.length);
    expect(demoReportSummary.upcomingProjects).toBeGreaterThan(0);
    expect(
      demoReportSummary.cancelledProjects +
        demoReportSummary.upcomingProjects +
        demoReportSummary.completedProjects,
    ).toBe(mockProjects.length);
    const events = new Map<
      string,
      { start: string; hours: number; capacity: number; filled: number }
    >();
    for (const project of mockProjects) {
      const slot = project.schedule.oneTime!;
      expect(getProjectStatus(project, now)).toBe(project.status);
      const host = mockMembers.find((m) => m.user_id === project.creator_id);
      if (!host) throw Error("Missing example coordinator");
      expect(project.created_by_role).toBe(host.role);
      expect(["admin", "staff"]).toContain(host.role);
      expect(project.organization_id).toBe(mockOrganization.id);
      if (project.status !== "completed") continue;
      const window = scheduleWindow(
        slot.date,
        slot.startTime,
        slot.endTime,
        project.project_timezone!,
      )!;
      expect(window.end.getTime()).toBeLessThan(now.getTime());
      events.set(project.title, {
        start: window.start.toISOString(),
        hours: (window.end.getTime() - window.start.getTime()) / 3600000,
        capacity: slot.volunteers,
        filled: 0,
      });
    }
    expect(events.size).toBe(demoReportSummary.completedProjects);
    let hours = 0,
      awards = 0;
    const ids = new Set<string>();
    for (const member of mockMembers) {
      const detail = demoMemberDetails[member.user_id];
      const dates = detail.events.map((event) => event.eventDate);
      expect([...dates].sort().reverse()).toEqual(dates);
      const totalHours = detail.events.reduce(
        (sum, event) => sum + event.hours,
        0,
      );
      expect(detail.totalHours).toBe(totalHours);
      expect(demoMemberHours[member.user_id]).toEqual({
        totalHours,
        lastEventDate: dates[0],
        eventCount: detail.events.length,
      });
      hours += totalHours;
      for (const event of detail.events) {
        expect(ids.has(event.id)).toBe(false);
        ids.add(event.id);
        const shift = events.get(event.projectTitle)!;
        expect(event.eventDate).toBe(shift.start);
        expect(event.hours).toBeGreaterThan(0);
        expect(event.hours).toBeLessThanOrEqual(shift.hours);
        shift.filled++;
        if (event.isCertified) awards++;
      }
    }
    for (const shift of events.values())
      expect(shift.filled).toBeLessThanOrEqual(shift.capacity);
    expect(hours).toBe(demoReportSummary.totalHours);
    expect(awards).toBe(demoReportSummary.certificatesIssued);
  });
}
