"use client";

import { AttendanceExport } from "@/components/projects/AttendanceExport";
import { canManageProjectAccess } from "@/lib/projects/management-access";
import { useMemo, useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { Clock, Plus, Search } from "lucide-react";

import { PlusIcon, useAnimatedIcon } from "@/components/icons/animated";
import {
  OrganizationDataNotice,
  type ProjectReadState,
} from "@/components/organization/OrganizationOverviewTab";
import { EmptyStateIcon } from "@/components/organization/EmptyStateIcon";
import { SectionHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { ProjectStatusBadge } from "@/components/ui/status-badge";
import {
  SegmentedControl,
  SegmentedItem,
} from "@/components/ui/segmented-control";
import { stripHtml } from "@/lib/utils";
import type { Project, ProjectStatus } from "@/types";
import { getProjectEventDate, getProjectStatus } from "@/utils/project";

interface ProjectsTabProps {
  projects: Project[];
  projectState?: ProjectReadState;
  userRole: string | null;
  organizationId: string;
  currentUserId?: string;
  /**
   * Show "New project" in this tab's header. Off by default because the
   * organization header already carries it; on when a plugin hides it there.
   */
  showCreateAction?: boolean;
}

type StatusFilter = ProjectStatus | "all";

const STATUS_FILTERS: Array<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "upcoming", label: "Upcoming" },
  { value: "in-progress", label: "In progress" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

const EMPTY_COPY: Record<StatusFilter, { title: string; description: string }> =
  {
    all: {
      title: "No projects to display",
      description: "Projects shared with you appear here.",
    },
    upcoming: {
      title: "No upcoming projects",
      description: "Nothing is scheduled right now.",
    },
    "in-progress": {
      title: "Nothing in progress",
      description: "No projects are running right now.",
    },
    completed: {
      title: "No completed projects",
      description: "Finished projects will show up here.",
    },
    cancelled: {
      title: "No cancelled projects",
      description: "Cancelled projects will show up here.",
    },
  };

function isStatusFilter(value: unknown): value is StatusFilter {
  return STATUS_FILTERS.some((filter) => filter.value === value);
}

/** The event date, or null when a project's schedule is missing or malformed. */
function formatProjectEventDate(project: Project): string | null {
  try {
    const date = getProjectEventDate(project);
    return Number.isNaN(date.getTime()) ? null : format(date, "MMM d, yyyy");
  } catch {
    return null;
  }
}

export default function ProjectsTab(props: ProjectsTabProps) {
  if (props.projectState === "hidden") return null;
  if (props.projectState && props.projectState !== "ready") {
    return <OrganizationDataNotice kind={props.projectState} />;
  }
  return <ProjectList {...props} />;
}

const PROJECTS_PER_PAGE = 24;

function ProjectList({
  projects,
  userRole,
  organizationId,
  showCreateAction = false,
  currentUserId,
}: ProjectsTabProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [visibleCount, setVisibleCount] = useState(PROJECTS_PER_PAGE);
  const createIcon = useAnimatedIcon();
  const changeStatus = (next: StatusFilter) => {
    setStatusFilter(next);
    setVisibleCount(PROJECTS_PER_PAGE);
  };

  const projectsWithStatus = useMemo(
    () =>
      projects.map((project) => ({
        project,
        status: getProjectStatus(project),
      })),
    [projects],
  );

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: projectsWithStatus.length };
    for (const { status } of projectsWithStatus) {
      counts[status] = (counts[status] ?? 0) + 1;
    }
    return counts;
  }, [projectsWithStatus]);

  const trimmedSearch = searchTerm.trim().toLowerCase();
  const filteredProjects = useMemo(
    () =>
      projectsWithStatus.filter(({ project, status }) => {
        if (statusFilter !== "all" && status !== statusFilter) return false;
        if (!trimmedSearch) return true;
        return [
          project.title,
          project.description || "",
          project.location || "",
        ]
          .join("\n")
          .toLowerCase()
          .includes(trimmedSearch);
      }),
    [projectsWithStatus, statusFilter, trimmedSearch],
  );

  const canCreateProjects = userRole === "admin" || userRole === "staff";
  const showDownload = userRole === "admin" && projects.length > 0;
  const showCreate = canCreateProjects && showCreateAction;
  const createHref = `/projects/create?org=${organizationId}`;
  const emptyCopy = EMPTY_COPY[statusFilter];

  return (
    <div className="grid gap-4">
      <SectionHeader
        title={`${projects.length.toLocaleString()} ${
          projects.length === 1 ? "project" : "projects"
        }`}
        actions={
          (showDownload || showCreate) && (
            <>
              {showDownload && (
                <AttendanceExport
                  scope="organization"
                  scopeId={organizationId}
                  projects={projects}
                  variant="dialog"
                />
              )}
              {showCreate && (
                <Button
                  nativeButton={false}
                  render={<Link href={createHref} />}
                  {...createIcon.triggerProps}
                >
                  <PlusIcon
                    ref={createIcon.ref}
                    size={16}
                    data-icon="inline-start"
                    aria-hidden="true"
                  />
                  New project
                </Button>
              )}
            </>
          )
        }
      />

      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <InputGroup className="lg:max-w-xs">
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Search projects"
            placeholder="Search projects"
            value={searchTerm}
            onChange={(event) => {
              setSearchTerm(event.target.value);
              setVisibleCount(PROJECTS_PER_PAGE);
            }}
          />
        </InputGroup>

        <NativeSelect
          aria-label="Filter projects by status"
          className="w-full sm:hidden [&_select]:h-9"
          value={statusFilter}
          onChange={(event) => {
            if (isStatusFilter(event.target.value)) {
              changeStatus(event.target.value);
            }
          }}
        >
          {STATUS_FILTERS.map((filter) => (
            <NativeSelectOption key={filter.value} value={filter.value}>
              {filter.label} ({statusCounts[filter.value] ?? 0})
            </NativeSelectOption>
          ))}
        </NativeSelect>

        <SegmentedControl
          role="group"
          aria-label="Filter projects by status"
          className="hidden sm:inline-flex"
        >
          {STATUS_FILTERS.map((filter) => (
            <SegmentedItem
              key={filter.value}
              active={statusFilter === filter.value}
              aria-pressed={statusFilter === filter.value}
              onClick={() => changeStatus(filter.value)}
            >
              {filter.label}
              <span className="text-muted-foreground tabular-nums">
                {statusCounts[filter.value] ?? 0}
              </span>
            </SegmentedItem>
          ))}
        </SegmentedControl>
      </div>

      {(trimmedSearch || statusFilter !== "all") && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span role="status" className="text-muted-foreground text-sm">
            {filteredProjects.length.toLocaleString()} of{" "}
            {projects.length.toLocaleString()} projects
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearchTerm("");
              changeStatus("all");
            }}
          >
            Clear filters
          </Button>
        </div>
      )}
      {filteredProjects.length > 0 ? (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredProjects
              .slice(0, visibleCount)
              .map(({ project, status }) => (
                <ProjectCard
                  key={project.id}
                  project={project}
                  status={status}
                  canManage={
                    !!currentUserId &&
                    canManageProjectAccess({
                      creatorId: project.creator_id,
                      userId: currentUserId,
                      organizationRole: userRole,
                      canBeManagedByStaff: project.can_be_managed_by_staff,
                    })
                  }
                />
              ))}
          </div>
          {filteredProjects.length > visibleCount && (
            <Button
              variant="outline"
              className="justify-self-center"
              onClick={() =>
                setVisibleCount((current) => current + PROJECTS_PER_PAGE)
              }
            >
              Show more projects (
              {(filteredProjects.length - visibleCount).toLocaleString()}{" "}
              remaining)
            </Button>
          )}
        </>
      ) : (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              {trimmedSearch ? (
                <Search aria-hidden="true" />
              ) : (
                <EmptyStateIcon name="folders" />
              )}
            </EmptyMedia>
            <EmptyTitle>
              {trimmedSearch ? "No projects found" : emptyCopy.title}
            </EmptyTitle>
            <EmptyDescription>
              {trimmedSearch
                ? `Nothing matches "${searchTerm.trim()}". Try a different search.`
                : emptyCopy.description}
            </EmptyDescription>
          </EmptyHeader>
          {canCreateProjects &&
          statusFilter !== "cancelled" &&
          !trimmedSearch ? (
            <EmptyContent>
              <Button nativeButton={false} render={<Link href={createHref} />}>
                <Plus data-icon="inline-start" aria-hidden="true" />
                New project
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      )}
    </div>
  );
}

function ProjectCard({
  project,
  status,
  canManage,
}: {
  project: Project;
  status: ProjectStatus;
  canManage: boolean;
}) {
  const eventDate = formatProjectEventDate(project);
  const description = stripHtml(
    (project.description || "").replace(
      /<\/?(?:p|div|li|br|h[1-6])\b[^>]*>/gi,
      " ",
    ),
  );

  return (
    <Card className="relative min-w-0 gap-3 transition-colors hover:ring-foreground/25 has-[:focus-visible]:ring-ring/50">
      <Link
        href={`/projects/${project.id}`}
        className="grid min-w-0 grid-cols-1 gap-2 outline-none after:absolute after:inset-0 focus-visible:after:ring-ring focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-inset"
      >
        <CardHeader className="gap-2">
          <CardTitle className="line-clamp-2 [overflow-wrap:anywhere]">
            {project.title}
          </CardTitle>
          <CardAction>
            <ProjectStatusBadge status={status} />
          </CardAction>
        </CardHeader>
        <CardContent className="grid min-w-0 gap-2">
          {description && (
            <CardDescription className="line-clamp-2 [overflow-wrap:anywhere]">
              {description}
            </CardDescription>
          )}
          {project.location && (
            <p className="text-muted-foreground truncate">{project.location}</p>
          )}
          {project.organization ? (
            <p className="text-muted-foreground truncate">
              Organized by {project.profiles?.full_name || "Anonymous"}
            </p>
          ) : null}
        </CardContent>
      </Link>
      {(eventDate || canManage) && (
        <CardContent className="mt-auto flex items-center justify-between gap-2">
          {eventDate && (
            <span className="text-muted-foreground">{eventDate}</span>
          )}
          {canManage && (
            <Button
              variant="ghost"
              size="sm"
              className="relative ml-auto"
              nativeButton={false}
              aria-label={`Volunteer hours for ${project.title}`}
              render={<Link href={`/projects/${project.id}/hours`} />}
            >
              <Clock data-icon="inline-start" aria-hidden="true" />
              Hours
            </Button>
          )}
        </CardContent>
      )}
    </Card>
  );
}
