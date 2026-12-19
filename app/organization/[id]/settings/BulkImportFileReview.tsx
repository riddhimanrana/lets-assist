"use client";

import { Button } from "@/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getInvitationDurationLabel } from "@/lib/organization/invitation-utils";
import type { ContactImportReview } from "@/types/contact-import";

export default function BulkImportFileReview({
  review,
  onBack,
  onConfirm,
  busy,
}: {
  review: ContactImportReview;
  onBack: () => void;
  onConfirm: () => void;
  busy: boolean;
}) {
  const {
    eligible,
    existingMembers,
    pendingInvitations,
    sample,
    skipped,
    summary,
  } = review;
  const excluded =
    summary.invalidRows +
    summary.skippedEmptyRows +
    existingMembers +
    pendingInvitations;
  const counts = [
    [summary.invalidRows - summary.duplicateRows, "missing or invalid"],
    [summary.duplicateRows, "duplicate"],
    [existingMembers, "already members"],
    [pendingInvitations, "already invited"],
    [summary.skippedEmptyRows, "blank"],
  ].filter(([count]) => Number(count) > 0);
  const role =
    review.role === "staff" ? "staff" : eligible === 1 ? "a member" : "members";
  return (
    <>
      <DialogHeader className="pr-6">
        <DialogTitle>Review invitations</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {eligible ? (
            <>
              Invite {eligible} {eligible === 1 ? "person" : "people"} to{" "}
              {review.organizationName} as {role}. Invitations expire in{" "}
              {getInvitationDurationLabel(review.invitationDuration)}.
            </>
          ) : (
            <>
              No new invitations for {review.organizationName}. Check the
              skipped rows or choose a different file.
            </>
          )}
        </DialogDescription>
      </DialogHeader>

      <div className="grid min-w-0 gap-3">
        {review.role === "staff" && eligible > 0 && (
          <p className="bg-warning/10 rounded-lg px-3 py-2 font-medium">
            Staff can view member hours and manage volunteers. Check every
            recipient before inviting them.
          </p>
        )}
        {eligible > 0 && (
          <div className="grid min-w-0 gap-2">
            <h3 className="font-medium">
              {eligible > sample.length
                ? `First ${sample.length} of ${eligible} recipients`
                : "Recipients"}
            </h3>
            <ul
              aria-label="Invitation recipients"
              className="max-h-52 divide-y overflow-y-auto rounded-lg border"
            >
              {sample.map((row) => (
                <li key={row.rowNumber} className="flex gap-3 px-3 py-2">
                  <span className="text-muted-foreground shrink-0 text-xs leading-5 tabular-nums">
                    Row {row.rowNumber}
                  </span>
                  <div className="min-w-0 wrap-anywhere">
                    {row.fullName && (
                      <div className="font-medium">{row.fullName}</div>
                    )}
                    <div>{row.email}</div>
                  </div>
                </li>
              ))}
            </ul>
            {review.includesExtraFields && (
              <p className="text-muted-foreground text-xs">
                Extra columns will be saved with the invitations. Remove any
                information you don’t want to share.
              </p>
            )}
          </div>
        )}

        {excluded > 0 && (
          <details className="rounded-lg border" open={!eligible}>
            <summary className="focus-visible:ring-ring cursor-pointer rounded-lg px-3 py-2 font-medium focus-visible:ring-2">
              {excluded} {excluded === 1 ? "row" : "rows"} will be skipped
              <span className="text-muted-foreground mt-1 block text-xs font-normal">
                {counts.map(([n, label]) => `${n} ${label}`).join(" · ")}
              </span>
            </summary>
            {skipped.length > 0 && (
              <div className="px-3 pb-3">
                {excluded - summary.skippedEmptyRows > skipped.length && (
                  <p className="text-muted-foreground text-xs">
                    Showing the first {skipped.length} nonblank rows with
                    issues.
                  </p>
                )}
                <ul
                  aria-label="Skipped rows"
                  className="max-h-36 divide-y overflow-y-auto"
                >
                  {skipped.map((row) => (
                    <li className="flex gap-3 py-1.5" key={row.rowNumber}>
                      <span className="text-muted-foreground shrink-0 tabular-nums">
                        Row {row.rowNumber}
                      </span>
                      {row.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </details>
        )}
        <p className="text-muted-foreground text-xs">
          No invitations have been sent.
        </p>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onBack} disabled={busy}>
          Back
        </Button>
        {eligible > 0 && (
          <Button disabled={busy} onClick={onConfirm}>
            Send {eligible} {eligible === 1 ? "invitation" : "invitations"}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
