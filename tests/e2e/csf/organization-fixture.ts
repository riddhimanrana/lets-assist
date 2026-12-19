import { randomInt, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import { localActors } from "./helpers";

/** A regular club with no plugin installed, separate from the chapter seed. */
export async function withLocalClub(
  check: (club: {
    id: string;
    path: string;
    projectIds: string[];
  }) => Promise<void>,
) {
  const local = getCsfIsolatedSupabaseEnv();
  const admin = createClient(local.url, local.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: owner, error } = await admin
    .from("profiles")
    .select("id")
    .eq("email", localActors.admin.email)
    .single();
  if (error || !owner) throw new Error("Missing local club organizer.");
  const id = randomUUID();
  const username = `riverside-${id.slice(0, 8)}`;
  const projects = [
    { title: "Pantry restock", days: 3, visibility: "public" },
    { title: "Member welcome table", days: 7, visibility: "organization_only" },
    { title: "Unlisted supply pickup", days: 14, visibility: "unlisted" },
  ].map(({ days, ...details }) => ({
    ...details,
    id: randomUUID(),
    organization_id: id,
    creator_id: owner.id,
    description:
      "Bring a friend and help sort donations at the local food pantry.",
    location: "Riverside Community Center",
    event_type: "oneTime",
    verification_method: "manual",
    workflow_status: "published",
    status: "upcoming",
    project_timezone: "America/Los_Angeles",
    schedule: {
      oneTime: {
        date: new Date(Date.now() + days * 86_400_000)
          .toISOString()
          .slice(0, 10),
        startTime: "09:00",
        endTime: "11:00",
        volunteers: 8,
      },
    },
  }));
  const created = await admin.from("organizations").insert({
    id,
    username,
    name: "Riverside Service Club",
    type: "school",
    description:
      "We host neighborhood cleanups and stock the community pantry.",
    join_code: String(randomInt(100000, 1000000)),
    show_members_publicly: false,
  });
  if (created.error) throw new Error("Failed to create the fictional club.");
  try {
    const member = await admin.from("organization_members").insert({
      organization_id: id,
      user_id: owner.id,
      role: "admin",
      status: "active",
    });
    if (member.error)
      throw new Error("Failed to assign the local club organizer.");
    const seeded = await admin.from("projects").insert(projects);
    if (seeded.error) throw new Error("Failed to seed local club projects.");
    await check({
      id,
      path: `/organization/${username}`,
      projectIds: projects.map((project) => project.id),
    });
  } finally {
    await cleanup();
  }

  async function cleanup() {
    const removed = await admin
      .from("projects")
      .delete()
      .eq("organization_id", id)
      .in(
        "id",
        projects.map((project) => project.id),
      );
    const club = await admin.from("organizations").delete().eq("id", id);
    if (removed.error || club.error)
      throw new Error("Could not remove the fictional club fixture.");
  }
}
