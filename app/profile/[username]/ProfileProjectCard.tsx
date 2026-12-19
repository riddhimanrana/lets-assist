import Link from "next/link";
import { format } from "date-fns";
import { BadgeCheck, CalendarIcon, MapPin, Users } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ProjectStatusBadge } from "@/components/ui/status-badge";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatHoursDuration } from "@/lib/format/hours";
import type { ProfileProject } from "./profile-page-data";

/** Compact project card used only on the public profile. */
export function ProfileProjectCard({
  project,
  type,
  isTrusted,
}: {
  project: ProfileProject;
  type: "created" | "attended";
  isTrusted: boolean;
}) {
  return (
    <Link
      href={`/projects/${project.id}`}
      className="focus-visible:ring-ring/50 block h-full min-w-0 rounded-xl outline-none focus-visible:ring-[3px]"
    >
      <Card className="hover:bg-muted/40 h-full min-w-0 motion-safe:transition-colors">
        <CardHeader>
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <CardTitle className="line-clamp-2 [overflow-wrap:anywhere]">
                {project.title}
              </CardTitle>
              {type === "created" && isTrusted && (
                <Tooltip>
                  <TooltipTrigger
                    render={<span className="inline-flex shrink-0" />}
                  >
                    <BadgeCheck
                      className="text-primary size-4"
                      aria-label="Trusted organizer"
                    />
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    <p>Trusted organizer</p>
                  </TooltipContent>
                </Tooltip>
              )}
            </div>
            <ProjectStatusBadge
              status={project.status}
              size="sm"
              className="shrink-0"
            />
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col gap-3">
          <CardDescription className="line-clamp-2 break-words">
            {project.description}
          </CardDescription>
          <div className="text-muted-foreground mt-auto grid gap-1 text-sm">
            <div className="flex items-center gap-1.5">
              <MapPin className="size-3.5 shrink-0" />
              <span className="truncate">{project.location}</span>
            </div>
            <div className="flex items-center gap-1.5">
              {type === "created" ? (
                <>
                  <CalendarIcon className="size-3.5 shrink-0" />
                  <span>
                    Created{" "}
                    {format(new Date(project.created_at), "MMM d, yyyy")}
                  </span>
                </>
              ) : (
                <>
                  <Users className="size-3.5 shrink-0" />
                  <span>
                    Attended
                    {project.attendedMonth
                      ? ` in ${project.attendedMonth}`
                      : ""}
                    {project.minutes
                      ? ` · ${formatHoursDuration(project.minutes / 60)}`
                      : ""}
                  </span>
                </>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}
