"use client";

import Link from "next/link";
import { X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  formatDateDisplay,
  formatSpots,
  getRemainingSpots,
} from "../project-view/project-display";
import type { DiscoveredProject } from "../project-view/types";

export function ProjectMapInfoWindow({
  project,
  onClose,
}: {
  project: DiscoveredProject;
  onClose: () => void;
}) {
  return (
    <div className="bg-background grid min-w-0 gap-2 border-t p-4 sm:flex sm:items-center sm:gap-4">
      <div
        className="min-w-0 flex-1 space-y-1 [overflow-wrap:anywhere]"
        aria-live="polite"
      >
        <h3 className="font-semibold">{project.title}</h3>
        <p className="text-muted-foreground text-sm">{project.location}</p>
        <p className="text-sm">
          {formatDateDisplay(project)} ·{" "}
          {formatSpots(getRemainingSpots(project))}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Link
          href={`/projects/${project.id}`}
          prefetch={false}
          className={buttonVariants()}
        >
          View shifts
        </Link>
        <Button
          variant="outline"
          size="icon"
          onClick={onClose}
          aria-label="Close project details"
        >
          <X />
        </Button>
      </div>
    </div>
  );
}
