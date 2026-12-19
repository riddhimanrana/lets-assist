"use client";

import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import {
  CalendarDaysIcon,
  CompassIcon,
  PlusIcon,
  UsersIcon,
} from "@/components/icons/animated";
import { AnimatedLinkButton } from "@/components/projects/AnimatedLinkButton";
import { EmptyStateIcon } from "@/components/projects/EmptyStateIcon";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
  EmptyMedia,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import type {
  CreatedCard,
  PersonalProjectCard,
  VolunteerCard,
} from "@/lib/projects/personal-projects";
import { ProjectCard } from "./ProjectCard";

const pageSize = 12;
const groupHeadings = [
  "Drafts",
  "In review",
  "In progress",
  "Upcoming",
  "Past",
] as const;
type Group = (typeof groupHeadings)[number];
type WorkspaceProps = {
  volunteering: VolunteerCard[] | null;
  created: CreatedCard[] | null;
  initialTab?: "volunteering" | "created";
};

function groupFor(project: PersonalProjectCard): Group {
  if (project.status === "cancelled") return "Past";
  if (project.kind === "created") {
    if (project.workflow === "draft") return "Drafts";
    if (project.workflow === "pending_review") return "In review";
    if (project.workflow === "archived") return "Past";
  }
  if (project.status === "upcoming") return "Upcoming";
  if (project.status === "in-progress") return "In progress";
  return "Past";
}

function normalized(input: string) {
  return input
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("en-US")
    .trim();
}
function searchIndex(projects: PersonalProjectCard[]) {
  return projects.map((project) => ({
    project,
    group: groupFor(project),
    text: normalized(
      [
        project.title,
        project.location,
        project.host?.name,
        project.date,
        project.kind === "volunteering"
          ? project.shiftName
          : project.recurrence,
      ]
        .filter(Boolean)
        .join(" "),
    ),
  }));
}

function GroupCards({
  heading,
  projects,
}: {
  heading: Group;
  projects: PersonalProjectCard[];
}) {
  const [count, setCount] = useState(pageSize);
  return (
    <section>
      <h2 className="mb-3 flex items-baseline gap-2 text-lg font-semibold tracking-tight">
        {heading}{" "}
        <span className="text-muted-foreground text-sm font-normal tabular-nums">
          {projects.length}
        </span>
      </h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-4">
        {projects.slice(0, count).map((project) => (
          <ProjectCard key={project.id} project={project} />
        ))}
      </div>
      {count < projects.length && (
        <Button
          className="mt-4"
          variant="outline"
          onClick={() => setCount((value) => value + pageSize)}
        >
          Show more {heading.toLowerCase()} projects
        </Button>
      )}
    </section>
  );
}

function ProjectPanel({
  kind,
  projects,
}: {
  kind: "volunteering" | "created";
  projects: PersonalProjectCard[] | null;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Group | "All" | "Recurring">("All");
  const entries = useMemo(() => searchIndex(projects ?? []), [projects]);
  const query = normalized(search);
  const matches = useMemo(
    () =>
      entries.filter(
        ({ text, project, group }) =>
          text.includes(query) &&
          (filter === "All" ||
            group === filter ||
            (filter === "Recurring" &&
              project.kind === "created" &&
              project.recurrence &&
              project.status !== "cancelled")),
      ),
    [entries, query, filter],
  );
  const isCreator = kind === "created";
  if (!projects)
    return (
      <ReadLoadError
        title={
          isCreator
            ? "We couldn't load the projects you created"
            : "We couldn't load your volunteer signups"
        }
      />
    );
  if (!projects.length)
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <EmptyStateIcon icon={isCreator ? UsersIcon : CalendarDaysIcon} />
          </EmptyMedia>
          <EmptyTitle>
            {isCreator ? "No projects created yet" : "No volunteer signups yet"}
          </EmptyTitle>
          <EmptyDescription>
            {isCreator
              ? "Start with a template and choose your shifts."
              : "Find a project near you and pick a shift that fits."}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <AnimatedLinkButton
            href={isCreator ? "/projects/create" : "/home"}
            icon={isCreator ? PlusIcon : CompassIcon}
          >
            {isCreator ? "Create a project" : "Find a volunteer shift"}
          </AnimatedLinkButton>
        </EmptyContent>
      </Empty>
    );
  const groups = groupHeadings.filter((heading) =>
    entries.some((entry) => entry.group === heading),
  );
  const hasRecurring = entries.some(
    ({ project }) =>
      project.kind === "created" &&
      project.recurrence &&
      project.status !== "cancelled",
  );
  const options = [
    "All" as const,
    ...groups,
    ...(hasRecurring ? ["Recurring" as const] : []),
  ];
  return (
    <div className="grid min-w-0 gap-6">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <InputGroup className="w-full max-w-sm flex-auto">
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label={
              isCreator ? "Search created projects" : "Search your shifts"
            }
            placeholder={
              isCreator
                ? "Search projects, places or groups"
                : "Search projects, places or shifts"
            }
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-xs"
                aria-label="Clear search"
                onClick={() => setSearch("")}
              >
                <X aria-hidden="true" />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
        {options.length > 2 && (
          <div
            className="flex flex-wrap gap-1.5"
            role="group"
            aria-label="Filter my projects"
          >
            {options.map((option) => (
              <Button
                key={option}
                variant={filter === option ? "secondary" : "outline"}
                size="sm"
                className="min-h-9"
                aria-pressed={filter === option}
                onClick={() => setFilter(option)}
              >
                {option}
              </Button>
            ))}
          </div>
        )}
      </div>
      <p role="status" className="sr-only">
        {matches.length} {matches.length === 1 ? "project" : "projects"}
      </p>
      {matches.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>No matching projects</EmptyTitle>
            <EmptyDescription>
              Try a different name or clear your filters.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              variant="outline"
              onClick={() => {
                setSearch("");
                setFilter("All");
              }}
            >
              Clear all filters
            </Button>
          </EmptyContent>
        </Empty>
      )}
      {groups.map((heading) => {
        const rows = matches
          .filter((entry) => entry.group === heading)
          .map((entry) => entry.project);
        return rows.length > 0 ? (
          <GroupCards
            key={heading + ":" + query + ":" + filter}
            projects={rows}
            heading={heading}
          />
        ) : null;
      })}
    </div>
  );
}

export function MyProjectsWorkspace({
  created,
  volunteering,
  initialTab,
}: WorkspaceProps) {
  const fallback =
    volunteering?.length === 0 && created?.length ? "created" : "volunteering";
  return (
    <Tabs
      defaultValue={initialTab ?? fallback}
      className="mt-6 min-w-0 gap-5"
      onValueChange={(value) => {
        const url = new URL(window.location.href);
        url.searchParams.set("tab", String(value));
        window.history.replaceState(null, "", url);
      }}
    >
      <TabsList variant="line" className="border-b" aria-label="My projects">
        <TabsTrigger
          value="volunteering"
          className="flex-none px-2 sm:px-3"
          aria-label={
            volunteering ? undefined : "Volunteering for, count unavailable"
          }
        >
          Volunteering for
          {volunteering && (
            <span className="text-muted-foreground tabular-nums">
              {volunteering.length}
            </span>
          )}
        </TabsTrigger>
        <TabsTrigger
          value="created"
          className="flex-none px-2 sm:px-3"
          aria-label={created ? undefined : "Created, count unavailable"}
        >
          Created
          {created && (
            <span className="text-muted-foreground tabular-nums">
              {created.length}
            </span>
          )}
        </TabsTrigger>
      </TabsList>
      <TabsContent value="volunteering" className="min-w-0">
        <ProjectPanel kind="volunteering" projects={volunteering} />
      </TabsContent>
      <TabsContent value="created" className="min-w-0">
        <ProjectPanel kind="created" projects={created} />
      </TabsContent>
    </Tabs>
  );
}
