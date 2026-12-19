"use server";
import { safeConsole } from "@/lib/safe-console";

import "server-only";

import { z } from "zod";
import { getAdminClient } from "@/lib/supabase/admin";
import {
  reviewFilters,
  TRUST_REVIEW_PAGE_SIZE,
  type TrustReviewPage,
  type TrustReviewRequest,
} from "@/lib/admin/trusted-applications";
import { readAccountAccessFromMetadata } from "@/lib/auth/account-access";
import { checkSuperAdmin } from "./auth";
import { readBannedUntil, type UserAccessControlResult } from "./shared";

const reviewQuery = z
  .object({
    page: z.number().int().min(1).max(100_000).default(1),
    status: z.enum(reviewFilters).default("all"),
    search: z
      .string()
      .trim()
      .max(100)
      .refine((value) => !value.includes("*"))
      .default(""),
  })
  .strict();

// Quote PostgREST filter values and escape SQL pattern metacharacters.
// Only the fixed column names below ever enter the expression.
function containsText(term: string) {
  return JSON.stringify("%" + term.replace(/[\\%_]/gu, "\\$&") + "%");
}

export async function getTrustedMemberApplications(
  input: Partial<TrustReviewRequest> = {},
): Promise<
  (TrustReviewPage & { error?: never }) | { error: string; data?: never }
> {
  "use server";
  const { isAdmin } = await checkSuperAdmin();
  if (!isAdmin) return { error: "Unauthorized" };
  const parsed = reviewQuery.safeParse(input);
  if (!parsed.success)
    return {
      error:
        "Check the page and use a search of up to 100 characters without asterisks.",
    };
  const { page, status, search } = parsed.data;
  const start = (page - 1) * TRUST_REVIEW_PAGE_SIZE;
  const failure = {
    error: "We couldn’t load the complete application list. Try again.",
  };
  try {
    const supabase = getAdminClient();
    let request = supabase
      .from("trusted_member")
      .select("id,user_id,name,email,reason,status,created_at", {
        count: "exact",
      });
    if (status === "pending") request = request.is("status", null);
    else if (status !== "all")
      request = request.eq("status", status === "approved");
    if (search) {
      const pattern = containsText(search);
      request = request.or("name.ilike." + pattern + ",email.ilike." + pattern);
    }
    const { data, error, count } = await request
      .order("created_at", { ascending: status === "pending" })
      .order("id", { ascending: true })
      .range(start, start + TRUST_REVIEW_PAGE_SIZE - 1);
    if (
      error ||
      !data ||
      count === null ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      data.length !==
        Math.min(Math.max(count - start, 0), TRUST_REVIEW_PAGE_SIZE)
    )
      return failure;
    if (!data.length) return { data: [], total: count, query: parsed.data };

    const ids = data.map((row) => row.user_id);
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length)
      return failure;
    const { data: profiles, error: profileError } = await supabase
      .from("profiles")
      .select("id,full_name,email,username,avatar_url")
      .in("id", ids);
    if (profileError || !profiles) return failure;
    const byUser = new Map(profiles.map((profile) => [profile.id, profile]));
    return {
      query: parsed.data,
      total: count,
      data: data.map((item) => ({
        id: item.id,
        user_id: item.user_id,
        created_at: item.created_at,
        status: item.status,
        name: item.name || "",
        email: item.email || "",
        reason: item.reason || "",
        profiles: byUser.get(item.user_id) ?? null,
      })),
    };
  } catch {
    return failure;
  }
}

export async function updateTrustedMemberStatus(
  userId: string,
  status: boolean,
  expected: boolean | null = null,
) {
  "use server";
  const { isAdmin, userId: actorId } = await checkSuperAdmin();
  if (!isAdmin || !actorId) return { error: "Unauthorized" };
  if (
    !z.guid().safeParse(userId).success ||
    typeof status !== "boolean" ||
    (expected !== null && typeof expected !== "boolean")
  )
    return { error: "Invalid application decision." };
  const failure = {
    error:
      "Could not confirm this decision. Refresh the application before trying again.",
  };
  try {
    const { data, error } = await getAdminClient().rpc(
      "decide_trusted_application",
      {
        p_actor_id: actorId,
        p_user_id: userId,
        p_expected: expected,
        p_status: status,
      },
    );
    if (error?.code === "P0002")
      return {
        error:
          "This application or account is unavailable. Refresh the list before reviewing it again.",
      };
    if (error?.code === "P0001")
      return {
        error:
          "Another administrator changed this application. Refresh to see the latest decision.",
      };
    if (error || (data !== "updated" && data !== "unchanged")) return failure;
    return { success: true };
  } catch {
    return failure;
  }
}

export async function searchUsers(query: string) {
  "use server";
  const { isAdmin } = await checkSuperAdmin();
  if (!isAdmin) return { error: "Unauthorized" };
  const term = typeof query === "string" ? query.trim() : "";
  if (term.length < 2 || term.length > 100 || term.includes("*"))
    return { error: "Search with 2 to 100 characters without asterisks." };
  const pattern = containsText(term);
  const { data: profiles, error } = await getAdminClient()
    .from("profiles")
    .select("id, full_name, username, email, avatar_url")
    .or(
      "full_name.ilike." +
        pattern +
        ",email.ilike." +
        pattern +
        ",username.ilike." +
        pattern,
    )
    .order("id", { ascending: true })
    .limit(5);

  if (error) {
    safeConsole.error("Could not search user accounts.", { code: error.code });
    return { error: "Failed to search users" };
  }

  if (!profiles || profiles.length === 0) return { data: [] };

  const results = profiles.map((p) => ({
    id: p.id,
    email: p.email || "", // profiles should have email, fallback to empty if null
    full_name: p.full_name,
    avatar_url: p.avatar_url,
    username: p.username,
  }));

  return { data: results };
}

export async function addTrustedMember(
  userId: string,
  _email: string,
  _name: string,
) {
  "use server";
  const { isAdmin, userId: actorId } = await checkSuperAdmin();
  if (!isAdmin || !actorId) return { error: "Unauthorized" };
  if (!z.guid().safeParse(userId).success) return { error: "Invalid member." };
  // Keep the public action signature. Identity, profile synchronization and
  // the in-app notification all belong to the server-side transaction.
  const failure = {
    error:
      "Could not confirm membership. Refresh the list before trying again.",
  };
  try {
    const { data, error } = await getAdminClient().rpc(
      "grant_trusted_membership",
      {
        p_actor_id: actorId,
        p_user_id: userId,
      },
    );
    if (error?.code === "P0002")
      return { error: "This account is unavailable." };
    if (error) return failure;
    if (data === "exists")
      return {
        error:
          "This person already has a trusted member record. Review it in the list.",
      };
    return data === "added" ? { success: true } : failure;
  } catch {
    return failure;
  }
}

export async function getUserAccessControl(
  userId: string,
): Promise<{ data?: UserAccessControlResult; error?: string }> {
  "use server";
  const supabase = getAdminClient();
  const { isAdmin } = await checkSuperAdmin();

  if (!isAdmin) {
    return { error: "Unauthorized" };
  }

  if (!userId) {
    return { error: "User ID is required" };
  }

  const [{ data: profile }, authResult] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name, username, email")
      .eq("id", userId)
      .maybeSingle(),
    supabase.auth.admin.getUserById(userId),
  ]);

  const targetAuthUser = authResult.data.user;
  if (authResult.error || !targetAuthUser) {
    return { error: "User not found" };
  }

  const access = readAccountAccessFromMetadata(targetAuthUser.app_metadata);
  const bannedUntil = readBannedUntil(targetAuthUser);

  return {
    data: {
      id: userId,
      email: targetAuthUser.email ?? profile?.email ?? null,
      fullName: profile?.full_name ?? null,
      username: profile?.username ?? null,
      bannedUntil,
      access,
    },
  };
}
