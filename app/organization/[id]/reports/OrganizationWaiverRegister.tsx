"use client";

import Link from "next/link";
import { useState } from "react";
import { SectionHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { useProjectSearch } from "./useProjectSearch";
import {
  getWorkspaceProjects,
  type WorkspaceProject,
} from "./workspace-projects";

export function WaiverProjectRow({ project }: { project: WorkspaceProject }) {
  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="grid min-w-0 justify-items-start gap-1.5">
        <Link
          className="break-words text-sm font-medium hover:underline"
          href={`/projects/${project.id}`}
        >
          {project.title}
        </Link>
        <Badge variant={project.waiverRequired ? "info" : "neutral"}>
          {project.waiverRequired ? "Waiver required" : "No waiver required"}
        </Badge>
        {project.waiverRequired && (
          <span className="text-muted-foreground text-xs">
            {project.requiresPaperSignature
              ? "Print, sign, and upload"
              : "E-sign or upload a signed copy"}
          </span>
        )}
      </div>
      {project.canManage && (
        <div className="flex shrink-0 flex-wrap gap-2">
          {project.waiverRequired && (
            <Link
              className={buttonVariants({ variant: "outline", size: "sm" })}
              href={`/projects/${project.id}/signups`}
            >
              Review signups
            </Link>
          )}
          <Link
            className={buttonVariants({ variant: "ghost", size: "sm" })}
            href={`/projects/${project.id}/edit#project-waiver`}
          >
            Edit waiver
          </Link>
        </div>
      )}
    </li>
  );
}

export function OrganizationWaiverRegister({
  organizationId,
}: {
  organizationId: string;
}) {
  const [search, setSearch] = useState("");
  const [requiredOnly, setRequiredOnly] = useState(true);
  const [page, setPage] = useState(0);
  const result = useProjectSearch<WorkspaceProject>(
    getWorkspaceProjects,
    organizationId,
    search,
    page,
    requiredOnly,
  );
  return (
    <>
      <SectionHeader
        title="Project waivers"
        description="Review waiver requirements across published projects. Open a project’s signups to inspect signed forms."
      />
      <Card>
        <CardContent className="grid gap-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="grid gap-2">
              <Label htmlFor="waiver-project-search">Find a project</Label>
              <Input
                id="waiver-project-search"
                type="search"
                maxLength={120}
                placeholder="Search by project title"
                value={search}
                onChange={(e) => {
                  setPage(0);
                  setSearch(e.target.value);
                }}
              />
            </div>
            <Label className="flex min-h-9 items-center gap-2">
              <Checkbox
                checked={requiredOnly}
                onCheckedChange={(v) => {
                  setPage(0);
                  setRequiredOnly(v === true);
                }}
              />
              Requires a waiver
            </Label>
          </div>
          {!result ? (
            <p role="status" className="text-muted-foreground text-sm">
              Loading projects…
            </p>
          ) : "error" in result ? (
            <p role="alert">{result.error}</p>
          ) : (
            <>
              {result.projects.length ? (
                <ul className="divide-y border-y">
                  {result.projects.map((p) => (
                    <WaiverProjectRow key={p.id} project={p} />
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground py-6 text-center text-sm">
                  No published projects match these filters.
                </p>
              )}
              {(page > 0 || result.more) && (
                <div className="flex items-center justify-end gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!page}
                    onClick={() => setPage(page - 1)}
                  >
                    Previous
                  </Button>
                  <span className="text-sm" aria-live="polite">
                    Page {page + 1}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!result.more}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </>
  );
}
