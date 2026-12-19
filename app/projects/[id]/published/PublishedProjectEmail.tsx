"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { ProjectEmailAudience } from "@/lib/projects/outreach";
import { ProjectEmailAudiences } from "../../_components/ProjectEmailAudiences";

export function PublishedProjectEmail({
  projectId,
  organizationId,
  initialAudiences,
}: {
  projectId: string;
  organizationId: string;
  initialAudiences: ProjectEmailAudience[];
}) {
  const [selected, setSelected] = useState(initialAudiences);
  return (
    <Card className="p-4 sm:p-6">
      <form
        className="grid gap-6"
        method="get"
        action={`/organization/${organizationId}/outreach`}
      >
        <input type="hidden" name="project" value={projectId} />
        <ProjectEmailAudiences
          selected={selected}
          onChange={setSelected}
          description="Choose the groups to invite, then review the recipients and email before sending."
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!selected.length}>
            Review email
          </Button>
          <Link
            href={`/projects/${projectId}`}
            className={buttonVariants({ variant: "outline" })}
          >
            View project
          </Link>
        </div>
      </form>
    </Card>
  );
}
