import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { getPublicProfilesByIds } from "@/lib/profile/public";
import { safeConsole } from "@/lib/safe-console";
import {
  chunkReportSourceIds,
  createReportSourceBudget,
  readReportSourcePages,
  REPORT_SOURCE_MAX_PROJECTS,
  REPORT_SOURCE_MAX_RECORDS,
  type ReportSourcePage,
} from "@/lib/organization/report/source-pages";
import { ACTIVE_PROJECT_SIGNUP_STATUSES } from "@/lib/projects/availability";
import {
  createdProjectCards,
  firstJoinedRow,
  volunteerProjectCards,
  type CreatedSummary,
  type ProjectHostIdentity,
  type VolunteerSignupRow,
} from "@/lib/projects/personal-projects";
import { formatRecurrenceSummary } from "./recurrence-summary";

// Metadata, route selection and the signed-in view share one request-local check.
export const projectPageViewer = cache(async () => getAuthUser());

const cardFields =
  "id, title, location, creator_id, created_at, event_type, schedule, project_timezone, status, workflow_status, organization:organizations(name,logo_url)";

async function loadCreated(client: SupabaseClient, userId: string, now: Date) {
  const rows = await readReportSourcePages<CreatedSummary>((after, limit) => {
    // Embedded counts leave attendee identities and contact details out of this read.
    const query = client
      .from("projects")
      .select(
        cardFields +
          ", verification_method, recurrence_rule, confirmed:project_signups!project_signups_project_id_fkey(count), pending:project_signups!project_signups_project_id_fkey(count)",
        after ? undefined : { count: "exact" },
      )
      .eq("creator_id", userId)
      .in("confirmed.status", ["approved", "attended"])
      .eq("pending.status", "pending");
    if (after) query.gt("id", after);
    return query
      .order("id", { ascending: true })
      .limit(limit) as unknown as PromiseLike<ReportSourcePage<CreatedSummary>>;
  }, createReportSourceBudget(REPORT_SOURCE_MAX_PROJECTS));
  return createdProjectCards(rows, now, formatRecurrenceSummary);
}

async function creatorNames(signups: VolunteerSignupRow[]) {
  const ids = new Set<string>();
  for (const signup of signups) {
    const project = firstJoinedRow(signup.projects);
    if (project?.creator_id && !firstJoinedRow(project.organization))
      ids.add(project.creator_id);
  }
  const names = new Map<string, ProjectHostIdentity>();
  for (const chunk of chunkReportSourceIds([...ids])) {
    try {
      const { data, error } = await getPublicProfilesByIds(chunk);
      if (error) throw error;
      for (const profile of data ?? []) {
        if (profile.full_name)
          names.set(profile.id, {
            name: profile.full_name,
            logo: profile.avatar_url,
          });
      }
    } catch {
      safeConsole.warn("[my-projects] Some organizer names are unavailable.");
    }
  }
  return names;
}

async function loadVolunteering(
  client: SupabaseClient,
  userId: string,
  now: Date,
) {
  const rows = await readReportSourcePages<VolunteerSignupRow>(
    (after, limit) => {
      const query = client
        .from("project_signups")
        .select(
          "id, status, schedule_id, certificates!certificates_signup_id_fkey(signup_id,project_id,schedule_id,type), projects!project_signups_project_id_fkey(" +
            cardFields +
            ", published)",
          after ? undefined : { count: "exact" },
        )
        .eq("user_id", userId)
        .in("status", [...ACTIVE_PROJECT_SIGNUP_STATUSES]);
      if (after) query.gt("id", after);
      return query
        .order("id", { ascending: true })
        .limit(limit) as unknown as PromiseLike<
        ReportSourcePage<VolunteerSignupRow>
      >;
    },
    createReportSourceBudget(REPORT_SOURCE_MAX_RECORDS),
  );
  return volunteerProjectCards(rows, await creatorNames(rows), now);
}

export async function readPersonalProjects(
  client: SupabaseClient,
  userId: string,
  now = new Date(),
) {
  const [created, volunteering] = await Promise.allSettled([
    loadCreated(client, userId, now),
    loadVolunteering(client, userId, now),
  ]);
  if (created.status === "rejected")
    safeConsole.error("[my-projects] Could not load created projects.");
  if (volunteering.status === "rejected")
    safeConsole.error("[my-projects] Could not load volunteer signups.");
  return {
    created: created.status === "fulfilled" ? created.value : null,
    volunteering:
      volunteering.status === "fulfilled" ? volunteering.value : null,
  };
}
