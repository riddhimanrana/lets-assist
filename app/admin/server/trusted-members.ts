"use server";
import { safeConsole } from "@/lib/safe-console";

import "server-only";

import { z } from "zod";
import { getAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import { readAccountAccessFromMetadata } from "@/lib/auth/account-access";
import { checkSuperAdmin } from "./auth";
import {
  createServerNotification,
  readBannedUntil,
  type UserAccessControlResult,
} from "./shared";

export async function getTrustedMemberApplications() {
  "use server";
  const supabase = getAdminClient();

  const { isAdmin } = await checkSuperAdmin();
  if (!isAdmin) {
    redirect("/not-found");
  }

  const { data, error } = await supabase
    .from("trusted_member")
    .select(
      `
      id,
      user_id,
      name,
      email,
      reason,
      status,
      created_at
    `,
    )
    .order("created_at", { ascending: false });

  if (error) {
    safeConsole.error("Error fetching trusted member applications:", error);
    return { error: "Failed to fetch applications" };
  }

  if (data && data.length > 0) {
    const userIds = [...new Set(data.map((item) => item.user_id || item.id))];

    const { data: profiles, error: profileError } = await supabase
      .from("profiles")
      .select("id, full_name, username, avatar_url")
      .in("id", userIds);

    if (!profileError && profiles) {
      const profileMap = new Map(profiles.map((p) => [p.id, p]));
      const applicationsWithProfiles = data.map((item) => ({
        ...item,
        profiles: profileMap.get(item.user_id || item.id) || null,
      }));

      return { data: applicationsWithProfiles };
    }
  }

  const applicationsWithNullProfiles = (data || []).map((item) => ({
    ...item,
    profiles: null,
  }));

  return { data: applicationsWithNullProfiles };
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
  const supabase = getAdminClient();
  const { isAdmin } = await checkSuperAdmin();
  if (!isAdmin) return { error: "Unauthorized" };

  // Search in profiles table directly which is much more efficient than listUsers
  // and allows searching by name
  const { data: profiles, error } = await supabase
    .from("profiles")
    .select("id, full_name, username, email, avatar_url")
    .or(
      `full_name.ilike.%${query}%,email.ilike.%${query}%,username.ilike.%${query}%`,
    )
    .limit(5);

  if (error) {
    safeConsole.error("Error searching users:", error);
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
  email: string,
  name: string,
) {
  "use server";
  const supabase = getAdminClient();
  const { isAdmin } = await checkSuperAdmin();
  if (!isAdmin) return { error: "Unauthorized" };

  // Check if already exists
  const { data: existing } = await supabase
    .from("trusted_member")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();

  if (existing) {
    return { error: "User is already in the trusted member list." };
  }

  const now = new Date().toISOString();
  // removed updated_at as it doesn't exist in the table
  const { error } = await supabase.from("trusted_member").upsert(
    {
      id: userId,
      user_id: userId,
      email,
      name,
      reason: "Added manually by Admin",
      status: true,
      created_at: now,
    },
    {
      onConflict: "user_id",
    },
  );

  if (error) {
    safeConsole.error("Error adding trusted member:", error);
    return { error: error.message };
  }

  await supabase
    .from("profiles")
    .update({ trusted_member: true })
    .eq("id", userId);

  await createServerNotification(
    userId,
    "You are now a Trusted Member! 🎉",
    "An admin has granted you trusted member status. You can now create projects and organizations.",
    "success",
    "/trusted-member",
  );

  return { success: true };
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
