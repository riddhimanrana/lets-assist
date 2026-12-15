"use client";

import React from "react";
import dynamic from "next/dynamic";

import type { useEventForm } from "@/hooks/use-event-form";

import BasicInfo from "./BasicInfo";
import { ProjectEmailAudiences } from "../_components/ProjectEmailAudiences";
import EventTypeStep from "./EventType";
import { FormGroup, StepSection } from "./form-parts";
import type { useProjectFileUploads } from "./use-project-file-uploads";
import type { useStepValidation } from "./use-step-validation";

function StepLoading() {
  return (
    <p role="status" className="py-8 text-sm text-muted-foreground">
      Loading project details…
    </p>
  );
}

const Schedule = dynamic(() => import("./Schedule"), { loading: StepLoading });
const VerificationSettings = dynamic(() => import("./VerificationSettings"), {
  loading: StepLoading,
});
const Finalize = dynamic(() => import("./Finalize"), { loading: StepLoading });

export interface CreatePluginStep {
  id: string;
  title: string;
  description?: string;
  content: React.ReactNode;
}

export interface CreateOrgOption {
  id: string;
  name: string;
  logo_url?: string | null;
  role: string;
  allowed_email_domains?: string[] | null;
}

/** Renders the step the form is on. */
export function CreateStepContent({
  form,
  validation,
  uploads,
  pluginSteps,
  finalStep,
  initialOrgOptions,
  canPrepareOutreach,
  outreachDisabled,
  canUsePublicVisibility,
  showLocationPointer,
  onLocationPointerDismiss,
  showWaiverReuploadNotice,
  hasProfanity,
}: {
  form: ReturnType<typeof useEventForm>;
  validation: ReturnType<typeof useStepValidation>;
  uploads: ReturnType<typeof useProjectFileUploads>;
  pluginSteps: CreatePluginStep[];
  finalStep: number;
  initialOrgOptions?: CreateOrgOption[];
  canPrepareOutreach: boolean;
  outreachDisabled: boolean;
  canUsePublicVisibility: boolean;
  showLocationPointer: boolean;
  onLocationPointerDismiss: () => void;
  showWaiverReuploadNotice: boolean;
  hasProfanity: boolean;
}) {
  const {
    state,
    setEventType,
    addMultiDaySlot,
    addMultiDayEvent,
    addRole,
    updateVerificationMethod,
    updateRequireLogin,
    updateVisibility,
    removeDay,
    removeSlot,
    removeRole,
    updateRestrictToOrgDomains,
    updateSignupFormSchema,
    updateEnableVolunteerComments,
    updateShowAttendeesPublicly,
    updateWaiverRequired,
    updateWaiverAllowUpload,
    updateWaiverDisableEsignature,
    updateWaiverPdfFile,
    updateWaiverPdfValidation,
    updateWaiverDefinition,
    updateDetectedFields,
    clearWaiverPdf,
    updateRecurrence,
    updatePluginData,
  } = form;
  const {
    basicInfoErrors,
    scheduleErrors,
    verificationErrors,
    setVerificationErrors,
    validationAttempted,
    handleBasicInfoUpdate,
    handleOneTimeScheduleUpdate,
    handleMultiDayScheduleUpdate,
    handleMultiRoleScheduleUpdate,
    getFieldError,
    recurrenceErrors,
    waiverError,
  } = validation;
  const {
    setCoverImage,
    setDocuments,
    coverImageUploadState,
    setCoverImageUploadState,
    documentUploadStates,
    setDocumentUploadStates,
    getUploadKey,
  } = uploads;

  // If it's a plugin step
  if (state.step > 4 && state.step <= 4 + pluginSteps.length) {
    const pluginStep = pluginSteps[state.step - 5];
    return (
      <StepSection
        title={pluginStep.title}
        description={pluginStep.description}
      >
        <FormGroup>
          {React.isValidElement(pluginStep.content)
            ? React.cloneElement(
                pluginStep.content as React.ReactElement<
                  Record<string, unknown>
                >,
                {
                  pluginData: state.pluginData,
                  updatePluginData,
                  signupFormSchema: state.signupFormSchema,
                  updateSignupFormSchema,
                },
              )
            : pluginStep.content}
        </FormGroup>
      </StepSection>
    );
  }

  switch (state.step) {
    case 1:
      return (
        <BasicInfo
          state={state}
          updateBasicInfoAction={handleBasicInfoUpdate}
          initialOrganizations={initialOrgOptions}
          showLocationPointer={showLocationPointer}
          onLocationPointerDismiss={onLocationPointerDismiss}
          errors={{
            title: getFieldError("title", basicInfoErrors),
            location: getFieldError("location", basicInfoErrors),
            description: getFieldError("description", basicInfoErrors),
          }}
        />
      );
    case 2:
      return (
        <EventTypeStep
          eventType={state.eventType}
          setEventTypeAction={setEventType}
        />
      );
    case 3:
      return (
        <Schedule
          state={state}
          updateOneTimeScheduleAction={handleOneTimeScheduleUpdate}
          updateMultiDayScheduleAction={handleMultiDayScheduleUpdate}
          updateMultiRoleScheduleAction={handleMultiRoleScheduleUpdate}
          addMultiDaySlotAction={addMultiDaySlot}
          addMultiDayEventAction={addMultiDayEvent}
          addRoleAction={addRole}
          removeDayAction={removeDay}
          removeSlotAction={removeSlot}
          removeRoleAction={removeRole}
          updateRecurrenceAction={updateRecurrence}
          errors={validationAttempted ? scheduleErrors : []}
          projectTimezone={state.basicInfo.projectTimezone}
          recurrenceErrors={recurrenceErrors}
          recurrenceWaiverRequired={state.waiverRequired}
        />
      );
    case 4:
      return (
        <VerificationSettings
          verificationMethod={state.verificationMethod}
          requireLogin={state.requireLogin}
          isOrganization={!!state.basicInfo.organizationId}
          visibility={state.visibility}
          canUsePublicVisibility={canUsePublicVisibility}
          enableVolunteerComments={state.enableVolunteerComments}
          showAttendeesPublicly={state.showAttendeesPublicly}
          waiverRequired={state.waiverRequired}
          waiverAllowUpload={state.waiverAllowUpload}
          waiverDisableEsignature={state.waiverDisableEsignature}
          waiverPdfFile={state.waiverPdfFile}
          waiverPdfUrl={state.waiverPdfUrl}
          waiverPdfValidation={state.waiverPdfValidation}
          waiverDefinition={state.waiverDefinition}
          detectedFields={state.detectedFields}
          showWaiverReuploadNotice={showWaiverReuploadNotice}
          updateWaiverDefinitionAction={updateWaiverDefinition}
          updateDetectedFieldsAction={updateDetectedFields}
          restrictToOrgDomains={state.restrictToOrgDomains}
          allowedEmailDomains={
            state.basicInfo.organizationId
              ? initialOrgOptions?.find(
                  (o) => o.id === state.basicInfo.organizationId,
                )?.allowed_email_domains
              : undefined
          }
          updateVerificationMethodAction={(method) => {
            if (validationAttempted) {
              setVerificationErrors((prev) =>
                prev.filter(
                  (error) => !error.path.includes("verificationMethod"),
                ),
              );
            }
            updateVerificationMethod(method);
          }}
          updateRequireLoginAction={(value) => {
            if (validationAttempted) {
              setVerificationErrors((prev) =>
                prev.filter((error) => !error.path.includes("requireLogin")),
              );
            }
            updateRequireLogin(value);
          }}
          updateVisibilityAction={(value) => {
            if (validationAttempted) {
              setVerificationErrors((prev) =>
                prev.filter((error) => !error.path.includes("visibility")),
              );
            }
            updateVisibility(value);
          }}
          updateEnableVolunteerCommentsAction={updateEnableVolunteerComments}
          updateShowAttendeesPubliclyAction={updateShowAttendeesPublicly}
          updateWaiverRequiredAction={updateWaiverRequired}
          updateWaiverAllowUploadAction={updateWaiverAllowUpload}
          updateWaiverDisableEsignatureAction={updateWaiverDisableEsignature}
          updateWaiverPdfFileAction={updateWaiverPdfFile}
          updateWaiverPdfValidationAction={updateWaiverPdfValidation}
          clearWaiverPdfAction={clearWaiverPdf}
          updateRestrictToOrgDomainsAction={updateRestrictToOrgDomains}
          errors={{
            verificationMethod: getFieldError(
              "verificationMethod",
              verificationErrors,
            ),
            waiver: waiverError,
          }}
        />
      );
    default:
      if (state.step === finalStep) {
        return (
          <Finalize
            state={state}
            setCoverImageAction={(file) => {
              setCoverImage(file);
              setCoverImageUploadState("idle");
            }}
            setDocumentsAction={(nextDocuments) => {
              setDocuments(nextDocuments);
              setDocumentUploadStates((current) => {
                const nextKeys = new Set(nextDocuments.map(getUploadKey));
                return Object.fromEntries(
                  Object.entries(current).filter(([key]) => nextKeys.has(key)),
                );
              });
            }}
            hasProfanity={hasProfanity}
            coverImageUploadState={coverImageUploadState}
            documentUploadStates={documentUploadStates}
            getUploadKey={getUploadKey}
          >
            {canPrepareOutreach && (
              <FormGroup>
                <ProjectEmailAudiences
                  selected={state.outreachAudiences ?? []}
                  onChange={form.updateOutreachAudiences}
                  disabled={outreachDisabled}
                  description="Choose who to invite. After publishing, you can review the recipients and email before sending."
                />
              </FormGroup>
            )}
          </Finalize>
        );
      }
      return null;
  }
}
