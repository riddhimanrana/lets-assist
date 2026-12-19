import { normalizeRedirectPath } from "@/app/signup/redirect-utils";
import { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import ResetPasswordClient from "./ResetPasswordClient";

export const metadata: Metadata = {
  title: "Reset Password",
  robots: { index: false, follow: false },
  description: "Reset your Let's Assist password.",
};

type Props = {
  searchParams: Promise<{
    token?: string;
    error?: string;
    redirect?: string | string[];
  }>;
};

export default async function ResetPasswordPage({ searchParams }: Props) {
  const supabase = await createClient();

  // Visiting the reset page should never invalidate an active session.
  const { data: claimsData } = await supabase.auth.getClaims();
  if (claimsData?.claims) {
    redirect("/account/security");
  }

  // Explicitly read the search param before passing it
  const search = await searchParams;
  // Never display a message supplied by an untrusted link.
  const error =
    search.error === "recovery-expired"
      ? "That reset link is invalid or has expired. Request a new one and open it in this browser."
      : undefined;

  return (
    <ResetPasswordClient
      error={error}
      redirectPath={normalizeRedirectPath(
        typeof search.redirect === "string" ? search.redirect : null,
      )}
    />
  );
}
