import Link from "next/link";
import { Award, Calendar, MapPin, Repeat, Users } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { NoAvatar } from "@/components/shared/NoAvatar";
import { ProjectManagementLinks } from "@/components/projects/ProjectManagementLinks";
import type { PersonalProjectCard } from "@/lib/projects/personal-projects";

function CardBadge({ project }: { project: PersonalProjectCard }) {
  if (project.status === "cancelled")
    return <Badge variant="secondary">Cancelled</Badge>;
  if (project.kind === "created") {
    if (project.workflow === "draft")
      return <Badge variant="neutral">Draft</Badge>;
    if (project.workflow === "pending_review")
      return <Badge variant="outline">In review</Badge>;
    if (project.workflow === "archived")
      return <Badge variant="secondary">Archived</Badge>;
    if (project.status === "completed")
      return <Badge variant="secondary">Past event</Badge>;
    return (
      <Badge variant="outline">
        {project.status === "in-progress" ? "In progress" : "Upcoming"}
      </Badge>
    );
  }
  if (project.status === "completed" && project.areHoursPublished)
    return (
      <Badge variant="success">
        <Award aria-hidden="true" />
        Hours published
      </Badge>
    );
  if (project.signupStatus === "pending")
    return <Badge variant="outline">Pending</Badge>;
  if (project.signupStatus === "attended")
    return <Badge variant="success">Attended</Badge>;
  if (project.status === "completed")
    return <Badge variant="secondary">Past shift</Badge>;
  return (
    <Badge variant="success">
      {project.status === "in-progress" ? "In progress" : "Signed up"}
    </Badge>
  );
}

export function ProjectCard({ project }: { project: PersonalProjectCard }) {
  const { id, title, host, location, date, status } = project;
  const editing =
    project.kind === "created" &&
    project.workflow === "draft" &&
    status !== "cancelled";
  const manage =
    project.kind === "created" &&
    !editing &&
    (!project.workflow || project.workflow === "published") &&
    status !== "cancelled";
  return (
    <Card className="flex h-full gap-0 overflow-hidden py-0">
      <Link
        href={`/projects/${id}${editing ? "/edit" : ""}`}
        prefetch={false}
        className="hover:bg-muted/40 focus-visible:ring-ring/60 flex flex-1 flex-col gap-3 rounded-xl p-4 outline-none focus-visible:ring-2 focus-visible:ring-inset"
      >
        <div className="grid min-w-0 gap-2">
          <CardBadge project={project} />
          <h3
            className="line-clamp-2 text-base leading-snug font-semibold wrap-anywhere"
            title={title}
          >
            {title}
          </h3>
          {host && (
            <div className="text-muted-foreground flex min-w-0 items-center gap-2 text-sm">
              <Avatar className="size-5">
                <AvatarImage src={host.logo || ""} alt="" />
                <AvatarFallback>
                  <NoAvatar fullName={host.name} className="text-xs" />
                </AvatarFallback>
              </Avatar>
              <span className="truncate">{host.name}</span>
            </div>
          )}
        </div>
        <div className="mt-auto grid min-w-0 gap-2 border-t pt-3 text-sm">
          <div className="flex items-start gap-2">
            <Calendar
              className="text-muted-foreground mt-0.5 size-4 shrink-0"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-pretty">{date}</p>
              {project.kind === "volunteering" &&
                (project.shiftName || project.otherShifts > 0) && (
                  <p className="text-muted-foreground wrap-anywhere">
                    {project.shiftName}
                    {project.otherShifts > 0 && (
                      <>
                        {project.shiftName ? " · " : ""}
                        {project.otherShifts} other{" "}
                        {project.otherShifts === 1 ? "shift" : "shifts"}
                      </>
                    )}
                  </p>
                )}
            </div>
          </div>
          {location && (
            <div className="flex items-center gap-2">
              <MapPin
                className="text-muted-foreground size-4 shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">{location}</span>
            </div>
          )}
          {project.kind === "created" && project.recurrence && (
            <div className="flex items-start gap-2">
              <Repeat
                className="text-muted-foreground mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
              {project.recurrence}
            </div>
          )}
          {manage && (
            <div className="flex items-start gap-2 tabular-nums">
              <Users
                className="text-muted-foreground mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
              {project.confirmed === null || project.pending === null ? (
                "Signup counts unavailable"
              ) : (
                <p>
                  {project.confirmed} confirmed{" "}
                  {project.confirmed === 1 ? "signup" : "signups"}
                  {project.pending > 0 ? ` · ${project.pending} pending` : ""}
                </p>
              )}
            </div>
          )}
        </div>
      </Link>
      {manage && (
        <div className="mx-4 border-t py-0.5">
          <ProjectManagementLinks project={project} />
        </div>
      )}
    </Card>
  );
}
