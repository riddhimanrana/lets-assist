import Link from "next/link";
import { ProjectManagementLinks } from "@/components/projects/ProjectManagementLinks";
import { canManageProjectAccess } from "@/lib/projects/management-access";
import type { OrganizationProject } from "@/lib/organization/project-list";

export function OrganizationProjectActions({
  project,
  organizationId,
  userRole,
  currentUserId,
}: {
  project: OrganizationProject;
  organizationId: string;
  userRole: string | null;
  currentUserId?: string;
}) {
  if (
    !currentUserId ||
    project.organization_id !== organizationId ||
    !canManageProjectAccess({
      creatorId: project.creator_id,
      userId: currentUserId,
      organizationRole: userRole,
      canBeManagedByStaff: project.can_be_managed_by_staff,
    })
  )
    return null;

  const counts = project.openings;
  const available = counts?.state === "available";
  return (
    <div className="grid min-w-0">
      {counts && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span
            className={
              available
                ? "text-foreground font-medium tabular-nums"
                : "text-muted-foreground"
            }
          >
            {available
              ? `${counts.spots.toLocaleString("en-US")} ${counts.spots === 1 ? "spot" : "spots"} open`
              : counts.state === "full"
                ? "No open spots"
                : "Check signups for availability"}
          </span>
          {available && userRole === "admin" && (
            <Link
              href={`/organization/${encodeURIComponent(organizationId)}/outreach?project=${encodeURIComponent(project.id)}`}
              aria-label={`Plan an invitation for ${project.title}`}
              prefetch={false}
              className="text-content-link focus-visible:ring-ring inline-flex min-h-9 items-center rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2"
            >
              Plan an invitation
            </Link>
          )}
        </div>
      )}
      <ProjectManagementLinks project={project} />
    </div>
  );
}
