import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import { buttonVariants } from "@/components/ui/button-variants";
import { InviteCard, InviteShell } from "./InviteCard";
import JoinSignInCard from "./JoinSignInCard";
import JoinConfirmation from "./JoinConfirmation";
import { readJoinReview } from "./access";

export const metadata: Metadata = {
  title: "Join organization",
  description: "Review your organization invitation on Let’s Assist.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function JoinOrganizationPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string | string[] }>;
}) {
  const { code } = await searchParams;
  if (!code) redirect("/organization");
  const result = await readJoinReview(code);
  if (result.kind === "invalid") redirect("/organization?error=invalid-code");

  if (result.kind === "unavailable")
    return (
      <InviteShell>
        <div className="w-full max-w-sm">
          <ReadLoadError title="We couldn't check this join link" />
        </div>
      </InviteShell>
    );

  return (
    <InviteShell>
      {result.kind === "signed-out" ? (
        <JoinSignInCard joinCode={result.code} />
      ) : result.kind === "ready" ? (
        <InviteCard organization={result.review.organization}>
          <JoinConfirmation review={result.review} />
        </InviteCard>
      ) : (
        <InviteCard
          footer={
            <Link
              href="/organization"
              className={buttonVariants({ variant: "outline" })}
            >
              Back to organizations
            </Link>
          }
        >
          <p className="text-center text-sm" role="alert">
            {result.error}
          </p>
        </InviteCard>
      )}
    </InviteShell>
  );
}
