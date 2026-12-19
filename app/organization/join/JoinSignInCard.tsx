import Link from "next/link";
import { buttonVariants } from "@/components/ui/button-variants";
import { InviteCard } from "./InviteCard";

/** The organization lookup requires a signed-in account. */
export default function JoinSignInCard({ joinCode }: { joinCode: string }) {
  const destination = encodeURIComponent("/organization/join?code=" + joinCode);
  return (
    <InviteCard
      description="Sign in or create an account to see the organization. You’ll decide whether to join after signing in."
      footer={
        <>
          <Link
            className={buttonVariants()}
            prefetch={false}
            href={"/login?redirect=" + destination}
          >
            Sign in to review
          </Link>
          <Link
            className={buttonVariants({ variant: "outline" })}
            prefetch={false}
            href={"/signup?redirect=" + destination}
          >
            Create account
          </Link>
        </>
      }
    />
  );
}
