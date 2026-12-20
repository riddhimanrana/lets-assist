import { organizationJoinPath } from "@/lib/organization/join-code";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button-variants";
import { InviteCard, type InviteOrganization } from "./InviteCard";

interface JoinSignInCardProps {
  organization: InviteOrganization & { id: string };
  joinCode: string;
}

/** Signed-out view of a join-code link: sign in or sign up, then come back. */
export default function JoinSignInCard({
  organization,
  joinCode,
}: JoinSignInCardProps) {
  const query = new URLSearchParams({
    redirect: organizationJoinPath({
      code: joinCode,
      organizationId: organization.id,
    }),
  });
  return (
    <InviteCard
      organization={organization}
      description="Sign in or create an account, then confirm you want to join. If your school gave you this code, use your school account."
      footer={
        <>
          <Link className={buttonVariants()} href={`/login?${query}`}>
            Sign in to join
          </Link>
          <Link
            className={buttonVariants({ variant: "outline" })}
            href={`/signup?${query}`}
          >
            Create account
          </Link>
          <Link
            className={buttonVariants({ variant: "ghost" })}
            href="/organization/join"
          >
            Use another code
          </Link>
        </>
      }
    />
  );
}
