import { redirect } from "next/navigation";
import type { Metadata } from "next";
import SignupClient from "./SignupClient";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { resolveAccountEntry, type EntryQuery } from "@/lib/auth/account-entry";
import { accountEntryEmail } from "@/lib/organization/invitation-preview";

export const metadata: Metadata = {
  title: "Sign Up",
  description:
    "Create an account to volunteer, organize projects and track hours.",
  referrer: "same-origin",
};

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<EntryQuery>;
}) {
  const query = await searchParams;
  const entry = resolveAccountEntry(query);
  const { user } = await getAuthUser({ allowMfaPending: true });
  if (user) redirect(entry.redirectPath || "/home");

  return (
    <SignupClient
      redirectPath={entry.redirectPath}
      prefilledEmail={await accountEntryEmail(entry, query.org)}
    />
  );
}
