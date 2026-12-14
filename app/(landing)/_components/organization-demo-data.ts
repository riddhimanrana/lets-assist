import type { Project } from "@/types";
import { getProjectStatus } from "@/utils/project";

type DemoMemberHours = {
  totalHours: number;
  eventCount: number;
  lastEventDate: string;
};

type DemoMemberEvent = {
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
  // A reserved example domain and no verified mark: this organization is a
  // sample, and the section's eyebrow says so.
  website: "https://sanramon.example/",
  verified: false,
  logo_url: "/logos/sanramon.jpg",
  description:
    "A community coalition connecting residents, schools, and local nonprofits to improve San Ramon through service and events. Note that this is a mock and is not affiliated with the actual City of San Ramon.",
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
      organization_id: "org_sanramon_1",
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

function oneTime(dateISO: string, start: string, end: string) {
  const date = dateISO.slice(0, 10);
  return { oneTime: { date, startTime: start, endTime: end, volunteers: 20 } };
}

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
    title: "Downtown Summer Market Support",
    description:
      "Volunteer greeters, wayfinding, and vendor support for the city market.",
    location: "San Ramon City Center",
    dateISO: "2026-07-19T00:00:00.000Z",
    status: "upcoming" as const,
    creatorId: "u-1",
    start: "09:00",
    end: "12:00",
  },
  {
    id: "#p2",
    title: "Community Data Cleanup",
    description:
      "A city records cleanup and intake shift that was paused before launch.",
    location: "City Hall Annex",
    dateISO: "2026-07-11T00:00:00.000Z",
    status: "cancelled" as const,
    creatorId: "u-2",
    start: "11:00",
    end: "13:00",
  },
  {
    id: "#p3",
    title: "Library Homework Help Night",
    description: "Plant trees to expand shaded spaces in the park.",
    location: "San Ramon Library",
    dateISO: "2026-06-28T00:00:00.000Z",
    status: "completed" as const,
    creatorId: "u-3",
    start: "08:00",
    end: "10:00",
  },
  {
    id: "#p4",
    title: "Senior Tech Support Clinic",
    description: "Help residents set up devices, email, and online forms.",
    location: "Community Center Annex",
    dateISO: "2026-06-18T00:00:00.000Z",
    status: "completed" as const,
    creatorId: "u-4",
    start: "16:00",
    end: "18:30",
  },
  {
    id: "#p5",
    title: "Bollinger Canyon Creek Cleanup",
    description:
      "A community creek cleanup to protect local trails and wildlife.",
    location: "Bollinger Canyon Trailhead",
    dateISO: "2026-05-30T00:00:00.000Z",
    status: "completed" as const,
    creatorId: "u-5",
    start: "10:00",
    end: "12:00",
  },
  {
    id: "#p6",
    title: "City Park Tree Planting",
    description: "Plant trees to expand shaded spaces in the park.",
    location: "San Ramon Central Park",
    dateISO: "2026-07-26T00:00:00.000Z",
    status: "upcoming" as const,
    creatorId: "u-6",
    start: "09:30",
    end: "12:30",
  },
  {
    id: "#p7",
    title: "Food Pantry Sorting Shift",
    description: "Sort canned goods and assemble weekend food boxes.",
    location: "Tri-Valley Food Pantry",
    dateISO: "2026-05-19T00:00:00.000Z",
    status: "completed" as const,
    creatorId: "u-7",
    start: "12:00",
    end: "17:00",
  },
  {
    id: "#p8",
    title: "Neighborhood Cleanup Sprint",
    description: "A quick park and trail cleanup for the summer series.",
    location: "Windemere Trails",
    dateISO: "2026-04-21T00:00:00.000Z",
    status: "cancelled" as const,
    creatorId: "u-8",
    start: "14:00",
    end: "16:30",
  },
  {
    id: "#p9",
    title: "Trail Stewardship Walk",
    description: "Remove litter and document trail wear for the parks team.",
    location: "Las Trampas Trailhead",
    dateISO: "2026-03-23T00:00:00.000Z",
    status: "completed" as const,
    creatorId: "u-9",
    start: "07:30",
    end: "10:00",
  },
  {
    id: "#p10",
    title: "Thanksgiving Meal Packing",
    description: "Pack donated groceries and holiday meal kits.",
    location: "Community Resource Hub",
    dateISO: "2026-07-14T00:00:00.000Z",
    status: "upcoming" as const,
    creatorId: "u-10",
    start: "13:00",
    end: "16:00",
  },
  {
    id: "#p11",
    title: "Youth Mentorship Mixer",
    description: "Welcome students, mentors, and families to the fall kickoff.",
    location: "Bishop Ranch Conference Center",
    dateISO: "2026-06-07T00:00:00.000Z",
    status: "completed" as const,
    creatorId: "u-11",
    start: "18:00",
    end: "20:00",
  },
  {
    id: "#p12",
    title: "River Restoration Survey",
    description: "Map invasive plants and report areas that need cleanup.",
    location: "Bollinger Creek Preserve",
    dateISO: "2026-08-02T00:00:00.000Z",
    status: "upcoming" as const,
    creatorId: "u-12",
    start: "08:00",
    end: "11:00",
  },
] as const;

export const mockProjects: Project[] = projectSeeds.map((project, index) => ({
  id: project.id,
  title: project.title,
  description: project.description,
  location: project.location,
  created_at: project.dateISO,
  event_type: "oneTime",
  schedule: oneTime(project.dateISO, project.start, project.end),
  status: project.status,
  visibility: "public",
  creator_id: project.creatorId,
  verification_method: "manual",
  require_login: true,
  pause_signups: false,
  profiles: mockProfile,
  organization_id: "org_sanramon_1",
  created_by_role: index < 2 ? "admin" : "staff",
}));

const nonCancelledProjects = mockProjects.filter(
  (project) => getProjectStatus(project) !== "cancelled",
);
const projectDates = nonCancelledProjects.map((project) => project.created_at);

const demoMemberHourEntries = mockMembers.map((member, index) => {
  const projectOffset = index % nonCancelledProjects.length;
  const eventCount = 2 + (index % 4);
  const events: DemoMemberEvent[] = Array.from(
    { length: eventCount },
    (_, eventIndex) => {
      const project =
        nonCancelledProjects[
          (projectOffset + eventIndex) % nonCancelledProjects.length
        ];
      const projectDate =
        projectDates[(projectOffset + eventIndex) % projectDates.length];
      const hours = 1 + ((index + eventIndex) % 4) * 0.5;

      return {
        id: `cert-${member.user_id}-${eventIndex + 1}`,
        projectTitle: project.title,
        eventDate: projectDate,
        hours,
        isCertified: eventIndex % 3 !== 0 || project.status === "completed",
        organizationName: "San Ramon City Alliance",
      };
    },
  );

  const totalHours = events.reduce((sum, event) => sum + event.hours, 0);
  const lastEventDate = events[0]?.eventDate ?? "2026-01-01T00:00:00.000Z";

  return [
    member.user_id,
    {
      totalHours,
      eventCount: events.length,
      lastEventDate,
    } satisfies DemoMemberHours,
  ] as const;
});

export const demoMemberHours = Object.fromEntries(
  demoMemberHourEntries,
) as Record<string, DemoMemberHours>;

export const demoMemberDetails = Object.fromEntries(
  demoMemberHourEntries.map(([userId, summary], index) => {
    const projectOffset = index % nonCancelledProjects.length;
    const eventCount = summary.eventCount;
    const events: DemoMemberEvent[] = Array.from(
      { length: eventCount },
      (_, eventIndex) => {
        const project =
          nonCancelledProjects[
            (projectOffset + eventIndex) % nonCancelledProjects.length
          ];
        const projectDate =
          projectDates[(projectOffset + eventIndex) % projectDates.length];
        const hours = 1 + ((index + eventIndex) % 4) * 0.5;

        return {
          id: `cert-${userId}-${eventIndex + 1}`,
          projectTitle: project.title,
          eventDate: projectDate,
          hours,
          isCertified: eventIndex % 3 !== 0 || project.status === "completed",
          organizationName: "San Ramon City Alliance",
        };
      },
    );

    return [
      userId,
      {
        events,
        totalHours: summary.totalHours,
      },
    ] as const;
  }),
) as Record<string, { events: DemoMemberEvent[]; totalHours: number }>;

export const demoReportSummary = {
  totalHours: Object.values(demoMemberHours).reduce(
    (sum, entry) => sum + entry.totalHours,
    0,
  ),
  totalProjects: mockProjects.length,
  upcomingProjects: mockProjects.filter(
    (project) => getProjectStatus(project) === "upcoming",
  ).length,
  completedProjects: mockProjects.filter(
    (project) => getProjectStatus(project) === "completed",
  ).length,
  cancelledProjects: mockProjects.filter(
    (project) => getProjectStatus(project) === "cancelled",
  ).length,
  activeProjects: mockProjects.filter(
    (project) => getProjectStatus(project) === "in-progress",
  ).length,
  eventViews: 1842,
  engagementRate: 63,
  certificatesIssued: Object.values(demoMemberDetails).reduce(
    (sum, entry) =>
      sum + entry.events.filter((event) => event.isCertified).length,
    0,
  ),
};
