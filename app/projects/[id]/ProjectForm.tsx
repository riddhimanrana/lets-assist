import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState, useCallback, useRef } from "react";
import { ArrowLeft } from "lucide-react";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { DialogFooter } from "@/components/ui/dialog";
import { TurnstileComponent, TurnstileRef } from "@/components/ui/turnstile";
import { SecureCheckPanel } from "@/components/auth/SecureCheckPanel";
import { useSecureCheck } from "@/hooks/useSecureCheck";
import { shouldRenderTurnstileWidget } from "@/lib/anonymous-signup-security";
import type {
  AnonymousSignupData,
  WaiverSignatureInput,
  WaiverDefinitionFull,
} from "@/types";
import { WaiverSigningDialog } from "@/components/waiver/WaiverSigningDialog";
import { ModernFormRenderer } from "@/components/forms/ModernFormRenderer";
import type { FormSchema } from "@/lib/forms/engine";
import {
  ProjectFormSavedInfo,
  ProjectFormWaiverField,
} from "./ProjectFormSavedInfo";
import {
  ANON_PROFILE_AUTO_APPLY_KEY,
  clearSavedAnonymousProfile,
  clearLegacySignupData,
  saveAnonymousProfile,
  PHONE_LENGTH,
  formSchema,
  formatPhoneNumber,
  formatRelativeTime,
  loadSavedAnonymousProfile,
  type FormValues,
  type SavedAnonymousProfile,
} from "./signup-form-profile";

interface ProjectFormProps {
  onSubmit: (
    data: AnonymousSignupData,
    waiverSignature?: WaiverSignatureInput | null,
    formData?: Record<string, unknown>,
  ) => Promise<string | undefined>;
  onCancel: () => void;
  isSubmitting?: boolean;
  showCommentField?: boolean;
  enableSavedInfoReuse?: boolean;
  demoMode?: boolean;
  waiverRequired?: boolean;
  waiverAllowUpload?: boolean;
  waiverDisableEsignature?: boolean;
  waiverPdfUrl?: string | null;
  waiverDefinition?: WaiverDefinitionFull | null;
  signupFormSchema?: FormSchema | null;
}

export function ProjectSignupForm({
  onSubmit,
  onCancel,
  isSubmitting,
  showCommentField = false,
  enableSavedInfoReuse = false,
  demoMode = false,
  waiverRequired = false,
  waiverAllowUpload = true,
  waiverDisableEsignature = false,
  waiverPdfUrl = null,
  waiverDefinition = null,
  signupFormSchema = null,
}: ProjectFormProps) {
  const [step, setStep] = useState<"anonymous-info" | "custom-form">(
    "anonymous-info",
  );
  const [pendingAnonData, setPendingAnonData] =
    useState<AnonymousSignupData | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [phoneNumberLength, setPhoneNumberLength] = useState(0);
  const [waiverSignature, setWaiverSignature] =
    useState<WaiverSignatureInput | null>(null);
  const [isWaiverDialogOpen, setIsWaiverDialogOpen] = useState(false);
  const turnstileRef = useRef<TurnstileRef>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const secureCheck = useSecureCheck({
    onRetry: () => {
      setTurnstileToken(null);
      setTurnstileError(null);
    },
  });

  const showTurnstileWidget = shouldRenderTurnstileWidget({
    siteKey: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
    bypass: process.env.NEXT_PUBLIC_TURNSTILE_BYPASS,
  });

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: "",
      email: "",
      phone: "", // Initialize as empty string for the input field
      comment: "",
    },
  });

  const [savedProfile, setSavedProfile] =
    useState<SavedAnonymousProfile | null>(null);
  const [usedSavedProfile, setUsedSavedProfile] = useState(false);
  const [autoApplyEnabled, setAutoApplyEnabled] = useState(false);
  const [lastUpdatedDisplay, setLastUpdatedDisplay] = useState<string>("");
  const [remember, setRemember] = useState(false);
  const [storageError, setStorageError] = useState("");
  const submitting = useRef(false);
  const rememberConsent = useRef(false);

  useEffect(() => {
    if (!demoMode) clearLegacySignupData();
  }, [demoMode]);

  const applySavedProfile = useCallback(
    (profile: SavedAnonymousProfile) => {
      form.setValue("name", profile.name, {
        shouldValidate: true,
        shouldDirty: true,
      });
      form.setValue("email", profile.email, {
        shouldValidate: true,
        shouldDirty: true,
      });
      setUsedSavedProfile(true);
    },
    [form],
  );

  useEffect(() => {
    if (!enableSavedInfoReuse || demoMode || typeof window === "undefined")
      return;

    try {
      // Load auto-apply preference
      const autoApplyStr = window.localStorage.getItem(
        ANON_PROFILE_AUTO_APPLY_KEY,
      );
      const isAutoApply = autoApplyStr === "true";
      setAutoApplyEnabled(isAutoApply);

      const parsed = loadSavedAnonymousProfile();
      if (!parsed) return;

      setSavedProfile(parsed);
      setLastUpdatedDisplay(formatRelativeTime(parsed.updatedAt));

      // Auto-apply if preference is enabled
      if (isAutoApply) {
        applySavedProfile(parsed);
      }
    } catch {
      // Ignore parse/storage errors silently.
    }
  }, [enableSavedInfoReuse, demoMode, applySavedProfile]);

  // Update relative time periodically
  useEffect(() => {
    if (!savedProfile) return;

    const interval = setInterval(() => {
      setLastUpdatedDisplay(formatRelativeTime(savedProfile.updatedAt));
    }, 60000); // Update every minute

    return () => clearInterval(interval);
  }, [savedProfile]);

  const handleApplyClick = () => {
    if (savedProfile) {
      applySavedProfile(savedProfile);
    }
  };

  const handleAutoApplyToggle = (enabled: boolean) => {
    try {
      window.localStorage.setItem(ANON_PROFILE_AUTO_APPLY_KEY, String(enabled));
      setAutoApplyEnabled(enabled);
      setStorageError("");
    } catch {
      setStorageError("Your browser couldn't change the auto-apply setting.");
    }
  };

  const forgetSavedProfile = () => {
    rememberConsent.current = false;
    setRemember(false);
    if (!clearSavedAnonymousProfile()) {
      setStorageError(
        "Your browser couldn't remove all saved details. Clear site data in your browser settings.",
      );
      return;
    }
    setSavedProfile(null);
    setUsedSavedProfile(false);
    setAutoApplyEnabled(false);
    setStorageError("");
  };

  const submit = async (
    data: AnonymousSignupData,
    answers?: Record<string, unknown>,
  ) => {
    if (
      submitting.current ||
      isSubmitting ||
      (showTurnstileWidget && !turnstileToken)
    )
      return;
    submitting.current = true;
    setSubmitError(null);
    try {
      const error = await onSubmit(
        { ...data, captchaToken: turnstileToken ?? undefined },
        waiverSignature,
        answers,
      );
      if (error) {
        setSubmitError(error);
        if (showTurnstileWidget) secureCheck.retry();
      } else if (
        rememberConsent.current &&
        remember &&
        enableSavedInfoReuse &&
        !demoMode
      ) {
        saveAnonymousProfile(data);
      }
    } finally {
      submitting.current = false;
    }
  };

  const handleFormSubmit = (data: FormValues) => {
    if (isSubmitting) return;
    if (signupFormSchema) {
      setPendingAnonData(data);
      setStep("custom-form");
      if (showTurnstileWidget) secureCheck.retry();
      return;
    }
    return submit(data);
  };

  const signerName = form.watch("name");
  const signerEmail = form.watch("email");
  const waiverSatisfied = !waiverRequired || !!waiverSignature;

  const handleWaiverComplete = async (input: WaiverSignatureInput) => {
    setWaiverSignature(input);
    setIsWaiverDialogOpen(false);
  };

  const errorNotice = submitError && (
    <p role="alert" className="text-destructive text-sm">
      {submitError}
    </p>
  );
  const verification = showTurnstileWidget && (
    <Field>
      <FieldLabel>Security check</FieldLabel>
      <FieldDescription>
        Complete bot verification before submitting your anonymous signup.
      </FieldDescription>
      <SecureCheckPanel
        phase={secureCheck.phase}
        onRetry={secureCheck.retry}
        className="w-75 rounded-lg"
        fallbackClassName="w-75 rounded-lg"
      >
        <TurnstileComponent
          action="anonymous-signup"
          key={secureCheck.widgetKey}
          ref={turnstileRef}
          onLoad={secureCheck.handleLoad}
          onVerify={(token) => {
            setTurnstileError(null);
            setTurnstileToken(token);
          }}
          onError={() => {
            const wasReady = secureCheck.isReady;
            secureCheck.handleError();
            setTurnstileToken(null);

            if (wasReady) {
              turnstileRef.current?.reset();
              setTurnstileError(
                "Security verification failed. Please try again.",
              );
            }
          }}
          onExpire={() => {
            setTurnstileError(
              "Security verification expired. Please complete it again.",
            );
            setTurnstileToken(null);
          }}
        />
      </SecureCheckPanel>
      {turnstileError && (
        <p className="text-destructive text-sm" role="alert">
          {turnstileError}
        </p>
      )}
    </Field>
  );

  if (step === "custom-form" && signupFormSchema && pendingAnonData) {
    return (
      <div className="grid gap-4">
        <Button
          variant="ghost"
          disabled={isSubmitting}
          onClick={() => {
            setSubmitError(null);
            setStep("anonymous-info");
          }}
          className="-ml-2 justify-self-start"
        >
          <ArrowLeft data-icon="inline-start" aria-hidden="true" />
          Back
        </Button>
        {errorNotice}
        {verification}
        <ModernFormRenderer
          schema={signupFormSchema}
          title="Additional information"
          description="Complete the required questions for this project."
          onSubmit={(answers) => submit(pendingAnonData, answers)}
          isSubmitting={
            isSubmitting || (showTurnstileWidget && !turnstileToken)
          }
          userEmail={pendingAnonData.email}
        />
      </div>
    );
  }

  return (
    <form onSubmit={form.handleSubmit(handleFormSubmit)} className="grid gap-6">
      <FieldGroup>
        {enableSavedInfoReuse && !demoMode && savedProfile && (
          <ProjectFormSavedInfo
            email={savedProfile.email}
            lastUpdatedDisplay={lastUpdatedDisplay}
            autoApplyEnabled={autoApplyEnabled}
            usedSavedProfile={usedSavedProfile}
            waiverRequired={waiverRequired}
            disabled={isSubmitting}
            onApply={handleApplyClick}
            onForget={forgetSavedProfile}
            onAutoApplyChange={handleAutoApplyToggle}
          />
        )}

        {storageError && (
          <p role="alert" className="text-destructive text-sm">
            {storageError}
          </p>
        )}
        <Controller
          control={form.control}
          name="name"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>Full name</FieldLabel>
              <Input
                id={field.name}
                placeholder="Enter your name"
                autoComplete="name"
                {...field}
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />

        <Controller
          control={form.control}
          name="email"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>Email</FieldLabel>
              <Input
                id={field.name}
                placeholder="your@email.com"
                autoComplete="email"
                {...field}
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />

        <Controller
          control={form.control}
          name="phone"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor={field.name}>
                  Phone number (optional)
                </FieldLabel>
                <span
                  className={
                    phoneNumberLength > PHONE_LENGTH
                      ? "text-destructive text-xs font-medium tabular-nums"
                      : "text-muted-foreground text-xs tabular-nums"
                  }
                >
                  {phoneNumberLength}/{PHONE_LENGTH}
                </span>
              </div>
              <Input
                id={field.name}
                type="tel"
                placeholder="555-555-5555"
                autoComplete="tel-national"
                {...field}
                value={field.value || ""}
                onChange={(e) => {
                  const formatted = formatPhoneNumber(e.target.value);
                  field.onChange(formatted);
                  // Count digits only, not the separators.
                  setPhoneNumberLength(formatted.replace(/-/g, "").length);
                }}
                maxLength={12}
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />

        {showCommentField && (
          <Controller
            control={form.control}
            name="comment"
            render={({ field, fieldState }) => {
              const commentLength = ((field.value as string) || "").length;
              return (
                <Field data-invalid={fieldState.invalid}>
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel htmlFor={field.name}>
                      Comment (optional)
                    </FieldLabel>
                    <span
                      className={
                        commentLength > 100
                          ? "text-destructive text-xs tabular-nums"
                          : "text-muted-foreground text-xs tabular-nums"
                      }
                    >
                      {commentLength}/100
                    </span>
                  </div>
                  <Textarea
                    id={field.name}
                    placeholder="Add a note for the organizer..."
                    {...field}
                    value={(field.value as string) || ""}
                    rows={2}
                    maxLength={100}
                    className="resize-none"
                    aria-invalid={fieldState.invalid}
                  />
                  <FieldDescription>
                    Brief note visible to the organizer.
                  </FieldDescription>
                  {fieldState.invalid && (
                    <FieldError errors={[fieldState.error]} />
                  )}
                </Field>
              );
            }}
          />
        )}

        {waiverRequired && (
          <ProjectFormWaiverField
            hasSignature={Boolean(waiverSignature)}
            onOpen={() => setIsWaiverDialogOpen(true)}
          >
            <WaiverSigningDialog
              isOpen={isWaiverDialogOpen}
              onClose={() => setIsWaiverDialogOpen(false)}
              waiverDefinition={waiverDefinition}
              waiverPdfUrl={waiverPdfUrl}
              onComplete={handleWaiverComplete}
              defaultSignerName={signerName}
              defaultSignerEmail={signerEmail}
              allowUpload={waiverAllowUpload}
              disableEsignature={waiverDisableEsignature}
            />
          </ProjectFormWaiverField>
        )}

        {enableSavedInfoReuse && !demoMode && (
          <div className="flex items-start gap-2">
            <Checkbox
              id="remember-guest"
              checked={remember}
              onCheckedChange={(checked) => {
                rememberConsent.current = checked;
                setRemember(checked);
              }}
              disabled={isSubmitting}
            />
            <FieldLabel htmlFor="remember-guest" className="leading-5">
              Save my name and email on this device for future signups
            </FieldLabel>
          </div>
        )}
        {!signupFormSchema && verification}
        {errorNotice}
      </FieldGroup>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={isSubmitting}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={
            isSubmitting ||
            !waiverSatisfied ||
            (!signupFormSchema && showTurnstileWidget && !turnstileToken)
          }
        >
          {isSubmitting && <Spinner data-icon="inline-start" />}
          {signupFormSchema ? "Continue" : "Sign up"}
        </Button>
      </DialogFooter>
    </form>
  );
}
