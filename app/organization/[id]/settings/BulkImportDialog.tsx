"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MailPlus } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { bulkInviteMembers } from "@/app/organization/[id]/admin/actions";
import {
  MANUAL_INVITE_LIMIT,
  reviewPastedAddresses,
} from "@/lib/organization/invitation-delivery-addresses";
import type { BulkInviteResponse } from "@/types/invitation";
import {
  DEFAULT_INVITATION_DURATION,
  type InvitationDuration,
} from "@/lib/organization/invitation-utils";
import type {
  ContactImportCreateResponse,
  ContactImportFilePreview,
  ContactImportParseSummary,
  ContactImportProcessResponse,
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

export default function BulkImportDialog({
  organizationId,
  onSuccess,
}: BulkImportDialogProps) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<ImportMode>("manual");
  const [emailInput, setEmailInput] = useState("");
  const [role, setRole] = useState<ContactImportRole>("member");
  const [invitationDuration, setInvitationDuration] =
    useState<InvitationDuration>(DEFAULT_INVITATION_DURATION);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const previewRequest = useRef<AbortController | null>(null);
  const [fileReview, setFileReview] = useState<{
    file: File;
    organizationId: string;
    data: Extract<ContactImportFilePreview, { success: true }>;
  } | null>(null);
  const filePreview =
    fileReview?.file === selectedFile &&
    fileReview?.organizationId === organizationId
      ? fileReview.data
      : undefined;
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [parseSummary, setParseSummary] =
    useState<ContactImportParseSummary | null>(null);
  const [invalidRowsPreview, setInvalidRowsPreview] = useState<
    ContactImportCreateResponse["invalidRowsPreview"]
  >([]);
  const [failedRowsPreview, setFailedRowsPreview] = useState<
    FailedRowPreview[]
  >([]);
  const [importJob, setImportJob] =
    useState<OrganizationContactImportJob | null>(null);
  const [isProcessingImport, setIsProcessingImport] = useState(false);

  const sending = useRef(false);
  const [result, setResult] = useState<BulkInviteResponse | null>(null);
  const [step, setStep] = useState<DialogStep>("input");
  const processingAbortRef = useRef(false);

  // Parse and validate emails for preview
  const {
    emails: parsedEmails,
    duplicates,
    invalid,
  } = useMemo(() => reviewPastedAddresses(emailInput), [emailInput]);

  const progressPercent = useMemo(() => {
    if (!importJob || importJob.valid_rows <= 0) {
      return 0;
    }

    return Math.min(
      (importJob.processed_rows / importJob.valid_rows) * 100,
      100,
    );
  }, [importJob]);

  useEffect(() => {
    processingAbortRef.current = false;
    return () => {
      processingAbortRef.current = true;
      previewRequest.current?.abort();
    };
  }, [organizationId]);

  const clearReview = () => {
    previewRequest.current?.abort();
    previewRequest.current = null;
    setFileReview(null);
  };

  const resetDialog = () => {
    clearReview();
    setMode("manual");
    setEmailInput("");
    setRole("member");
    setInvitationDuration(DEFAULT_INVITATION_DURATION);
    setSelectedFile(null);
    setUploadError(null);
    setParseSummary(null);
    setInvalidRowsPreview([]);
    setFailedRowsPreview([]);
    setImportJob(null);
    setIsProcessingImport(false);
    setResult(null);
    setStep("input");
  };

  const closedWhileSending = useRef(false);
  const handleOpenChange = (newOpen: boolean) => {
    closedWhileSending.current = !newOpen && sending.current;
    if (!newOpen) clearReview();
    if (
      newOpen &&
      !sending.current &&
      step !== "importResult" &&
      step !== "manualResult" &&
      !uploadError
    )
      resetDialog();
    setOpen(newOpen);
  };

  const handlePreview = async () => {
    setUploadError(null);
    if (mode === "manual") {
      if (parsedEmails.length) setStep("preview");
      return;
    }
    if (!selectedFile || previewRequest.current) return;
    const controller = new AbortController();
    previewRequest.current = controller;
    setFileReview(null);
    setStep("preview");
    const form = new FormData();
    form.set("organizationId", organizationId);
    form.set("file", selectedFile);
    const fallback =
      "Could not review this file. No emails were sent. Try again.";
    try {
      const response = await fetch("/api/organization/import-jobs/preview", {
        method: "POST",
        body: form,
        signal: controller.signal,
      });
      const data = (await response.json()) as ContactImportFilePreview;
      if (controller.signal.aborted) return;
      if (!data.success || !response.ok) {
        setUploadError(!data.success ? data.error || fallback : fallback);
        setStep("input");
        return;
      }
      setFileReview({ file: selectedFile, organizationId, data });
    } catch {
      if (controller.signal.aborted) return;
      setUploadError(fallback);
      setStep("input");
    } finally {
      if (previewRequest.current === controller) previewRequest.current = null;
    }
  };

  const handleBack = () => {
    clearReview();
    setStep("input");
  };

  const handleSubmit = async () => {
    if (sending.current || step !== "preview" || !open) return;
    if (mode === "file" && (!filePreview || filePreview.summary.validRows <= 0))
      return;
    sending.current = true;
    setIsProcessingImport(true);
    setUploadError(null);
    try {
      if (mode === "file") {
        await handleStartFileImport();
        return;
      }
      const response: BulkInviteResponse = {
        total: 0,
        successful: 0,
        failed: 0,
        results: [],
      };
      for (
        let index = 0;
        index < parsedEmails.length;
        index += MANUAL_INVITE_LIMIT
      ) {
        if (processingAbortRef.current) return;
        const batch = await bulkInviteMembers({
          organizationId,
          emails: parsedEmails.slice(index, index + MANUAL_INVITE_LIMIT),
          role,
          invitationDuration,
        });
        response.results.push(...batch.results);
        response.total += batch.total;
        response.successful += batch.successful;
        response.failed += batch.failed;
      }
      setResult(response);
      setStep("manualResult");
    } catch {
      setUploadError(
        "We could not confirm every invitation. Check invitation history before trying again.",
      );
      setStep("input");
    } finally {
      sending.current = false;
      setIsProcessingImport(false);
      onSuccess?.();
    }
  };

  const processImportJobUntilDone = async (jobId: string) => {
    let processed = 0;

    while (!processingAbortRef.current) {
      const response = await fetch(
        `/api/organization/import-jobs/${jobId}/process`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ batchSize: IMPORT_BATCH_SIZE }),
        },
      );

      const payload = (await response.json()) as ContactImportProcessResponse;

      if (!response.ok || !payload.success || !payload.job) {
        throw new Error(
          payload.error || "Failed to process contact import batch.",
        );
      }

      if (
        payload.job.status === "pending" ||
        payload.job.status === "processing"
      ) {
        if (payload.job.processed_rows <= processed)
          throw new Error(
            "Import progress stalled. Check invitation history before trying again.",
          );
        processed = payload.job.processed_rows;
      }
      setImportJob(payload.job);

      if (payload.failedRowsPreview?.length) {
        setFailedRowsPreview((previous) =>
          mergeFailedRows(
            previous,
            payload.failedRowsPreview as FailedRowPreview[],
          ),
        );
      }

      if (
        payload.job.status === "completed" ||
        payload.job.status === "failed" ||
        payload.job.status === "cancelled"
      ) {
        break;
      }
    }
  };

  const handleStartFileImport = async () => {
    if (!selectedFile) {
      setUploadError("Please choose a CSV or Excel file to import.");
      return;
    }

    setUploadError(null);
    setResult(null);
    setParseSummary(null);
    setInvalidRowsPreview([]);
    setFailedRowsPreview([]);
    setImportJob(null);
    setStep("importProcessing");

    try {
      const formData = new FormData();
      formData.set("organizationId", organizationId);
      formData.set("role", role);
      formData.set("invitationDuration", invitationDuration);
      formData.set("file", selectedFile);

      const response = await fetch("/api/organization/import-jobs", {
        method: "POST",
        body: formData,
      });

      const payload = (await response.json()) as ContactImportCreateResponse;

      if (!response.ok || !payload.success) {
        throw new Error(payload.error || "Failed to start contact import.");
      }

      if (payload.mode === "direct") {
        if (!payload.directResult)
          throw new Error(
            "The import returned no results. Check invitation history before retrying.",
          );
        setResult(payload.directResult);
        setParseSummary(payload.parseSummary || null);
        setInvalidRowsPreview(payload.invalidRowsPreview || []);
        setStep("manualResult");

        return;
      }

      if (!payload.job) {
        throw new Error("Import started but no job details were returned.");
      }

      setImportJob(payload.job);
      setParseSummary(payload.parseSummary || null);
      setInvalidRowsPreview(payload.invalidRowsPreview || []);

      if (
        payload.job.status === "failed" ||
        payload.job.status === "completed" ||
        payload.job.valid_rows === 0
      ) {
        setStep("importResult");
        return;
      }

      await processImportJobUntilDone(payload.job.id);
      setStep("importResult");
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Unexpected error starting contact import.";
      setUploadError(message);
      setStep("input");
    }
  };

  const handleDone = () => setOpen(false);

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      onOpenChangeComplete={(next) => {
        if (!next && !sending.current && !closedWhileSending.current)
          resetDialog();
      }}
    >
      <DialogTrigger
        render={
          <Button>
            <MailPlus />
            {isProcessingImport
              ? "Sending invitations…"
              : step === "manualResult" || step === "importResult"
                ? "View results"
                : "Invite people"}
          </Button>
        }
      />
      <DialogContent className="sm:max-w-2xl">
        {step === "input" && (
          <BulkImportInputStep
            mode={mode}
            role={role}
            invitationDuration={invitationDuration}
            emailInput={emailInput}
            validEmailCount={parsedEmails.length}
            invalid={invalid}
            duplicates={duplicates}
            selectedFile={selectedFile}
            uploadError={uploadError}
            onModeChange={(next) => {
              clearReview();
              setUploadError(null);
              setMode(next);
            }}
            onRoleChange={setRole}
            onInvitationDurationChange={setInvitationDuration}
            onEmailInputChange={setEmailInput}
            onFileChange={(file) => {
              clearReview();
              setSelectedFile(file);
              setUploadError(null);
            }}
            onCancel={() => handleOpenChange(false)}
            onPreview={handlePreview}
          />
        )}

        {step === "preview" && (
          <BulkImportPreviewStep
            emails={parsedEmails}
            fileName={mode === "file" ? selectedFile?.name : undefined}
            filePreview={filePreview}
            skipped={invalid.length + duplicates}
            role={role}
            invitationDuration={invitationDuration}
            isPending={isProcessingImport}
            onBack={handleBack}
            onSubmit={handleSubmit}
          />
        )}

        {step === "manualResult" && result && (
          <BulkImportManualResultStep
            result={result}
            onDone={handleDone}
            parseSummary={parseSummary}
            invalidRowsPreview={invalidRowsPreview}
          />
        )}

        {step === "importProcessing" && !importJob && (
          <DialogHeader>
            <DialogTitle>Importing contacts</DialogTitle>
            <DialogDescription>
              Reading contacts and sending invitations. Stay on this page until
              the import finishes.
            </DialogDescription>
          </DialogHeader>
        )}

        {step === "importProcessing" && importJob && (
          <BulkImportProcessingStep
            importJob={importJob}
            parseSummary={parseSummary}
            progressPercent={progressPercent}
            isProcessingImport={isProcessingImport}
          />
        )}

        {step === "importResult" && importJob && (
          <BulkImportJobResultStep
            importJob={importJob}
            invalidRowsPreview={invalidRowsPreview}
            failedRowsPreview={failedRowsPreview}
            onDone={handleDone}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
