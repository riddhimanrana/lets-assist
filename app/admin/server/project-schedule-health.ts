"use server";

import "server-only";
import type { ProjectScheduleHealthResult } from "@/lib/admin/project-schedule-health";
import { readProjectScheduleHealth } from "./project-schedule-health-read";
import { checkSuperAdmin } from "./auth";

export async function getProjectScheduleHealth(): Promise<ProjectScheduleHealthResult> {
  const { isAdmin, userId } = await checkSuperAdmin();
  if (!isAdmin || !userId) return { error: "Super admin access required." };
  return readProjectScheduleHealth(userId);
}
