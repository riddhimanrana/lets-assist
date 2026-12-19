import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { format } from "date-fns";
import { BadgeCheck, Eye, LockKeyhole } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getVisibleProfileByUsername } from "@/lib/profile/visible";
import { formatHoursDuration } from "@/lib/format/hours";
import { PageHeader, SectionHeader } from "@/components/layout/PageHeader";
import { EmptyStateIcon } from "@/components/organization/EmptyStateIcon";
import { StatStrip } from "@/components/layout/SettingsSection";
import { NoAvatar } from "@/components/shared/NoAvatar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button-variants";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import OrganizationCard from "@/app/organization/OrganizationCard";
import { ProfileActions } from "./ProfileActions";
import { ProfileEditButton } from "./ProfileEditButton";
import { ProfileProjectCard } from "./ProfileProjectCard";
import { buildProfileMetadata } from "./profile-page-data";
import {
  readAttendance,
  readCreated,
  readMemberships,
} from "./profile-activity";

type Section = "attended" | "created" | "organizations";
type Query = Partial<Record<Section | "view", string | string[]>>;
type Props = {
  params: Promise<{ username: string }>;
  searchParams: Promise<Query>;
};

const PAGE_CONTAINER = "mx-auto grid w-full max-w-6xl gap-8 px-4 py-8 sm:px-6";
const PAGE_SIZE = 6;
const sections: Section[] = ["attended", "created", "organizations"];

function pageNumber(value: string | string[] | undefined) {
  return typeof value === "string" && /^[1-9]\d{0,4}$/.test(value)
    ? Number(value)
    : 1;
}

function ProfileSection<Row>({
  id,
  title,
  rows,
  owner,
  query,
  empty,
  renderRow,
}: {
  id: Section;
  title: string;
  rows: Row[] | null;
  owner: boolean;
  query: Query;
  empty: string;
  renderRow: (item: Row) => React.ReactNode;
}) {
  if (!rows)
    return <ReadLoadError title={`We couldn’t load ${title.toLowerCase()}`} />;
  if (!rows.length && !owner) return null;
  const total = Math.ceil(rows.length / PAGE_SIZE);
  const page = Math.min(total || 1, pageNumber(query[id]));
  function href(next: number) {
    const params = new URLSearchParams();
    if (query.view === "public") params.set("view", "public");
    for (const key of sections) {
      const value = key === id ? next : pageNumber(query[key]);
      if (value > 1) params.set(key, String(value));
    }
    return `?${params.toString()}#${id}`;
  }
  return (
    <section
      id={id}
      aria-label={title}
      className="grid min-w-0 scroll-mt-24 gap-4"
    >
      <SectionHeader
        title={
          <>
            {title}{" "}
            {rows.length > 0 && (
              <span className="text-muted-foreground font-normal tabular-nums">
                {rows.length}
              </span>
            )}
          </>
        }
      />
      {rows.length > 0 ? (
        <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(renderRow)}
        </div>
      ) : (
        <p className="text-muted-foreground rounded-xl border p-5 text-sm">
          {empty}
        </p>
      )}
      {total > 1 && (
        <nav
          aria-label={`${title} pages`}
          className="flex flex-wrap items-center justify-center gap-3"
        >
          {page > 1 && (
            <Link
              prefetch={false}
              href={href(page - 1)}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Previous
            </Link>
          )}
          <span className="text-muted-foreground text-sm tabular-nums">
            Page {page} of {total}
          </span>
          {page < total && (
            <Link
              prefetch={false}
              href={href(page + 1)}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Next
            </Link>
          )}
        </nav>
      )}
    </section>
  );
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return buildProfileMetadata((await params).username);
}

function ProfilePreview({ href, hidden }: { href: string; hidden: boolean }) {
  return (
    <Alert variant="info" role="status">
      {hidden ? <LockKeyhole aria-hidden="true" /> : <Eye aria-hidden="true" />}
      <AlertTitle>
        {hidden ? "Your profile isn’t public" : "Viewing as a visitor"}
      </AlertTitle>
      <AlertDescription>
        {hidden
          ? "People outside your allowed audience can’t open this profile."
          : "Visitors see your published public projects, attendance on public rosters and publicly listed memberships."}
      </AlertDescription>
      <div className="col-start-2 flex flex-wrap gap-2 pt-2">
        <Link
          href={href}
          className={buttonVariants({ size: "sm", variant: "outline" })}
        >
          Your full profile
        </Link>
        <Link
          href="/account/profile"
          className={buttonVariants({ size: "sm", variant: "ghost" })}
        >
          Privacy settings
        </Link>
      </div>
    </Alert>
  );
}

export default async function ProfilePage({ params, searchParams }: Props) {
  const [{ username }, query] = await Promise.all([params, searchParams]);
  const result = await getVisibleProfileByUsername(username).catch(() => null);
  if (!result || result.error)
    return (
      <div className={PAGE_CONTAINER}>
        <ReadLoadError title="We couldn’t load this profile" />
      </div>
    );
  const profile = result.data;
  if (!profile) notFound();
  const preview = result.isOwner && query.view === "public";
  const owner = result.isOwner && !preview;
  const handle = profile.username || username;
  const href = `/profile/${encodeURIComponent(handle)}`;
  if (query.view === "public" && profile.profile_visibility !== "public") {
    if (!preview) notFound();
    return (
      <div className={PAGE_CONTAINER}>
        <PageHeader title="Visitor preview" />
        <ProfilePreview href={href} hidden />
      </div>
    );
  }
  const name = profile.full_name || handle;
  const isTrusted = profile.trusted_member === true;
  const client = await createClient();
  const scope = { owner, userId: profile.id };
  const now = new Date();
  const [attendance, created, organizations] = await Promise.all([
    readAttendance(client, scope, now).catch(() => null),
    readCreated(client, scope, now).catch(() => null),
    readMemberships(client, scope).catch(() => null),
  ]);
  const empty =
    attendance?.projects.length === 0 &&
    created?.length === 0 &&
    organizations?.length === 0;
  const unavailable = <span aria-label="Unavailable">—</span>;
  return (
    <div className={PAGE_CONTAINER}>
      {preview && <ProfilePreview href={href} hidden={false} />}
      <div className="grid min-w-0 gap-4">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <PageHeader
            className="min-w-0 flex-1 basis-52"
            media={
              <Avatar className="size-16">
                <AvatarImage src={profile.avatar_url || undefined} alt="" />
                <AvatarFallback className="text-lg">
                  <NoAvatar fullName={name} />
                </AvatarFallback>
              </Avatar>
            }
            title={
              <span className="flex min-w-0 items-center gap-2">
                <span className="[overflow-wrap:anywhere]">{name}</span>
                {isTrusted && (
                  <Tooltip>
                    <TooltipTrigger
                      render={<span className="inline-flex shrink-0" />}
                    >
                      <BadgeCheck
                        className="text-primary size-5"
                        aria-label="Trusted member"
                      />
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      Trusted member
                    </TooltipContent>
                  </Tooltip>
                )}
              </span>
            }
            description={
              <span className="[overflow-wrap:anywhere]">
                @{handle}
                {profile.created_at &&
                  ` · Joined ${format(new Date(profile.created_at), "MMMM yyyy")}`}
              </span>
            }
          />
          {owner ? (
            <div className="flex flex-wrap gap-2">
              <Link
                href={`${href}?view=public`}
                prefetch={false}
                className={buttonVariants({ variant: "outline" })}
              >
                <Eye data-icon="inline-start" aria-hidden="true" />
                View as visitor
              </Link>
              <ProfileEditButton />
            </div>
          ) : (
            !preview && (
              <ProfileActions
                profileId={profile.id}
                profileName={name}
                profileUsername={handle}
              />
            )
          )}
        </div>
        {owner && (
          <p className="text-muted-foreground text-sm">
            Your view includes projects and memberships hidden from visitors.
            Find self-reported hours and your complete record in{" "}
            <Link
              className="text-primary underline underline-offset-4"
              href="/dashboard"
            >
              your dashboard
            </Link>
            .
          </p>
        )}
        {(owner ||
          attendance?.projects.length !== 0 ||
          created?.length !== 0) && (
          <StatStrip
            items={[
              {
                label: "Hours awarded",
                value: attendance
                  ? formatHoursDuration(attendance.minutes / 60)
                  : unavailable,
                helper: "For the projects shown here",
              },
              {
                label: "Projects attended",
                value: attendance?.projects.length ?? unavailable,
              },
              {
                label: "Projects created",
                value: created?.length ?? unavailable,
              },
            ]}
          />
        )}
      </div>
      {!owner && empty && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <EmptyStateIcon name="user" />
            </EmptyMedia>
            <EmptyTitle>No public activity</EmptyTitle>
            <EmptyDescription>
              There are no projects or memberships to share here.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      <ProfileSection
        id="attended"
        title="Attended projects"
        rows={attendance?.projects ?? null}
        owner={owner}
        query={query}
        empty="Projects appear here after your attendance is recorded. Hours appear when the organizer issues them."
        renderRow={(project) => (
          <ProfileProjectCard
            key={project.id}
            project={project}
            type="attended"
            isTrusted={isTrusted}
          />
        )}
      />
      <ProfileSection
        id="created"
        title="Created projects"
        rows={created}
        owner={owner}
        query={query}
        empty="Projects you publish will show here."
        renderRow={(project) => (
          <ProfileProjectCard
            key={project.id}
            project={project}
            type="created"
            isTrusted={isTrusted}
          />
        )}
      />
      <ProfileSection
        id="organizations"
        title="Organizations"
        rows={organizations}
        owner={owner}
        query={query}
        empty="Organizations you join will show here."
        renderRow={({ organization, role, memberCount }) => (
          <OrganizationCard
            key={organization.id}
            org={organization}
            memberCount={memberCount}
            isUserMember
            userRole={role}
          />
        )}
      />
    </div>
  );
}
