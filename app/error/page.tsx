import type { Metadata } from "next";

import { AuthErrorNotice } from "@/components/auth/AuthErrorNotice";

export const metadata: Metadata = {
  title: "Sign-in help",
  description: "Try signing in again or get help with your account.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function ErrorPage({
  searchParams,
}: {
  searchParams: Promise<{
    code?: string | string[];
    redirect?: string | string[];
  }>;
}) {
  const { code, redirect } = await searchParams;
  return (
    <AuthErrorNotice
      code={typeof code === "string" ? code : undefined}
      returnTo={typeof redirect === "string" ? redirect : undefined}
    />
  );
}
