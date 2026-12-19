import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import ProfileClient from "./ProfileClient";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { readMembershipListings } from "@/lib/organization/account-memberships";
import { ReadLoadError } from "@/components/projects/ReadLoadError";

export const metadata: Metadata = {
  title: "Profile and privacy",
  description: "Manage your Let's Assist account settings",
};

export default async function ProfilePage() {
  const { user, error } = await getAuthUser();
  if (error) return <ReadLoadError title="We couldn’t check your account" />;
  if (!user) redirect("/login?redirect=/account/profile");
  const groups = await readMembershipListings(
    await createClient(),
    user.id,
  ).catch(() => null);
  return <ProfileClient key={user.id} accountId={user.id} groups={groups} />;
}
