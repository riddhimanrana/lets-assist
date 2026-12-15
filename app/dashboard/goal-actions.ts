"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { repairGoals } from "./_components/goal-progress";
import { goalSnapshot, type GoalSnapshot } from "./_components/goal-snapshot";

const request = z.strictObject({
  userId: z.uuid(),
  revision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  change: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("repair") }),
    z.strictObject({
      type: z.enum(["hours", "events"]),
      value: z.number().int().nonnegative(),
    }),
  ]),
});

type GoalResult =
  | { status: "saved"; snapshot: NonNullable<GoalSnapshot> }
  | { status: "conflict" | "unavailable" | "invalid" | "unauthorized" };

export async function saveVolunteerGoal(
  input: z.infer<typeof request>,
): Promise<GoalResult> {
  const parsed = request.safeParse(input);
  if (!parsed.success) return { status: "invalid" };
  const { userId, revision, change } = parsed.data;
  const { user, error, requiresMfa } = await getAuthUser({
    sensitive: true,
    checkMfa: true,
  });
  if (error) return { status: "unavailable" };
  if (!user || requiresMfa || user.id !== userId)
    return { status: "unauthorized" };

  const db = await createClient();
  const { data: profile, error: readError } = await db
    .from("profiles")
    .select("volunteer_goals")
    .eq("id", user.id)
    .maybeSingle();
  if (readError || !profile) return { status: "unavailable" };
  const raw: unknown = profile.volunteer_goals;
  const current = goalSnapshot(raw);
  if (current === undefined) return { status: "unavailable" };
  const field = change.type === "hours" ? "hours_goal" : "events_goal";

  // A retry after a lost response can acknowledge a saved value without
  // touching the row again. Never replay a repair against an intact document.
  if (change.type !== "repair" && current?.values?.[field] === change.value)
    return { status: "saved", snapshot: current };
  if ((current?.revision ?? null) !== revision) return { status: "conflict" };
  const damaged = current?.values === null;
  if ((change.type === "repair") !== damaged) return { status: "invalid" };

  const previous =
    typeof raw === "object" && raw && !Array.isArray(raw) ? raw : {};
  const values = current?.values ?? repairGoals(raw);
  const next = {
    ...previous,
    ...values,
    ...(change.type === "repair" ? {} : { [field]: change.value }),
  };

  // The original jsonb, including any fields from older clients, must still
  // match at write time. SQL NULL and a JSON null both represent unset goals.
  const update = db
    .from("profiles")
    .update({ volunteer_goals: next })
    .eq("id", user.id);
  const checked =
    raw === null
      ? update.or("volunteer_goals.is.null,volunteer_goals.eq.null")
      : update.eq("volunteer_goals", JSON.stringify(raw));
  const result = await checked.select("id,volunteer_goals").maybeSingle();
  if (result.error) return { status: "unavailable" };
  if (!result.data || result.data.id !== user.id) return { status: "conflict" };
  const saved = goalSnapshot(result.data.volunteer_goals);
  if (
    !saved?.values ||
    saved.values.hours_goal !== next.hours_goal ||
    saved.values.events_goal !== next.events_goal
  )
    return { status: "unavailable" };
  return { status: "saved", snapshot: saved };
}
