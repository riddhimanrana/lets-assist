"use client";

import { useHydrated } from "@/hooks/useHydrated";
import { useOrganizationPreview } from "@/components/organization/organization-preview";
import { AttendanceExport } from "@/components/projects/AttendanceExport";
import { OrganizationProjectActions } from "@/components/organization/OrganizationProjectActions";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Plus, Search } from "lucide-react";

import { PlusIcon, useAnimatedIcon } from "@/components/icons/animated";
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
import {
  organizationProjectList,
  PROJECT_OPENINGS_LIMIT,
  organizationProjectTime,
  organizationProjectNotes,
  type OrganizationProject,
  type OrganizationProjectEntry,
} from "@/lib/organization/project-list";
import type { ProjectStatus } from "@/types";

interface ProjectsTabProps {
  projects: OrganizationProject[];
  userRole: string | null;
  organizationId: string;
  currentUserId?: string;
  /**
   * Show "New project" in this tab's header. Off by default because the
   * organization header already carries it; on when a plugin hides it there.
   */
  showCreateAction?: boolean;
  demo?: boolean;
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

const VISIBLE_BATCH = 12;

export default function ProjectsTab({
  projects,
  userRole,
  organizationId,
  showCreateAction = false,
  demo = false,
  currentUserId,
}: ProjectsTabProps) {
  const hydrated = useHydrated();
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [openOnly, setOpenOnly] = useState(false);
  const [visible, setVisible] = useState(VISIBLE_BATCH);
  const createIcon = useAnimatedIcon();

  const projectsWithStatus = useMemo(
    () => organizationProjectList(projects),
    [projects],
  );
  const chooseStatus = (status: StatusFilter) => {
    setStatusFilter(status);
    setVisible(VISIBLE_BATCH);
  };

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: projectsWithStatus.length };
    for (const { status } of projectsWithStatus) {
      counts[status] = (counts[status] ?? 0) + 1;
    }
    return counts;
  }, [projectsWithStatus]);

  const tracked = projectsWithStatus.filter(({ project }) => project.openings);
  const missingCounts = tracked.some(
    ({ project }) => project.openings?.state === "unavailable",
  );
  const hasCoverage = tracked.some(
    ({ project }) => project.openings?.state !== "unavailable",
  );
  const onlyWithSpots = openOnly && hasCoverage;
  const trimmedSearch = searchTerm.trim().toLowerCase();
  const filteredProjects = projectsWithStatus.filter(({ project, status }) => {
    if (statusFilter !== "all" && status !== statusFilter) return false;
    if (onlyWithSpots && project.openings?.state !== "available") return false;
    if (!trimmedSearch) return true;
    return [project.title, project.description || "", project.location || ""]
      .join("\n")
      .toLowerCase()
      .includes(trimmedSearch);
  });

  const canCreateProjects =
    !demo && (userRole === "admin" || userRole === "staff");
  const createHref = `/projects/create?org=${organizationId}`;
  const emptyCopy = EMPTY_COPY[statusFilter];

  return (
    <div className="grid gap-4">
      <SectionHeader
        title="Projects"
        description={`${projects.length.toLocaleString()} ${
          projects.length === 1 ? "project" : "projects"
        }`}
        actions={
          (userRole === "admin" && !demo) ||
          (canCreateProjects && showCreateAction) ? (
            <>
              {userRole === "admin" && !demo && (
                <AttendanceExport
                  variant="dialog"
                  scope="organization"
                  scopeId={organizationId}
                  projects={projects}
                />
              )}
              {canCreateProjects && showCreateAction ? (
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
              ) : null}
            </>
          ) : undefined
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
            disabled={!hydrated}
            placeholder="Search projects"
            value={searchTerm}
            onChange={(event) => {
              setSearchTerm(event.target.value);
              setVisible(VISIBLE_BATCH);
            }}
          />
        </InputGroup>

        <NativeSelect
          disabled={!hydrated}
          aria-label="Filter projects by status"
          className="w-full sm:hidden [&_select]:h-9"
          value={statusFilter}
          onChange={(event) => {
            if (isStatusFilter(event.target.value)) {
              chooseStatus(event.target.value);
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
              disabled={!hydrated}
              aria-pressed={statusFilter === filter.value}
              onClick={() => chooseStatus(filter.value)}
            >
              {filter.label}
              <span className="text-muted-foreground tabular-nums">
                {statusCounts[filter.value] ?? 0}
              </span>
            </SegmentedItem>
          ))}
        </SegmentedControl>
      </div>

      {tracked.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          {hasCoverage && (
            <Button
              variant={onlyWithSpots ? "secondary" : "outline"}
              size="sm"
              aria-pressed={onlyWithSpots}
              disabled={!hydrated}
              onClick={() => {
                setOpenOnly(!onlyWithSpots);
                setVisible(VISIBLE_BATCH);
              }}
            >
              Open spots only
            </Button>
          )}
          <span className="text-muted-foreground">
            {tracked.length === PROJECT_OPENINGS_LIMIT &&
              `Showing openings for the next ${PROJECT_OPENINGS_LIMIT} managed events. `}
            {missingCounts
              ? "Some counts are unavailable. Check the signup list for each event."
              : "Pending signups hold spots."}
          </span>
        </div>
      )}
      {(trimmedSearch || statusFilter !== "all" || onlyWithSpots) && (
        <div className="flex items-center justify-between gap-3">
          <p role="status" className="text-muted-foreground text-sm">
            {filteredProjects.length} of {projects.length} projects
          </p>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setSearchTerm("");
              setOpenOnly(false);
              chooseStatus("all");
            }}
          >
            Clear filters
          </Button>
        </div>
      )}
      {filteredProjects.length > 0 ? (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredProjects.slice(0, visible).map((entry) => (
              <div
                key={entry.project.id}
                className="grid min-w-0 grid-rows-[1fr_auto] gap-1"
              >
                <ProjectCard entry={entry} />
                {!demo && (
                  <OrganizationProjectActions
                    project={entry.project}
                    userRole={userRole}
                    currentUserId={currentUserId}
                    organizationId={organizationId}
                  />
                )}
              </div>
            ))}
          </div>
          {visible < filteredProjects.length && (
            <Button
              className="justify-self-center"
              variant="outline"
              disabled={!hydrated}
              onClick={() => setVisible((count) => count + VISIBLE_BATCH)}
            >
              Show more projects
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
              {onlyWithSpots
                ? "No matching openings"
                : trimmedSearch
                  ? "No projects found"
                  : emptyCopy.title}
            </EmptyTitle>
            <EmptyDescription>
              {onlyWithSpots
                ? "Try another search or clear the filters to see all projects."
                : trimmedSearch
                  ? `Nothing matches "${searchTerm.trim()}". Try a different search.`
                  : emptyCopy.description}
            </EmptyDescription>
          </EmptyHeader>
          {canCreateProjects &&
          !onlyWithSpots &&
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

function ProjectCard({ entry }: { entry: OrganizationProjectEntry }) {
  const { project, status } = entry;
  const eventDate = organizationProjectTime(entry);
  const notes = organizationProjectNotes(project);

  const preview = useOrganizationPreview();
  const className =
    "group focus-visible:ring-ring/50 block w-full h-full rounded-xl text-left outline-none focus-visible:ring-[3px]";
  const content = (
    <Card className="group-hover:ring-foreground/25 h-full transition-colors">
      <CardHeader>
        <CardTitle className="truncate">{project.title}</CardTitle>
        <CardAction>
          <ProjectStatusBadge status={status} />
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-3">
        <CardDescription className="line-clamp-2">
          {project.description
            ? stripHtml(project.description)
            : "No description provided."}
        </CardDescription>
        {eventDate && <p className="text-sm font-medium">{eventDate}</p>}
        {project.location && (
          <p className="text-muted-foreground truncate text-sm">
            {project.location}
          </p>
        )}
        {notes && (
          <p className="text-muted-foreground text-sm font-medium">{notes}</p>
        )}
      </CardContent>
    </Card>
  );
  return preview ? (
    <button
      type="button"
      className={className}
      onClick={() => preview.openProject(project.id)}
    >
      {content}
    </button>
  ) : (
    <Link
      prefetch={false}
      href={`/projects/${project.id}`}
      className={className}
    >
      {content}
    </Link>
  );
}
