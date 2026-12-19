"use client";

import { estimateSendingCents } from "./sending-estimate";
import { useCallback, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ProjectEmailAudiences } from "@/app/projects/_components/ProjectEmailAudiences";
import { PROJECT_EMAIL_AUDIENCES } from "@/lib/projects/outreach";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { useProjectSearch } from "../reports/useProjectSearch";
import {
  previewOutreachAudience,
  draftOutreachAnnouncement,
  listOutreachProjects,
  confirmOutreachAnnouncement,
} from "./actions";
import {
  adminOutreachData,
  type OutreachProject,
  type OutreachAudience,
} from "./outreach-form";

import type { OutreachSession } from "./use-outreach-session";
const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
export function OutreachAnnouncement({
  session,
  initialProject,
  centsPerThousand,
  initialAudiences,
  onQueued,
}: {
  session: OutreachSession;
  initialProject?: OutreachProject;
  centsPerThousand: number | null;
  initialAudiences: OutreachAudience[];
  onQueued: (count: number, reviewed: number) => void;
}) {
  const [project, setProject] = useState(initialProject);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const { scope } = session;
  const findOpenEvents = useCallback(
    async ({ search, page }: { search: string; page: number }) => {
      const result = await listOutreachProjects(
        adminOutreachData(scope, { search, page: String(page) }),
      );
      return result.ok ? result.data : { error: result.error };
    },
    [scope],
  );
  const result = useProjectSearch<OutreachProject>(
    findOpenEvents,
    scope.organizationId,
    search,
    page,
  );
  const [audiences, setAudiences] = useState(initialAudiences);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const { run, pending, error, estimate, draft, setDraft, invalidate } =
    session;
  const busy = pending !== null;
  const projects = result && "projects" in result ? result.projects : [];
  const options =
    project && !projects.some((p) => p.id === project.id)
      ? [project, ...projects]
      : projects;
  function countRecipients() {
    if (!project || !audiences.length) return;
    return run(
      "count",
      () =>
        previewOutreachAudience(
          adminOutreachData(
            session.scope,
            { projectId: project.id },
            audiences,
          ),
        ),
      (result) => session.setEstimate(result.recipientCount),
    );
  }

  function preview() {
    if (!project || !audiences.length) return;
    return run(
      "preview",
      () => {
        const data = adminOutreachData(
          session.scope,
          { projectId: project.id, requestId: session.draftKey() },
          audiences,
        );
        if (subject.trim()) data.set("subject", subject.trim());
        if (body.trim()) data.set("body", body.trim());
        return draftOutreachAnnouncement(data);
      },
      setDraft,
    );
  }

  function queue() {
    if (!draft || !draft.recipientCount) return;
    return run(
      "confirm",
      () =>
        confirmOutreachAnnouncement(
          adminOutreachData(session.scope, { campaignId: draft.campaignId }),
        ),
      (receipt) => {
        invalidate();
        setSubject("");
        setBody("");
        setAudiences([]);
        onQueued(receipt.queuedCount, draft.recipientCount);
      },
    );
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{draft ? "Review announcement" : "Event announcement"}</h2>
        </CardTitle>
        <CardDescription>
          {draft
            ? "Review this list within 24 hours. We check eligibility again when you queue and before sending."
            : "Choose an event that is open for signups and the people you want to invite."}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid min-w-0 gap-5 [overflow-wrap:anywhere]">
        {draft ? (
          <>
            <div className="border-border grid gap-2 rounded-lg border p-4">
              <p className="text-sm font-medium">{project?.title}</p>
              <p className="text-muted-foreground text-sm">
                {PROJECT_EMAIL_AUDIENCES.filter((a) =>
                  audiences.includes(a.value),
                )
                  .map((a) => a.label)
                  .join(" · ")}
              </p>
              <p className="font-semibold">
                {draft.recipientCount.toLocaleString()} eligible{" "}
                {draft.recipientCount === 1 ? "recipient" : "recipients"}
              </p>
              {draft.recipientCount === 0 && (
                <p className="text-muted-foreground text-sm">
                  No new recipients qualify. Check the groups and their consent.
                  Each address can only be queued once per event.
                </p>
              )}
              {centsPerThousand !== null && (
                <p className="text-muted-foreground text-sm">
                  Estimated provider cost{" "}
                  {usd.format(
                    estimateSendingCents(
                      draft.recipientCount,
                      centsPerThousand,
                    ) / 100,
                  )}{" "}
                  at {usd.format(centsPerThousand / 100)} per 1,000 emails.
                </p>
              )}
            </div>
            <div className="grid gap-2">
              <h3 className="font-semibold">{draft.subject}</h3>
              <p className="whitespace-pre-line break-words text-sm">
                {draft.body}
              </p>
              {project && (
                <Link
                  href={`/projects/${project.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-fit text-sm font-medium underline"
                >
                  View event details (opens a new tab)
                </Link>
              )}
              <p className="text-muted-foreground text-xs">
                Each invitation includes an unsubscribe link for this
                organization.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || !draft.recipientCount} onClick={queue}>
                {busy ? "Queuing…" : "Confirm and queue"}
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => invalidate()}
              >
                Edit announcement
              </Button>
            </div>
          </>
        ) : (
          <fieldset disabled={busy} className="grid min-w-0 gap-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="outreach-search">Find an event</Label>
                <Input
                  type="search"
                  maxLength={120}
                  id="outreach-search"
                  placeholder="Search project titles"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="outreach-project">Published event</Label>
                <NativeSelect
                  id="outreach-project"
                  className="w-full"
                  value={project?.id || ""}
                  onChange={(e) => {
                    invalidate();
                    setProject(options.find((p) => p.id === e.target.value));
                  }}
                >
                  <NativeSelectOption value="">
                    Select an event
                  </NativeSelectOption>
                  {options.map((p) => (
                    <NativeSelectOption key={p.id} value={p.id}>
                      {p.title}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
            </div>
            {!result ? (
              <p role="status" className="text-sm">
                Loading events…
              </p>
            ) : "error" in result ? (
              <p role="alert" className="text-sm">
                {result.error}
              </p>
            ) : (
              <>
                {!projects.length && (
                  <p className="text-muted-foreground text-sm">
                    No open events match your search.
                  </p>
                )}
                {(page > 0 || result.more) && (
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!page}
                      onClick={() => setPage(page - 1)}
                    >
                      Previous events
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!result.more}
                      onClick={() => setPage(page + 1)}
                    >
                      More events
                    </Button>
                  </div>
                )}
              </>
            )}
            <ProjectEmailAudiences
              selected={audiences}
              disabled={busy}
              description={
                project?.visibility === "organization_only"
                  ? "Only active members who opted in can receive this organization-only event. Each address counts once."
                  : "Only people who agreed to receive this organization’s event emails are included. Each address counts once."
              }
              onChange={(values) => {
                invalidate();
                setAudiences(values);
              }}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || !project || !audiences.length}
                onClick={countRecipients}
              >
                {pending === "count" ? "Checking…" : "Check audience"}
              </Button>
              <p role="status" className="text-muted-foreground text-sm">
                {estimate === null
                  ? "See how many people qualify without creating a draft."
                  : `${estimate.toLocaleString()} eligible ${estimate === 1 ? "recipient" : "recipients"} at last check. Preview to review the latest count.`}
              </p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="outreach-subject">Subject (optional)</Label>
              <Input
                id="outreach-subject"
                maxLength={160}
                value={subject}
                onChange={(e) => {
                  invalidate(false);
                  setSubject(e.target.value);
                }}
                placeholder="Use the event announcement subject"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="outreach-body">Message (optional)</Label>
              <Textarea
                id="outreach-body"
                maxLength={4000}
                rows={4}
                value={body}
                onChange={(e) => {
                  invalidate(false);
                  setBody(e.target.value);
                }}
                placeholder="Use the event invitation or write your own"
              />
            </div>
            <div>
              <Button
                disabled={busy || !project || !audiences.length}
                onClick={preview}
              >
                {pending === "preview" ? "Preparing…" : "Preview announcement"}
              </Button>
              <p className="text-muted-foreground mt-2 text-xs">
                A preview adds a draft to History. You can switch tabs here
                without losing your message. Leaving this page clears the
                editor.
              </p>
            </div>
          </fieldset>
        )}
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
