import { Metadata } from "next";
import { normalizeRedirectPath } from "@/app/signup/redirect-utils";
import EmailExpiredClient from "./EmailExpiredClient";

export const metadata: Metadata = {
  title: "Email Verification",
  description: "Continue to sign in or request a new verification email.",
};

interface EmailExpiredPageProps {
  searchParams: Promise<{ email?: string; redirectAfterAuth?: string }>;
}

export default async function EmailExpiredPage({
  searchParams,
}: EmailExpiredPageProps) {
  const { email, redirectAfterAuth } = await searchParams;
  return (
    <EmailExpiredClient
      email={email ?? ""}
      redirectAfterAuth={normalizeRedirectPath(redirectAfterAuth)}
    />
  );
}
