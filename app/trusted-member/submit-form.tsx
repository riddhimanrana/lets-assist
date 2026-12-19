"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Clock } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldError,
} from "@/components/ui/field";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { TEXT_LINK_CLASS } from "@/lib/text-link";
import {
  applicationSchema,
  applicationLimits,
  type TrustedApplication,
} from "./application";
import { submitTrustedMember } from "./actions";

export function SubmitTrustedMemberForm({
  applicantId,
  defaultName,
  defaultEmail,
}: {
  applicantId: string;
  defaultName: string;
  defaultEmail: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const saving = useRef(false);
  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<TrustedApplication>({
    resolver: zodResolver(applicationSchema),
    defaultValues: { name: defaultName, email: defaultEmail, reason: "" },
    mode: "onBlur",
  });
  const reason = useWatch({ control, name: "reason" });
  async function submit(values: TrustedApplication) {
    if (saving.current) return;
    saving.current = true;
    setError(null);
    try {
      const result = await submitTrustedMember({ ...values, applicantId });
      if (result.error) setError(result.error);
      else
        setReceipt(
          result.state === "approved"
            ? "Your access is approved."
            : result.existing
              ? "Your earlier application is already under review. Your original answers are unchanged."
              : "Your application is under review.",
        );
    } catch {
      setError(
        "We couldn’t confirm your application. Submit again to check its status.",
      );
    } finally {
      saving.current = false;
    }
  }

  if (receipt)
    return (
      <Alert role="status">
        <Clock aria-hidden />
        <AlertTitle>{receipt}</AlertTitle>
        <AlertDescription>
          Check this page for updates.{" "}
          <Link className={TEXT_LINK_CLASS} href="/organization">
            Browse organizations
          </Link>
        </AlertDescription>
      </Alert>
    );

  return (
    <form noValidate onSubmit={handleSubmit(submit)} aria-busy={isSubmitting}>
      <SettingsSection
        title="Tell us about your plans"
        description="Let’s Assist administrators review your application. Include only details you want them to see."
        contentClassName="gap-5"
        footerHint="You can check the status of your application on this page."
        footer={
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting && <Spinner data-icon="inline-start" />}
            {isSubmitting ? "Submitting…" : "Submit application"}
          </Button>
        }
      >
        <fieldset className="grid min-w-0 gap-5" disabled={isSubmitting}>
          <Field data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="applicant-name">Full name</FieldLabel>
            <Input
              {...register("name")}
              id="applicant-name"
              autoComplete="name"
              maxLength={applicationLimits.name}
              required
              aria-invalid={Boolean(errors.name)}
              aria-describedby={
                errors.name ? "applicant-name-error" : undefined
              }
            />
            <FieldError id="applicant-name-error" errors={[errors.name]} />
          </Field>
          <Field data-invalid={Boolean(errors.email)}>
            <FieldLabel htmlFor="applicant-email">Contact email</FieldLabel>
            <Input
              {...register("email")}
              id="applicant-email"
              type="email"
              autoComplete="email"
              maxLength={applicationLimits.email}
              required
              aria-invalid={Boolean(errors.email)}
              aria-describedby={
                errors.email ? "applicant-email-error" : undefined
              }
            />
            <FieldError id="applicant-email-error" errors={[errors.email]} />
          </Field>
          <Field data-invalid={Boolean(errors.reason)}>
            <FieldLabel htmlFor="applicant-reason">
              What would you like to organize?
            </FieldLabel>
            <FieldDescription id="reason-hint">
              Describe your group, who you’ll help and what volunteers will do.
              Leave out private information about participants.
            </FieldDescription>
            <Textarea
              {...register("reason")}
              id="applicant-reason"
              className="min-h-32"
              placeholder="Our neighborhood food pantry needs a team to sort donations every Saturday."
              required
              aria-invalid={Boolean(errors.reason)}
              aria-describedby={
                "reason-hint reason-count" +
                (errors.reason ? " reason-error" : "")
              }
              maxLength={applicationLimits.reason}
            />
            <div className="flex items-start justify-between gap-3">
              <FieldError id="reason-error" errors={[errors.reason]} />
              <span
                id="reason-count"
                className="text-muted-foreground ml-auto shrink-0 text-xs tabular-nums"
              >
                {reason.length} / {applicationLimits.reason}
              </span>
            </div>
          </Field>
        </fieldset>
        {error && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </SettingsSection>
    </form>
  );
}
