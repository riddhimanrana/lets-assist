"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { bulkInviteMembers } from "@/app/organization/[id]/admin/actions";
import { parseEmails } from "@/utils/email-parser";
import type { BulkInviteResponse } from "@/types/invitation";
import {
  DEFAULT_INVITATION_DURATION,
  type InvitationDuration,
} from "@/lib/organization/invitation-utils";
import type {
  ContactImportCreateResponse,
  ContactImportProcessResponse,
  ContactImportReview,
  ContactImportRole,
  OrganizationContactImportJob,
} from "@/types/contact-import";
import {
  IMPORT_BATCH_SIZE,
  mergeFailedRows,
  type DialogStep,
  type FailedRowPreview,
  type ImportMode,
} from "./bulk-import-shared";
import BulkImportInputStep from "./BulkImportInputStep";
import BulkImportFileReview from "./BulkImportFileReview";
import {
  BulkImportJobResultStep,
  BulkImportManualResultStep,
  BulkImportPreviewStep,
  BulkImportProcessingStep,
} from "./BulkImportResultSteps";

interface BulkImportDialogProps {
  organizationId: string;
  onSuccess?: () => void;
}

const importUrl = "/api/organization/import-jobs";
const checkDelivery =
  "Couldn’t confirm all invitations. Check the invitation history before trying again.";

export default function BulkImportDialog(props: BulkImportDialogProps) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button>
            <Upload />
            Import members
          </Button>
        }
      />
      <DialogContent className="grid-cols-[minmax(0,1fr)] p-4 sm:max-w-2xl sm:p-6">
        {open && (
          <ImportSteps
            key={props.organizationId}
            {...props}
            onClose={() => setOpen(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ImportSteps({
  organizationId,
  onSuccess,
  onClose,
}: BulkImportDialogProps & { onClose: () => void }) {
  const [mode, setMode] = useState<ImportMode>("file");
  const [emailInput, setEmailInput] = useState("");
  const [role, setRole] = useState<ContactImportRole>("member");
  const [duration, setDuration] = useState<InvitationDuration>(
    DEFAULT_INVITATION_DURATION,
  );
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<ContactImportReview | null>(null);
  const [invalidRows, setInvalidRows] = useState<
    ContactImportCreateResponse["invalidRowsPreview"]
  >([]);
  const [failedRows, setFailedRows] = useState<FailedRowPreview[]>([]);
  const [job, setJob] = useState<OrganizationContactImportJob | null>(null);
  const [result, setResult] = useState<BulkInviteResponse | null>(null);
  const [step, setStep] = useState<DialogStep>("input");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const emails = useMemo(() => parseEmails(emailInput), [emailInput]);

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    const title = panel.current?.querySelector<HTMLElement>(
      '[data-slot="dialog-title"]',
    );
    if (!title) return;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
    panel.current?.closest('[data-slot="dialog-content"]')?.scrollTo(0, 0);
  }, [step]);

  function start() {
    if (active.current) return null;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError(null);
    return controller.signal;
  }

  function finish(signal: AbortSignal) {
    if (signal.aborted || active.current?.signal !== signal) return;
    active.current = null;
    setBusy(false);
  }

  function formData(file: File) {
    const data = new FormData();
    data.set("organizationId", organizationId);
    data.set("file", file);
    data.set("role", role);
    data.set("invitationDuration", duration);
    return data;
  }

  async function reviewFile() {
    if (!file) return;
    const signal = start();
    if (!signal) return;
    try {
      const response = await fetch(importUrl + "/preview", {
        method: "POST",
        body: formData(file),
        signal,
      });
      const payload = (await response.json()) as {
        success: boolean;
        error?: string;
        review?: ContactImportReview;
      };
      if (signal.aborted) return;
      if (!response.ok || !payload.success || !payload.review?.reviewKey) {
        setError(
          payload.error || "Couldn’t review this file. Check it and try again.",
        );
        return;
      }
      setReview(payload.review);
      setStep("filePreview");
    } catch {
      if (!signal.aborted)
        setError(
          "Couldn’t review the file. Check your connection and try again.",
        );
    } finally {
      finish(signal);
    }
  }

  async function processBatches(
    first: OrganizationContactImportJob,
    signal: AbortSignal,
  ) {
    let current = first;
    setJob(current);
    while (
      !signal.aborted &&
      (current.status === "pending" || current.status === "processing")
    ) {
      const response = await fetch(
        `${importUrl}/${encodeURIComponent(current.id)}/process`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ batchSize: IMPORT_BATCH_SIZE }),
          signal,
        },
      );
      const responseData =
        (await response.json()) as ContactImportProcessResponse;
      if (signal.aborted) return;
      const next = responseData.job;
      if (
        !response.ok ||
        !responseData.success ||
        !next ||
        next.id !== current.id ||
        next.organization_id !== organizationId ||
        next.valid_rows !== current.valid_rows ||
        !Number.isSafeInteger(next.processed_rows) ||
        next.processed_rows > next.valid_rows ||
        ((next.status === "pending" || next.status === "processing") &&
          next.processed_rows <= current.processed_rows)
      ) {
        setError(responseData.error || checkDelivery);
        setStep("interrupted");
        return;
      }
      current = next;
      setJob(current);
      const issues = responseData.failedRowsPreview?.filter(
        (row): row is FailedRowPreview =>
          row.status === "failed" || row.status === "skipped",
      );
      if (issues?.length)
        setFailedRows((prior) => mergeFailedRows(prior, issues));
    }
    if (!signal.aborted) setStep("importResult");
  }

  async function submit(resume?: OrganizationContactImportJob) {
    if (mode === "file" && (!file || !review?.eligible)) return;
    const signal = start();
    if (!signal) return;
    try {
      if (mode === "manual") {
        const response = await bulkInviteMembers({
          organizationId,
          emails,
          role,
          invitationDuration: duration,
        });
        if (signal.aborted) return;
        setResult(response);
        setStep("manualResult");
        return;
      }
      if (!file || !review) return;
      setStep("importProcessing");
      if (resume) {
        await processBatches(resume, signal);
        return;
      }
      const data = formData(file);
      data.set("reviewKey", review.reviewKey);
      const response = await fetch(importUrl, {
        method: "POST",
        body: data,
        signal,
      });
      const payload = (await response.json()) as ContactImportCreateResponse;
      if (signal.aborted) return;
      if (!response.ok || !payload.success) {
        setError(payload.error || checkDelivery);
        setStep(
          response.status === 409 || response.status === 403
            ? "input"
            : "interrupted",
        );
        return;
      }
      if (payload.mode === "direct" && payload.directResult) {
        setResult(payload.directResult);
        setStep("manualResult");
        return;
      }
      if (!payload.job || payload.job.organization_id !== organizationId)
        throw new Error(checkDelivery);
      setInvalidRows(payload.invalidRowsPreview ?? []);
      await processBatches(payload.job, signal);
    } catch {
      if (!signal.aborted) {
        setError(checkDelivery);
        setStep("interrupted");
      }
    } finally {
      finish(signal);
      onSuccess?.();
    }
  }

  function back() {
    setReview(null);
    setError(null);
    setStep("input");
  }

  return (
    <div ref={panel} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5">
      {step === "input" && (
        <BulkImportInputStep
          mode={mode}
          role={role}
          invitationDuration={duration}
          emailInput={emailInput}
          validEmailCount={emails.length}
          selectedFile={file}
          uploadError={error}
          isProcessingImport={busy}
          onModeChange={(next) => {
            setMode(next);
            setError(null);
          }}
          onRoleChange={setRole}
          onInvitationDurationChange={setDuration}
          onEmailInputChange={setEmailInput}
          onFileChange={(next) => {
            setFile(next);
            setError(null);
          }}
          onCancel={onClose}
          onPreview={() => {
            if (emails.length) setStep("preview");
          }}
          onReviewFile={reviewFile}
        />
      )}
      {step === "preview" && (
        <BulkImportPreviewStep
          emails={emails}
          role={role}
          invitationDuration={duration}
          isPending={busy}
          onBack={back}
          onSubmit={() => submit()}
        />
      )}
      {step === "filePreview" && review && (
        <BulkImportFileReview
          review={review}
          onBack={back}
          onConfirm={() => submit()}
          busy={busy}
        />
      )}
      {step === "manualResult" && result && (
        <BulkImportManualResultStep result={result} onDone={onClose} />
      )}
      {step === "importProcessing" && !job && (
        <DialogHeader>
          <DialogTitle>Preparing invitations</DialogTitle>
          <DialogDescription>
            Checking recipients again. Keep this window open until processing
            finishes.
          </DialogDescription>
        </DialogHeader>
      )}
      {step === "importProcessing" && job && (
        <BulkImportProcessingStep
          importJob={job}
          parseSummary={review?.summary ?? null}
          progressPercent={
            job.valid_rows > 0
              ? Math.min(100, (100 * job.processed_rows) / job.valid_rows)
              : 0
          }
          isProcessingImport={busy}
        />
      )}
      {step === "importResult" && job && (
        <BulkImportJobResultStep
          importJob={job}
          invalidRowsPreview={invalidRows}
          failedRowsPreview={failedRows}
          onDone={onClose}
        />
      )}
      {step === "interrupted" && (
        <>
          <DialogHeader>
            <DialogTitle>Check invitation history</DialogTitle>
            <DialogDescription role="alert">
              {error || checkDelivery}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
            {job && (
              <Button disabled={busy} onClick={() => submit(job)}>
                Resume remaining contacts
              </Button>
            )}
          </DialogFooter>
        </>
      )}
    </div>
  );
}
