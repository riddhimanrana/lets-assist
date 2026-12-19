import type { Project } from "@/types";
import {
  scheduleWindow,
  DEFAULT_PROJECT_TIMEZONE,
} from "@/lib/projects/schedule-time";
import { landingDemoDate } from "./landing-demo-dates";

type DemoMemberHours = {
  totalHours: number;
  eventCount: number;
  lastEventDate: string;
};

export type DemoProjectTotal = {
  id: string;
  title: string;
  hours: number;
  count: number;
};
type DemoMemberEvent = {
  projectId: string;
  id: string;
  projectTitle: string;
  eventDate: string;
  hours: number;
  isCertified: boolean;
  organizationName: string;
};

export const mockOrganization = {
  id: "org_sanramon_1",
  name: "San Ramon City Alliance",
  username: "sanramon",
  type: "nonprofit",
  // No live destination, endorsement or verification for a sample group.
  website: null,
  verified: false,
  logo_url: "/logos/sanramon.jpg",
  description:
    "A fictional group that runs park cleanups, tutoring and community events. It has no connection to the City of San Ramon.",
  created_at: "2025-01-01T00:00:00.000Z",
};

type OrganizationMember = {
  id: string;
  role: "admin" | "staff" | "member";
  joined_at: string;
  user_id: string;
  organization_id: string;
  profiles: {
    id: string;
    username: string;
    full_name: string;
    avatar_url: string | null;
  };
};

export const mockMembers: OrganizationMember[] = Array.from(
  { length: 147 },
  (_, index) => {
    const name = `Volunteer ${String(index + 1).padStart(3, "0")}`;
    const role: OrganizationMember["role"] =
      index === 0 ? "admin" : index < 8 ? "staff" : "member";
    const month = String((index % 12) + 1).padStart(2, "0");
    const day = String(((index * 3) % 27) + 1).padStart(2, "0");

    return {
      id: `m-${index + 1}`,
      role,
      joined_at: `2025-${month}-${day}T00:00:00.000Z`,
      user_id: `u-${index + 1}`,
      organization_id: mockOrganization.id,
      profiles: {
        id: `u-${index + 1}`,
        username: name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ".")
          .replace(/^\.+|\.+$/g, ""),
        full_name: name,
        avatar_url: null,
      },
    };
  },
);

const mockProfile = {
  full_name: "Example Coordinator",
  email: "coordinator@example.org",
  avatar_url: null,
  username: "example-coordinator",
  created_at: "2025-01-01T00:00:00.000Z",
};

const projectSeeds = [
  {
    id: "#p1",
    title: "Downtown Market Greeters",
    description:
      "Volunteer greeters, wayfinding, and vendor support for the city market.",
    location: "San Ramon City Center",
    days: 7,
    status: "upcoming" as const,
    start: "09:00",
    end: "12:00",
  },
  {
    id: "#p2",
    title: "Community Data Cleanup",
    description:
      "A city records cleanup and intake shift that was paused before launch.",
    location: "City Hall Annex",
    days: 6,
    status: "cancelled" as const,
    start: "11:00",
    end: "13:00",
  },
  {
    id: "#p3",
    title: "Library Homework Help Night",
    description: "Help a student work through an assignment in the library.",
    location: "San Ramon Library",
    days: 4,
    status: "completed" as const,
    start: "17:00",
    end: "19:00",
  },
  {
    id: "#p4",
    title: "Senior Tech Support Clinic",
    description: "Help residents set up devices, email, and online forms.",
    location: "Community Center Annex",
    days: 10,
    status: "completed" as const,
    start: "16:00",
    end: "18:30",
  },
  {
    id: "#p5",
    title: "Bollinger Canyon Creek Cleanup",
    description:
      "A community creek cleanup to protect local trails and wildlife.",
    location: "Bollinger Canyon Trailhead",
    days: 16,
    status: "completed" as const,
    start: "10:00",
    end: "12:00",
  },
  {
    id: "#p6",
    title: "City Park Tree Planting",
    description: "Plant trees to expand shaded spaces in the park.",
    location: "San Ramon Central Park",
    days: 14,
    status: "upcoming" as const,
    start: "09:30",
    end: "12:30",
  },
  {
    id: "#p7",
    title: "Food Pantry Sorting Shift",
    description: "Sort canned goods and assemble weekend food boxes.",
    location: "Tri-Valley Food Pantry",
    days: 20,
    status: "completed" as const,
    start: "12:00",
    end: "17:00",
  },
  {
    id: "#p8",
    title: "Neighborhood Cleanup Sprint",
    description: "A quick park and trail cleanup with neighbors.",
    location: "Windemere Trails",
    days: 34,
    status: "cancelled" as const,
    start: "14:00",
    end: "16:30",
  },
  {
    id: "#p9",
    title: "Trail Stewardship Walk",
    description: "Remove litter and document trail wear for the parks team.",
    location: "Las Trampas Trailhead",
    days: 35,
    status: "completed" as const,
    start: "07:30",
    end: "10:00",
  },
  {
    id: "#p10",
    title: "Community Meal Packing",
    description: "Pack donated groceries and family meal kits.",
    location: "Community Resource Hub",
    days: 3,
    status: "upcoming" as const,
    start: "13:00",
    end: "16:00",
  },
  {
    id: "#p11",
    title: "Youth Mentorship Mixer",
    description:
      "Welcome students, mentors, and families to a mentoring session.",
    location: "Bishop Ranch Conference Center",
    days: 28,
    status: "completed" as const,
    start: "18:00",
    end: "20:00",
  },
  {
    id: "#p12",
    title: "River Restoration Survey",
    description: "Map invasive plants and report areas that need cleanup.",
    location: "Bollinger Creek Preserve",
    days: 21,
    status: "upcoming" as const,
    start: "08:00",
    end: "11:00",
  },
] as const;

// The public example runs off the same Pacific calendar date as the signup
// preview. Member history and report totals share one set of finished shifts.
export function buildOrganizationDemo(anchor: string) {
  const zone = DEFAULT_PROJECT_TIMEZONE;
  const mockProjects: Project[] = projectSeeds.map((project, index) => {
    const date = landingDemoDate(
      anchor,
      project.days,
      project.status === "upcoming" ? "after" : "before",
    );
    const created = landingDemoDate(anchor, project.days + 30, "before");
    const host = mockMembers[index % 8];
    return {
      id: project.id,
      title: project.title,
      description: project.description,
      location: project.location,
      created_at: created + "T16:00:00.000Z",
      event_type: "oneTime",
      project_timezone: zone,
      schedule: {
        oneTime: {
          date,
          startTime: project.start,
          endTime: project.end,
          volunteers: project.status === "completed" ? 75 : 20,
        },
      },
      status: project.status,
      visibility: "public",
      creator_id: host.user_id,
      verification_method: "manual",
      waiver_required: project.id === "#p6",
      require_login: true,
      pause_signups: false,
      profiles: { ...mockProfile, ...host.profiles },
      organization_id: mockOrganization.id,
      created_by_role: host.role,
    };
  });
  const completed = mockProjects.flatMap((project) => {
    if (project.status !== "completed" || !project.schedule.oneTime) return [];
    const { date, startTime, endTime } = project.schedule.oneTime;
    const window = scheduleWindow(date, startTime, endTime, zone);
    if (!window) throw Error("Invalid sample project window");
    return [
      {
        id: project.id,
        title: project.title,
        start: window.start.toISOString(),
        hours: (window.end.getTime() - window.start.getTime()) / 3600000,
      },
    ];
  });
  const demoMemberDetails: Record<
    string,
    { events: DemoMemberEvent[]; totalHours: number }
  > = {};
  const demoMemberHours: Record<string, DemoMemberHours> = {};
  const byProject = new Map(
    completed.map(({ id, title }) => [id, { id, title, hours: 0, count: 0 }]),
  );
  mockMembers.forEach(({ user_id }, index) => {
    const visits = 1 + (Math.floor(index / completed.length) % 3);
    const events = Array.from({ length: visits }, (_, i) => {
      const project = completed[(index + i) % completed.length];
      return {
        id: `cert-${user_id}-${i + 1}`,
        projectId: project.id,
        projectTitle: project.title,
        eventDate: project.start,
        hours: Math.min(project.hours, 1 + ((index + i) % 4) * 0.5),
        isCertified: true,
        organizationName: mockOrganization.name,
      };
    }).sort((a, b) => b.eventDate.localeCompare(a.eventDate));
    const hours = events.reduce((sum, event) => sum + event.hours, 0);
    for (const event of events) {
      const record = byProject.get(event.projectId);
      if (!record) throw Error("Missing sample event.");
      record.hours += event.hours;
      record.count++;
    }
    demoMemberDetails[user_id] = { events, totalHours: hours };
    demoMemberHours[user_id] = {
      totalHours: hours,
      eventCount: events.length,
      lastEventDate: events[0].eventDate,
    };
  });
  const projectTotals = [...byProject.values()].sort(
    (a, b) => b.hours - a.hours,
  );
  const demoReportSummary = {
    projectTotals,
    totalHours: projectTotals.reduce((sum, p) => sum + p.hours, 0),
    certificatesIssued: projectTotals.reduce((sum, p) => sum + p.count, 0),
    totalProjects: mockProjects.length,
    completedProjects: completed.length,
    upcomingProjects: mockProjects.filter(
      (project) => project.status === "upcoming",
    ).length,
    cancelledProjects: mockProjects.filter(
      (project) => project.status === "cancelled",
    ).length,
  };
  return {
    mockProjects,
    demoReportSummary,
    demoMemberHours,
    demoMemberDetails,
  };
}
