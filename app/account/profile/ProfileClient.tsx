"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Eye } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useUserProfile } from "@/hooks/useUserProfile";
import { EmailAddressesSection } from "./EmailAddressesSection";
import { ProfileForm } from "./ProfileForm";
import { VisibilitySection } from "./VisibilitySection";
import { MembershipListings } from "./MembershipListings";
import type { MembershipListing } from "@/lib/organization/account-memberships";

// How long the placeholders may show before the page offers a way forward.
const SLOW_LOAD_HINT_MS = 10_000;

export default function ProfileClient({
  accountId,
  groups,
}: { accountId?: string; groups?: MembershipListing[] | null } = {}) {
  const { user, loading: isAuthLoading } = useAuth();
  const {
    profile,
    loading: isProfileLoading,
    pending,
    error,
    errorSource,
    refetch,
  } = useUserProfile();
  const isDataLoading = isAuthLoading || isProfileLoading;
  const [isSlow, setIsSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const userId = user?.id;

  // A slow load is not a failed load. The hint only says it is taking a while,
  // and it starts over for each attempt and each account.
  useEffect(() => {
    if (!isDataLoading) return;
    const timer = setTimeout(() => setIsSlow(true), SLOW_LOAD_HINT_MS);
    return () => {
      clearTimeout(timer);
      setIsSlow(false);
    };
  }, [isDataLoading, attempt, userId]);

  function retryProfileLoad() {
    setAttempt((current) => current + 1);
    void refetch();
  }

  const loadFailed = !isDataLoading && error !== null;
  // A settings-only failure leaves the profile read intact, row or no row.
  const profileReadFailed = loadFailed && errorSource !== "settings";
  // With no profile to show, an empty form would read as an empty profile.
  const showEditors = !profileReadFailed || profile !== null;
  const failureNotice = !profileReadFailed
    ? {
        title: "Your notification settings could not be loaded",
        description:
          "Your profile details below are current. Nothing was changed.",
      }
    : profile
      ? {
          title: "Your profile could not be refreshed",
          description:
            "The details below may be out of date. Nothing was changed.",
        }
      : {
          title: "Your profile could not be loaded",
          description: "Nothing was changed. Try again in a moment.",
        };

  return (
    <>
      <PageHeader
        title="Profile"
        description="Your name, photo and how others see you."
        actions={
          profile?.username ? (
            <Link
              className={buttonVariants({ variant: "outline" })}
              href={`/profile/${encodeURIComponent(profile.username)}?view=public`}
              prefetch={false}
            >
              <Eye data-icon="inline-start" aria-hidden="true" />
              View as visitor
            </Link>
          ) : null
        }
      />
      {isDataLoading && isSlow ? (
        <Alert variant="info" role="status">
          <AlertTitle>Still loading your profile</AlertTitle>
          <AlertDescription>
            This is taking longer than usual. It may still finish on its own.
          </AlertDescription>
          <div className="pt-2">
            {pending === "profile" ? (
              <Button variant="outline" size="sm" onClick={retryProfileLoad}>
                Try again
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => window.location.reload()}
              >
                Reload page
              </Button>
            )}
          </div>
        </Alert>
      ) : null}
      {loadFailed ? (
        <Alert variant="warning">
          <AlertTitle>{failureNotice.title}</AlertTitle>
          <AlertDescription>{failureNotice.description}</AlertDescription>
          <div className="pt-2">
            <Button variant="outline" size="sm" onClick={retryProfileLoad}>
              Try again
            </Button>
          </div>
        </Alert>
      ) : null}
      {showEditors ? (
        <>
          <ProfileForm
            key={userId}
            onSaved={refetch}
            profile={profile}
            isProfileLoading={isProfileLoading}
            isDataLoading={isDataLoading}
          />
          <VisibilitySection
            key={`privacy-${userId}`}
            profile={profile}
            isProfileLoading={isProfileLoading}
            isDataLoading={isDataLoading}
          />
        </>
      ) : null}
      {accountId && user?.id === accountId && groups !== undefined && (
        <MembershipListings accountId={accountId} groups={groups} />
      )}
      <EmailAddressesSection user={user} />
    </>
  );
}
