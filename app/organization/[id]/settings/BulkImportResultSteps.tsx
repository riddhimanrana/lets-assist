"use client";

import type { ReactNode } from "react";
import { AlertCircle, CheckCircle2, Loader2, XCircle } from "lucide-react";

import { StatStrip } from "@/components/layout/SettingsSection";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress, ProgressLabel } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  getInvitationDurationLabel,
  type InvitationDuration,
} from "@/lib/organization/invitation-utils";
import type {
  ContactImportCreateResponse,
  ContactImportFilePreview,
  ContactImportParseSummary,
  ContactImportRole,
  OrganizationContactImportJob,
} from "@/types/contact-import";
import type { BulkInviteResponse } from "@/types/invitation";

import type { FailedRowPreview } from "./bulk-import-shared";

/** One line in a result list: an icon, the address, and what happened. */
function ResultRow({
  tone,
  label,
  detail,
}: {
  tone: "success" | "destructive" | "warning" | "neutral";
  label: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
      <span className="flex min-w-0 items-center gap-2">
        {tone === "success" ? (
          <CheckCircle2 className="text-success size-4 shrink-0" />
        ) : tone === "destructive" ? (
          <XCircle className="text-destructive size-4 shrink-0" />
        ) : tone === "warning" ? (
          <AlertCircle className="text-warning size-4 shrink-0" />
        ) : null}
        <span className="font-mono text-sm wrap-anywhere">{label}</span>
      </span>
      {detail ? (
        <span className="text-muted-foreground text-xs wrap-anywhere">
          {detail}
        </span>
      ) : null}
    </li>
  );
}

function ResultList({ children }: { children: ReactNode }) {
  return <ul className="divide-y rounded-md border">{children}</ul>;
}

export function BulkImportPreviewStep({
  emails,
  fileName,
  filePreview,
  skipped,
  role,
  invitationDuration,
  isPending,
  onBack,
  onSubmit,
}: {
  emails: string[];
  fileName?: string;
  filePreview?: Extract<ContactImportFilePreview, { success: true }>;
  skipped: number;
  role: ContactImportRole;
  invitationDuration: InvitationDuration;
  isPending: boolean;
  onBack: () => void;
  onSubmit: () => void;
}) {
  const fromFile = fileName !== undefined;
  const count = fromFile
    ? (filePreview?.summary.validRows ?? 0)
    : emails.length;
  const skippedRows =
    (filePreview?.summary.invalidRows ?? 0) +
    (filePreview?.summary.skippedEmptyRows ?? 0);
  const duplicates = filePreview?.summary.duplicateRows ?? 0;
  return (
    <>
      <DialogHeader>
        <DialogTitle>Review invitations</DialogTitle>
        <DialogDescription>
          {fromFile
            ? "Review the people you want to invite"
            : `Invite ${count} ${count === 1 ? "person" : "people"}`}{" "}
          as{" "}
          {role === "member"
            ? count === 1 && !fromFile
              ? "a member"
              : "members"
            : "staff"}
          . Each link expires in{" "}
          {getInvitationDurationLabel(invitationDuration)}.
        </DialogDescription>
      </DialogHeader>

      {role === "staff" && (
        <Alert variant="warning">
          <AlertCircle />
          <AlertTitle>Staff access</AlertTitle>
          <AlertDescription>
            Everyone who accepts will be able to help manage this organization.
            For students and volunteers, go back and choose Members.
          </AlertDescription>
        </Alert>
      )}
      {fromFile ? (
        <div className="grid min-w-0 gap-2 text-sm">
          <p className="font-medium wrap-anywhere">{fileName}</p>
          {!filePreview ? (
            <p role="status">Checking file recipients…</p>
          ) : (
            <>
              <p role="status" className="font-medium">
                {count
                  ? `${count} valid recipient${count === 1 ? "" : "s"}`
                  : "No valid recipients found"}
              </p>
              {skippedRows > 0 && (
                <div className="text-muted-foreground">
                  <p>
                    {`${skippedRows} row${skippedRows === 1 ? "" : "s"} skipped`}
                    {duplicates > 0 &&
                      `, including ${duplicates} duplicate${duplicates === 1 ? "" : "s"}`}
                    .
                  </p>
                  {filePreview.invalidRowNumbers.length > 0 && (
                    <p className="wrap-anywhere">
                      {filePreview.invalidRowNumbers.length <
                      filePreview.summary.invalidRows
                        ? "First skipped rows"
                        : filePreview.invalidRowNumbers.length === 1
                          ? "Skipped row"
                          : "Skipped rows"}{" "}
                      {filePreview.invalidRowNumbers.join(", ")}
                    </p>
                  )}
                </div>
              )}
              {count > 0 ? (
                <>
                  {count > 10 && (
                    <p>Showing the first 10 of {count} recipients.</p>
                  )}
                  <div
                    className="max-h-56 overflow-y-auto"
                    role="region"
                    aria-label="File recipients"
                    tabIndex={0}
                  >
                    <ResultList>
                      {filePreview.sample
                        .slice(0, 10)
                        .map(({ email, rowNumber }) => (
                          <ResultRow
                            key={rowNumber}
                            tone="neutral"
                            label={email}
                            detail={`Row ${rowNumber}`}
                          />
                        ))}
                    </ResultList>
                  </div>
                  <p className="text-muted-foreground">
                    Existing members and pending invitations will be skipped
                    when sending.
                  </p>
                </>
              ) : (
                <p>
                  Go back and choose a file with an email column and one address
                  per row.
                </p>
              )}
            </>
          )}
        </div>
      ) : (
        <>
          {skipped > 0 && (
            <p className="text-sm text-muted-foreground">
              {skipped} duplicate or unrecognized{" "}
              {skipped === 1 ? "entry" : "entries"} excluded. Go back to edit
              the list.
            </p>
          )}
          <ScrollArea className="max-h-75">
            <ResultList>
              {emails.map((email) => (
                <ResultRow key={email} tone="neutral" label={email} />
              ))}
            </ResultList>
          </ScrollArea>
        </>
      )}
      {isPending && (
        <p role="status" className="text-sm text-muted-foreground">
          Keep this page open until sending finishes.
        </p>
      )}

      <DialogFooter>
        <Button variant="outline" onClick={onBack} disabled={isPending}>
          Back
        </Button>
        <Button onClick={onSubmit} disabled={isPending || count <= 0}>
          {isPending ? (
            <>
              <Loader2 className="animate-spin" />
              Sending invitations...
            </>
          ) : fromFile ? (
            "Send invitations"
          ) : (
            `Send ${emails.length} invitation${emails.length !== 1 ? "s" : ""}`
          )}
        </Button>
      </DialogFooter>
    </>
  );
}

export function BulkImportManualResultStep({
  result,
  onDone,
  parseSummary,
  invalidRowsPreview,
}: {
  result: BulkInviteResponse;
  onDone: () => void;
  parseSummary: ContactImportParseSummary | null;
  invalidRowsPreview: ContactImportCreateResponse["invalidRowsPreview"];
}) {
  const skippedRows = parseSummary?.invalidRows ?? 0;
  const problems = result.results.filter((row) => !row.success);
  const sent = result.results.filter((row) => row.success);
  const allSent =
    result.total > 0 && result.successful === result.total && !skippedRows;
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {allSent
            ? "Invitations sent"
            : result.total === 0
              ? "No valid contacts found"
              : "Invitation results"}
        </DialogTitle>
        <DialogDescription>
          {result.total === 0
            ? "No emails were sent."
            : `${result.successful} of ${result.total} email${result.total === 1 ? "" : "s"} accepted for sending.`}
          {skippedRows > 0 &&
            ` ${skippedRows} file ${skippedRows === 1 ? "row was" : "rows were"} skipped, including ${parseSummary?.duplicateRows ?? 0} duplicates.`}
        </DialogDescription>
      </DialogHeader>
      {problems.some((item) => item.invitationId) && (
        <Alert variant="warning">
          <AlertCircle />
          <AlertTitle>Check invitation history</AlertTitle>
          <AlertDescription>
            Some invitations were saved without a confirmed send. Filter by
            Needs attention before resending.
          </AlertDescription>
        </Alert>
      )}
      <ScrollArea className="max-h-75">
        <ResultList>
          {invalidRowsPreview?.map((row) => (
            <ResultRow
              key={`invalid-${row.rowNumber}`}
              tone="warning"
              label={`Row ${row.rowNumber} · ${row.email || "Missing email"}`}
              detail={row.reason}
            />
          ))}
          {[...problems, ...sent].map((item, index) => (
            <ResultRow
              key={index}
              tone={
                item.success
                  ? "success"
                  : item.skipped
                    ? "warning"
                    : "destructive"
              }
              label={item.email}
              detail={item.error}
            />
          ))}
        </ResultList>
      </ScrollArea>
      {skippedRows > (invalidRowsPreview?.length ?? 0) && (
        <p className="text-muted-foreground text-sm">
          Showing the first {invalidRowsPreview?.length ?? 0} skipped rows.
        </p>
      )}
      <DialogFooter>
        <Button onClick={onDone}>Done</Button>
      </DialogFooter>
    </>
  );
}

export function BulkImportProcessingStep({
  importJob,
  parseSummary,
  progressPercent,
  isProcessingImport,
}: {
  importJob: OrganizationContactImportJob;
  parseSummary: ContactImportParseSummary | null;
  progressPercent: number;
  isProcessingImport: boolean;
}) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Processing import</DialogTitle>
        <DialogDescription>
          Keep this page open until all invitation batches finish.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4">
        {parseSummary && (
          <StatStrip
            items={[
              { label: "Valid rows", value: parseSummary.validRows },
              { label: "Invalid rows", value: parseSummary.invalidRows },
              { label: "Duplicate rows", value: parseSummary.duplicateRows },
              {
                label: "Skipped empty rows",
                value: parseSummary.skippedEmptyRows,
              },
            ]}
          />
        )}

        <Progress value={progressPercent}>
          <div className="flex w-full items-center">
            <ProgressLabel>Processed valid contacts</ProgressLabel>
            <span className="text-muted-foreground ml-auto text-sm tabular-nums">
              {importJob.processed_rows}/{Math.max(importJob.valid_rows, 0)}
            </span>
          </div>
        </Progress>

        <div className="text-muted-foreground flex items-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" />
          {isProcessingImport
            ? "Processing next batch..."
            : "Finalizing import results..."}
        </div>
      </div>
    </>
  );
}

export function BulkImportJobResultStep({
  importJob,
  invalidRowsPreview,
  failedRowsPreview,
  onDone,
}: {
  importJob: OrganizationContactImportJob;
  invalidRowsPreview: ContactImportCreateResponse["invalidRowsPreview"];
  failedRowsPreview: FailedRowPreview[];
  onDone: () => void;
}) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {importJob.status === "completed"
            ? "Import completed"
            : importJob.status === "failed"
              ? "Import failed"
              : "Import finished"}
        </DialogTitle>
        <DialogDescription>
          {importJob.successful_invites} of {importJob.valid_rows}{" "}
          {importJob.valid_rows === 1 ? "email" : "emails"} accepted for
          sending.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4">
        <StatStrip
          items={[
            {
              label: "Email accepted",
              value: importJob.successful_invites,
            },
            { label: "Failed or skipped", value: importJob.failed_invites },
            { label: "Processed rows", value: importJob.processed_rows },
            {
              label: "Job status",
              value: (
                <Badge
                  variant={
                    importJob.status === "completed"
                      ? "success"
                      : importJob.status === "failed"
                        ? "destructive"
                        : "secondary"
                  }
                  className="capitalize"
                >
                  {importJob.status}
                </Badge>
              ),
            },
          ]}
        />

        {invalidRowsPreview?.length || failedRowsPreview.length ? (
          <ScrollArea className="max-h-64">
            <div className="grid gap-4">
              {invalidRowsPreview && invalidRowsPreview.length > 0 && (
                <div className="grid gap-2">
                  <h3 className="text-sm font-medium">Skipped file rows</h3>
                  <ResultList>
                    {invalidRowsPreview.map((row) => (
                      <ResultRow
                        key={`invalid-${row.rowNumber}-${row.reason}`}
                        tone="destructive"
                        label={`Row ${row.rowNumber}: ${row.email || "(empty email)"}`}
                        detail={row.reason}
                      />
                    ))}
                  </ResultList>
                </div>
              )}

              {failedRowsPreview.length > 0 && (
                <div className="grid gap-2">
                  <h3 className="text-sm font-medium">
                    Failed or skipped invitations
                  </h3>
                  <ResultList>
                    {failedRowsPreview.map((row) => (
                      <ResultRow
                        key={`failed-${row.row_number}-${row.status}-${row.email}`}
                        tone={
                          row.status === "failed" ? "destructive" : "warning"
                        }
                        label={`Row ${row.row_number}: ${row.email}`}
                        detail={row.error || row.status}
                      />
                    ))}
                  </ResultList>
                </div>
              )}
            </div>
          </ScrollArea>
        ) : importJob.status === "completed" &&
          importJob.valid_rows > 0 &&
          importJob.successful_invites === importJob.valid_rows &&
          !importJob.invalid_rows ? (
          <Alert variant="success">
            <CheckCircle2 />
            <AlertTitle>Invitations sent</AlertTitle>
            <AlertDescription>
              The email provider accepted every invitation in this file.
            </AlertDescription>
          </Alert>
        ) : null}
        {importJob.failed_invites > 0 && (
          <p className="text-sm text-muted-foreground">
            Check the email status in invitation history before resending.
          </p>
        )}

        {importJob.last_error && (
          <Alert variant="destructive">
            <AlertCircle />
            <AlertTitle>Latest job error</AlertTitle>
            <AlertDescription>{importJob.last_error}</AlertDescription>
          </Alert>
        )}
      </div>

      <DialogFooter>
        <Button onClick={onDone}>Done</Button>
      </DialogFooter>
    </>
  );
}
