import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  ENROLLMENT_PAUSED_MESSAGE,
  isOrganizationEnrollmentPaused,
} from "@/lib/organization/enrollment-admission";
import { safeConsole } from "@/lib/safe-console";
import { getAdminClient } from "@/lib/supabase/admin";
import { verifiedActionUser } from "@/lib/auth/verified-action-user";

export type JoinTarget = { organizationId: string; userId: string };

export type JoinReview = {
  organization: {
    id: string;
    name: string;
    username: string;
    logo_url: string | null;
  };
  userId: string;
  email: string | null;
  code: string;
};

export const invalidCode =
  "That code is no longer valid. Check the six digits or ask an administrator for a new code.";
const unavailable = {
  kind: "unavailable",
  error: "We couldn’t check the join code. Try again.",
} as const;
const invalid = { kind: "invalid", error: invalidCode } as const;

export function isOrganizationId(value: unknown): value is string {
  return z.uuid().safeParse(value).success;
}

// A code is a short, shared credential. Count both reviews and writes in
// the same per-account window. Never send the code to telemetry or the key.
export async function joinAccess(value: unknown, expected?: JoinTarget) {
  if (isOrganizationEnrollmentPaused())
    return { kind: "paused", error: ENROLLMENT_PAUSED_MESSAGE } as const;
  const code = typeof value === "string" ? value.trim() : "";
  if (!/^[0-9]{6}$/.test(code)) return invalid;
  try {
    const user = await verifiedActionUser();
    if (!user)
      return {
        kind: "signed-out",
        code,
        error: "Sign in to review the organization before joining.",
      } as const;
    if (expected && user.id !== expected.userId)
      return {
        kind: "changed",
        error: "Your account changed. Review this code again before joining.",
      } as const;
    const admin = getAdminClient();
    const { data: budget, error: limitError } = await admin.rpc(
      "consume_api_rate_limit",
      {
        p_key:
          "organization-join:" +
          createHash("sha256").update(user.id).digest("hex"),
        p_limit: 20,
        p_window_seconds: 300,
      },
    );
    const quota = Array.isArray(budget) ? budget[0] : budget;
    if (limitError || typeof quota?.allowed !== "boolean") return unavailable;
    if (!quota.allowed)
      return {
        kind: "limited",
        error: "Too many join attempts. Wait five minutes before trying again.",
      } as const;
    return { kind: "ready", user, admin, code } as const;
  } catch {
    return unavailable;
  }
}

export async function readJoinReview(value: unknown, organizationId?: string) {
  if (organizationId !== undefined && !isOrganizationId(organizationId))
    return invalid;
  const access = await joinAccess(value);
  if (access.kind !== "ready") return access;
  const { admin, code, user } = access;
  try {
    const { data: organization, error } = await admin
      .from("organizations")
      .select("id, name, username, logo_url")
      .eq("join_code", code)
      .maybeSingle();
    if (error) {
      // PostgREST error messages can include the join code.
      safeConsole.error("Error looking up organization join code.", {
        code: error.code,
      });
      return unavailable;
    }
    if (!organization) return invalid;
    if (organizationId && organization.id !== organizationId)
      return {
        kind: "mismatch",
        error:
          "This code doesn’t match this organization. Ask its administrator for the correct code.",
      } as const;
    const review: JoinReview = {
      organization: {
        id: organization.id,
        name: organization.name,
        username: organization.username,
        logo_url: organization.logo_url,
      },
      userId: user.id,
      email: user.email ?? null,
      code,
    };
    return { kind: "ready", review } as const;
  } catch {
    return unavailable;
  }
}
