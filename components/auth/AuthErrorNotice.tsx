import Link from "next/link";
import { CircleAlert } from "lucide-react";

import { NoticePage } from "@/components/projects/NoticePage";
import { buttonVariants } from "@/components/ui/button-variants";
import { accountSwitchHref } from "@/lib/auth/account-entry";

// Error pages are public links. Pick the text here, even if a provider
// supplies a description or an older link has a message in the fragment.
export function AuthErrorNotice({
  code,
  returnTo,
  verification = false,
}: {
  code?: string;
  returnTo?: string;
  verification?: boolean;
}) {
  const email =
    verification || code === "verification_failed" || code === "otp_expired";
  const description = email
    ? "Open the newest link in your email in the browser where you started. If you already confirmed your address, try logging in."
    : code === "access_denied"
      ? "Sign-in stopped before it finished. Try again or sign in with your email and password."
      : "This sign-in link didn’t work. Start again in the same browser and use the newest link.";

  return (
    <NoticePage
      icon={<CircleAlert aria-hidden="true" />}
      tone="destructive"
      title={email ? "Email verification error" : "Couldn’t sign in"}
      description={description}
      actions={
        <>
          <Link
            href={accountSwitchHref("/login", returnTo)}
            className={buttonVariants()}
          >
            Back to login
          </Link>
          <Link
            href="/help#getting-started-account"
            className={buttonVariants({ variant: "outline" })}
          >
            Get account help
          </Link>
        </>
      }
    />
  );
}
