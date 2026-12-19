"use client";
import { safeConsole } from "@/lib/safe-console";
import { useCreationSession } from "./use-creation-session";
import { useState, useEffect, useMemo, useCallback } from "react";
import { useEventForm } from "@/hooks/use-event-form";
import type { EventFormState } from "@/hooks/use-event-form";
import AIAssistant, { AIParseResult } from "./AIAssistant";
import { toast } from "sonner";
import {
  createProject,
  publishWaiverStagedProject,
  uploadWaiverPdf,
  finalizeProject,
  checkProfanity,
} from "./actions";
import { saveWaiverDefinition } from "../[id]/actions";
import {
  clearStagedWaiverAttempt,
  createStagedWaiverAttempt,
  readStagedWaiverAttempt,
  writeStagedWaiverAttempt,
  type StagedWaiverAttempt,
} from "@/lib/projects/staged-waiver-attempt";
import type { RecentDrafts } from "../drafts/library";
import { applyAIProjectData } from "./apply-ai-data";
import { getWaiverStepError } from "./create-blockers";
import { publishedProjectHref } from "@/lib/projects/outreach";
import { CreateActionBar } from "./CreateActionBar";
import { canApplyProjectTemplate } from "@/lib/projects/project-templates";
import { ProjectTemplates } from "./ProjectTemplates";
import { CreateHeader } from "./CreateHeader";
import {
  CreateStepContent,
  type CreateOrgOption,
  type CreatePluginStep,
} from "./CreateStepContent";
import { CreateStepper } from "./CreateStepper";
import { fileToBase64 } from "./file-base64";
import { useDraftAutosave } from "./use-draft-autosave";
import { useWaiverReuploadNotice } from "./use-draft-restore";
import { useOrganizationSteps } from "./use-organization-steps";
import { useProjectFileUploads } from "./use-project-file-uploads";
import { useStepValidation } from "./use-step-validation";

interface ProjectCreatorProps {
  creationSessionId: string;
  initialOrgId?: string;
  initialOrgOptions?: CreateOrgOption[];
  canUsePublicVisibility?: boolean;
  drafts?: RecentDrafts;
  initialDraftData?: Partial<EventFormState>;
  initialDraftId?: string | null;
  initialDraftVersion?: string;
  pluginSteps?: CreatePluginStep[];
}

export default function ProjectCreator({
  creationSessionId,
  initialOrgId,
  initialOrgOptions,
  canUsePublicVisibility = true,
  drafts = { items: [], total: 0 },
  initialDraftData,
  initialDraftId,
  initialDraftVersion,
  pluginSteps = [],
}: ProjectCreatorProps) {
  const form = useEventForm({
    draft: initialDraftData,
    organizationId: initialOrgId,
  });
  const {
    state,
    nextStep,
    prevStep,
    setEventType,
    updateBasicInfo,
    addMultiDaySlot,
    addMultiDayEvent,
    addRole,
    updateOneTimeSchedule,
    updateMultiDaySchedule,
    updateMultiRoleSchedule,
    updateVerificationMethod,
    updateRequireLogin,
    updateVisibility,
    removeDay,
    removeRole,
    updateRecurrence,
  } = form;

  const { draftSession, updateDraftUrl, attemptStorage } = useCreationSession(
    creationSessionId,
    initialDraftId,
    initialDraftVersion,
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState<string>();
  const [publishedId, setPublishedId] = useState<string>();
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const outreachOrganization = initialOrgOptions?.find(
    (org) => org.id === state.basicInfo.organizationId && org.role === "admin",
  );

  const uploads = useProjectFileUploads();
  const { uploadProjectFiles } = uploads;

  const [hasProfanity, setHasProfanity] = useState<boolean>(false);

  const [showAIAssistant, setShowAIAssistant] = useState(false);
  const [showLocationPointer, setShowLocationPointer] = useState(false);

  const showWaiverReuploadNotice = useWaiverReuploadNotice(
    initialDraftData,
    state,
  );
  // What still stops this project from being created because of its waiver.
  // The final step disables Create and says why.
  const waiverBlockedReason = getWaiverStepError(state);
  const totalSteps = 5 + pluginSteps.length;
  const finalStep = totalSteps;
  const stepLabels = useMemo(
    () => [
      "Basic info",
      "Event type",
      "Schedule",
      "Settings",
      ...pluginSteps.map((step) => step.title),
      "Finalize",
    ],
    [pluginSteps],
  );

  const validation = useStepValidation({
    state,
    finalStep,
    updateBasicInfo,
    updateOneTimeSchedule,
    updateMultiDaySchedule,
    updateMultiRoleSchedule,
  });
  const {
    setValidationAttempted,
    handleBasicInfoUpdate,
    handleOneTimeScheduleUpdate,
    handleMultiDayScheduleUpdate,
    handleMultiRoleScheduleUpdate,
    validateCurrentStep,
    validateAllSteps,
  } = validation;

  const stateSnapshot = useMemo(() => JSON.stringify(state), [state]);

  const getDraftSafeState = useCallback(
    (): Partial<EventFormState> => ({
      ...state,
      // Waiver configuration is persisted; uploaded PDF-specific data is intentionally not persisted in drafts.
      waiverPdfFile: null,
      waiverPdfUrl: null,
      waiverPdfValidation: null,
    }),
    [state],
  );

  // Keep UI state aligned with trust policy: non-trusted users cannot keep
  // public visibility selected in the editor.
  useEffect(() => {
    if (!canUsePublicVisibility && state.visibility === "public") {
      updateVisibility("unlisted");
    }
  }, [canUsePublicVisibility, state.visibility, updateVisibility]);

  const {
    autosaveDraftId,
    setAutosaveDraftId,
    autosaveStatus,
    setAutosaveStatus,
    autosaveTimerRef,
  } = useDraftAutosave({
    draftSession,
    updateDraftUrl,
    state,
    stateSnapshot,
    initialDraftId,
    isSubmitting,
    isSavingDraft,
    getDraftSafeState,
  });

  useOrganizationSteps({
    organizationId: state.basicInfo.organizationId || null,
    resolvedOrganizationId: initialOrgId || null,
    creationSessionId,
    draftSession,
    getDraftSafeState,
  });

  const handleApplyAIData = (data: AIParseResult) => {
    applyAIProjectData(data, {
      state,
      setEventType,
      addMultiDaySlot,
      addMultiDayEvent,
      addRole,
      removeDay,
      removeRole,
      updateVerificationMethod,
      updateRequireLogin,
      updateRecurrence,
      handleBasicInfoUpdate,
      handleOneTimeScheduleUpdate,
      handleMultiDayScheduleUpdate,
      handleMultiRoleScheduleUpdate,
    });

    setShowAIAssistant(false);

    setShowLocationPointer(true);
  };

  const handleNextStep = () => {
    const isValid = validateCurrentStep();

    if (isValid || state.step === 5 + pluginSteps.length) {
      nextStep();
      // Reset validation attempted since we're moving to a new step
      setValidationAttempted(false);
    }
  };

  const persistAttempt = (attempt: StagedWaiverAttempt) => {
    writeStagedWaiverAttempt(attemptStorage(), attempt);
    return attempt;
  };

  // An attached PDF survives a retry. Revalidate placements every time.
  const completeWaiverPublication = async (
    projectId: string,
    attempt: StagedWaiverAttempt,
  ): Promise<string | null> => {
    try {
      if (state.waiverPdfFile && !attempt.waiverAttached) {
        const waiverBase64 = await fileToBase64(state.waiverPdfFile);
        const waiverResult = await uploadWaiverPdf(
          projectId,
          waiverBase64,
          state.waiverPdfFile.name,
        );

        if (waiverResult.error) {
          return waiverResult.error;
        }

        persistAttempt({ ...attempt, waiverAttached: true });
        attempt.waiverAttached = true;
      }

      if (state.waiverDefinition) {
        const defResult = await saveWaiverDefinition(
          projectId,
          state.waiverDefinition,
        );

        if (defResult.error) {
          return defResult.error;
        }
      }

      const publishResult = await publishWaiverStagedProject(projectId);
      return publishResult.error ?? null;
    } catch (error) {
      safeConsole.error("Error completing waiver publication:", error);
      return "The waiver could not be attached. Please try again.";
    }
  };

  const handleSubmit = async () => {
    if (draftSession.publishing || isSubmitting) return;
    setSubmissionError(undefined);
    if (state.step !== finalStep) {
      handleNextStep();
      return;
    }

    if (!validateAllSteps()) {
      setSubmissionError(
        "Go back and check your project details, schedule, and settings.",
      );
      return;
    }

    try {
      if (waiverBlockedReason) {
        toast.error(waiverBlockedReason);
        return;
      }

      setIsSubmitting(true);
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      await draftSession.beginPublication();

      const profanityToast = toast.loading(
        "Checking content for inappropriate language...",
      );
      const profanityCheck = await checkProfanity({
        title: state.basicInfo.title || "",
        location: state.basicInfo.location || "",
        description: state.basicInfo.description || "",
      });
      toast.dismiss(profanityToast);

      if (!profanityCheck.success || profanityCheck.hasProfanity) {
        setHasProfanity(profanityCheck.hasProfanity);
        setSubmissionError(
          profanityCheck.error ||
            "Please fix the flagged content before creating your project",
        );
        setIsSubmitting(false);
        return;
      }

      setHasProfanity(false);

      const loadingToast = toast.loading("Creating your project...");
      const formData = new FormData();
      formData.append("projectData", JSON.stringify(state));

      const storage = attemptStorage();
      const stored = readStagedWaiverAttempt(storage);
      const attempt = persistAttempt(
        stored &&
          (!draftSession.id || draftSession.id === stored.idempotencyKey)
          ? stored
          : createStagedWaiverAttempt(draftSession.id ?? creationSessionId),
      );
      draftSession.addSourceTo(formData);
      formData.append("creationIdempotencyKey", attempt.idempotencyKey);
      const result = await createProject(formData);

      if ("error" in result) {
        toast.dismiss(loadingToast);
        setSubmissionError(result.error);
        setIsSubmitting(false);
        return;
      }

      const projectId = result.id ?? null;
      const stagedForWaiver =
        "requiresWaiverPublication" in result &&
        Boolean(result.requiresWaiverPublication);

      if (!projectId) {
        toast.dismiss(loadingToast);
        setSubmissionError("Failed to create project.");
        setIsSubmitting(false);
        return;
      }

      if ("alreadyPublished" in result && result.alreadyPublished) {
        toast.dismiss(loadingToast);
        setPublishedId(projectId);
        setIsSubmitting(false);
        return;
      }

      persistAttempt({ ...attempt, projectId });
      attempt.projectId = projectId;

      let hasErrors = false;

      // Step 2: Upload files directly to storage and link metadata to the
      // project. Skipped on a retry that already uploaded them, so a second
      // press does not duplicate the cover image and documents.
      if (!attempt.uploadedFiles) {
        const fileUploadResult = await uploadProjectFiles(projectId);
        hasErrors = hasErrors || fileUploadResult.hasErrors;

        if (!fileUploadResult.hasErrors) {
          persistAttempt({ ...attempt, uploadedFiles: true });
          attempt.uploadedFiles = true;
        }
      }

      // Step 3: Attach the real waiver PDF and its configuration, then ask the
      // database to publish the staged row. Until that succeeds the project
      // stays unpublished: not publicly readable and not signable.
      if (stagedForWaiver) {
        const publicationError = await completeWaiverPublication(
          projectId,
          attempt,
        );

        if (publicationError) {
          toast.dismiss(loadingToast);
          toast.error(publicationError, {
            description:
              "The project was saved but is not published yet. Fix the waiver and press Create again.",
            duration: 8000,
          });
          setIsSubmitting(false);
          return;
        }
      }

      clearStagedWaiverAttempt(storage);

      finalizeProject(projectId).catch((error) => {
        safeConsole.error("Error finalizing project:", error);
      });

      const deleteResult = await draftSession.consume();
      setAutosaveDraftId(draftSession.id);
      setAutosaveStatus("idle");
      if (deleteResult.error)
        toast.warning("Project created. Its draft could not be removed.");

      toast.dismiss(loadingToast);
      const message = hasErrors
        ? "Project created but some files couldn't be uploaded"
        : "Project Created Successfully!";

      if (hasErrors) {
        toast.warning(message);
      } else {
        toast.success(message);
      }

      setIsSubmitting(false);
      window.location.href = publishedProjectHref(
        projectId,
        outreachOrganization?.id,
        state.outreachAudiences,
      );
    } catch (error) {
      safeConsole.error("Error submitting project:", error);
      toast.dismiss();
      setSubmissionError("We couldn’t confirm publication. Please try again.");
      setIsSubmitting(false);
    } finally {
      draftSession.endPublication();
    }
  };

  const handleSaveDraft = async () => {
    if (!state.basicInfo.title || state.basicInfo.title.trim() === "") {
      toast.error("Please enter a title to save as draft");
      return;
    }

    if (state.waiverRequired) {
      toast.error("Projects that require waivers can't be saved as drafts.");
      return;
    }

    try {
      setIsSavingDraft(true);
      const loadingToast = toast.loading("Saving new draft...");

      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      const result = await draftSession.copy(getDraftSafeState());

      if ("error" in result) {
        toast.dismiss(loadingToast);
        toast.error(result.error);
        setIsSavingDraft(false);
        return;
      }

      toast.dismiss(loadingToast);
      setAutosaveDraftId(draftSession.id);
      setAutosaveStatus("idle");
      setPublishedId(undefined);
      setSubmissionError(undefined);
      toast.success("New draft saved. Further edits will update this draft.");
      updateDraftUrl(draftSession.id);

      setIsSavingDraft(false);
    } catch (error) {
      safeConsole.error("Error saving draft:", error);
      toast.dismiss();
      toast.error("Failed to save draft. Please try again.");
      setIsSavingDraft(false);
    }
  };

  const saveDraftBlockedReason = state.waiverRequired
    ? "Projects that require waivers can't be saved as drafts."
    : !state.basicInfo.title?.trim()
      ? "Please enter a title to save as draft"
      : undefined;

  return (
    <div className="grid gap-6 [&_button]:scroll-my-28 [&_input]:scroll-my-28 [&_textarea]:scroll-my-28 [&_[contenteditable=true]]:scroll-my-28">
      <CreateHeader
        drafts={drafts}
        templates={
          state.step === 1 && (
            <ProjectTemplates
              canApply={
                !initialDraftData &&
                !autosaveDraftId &&
                !showAIAssistant &&
                canApplyProjectTemplate(state)
              }
              onApply={(template) => {
                form.applyTemplate(template);
                setValidationAttempted(false);
              }}
            />
          )
        }
        showAIButton={state.step === 1}
        isAIAssistantOpen={showAIAssistant}
        onToggleAIAssistant={() => setShowAIAssistant(!showAIAssistant)}
        onSaveDraft={handleSaveDraft}
        isSavingDraft={isSavingDraft}
        saveDraftDisabled={
          isSubmitting ||
          isSavingDraft ||
          !state.basicInfo.title?.trim() ||
          state.waiverRequired
        }
        saveDraftBlockedReason={saveDraftBlockedReason}
      />

      <CreateStepper steps={stepLabels} current={state.step} />

      {/* AI Assistant Component */}
      {state.step === 1 && (
        <AIAssistant
          isOpen={showAIAssistant}
          onClose={() => setShowAIAssistant(false)}
          onApplyData={handleApplyAIData}
          projectTimezone={state.basicInfo.projectTimezone}
        />
      )}

      <CreateStepContent
        form={form}
        validation={validation}
        uploads={uploads}
        pluginSteps={pluginSteps}
        finalStep={finalStep}
        initialOrgOptions={initialOrgOptions}
        canPrepareOutreach={Boolean(outreachOrganization)}
        outreachDisabled={isSubmitting || isSavingDraft}
        canUsePublicVisibility={canUsePublicVisibility}
        showLocationPointer={showLocationPointer}
        onLocationPointerDismiss={() => setShowLocationPointer(false)}
        showWaiverReuploadNotice={showWaiverReuploadNotice}
        hasProfanity={hasProfanity}
      />

      <CreateActionBar
        isFinalStep={state.step === finalStep}
        publishedId={publishedId}
        isSubmitting={isSubmitting}
        backDisabled={state.step === 1 || isSubmitting || isSavingDraft}
        primaryDisabled={
          isSubmitting ||
          isSavingDraft ||
          (state.step === finalStep && Boolean(publishedId)) ||
          (state.step === finalStep && Boolean(waiverBlockedReason))
        }
        blockedReason={
          state.step === finalStep
            ? (waiverBlockedReason ?? submissionError)
            : undefined
        }
        autosaveStatus={
          autosaveDraftId || autosaveStatus !== "idle" ? autosaveStatus : null
        }
        onBack={() => {
          setSubmissionError(undefined);
          prevStep();
        }}
        onPrimary={handleSubmit}
      />
    </div>
  );
}
