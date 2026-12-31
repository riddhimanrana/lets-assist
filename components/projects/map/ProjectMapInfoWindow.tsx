"use client";

import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Calendar, Users, MapPin } from "lucide-react";
import Link from "next/link";
import { localizedHref, type Locale } from "@/lib/i18n/locale";
import { discoveryMap } from "@/lib/i18n/discovery-map";
import {
  formatDateDisplay,
  formatSpots,
  getRemainingSpots,
} from "../project-view/project-display";
import type { ProjectWithAvailability } from "./types";

export function ProjectMapInfoWindow({
  locale = "en",
  project,
  onClose,
}: {
  locale?: Locale;
  project: ProjectWithAvailability;
  onClose: () => void;
}) {
  const copy = discoveryMap[locale];
  return (
    <div className="custom-info-window bg-white dark:bg-black p-3 rounded-lg shadow-lg max-w-75 border">
      <Button
        variant="secondary"
        size="icon-xs"
        className="absolute top-1 right-1 rounded-full"
        onClick={onClose}
        aria-label={copy.close}
      >
        &times;
      </Button>
      <div className="text-black dark:text-white">
        <h4 className="font-semibold mb-1 text-lg">{project.title}</h4>
        <div className="flex items-center gap-1 mb-2">
          <MapPin className="h-3 w-3" />
          <span className="text-xs">{project.location}</span>
        </div>
        <div className="flex flex-wrap gap-1 mb-3">
          <Badge variant="outline">
            <Calendar className="h-3 w-3" />
            {formatDateDisplay(project, locale)}
          </Badge>
          <Badge variant="outline">
            <Users className="h-3 w-3" />
            {formatSpots(getRemainingSpots(project), locale)}
          </Badge>
        </div>
        <Link
          href={localizedHref(`/projects/${project.id}`, locale)}
          className={buttonVariants({ size: "sm", className: "w-full" })}
        >
          {copy.details}
        </Link>
      </div>
    </div>
  );
}
