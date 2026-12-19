import {
  isVolunteerSessionPublished,
  matchVolunteerCertificate,
  type VolunteerCertificate,
} from "@/lib/projects/volunteer-attendance-duration";
import { PlatformRatingPrompt } from "@/components/feedback/PlatformRatingPrompt";
import { PageHeader } from "@/components/layout/PageHeader";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import {
  getPlatformRatingPromptState,
  type PlatformRatingContext,
} from "@/lib/feedback/platform-prompt";
import { safeConsole } from "@/lib/safe-console";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { isRetryableSupabaseAuthError } from "@/lib/supabase/auth-errors";
import {
  readProjectMembership,
  readProjectViewer,
} from "./server/project-viewer";
import { cache } from "react";
import {
  getProjectCreatorProfileById,
  projectCoordinatorForViewer,
} from "@/lib/profile/public";
import { getProject } from "./actions";
import { notFound } from "next/navigation";
import { readProjectCapacity } from "@/lib/projects/project-capacity";
import { readKeysetRows } from "@/lib/supabase/read-keyset";
import { buildScheduleReadIndex } from "@/lib/projects/schedule-read-index";
import {
  buildVolunteerDashboardSlotState,
  VOLUNTEER_DASHBOARD_SIGNUP_STATUSES,
} from "@/lib/projects/volunteer-dashboard-state";
import ProjectUnauthorized from "./ProjectUnauthorized";
import { Signup } from "@/types";
import { loadVolunteerAttendanceIntervals } from "@/lib/projects/volunteer-attendance-intervals";
import VolunteerStatusCard from "@/app/projects/_components/VolunteerStatusCard";
import ProjectClient from "./ProjectClient";
import { Metadata } from "next";
import {
  activeOrganizationRole,
  canManageProjectAccess,
} from "@/lib/projects/management-access";

// Metadata and the page share only this request's permission-checked read.
const readProject = cache(getProject);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const { project } = await readProject(id);
  const title = project ? project.title : "Project";
  const description = project
    ? `Volunteer for ${project.title}${project.location ? ` in ${project.location}` : ""}. ${project.description?.substring(0, 100) || ""}`
    : "View and manage project details.";
  const baseUrl = new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? "https://lets-assist.com",
  );
  const projectUrl = new URL(`/projects/${id}`, baseUrl);
  const ogImageUrl = new URL(`/projects/${id}/opengraph-image`, baseUrl);

  return {
    title,
    description,
    metadataBase: baseUrl,
    alternates: {
      canonical: projectUrl,
    },
    keywords: project
      ? [
          "volunteer",
          "volunteering",
          project.title,
          project.location || "remote",
          "community service",
          project.organization?.name || "",
        ]
      : [],
    openGraph: {
      title,
      description,
      type: "article",
      url: projectUrl,
      siteName: "Let's Assist",
      publishedTime: project?.created_at,
      authors: project?.organization?.name
        ? [project.organization.name]
        : undefined,
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: `${title} — Let's Assist`,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImageUrl],
    },
  };
}

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ checkedIn?: string; schedule?: string }>; // expects checkedIn and schedule flags
}

type ApprovedSignupRow = {
  certificates?: VolunteerCertificate[];
  id: string;
  schedule_id: string;
  status: string;
  check_in_time: string | null;
  check_out_time: string | null;
  created_at: string;
};

const PROJECT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function ProjectLoadError() {
  return (
    <div className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-8 sm:px-6">
      <PageHeader title="Project" />
      <ReadLoadError title="We couldn't load this project" />
    </div>
  );
}

export default async function ProjectPage({
  params,
  searchParams,
}: PageProps): Promise<React.ReactElement> {
  const supabase = await createClient();

  // Destructure id from params
  const { id } = await params;
  const { checkedIn, schedule } = await searchParams;

  // Get the project data
  const { project, error: projectError } = await readProject(id);

  // Handle unauthorized access to private projects
  if (projectError === "unauthorized") {
    return <ProjectUnauthorized projectId={id} />;
  }

  // A failed read is not a missing project. An id that is not a UUID can only
  // fail the query, so that one stays a 404. Nothing below runs on a failure.
  if (projectError && PROJECT_ID_PATTERN.test(id)) {
    return <ProjectLoadError />;
  }

  // Handle project not found
  if (projectError || !project) {
    notFound();
  }

  const { data: creator, error: profileError } =
    await getProjectCreatorProfileById(project.creator_id);
  if (profileError) {
    return <ProjectLoadError />;
  }
  if (!creator) {
    notFound();
  }

  const { user, error: authError } = await readProjectViewer();
  if (isRetryableSupabaseAuthError(authError)) return <ProjectLoadError />;
  const isCreator = user?.id === project.creator_id;
  let organizationRole: string | null = null;

  if (user && project.organization_id && user.id !== project.creator_id) {
    const { data: membership, error } = await readProjectMembership(
      user.id,
      project.organization_id,
    );
    if (error) return <ProjectLoadError />;
    organizationRole = activeOrganizationRole(membership);
  }

  const canManageProject = user
    ? canManageProjectAccess({
        creatorId: project.creator_id,
        userId: user.id,
        organizationRole,
        canBeManagedByStaff: project.can_be_managed_by_staff,
      })
    : false;

  // If redirected after check-in, render the status card
  if (checkedIn === "true" && schedule && user) {
    const { data: signup } = await supabase
      .from("project_signups")
      .select("check_in_time, schedule_id")
      .eq("project_id", project.id)
      .eq("user_id", user.id)
      .eq("schedule_id", schedule)
      .single();
    if (signup && signup.check_in_time) {
      // Pass the full signup object
      return (
        <VolunteerStatusCard project={project} signup={signup as Signup} />
      );
    }
  }

  // Only occupancy and manager counts use the admin client. Individual
  // signups still come from the viewer's RLS-scoped project and user query.
  const admin = getAdminClient();
  const [capacity, viewerRows] = await Promise.all([
    readProjectCapacity(project, admin, canManageProject).catch(() => null),
    user
      ? readKeysetRows<ApprovedSignupRow>((after) => {
          const query = supabase
            .from("project_signups")
            .select(
              "id,schedule_id,status,check_in_time,check_out_time,created_at,certificates!certificates_signup_id_fkey(id,signup_id,project_id,schedule_id,type,credited_minutes,event_start,event_end)",
              after ? {} : { count: "exact" },
            )
            .eq("project_id", project.id)
            .eq("user_id", user.id)
            .in("status", [...VOLUNTEER_DASHBOARD_SIGNUP_STATUSES, "rejected"])
            .order("id")
            .limit(500);
          return after ? query.gt("id", after) : query;
        })
      : [],
  ]);
  if (!capacity || !viewerRows) return <ProjectLoadError />;
  const relevantSignups = viewerRows
    .filter((row) => row.status !== "rejected")
    .sort(
      (a, b) =>
        (a.created_at ?? "").localeCompare(b.created_at ?? "") ||
        a.id.localeCompare(b.id),
    );
  // The viewer-scoped signup join replaces an extra browser request. Never pass
  // unmatched or self-reported certificate rows to the project component.
  const certificatesBySignup: Record<string, VolunteerCertificate> = {};
  let userSignupsData = relevantSignups.map(({ certificates, ...signup }) => {
    if (
      certificates?.length &&
      isVolunteerSessionPublished(project, signup.schedule_id)
    ) {
      const award = certificates.find((cert) =>
        matchVolunteerCertificate(project, signup, cert),
      );
      if (award) certificatesBySignup[signup.id] = award;
    }
    return signup;
  }) as Signup[];
  if (relevantSignups.length) {
    try {
      const intervals = await loadVolunteerAttendanceIntervals(
        admin,
        project.id,
        relevantSignups.map((signup) => signup.id),
      );
      userSignupsData = userSignupsData.map((signup) => ({
        ...signup,
        attendance_intervals: intervals[signup.id] ?? [],
      }));
    } catch {
      safeConsole.error("Could not load volunteer attendance intervals.");
      userSignupsData = userSignupsData.map((signup) => ({
        ...signup,
        attendance_intervals: null,
      }));
    }
  }

  const { userSignups, attendedSlots, pendingSlots } =
    buildVolunteerDashboardSlotState(userSignupsData);
  const rejectedSlots: Record<string, boolean> = Object.fromEntries(
    viewerRows
      .filter((row) => row.status === "rejected")
      .map((row) => [row.schedule_id, true]),
  );
  // Keep the stored signup identity for actions, and mark only unambiguous
  // display aliases. A repeated legacy date cannot identify two different slots.
  const index = buildScheduleReadIndex(project);
  for (const states of [
    userSignups,
    attendedSlots,
    pendingSlots,
    rejectedSlots,
  ]) {
    for (const stored of Object.keys(states)) {
      const canonical = index.get(stored);
      if (canonical) states[canonical] = true;
    }
  }

  // Format initial data for the client component
  const initialSlotData = {
    remainingSlots: capacity.remaining,
    userSignups: userSignups, // Boolean map for button state
    rejectedSlots: rejectedSlots,
    attendedSlots: attendedSlots, // Add attendedSlots to initial data
    pendingSlots: pendingSlots,
  };

  const signupForRating = userSignupsData.find((signup) =>
    ["pending", "approved", "attended"].includes(signup.status),
  );
  const ratingContext: PlatformRatingContext | null =
    canManageProject && project.status === "completed"
      ? { contextKind: "organizer_project", contextId: project.id }
      : signupForRating
        ? { contextKind: "volunteer_signup", contextId: signupForRating.id }
        : null;
  const showRatingPrompt = ratingContext
    ? await getPlatformRatingPromptState(user?.id, ratingContext)
    : false;

  // Render the Client Component, passing all necessary data as props
  return (
    <>
      <ProjectClient
        key={project.id + ":" + (user?.id ?? "guest")}
        project={project}
        creator={projectCoordinatorForViewer(creator, {
          isCreator,
          canManageProject,
          hasSignup: Boolean(
            user &&
            (userSignupsData.length || Object.keys(rejectedSlots).length),
          ),
        })}
        organization={project.organization ?? null}
        initialSlotData={initialSlotData}
        initialIsCreator={isCreator}
        initialCanManageProject={canManageProject}
        initialUser={user ? { id: user.id } : null}
        userSignupsData={userSignupsData}
        certificatesBySignup={certificatesBySignup}
        renderedAt={Date.now()}
        attendanceBySchedule={capacity.attended}
      />
      {user && ratingContext && showRatingPrompt ? (
        <div className="mx-auto w-full max-w-6xl px-4 pb-8 sm:px-6">
          <PlatformRatingPrompt
            key={`${user.id}:${ratingContext.contextKind}:${ratingContext.contextId}`}
            show
            userId={user.id}
            {...ratingContext}
          />
        </div>
      ) : null}
    </>
  );
}
