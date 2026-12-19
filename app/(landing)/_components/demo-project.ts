import type { Organization, Project } from "@/types";
import type { ProjectCreatorProfileRecord } from "@/lib/profile/public";
import { landingDemoAssets } from "./landing-demo-assets";
import { landingDemoDate } from "./landing-demo-dates";

const { projectImage: PROJECT_IMAGE, coordinatorImage: COORDINATOR_IMAGE } =
  landingDemoAssets(process.env.NEXT_PUBLIC_SUPABASE_URL);

export function buildDemoProject(demoDateAnchor: string) {
  const dayOne = landingDemoDate(demoDateAnchor, 31);
  const dayTwo = landingDemoDate(demoDateAnchor, 32);

  const organization: Organization = {
    id: "demo-org-dvhs",
    name: "Dougherty Valley High School",
    username: "dvhs",
    type: "school",
    verified: true,
    logo_url: "/logos/dvhs.png",
    description: "Demo organization for the landing page.",
  };

  const creator: ProjectCreatorProfileRecord = {
    id: "demo-creator",
    username: "riddhimanrana",
    full_name: "Riddhiman Rana",
    avatar_url: COORDINATOR_IMAGE,
    email: "volunteer@example.org",
    created_at: "2024-01-01T00:00:00.000Z",
    profile_visibility: "public",
    trusted_member: true,
  };

  const project: Project = {
    id: "demo-santa-cruz-cleanup",
    title: "Santa Cruz Beach Cleanup",
    description:
      "Join us for a community beach cleanup event in Santa Cruz. We will have multiple cleanup teams across the boardwalk, shoreline, and sorting station. All supplies will be provided. Please wear comfortable clothing and closed-toe shoes.",
    location: "Santa Cruz Beach Boardwalk Parking",
    location_data: {
      text: "515 Beach St, Santa Cruz, CA 95060, USA",
      display_name: "Santa Cruz Beach Boardwalk Parking",
      coordinates: {
        latitude: 36.9642,
        longitude: -122.0246,
      },
    },
    event_type: "multiDay",
    verification_method: "qr-code",
    require_login: false,
    enable_volunteer_comments: false,
    show_attendees_publicly: false,
    waiver_required: false,
    creator_id: creator.id,
    schedule: {
      multiDay: [
        {
          date: dayOne,
          slots: [
            {
              name: "Shoreline team",
              startTime: "09:00",
              endTime: "11:30",
              volunteers: 25,
            },
            {
              name: "Supply table",
              startTime: "10:00",
              endTime: "13:00",
              volunteers: 8,
            },
          ],
        },
        {
          date: dayTwo,
          slots: [
            {
              name: "Cleanup team",
              startTime: "13:00",
              endTime: "16:00",
              volunteers: 25,
            },
            {
              name: "Recycling sort station",
              startTime: "15:00",
              endTime: "17:00",
              volunteers: 12,
            },
          ],
        },
      ],
    },
    status: "upcoming",
    visibility: "public",
    organization_id: organization.id,
    organization,
    pause_signups: false,
    profiles: {
      full_name: creator.full_name,
      email: creator.email,
      avatar_url: creator.avatar_url,
      username: creator.username,
      created_at: creator.created_at,
      profile_visibility: "public",
    },
    created_at: "2024-01-01T00:00:00.000Z",
    cover_image_url: PROJECT_IMAGE,
    project_timezone: "America/Los_Angeles",
  };

  const days = project.schedule.multiDay!;
  const spots = [
    [14, 5],
    [9, 7],
  ];
  const remainingSlots = Object.fromEntries(
    days.flatMap((day, dayIndex) =>
      day.slots.map((_, slotIndex) => [
        `${day.date}-${dayIndex}-${slotIndex}`,
        spots[dayIndex][slotIndex],
      ]),
    ),
  );
  return { project, creator, organization, days, remainingSlots };
}
