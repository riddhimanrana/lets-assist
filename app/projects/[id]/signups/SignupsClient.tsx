"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pause, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useHydrated } from "@/hooks/useHydrated";
import { safeConsole } from "@/lib/safe-console";
import { downloadSignedWaiver } from "@/lib/waiver/download-signed-waiver";
import {
  getWaiverDownloadUrl,
  rejectSignup,
  togglePauseSignups,
  unrejectSignup,
} from "../actions";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatStrip } from "@/components/layout/SettingsSection";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  WaiverPreviewDialog,
  type WaiverPreviewSignature,
} from "@/components/projects/WaiverPreviewDialog";
import { SignupResponsesDialog } from "@/components/projects/SignupResponsesDialog";
import { AttendanceTools } from "@/components/projects/AttendanceTools";
import { ProjectToolBreadcrumb } from "../ProjectToolBreadcrumb";
import {
  getVolunteerName,
  type OrganizerSignup as Signup,
  type SignupProject,
} from "./signups-format";
import { RosterResults } from "./RosterResults";
import { SignupsTable } from "./SignupsTable";

const layout =
  "container mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] gap-5 px-4 py-6 sm:px-6";

function RefreshRoster({
  disabled = false,
  label = "Refresh",
}: {
  disabled?: boolean;
  label?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant="outline"
      onClick={() => startTransition(() => router.refresh())}
      disabled={pending || disabled}
    >
      <RefreshCw
        className={pending ? "motion-safe:animate-spin" : undefined}
        aria-hidden="true"
      />
      {pending ? "Refreshing…" : label}
    </Button>
  );
}

export function SignupReadError({
  projectId,
  message,
}: {
  projectId: string;
  message: string;
}) {
  return (
    <div className={layout}>
      <PageHeader
        breadcrumb={
          <ProjectToolBreadcrumb projectId={projectId} current="Signups" />
        }
        title="Volunteer signups"
      />
      <Alert variant="destructive">
        <AlertTitle>Signup list unavailable</AlertTitle>
        <AlertDescription>{message}</AlertDescription>
      </Alert>
      <div>
        <RefreshRoster label="Try again" />
      </div>
    </div>
  );
}

type Props = {
  project: SignupProject;
  signups: Signup[];
  initialContact: boolean;
};

export function SignupsClient({ project, signups, initialContact }: Props) {
  const hydrated = useHydrated();
  const projectId = project.id;
  const mutation = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<{
    signupId: string;
    shift: string;
  } | null>(null);
  const [responseId, setResponseId] = useState<string | null>(null);
  const [waiverDownloads, setWaiverDownloads] = useState<
    Record<string, boolean>
  >({});
  const [previewSignature, setPreviewSignature] =
    useState<WaiverPreviewSignature | null>(null);
  const response = responseId
    ? signups.find((row) => row.id === responseId)
    : null;
  const rejectingRow = rejecting
    ? signups.find((row) => row.id === rejecting.signupId)
    : null;
  const closed =
    project.status === "cancelled" || project.status === "completed";

  // Mutations revalidate this server page, including permissions, counts and
  // row details. Keep only transient interaction state in the browser.
  async function perform(key: string, action: () => Promise<void>) {
    if (mutation.current) return;
    mutation.current = true;
    setBusy(key);
    try {
      await action();
    } catch {
      toast.error(
        "Couldn’t confirm the change. Refresh the list before trying again.",
      );
    } finally {
      mutation.current = false;
      setBusy(null);
    }
  }

  function togglePause() {
    if (closed) return;
    const next = !project.pause_signups;
    return perform("pause", async () => {
      const result = await togglePauseSignups(projectId, next);
      if (result.error || !result.success) {
        toast.error(result.error || "Couldn’t update signups.");
        return;
      }
      toast.success(next ? "Signups paused." : "Signup pause removed.");
    });
  }

  function handleUnreject(signupId: string) {
    return perform(signupId, async () => {
      const result = await unrejectSignup(signupId);
      if (result.error || !result.success) {
        toast.error(result.error || "Couldn’t approve this signup.");
        return;
      }
      toast.success("Signup approved.");
    });
  }

  function handleReject(signupId: string) {
    return perform(signupId, async () => {
      const result = await rejectSignup(signupId);
      if (result.error || !result.success) {
        toast.error(result.error || "Couldn’t reject this signup.");
        return;
      }
      setRejecting(null);
      if (result.outcome === "replayed") {
        toast.info("This signup was already rejected.");
        return;
      }
      if (result.notificationReason === "anonymous_signup") {
        toast.success(
          "Signup rejected. Guests don’t receive in-app notifications.",
        );
      } else if (
        result.notificationReason === "notification_preference_disabled"
      ) {
        toast.success(
          "Signup rejected. This volunteer has turned off project notifications.",
        );
      } else if (result.notification === "delivered") {
        toast.success(
          "Signup rejected and an in-app notification was created.",
        );
      } else {
        toast.success("Signup rejected.");
      }
    });
  }

  const handleOpenWaiverPreview = async (signup: Signup) => {
    const waiverSignature = Array.isArray(signup.waiver_signature)
      ? signup.waiver_signature[0]
      : signup.waiver_signature;

    if (waiverSignature) {
      try {
        // Resolve signatureId from server to avoid stale/incorrect embedded IDs.
        const result = await getWaiverDownloadUrl(signup.id);

        if (result?.error) {
          toast.error(result.error);
          return;
        }

        const resolvedId = result?.signatureId;
        if (!resolvedId || resolvedId !== waiverSignature.id) {
          toast.error("Signature unavailable. Refresh the signup list.");
          return;
        }

        setPreviewSignature({
          ...waiverSignature,
          id: resolvedId,
        });
      } catch (error) {
        safeConsole.error("Error resolving waiver signature:", error);
        toast.error("Failed to open waiver preview");
      }
    }
  };

  const handleDownloadWaiverForSignup = async (signupId: string) => {
    try {
      const row = signups.find((item) => item.id === signupId);
      const signature = Array.isArray(row?.waiver_signature)
        ? row.waiver_signature[0]
        : row?.waiver_signature;
      const result = await getWaiverDownloadUrl(signupId);

      if (result?.error) {
        toast.error(result.error);
        return;
      }

      if (result?.signatureId && result.signatureId === signature?.id) {
        await handleDownloadWaiver(result.signatureId);
        return;
      }

      if (!result.signatureId && result?.url) {
        // Legacy/offline upload signed URL.
        window.open(result.url, "_blank", "noopener,noreferrer");
        return;
      }

      toast.error("Signature unavailable. Refresh the signup list.");
    } catch (error) {
      safeConsole.error("Error downloading waiver:", error);
      toast.error("Failed to download waiver");
    }
  };

  const handleDownloadWaiver = async (signatureId: string) => {
    try {
      setWaiverDownloads((prev) => ({ ...prev, [signatureId]: true }));

      // The route names the file, so a photo upload keeps its real extension.
      await downloadSignedWaiver(signatureId);

      toast.success("Waiver download started.");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to download waiver",
      );
    } finally {
      setWaiverDownloads((prev) => ({ ...prev, [signatureId]: false }));
    }
  };

  const count = (status: Signup["status"]) =>
    signups.filter((row) => row.status === status).length;
  const disabled = !!busy || !hydrated;
  return (
    <div className={layout}>
      {previewSignature && (
        <WaiverPreviewDialog
          open
          onOpenChange={(open) => {
            if (!open) setPreviewSignature(null);
          }}
          signature={previewSignature}
          onDownload={handleDownloadWaiver}
          isDownloading={!!waiverDownloads[previewSignature.id]}
        />
      )}
      {response && (
        <SignupResponsesDialog
          isOpen
          onClose={() => setResponseId(null)}
          responseData={response.response_data || null}
          formSchema={project.signup_form_schema || null}
          participantName={getVolunteerName(response)}
        />
      )}
      {rejectingRow && rejecting && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!busy && !open) setRejecting(null);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle className="wrap-anywhere">
                Reject {getVolunteerName(rejectingRow)}’s signup?
              </AlertDialogTitle>
              <AlertDialogDescription className="wrap-anywhere">
                {rejecting.shift}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <p className="text-sm">
              This removes the volunteer from this shift. You can approve them
              again if a spot is still available.
            </p>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={!!busy}>
                Keep signup
              </AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={disabled}
                onClick={() => handleReject(rejectingRow.id)}
              >
                {busy && <Spinner />}Reject signup
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      <PageHeader
        breadcrumb={
          <ProjectToolBreadcrumb
            projectId={projectId}
            projectTitle={project.title}
            current="Signups"
          />
        }
        title="Volunteer signups"
        description={<span className="wrap-anywhere">{project.title}</span>}
        actions={
          project.verification_method !== "signup-only" ? (
            <AttendanceTools projectId={projectId} />
          ) : undefined
        }
      />
      <StatStrip
        items={[
          { label: "Total signups", value: signups.length },
          { label: "Approved", value: count("approved") },
          { label: "Pending", value: count("pending") },
          { label: "Attended", value: count("attended") },
          { label: "Rejected", value: count("rejected") },
          { label: "Cancelled", value: count("cancelled") },
        ]}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        {closed ? (
          <span className="text-muted-foreground text-sm">
            Project {project.status} · Signups closed
          </span>
        ) : (
          <div className="flex min-h-9 items-center gap-2">
            <Switch
              id="pause-signups"
              checked={!!project.pause_signups}
              onCheckedChange={togglePause}
              disabled={disabled}
            />
            <Label htmlFor="pause-signups">
              Pause signups{busy === "pause" && <Spinner />}
            </Label>
          </div>
        )}
        <RefreshRoster disabled={disabled} />
      </div>
      {!closed && project.pause_signups && (
        <Alert variant="warning">
          <Pause aria-hidden="true" />
          <AlertTitle>Signups are paused</AlertTitle>
          <AlertDescription>
            Existing signups stay in place. Turn off the pause to allow new
            signups.
          </AlertDescription>
        </Alert>
      )}
      <RosterResults
        project={project}
        signups={signups}
        initialContact={initialContact}
        busy={!!busy}
        renderTable={(rows, direction, onSort, shift) => (
          <SignupsTable
            signups={rows}
            showComments={!!project.enable_volunteer_comments}
            showWaiver={!!project.waiver_required}
            statusSort={direction}
            onToggleStatusSort={onSort}
            processing={busy && rejecting ? { [busy]: true } : {}}
            unrejecting={busy && !rejecting ? { [busy]: true } : {}}
            waiverDownloads={waiverDownloads}
            disabled={disabled}
            onReject={(signupId) => setRejecting({ signupId, shift })}
            onUnreject={handleUnreject}
            onViewResponses={(row) => setResponseId(row.id)}
            onViewWaiver={handleOpenWaiverPreview}
            onDownloadWaiver={handleDownloadWaiverForSignup}
          />
        )}
      />
    </div>
  );
}
