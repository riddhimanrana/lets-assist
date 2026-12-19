"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { requestPasswordReset } from "./actions";
import { normalizeRedirectPath } from "@/app/signup/redirect-utils";
import { passwordRecoveryPath } from "./continuation";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel, FieldError } from "@/components/ui/field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { TurnstileComponent } from "@/components/ui/turnstile";
import { SecureCheckPanel } from "@/components/auth/SecureCheckPanel";
import { isSecureCheckBlockingSubmit } from "@/lib/auth/secure-check";
import { useBotVerification } from "@/hooks/useBotVerification";
import { useHydrated } from "@/hooks/useHydrated";
import { RecoveryCard } from "./RecoveryCard";

const buttonClass = "h-10 w-full rounded-full font-semibold";
const resetPasswordSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address"),
});
type ResetPasswordValues = z.infer<typeof resetPasswordSchema>;

export default function ResetPasswordClient({
  error,
  redirectPath,
}: {
  error?: string;
  redirectPath?: string | null;
}) {
  const continuation = normalizeRedirectPath(redirectPath);
  const loginPath = passwordRecoveryPath("/login", continuation);
  const hydrated = useHydrated();
  const busy = useRef(false);
  const [loading, setLoading] = useState(false);
  const [requested, setRequested] = useState(false);
  const [problem, setProblem] = useState(error);
  const verification = useBotVerification();
  const form = useForm<ResetPasswordValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { email: "" },
  });

  async function onSubmit(data: ResetPasswordValues) {
    if (busy.current) return;
    const token = verification.token;
    if (!token || isSecureCheckBlockingSubmit(verification.phase, token)) {
      setProblem(
        verification.phase === "unavailable"
          ? "Retry the security check before requesting a link."
          : "Complete the security check, then try again.",
      );
      return;
    }
    busy.current = true;
    setLoading(true);
    setProblem(undefined);
    try {
      const formData = new FormData();
      formData.set("email", data.email);
      formData.set("turnstileToken", token);
      if (continuation) formData.set("redirect", continuation);
      const result = await requestPasswordReset(formData);
      if (result.error) {
        if (result.error.email)
          form.setError("email", {
            type: "server",
            message: result.error.email[0],
          });
        if (result.error.server) setProblem(result.error.server[0]);
        return;
      }
      form.reset();
      setRequested(true);
    } catch (cause) {
      unstable_rethrow(cause);
      setProblem(
        "We couldn’t confirm your request. Check your inbox before trying again.",
      );
    } finally {
      busy.current = false;
      setLoading(false);
      verification.reset();
    }
  }

  if (requested)
    return (
      <RecoveryCard
        title="Check your email"
        description="If the address belongs to an account, look for a password reset link from Let’s Assist."
      >
        <p role="status" className="text-sm leading-6">
          Open the newest link in this browser. If you don’t see it after a few
          minutes, check your spam folder or try another address.
        </p>
        <div className="grid gap-2">
          <Link
            href={loginPath}
            className={buttonVariants({ className: buttonClass })}
          >
            Back to login
          </Link>
          <Button
            variant="outline"
            className={buttonClass}
            onClick={() => {
              verification.retry();
              setRequested(false);
            }}
          >
            Try another email
          </Button>
          <Link
            href="/contact#support"
            className={buttonVariants({ variant: "link" })}
          >
            Get help signing in
          </Link>
        </div>
      </RecoveryCard>
    );

  return (
    <RecoveryCard
      title="Reset password"
      description="Enter the email on your account. Open the reset link in this same browser."
    >
      {problem && (
        <Alert variant="destructive">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}
      <form
        method="post"
        noValidate
        data-hydrated={hydrated}
        aria-busy={loading}
        onSubmit={form.handleSubmit(onSubmit)}
        className="grid min-w-0 grid-cols-1 gap-5"
      >
        <Controller
          control={form.control}
          name="email"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>Email</FieldLabel>
              <Input
                id={field.name}
                type="email"
                autoComplete="email"
                enterKeyHint="send"
                placeholder="name@example.com"
                required
                {...field}
                disabled={!hydrated}
                readOnly={loading}
                aria-invalid={fieldState.invalid}
                aria-describedby={
                  fieldState.invalid ? "reset-email-error" : undefined
                }
                className="h-11 rounded-xl px-4"
              />
              {fieldState.invalid && (
                <FieldError
                  id="reset-email-error"
                  errors={[fieldState.error]}
                />
              )}
            </Field>
          )}
        />
        <div className="flex min-w-0 justify-center">
          <SecureCheckPanel
            phase={verification.phase}
            onRetry={verification.retry}
            fallbackClassName="max-w-75"
          >
            <TurnstileComponent
              key={verification.widgetKey}
              ref={verification.ref}
              onLoad={verification.onLoad}
              onVerify={verification.onVerify}
              onError={verification.onError}
              onExpire={verification.reset}
            />
          </SecureCheckPanel>
        </div>
        <Button
          type="submit"
          className={buttonClass}
          disabled={!hydrated || loading}
        >
          {loading ? "Requesting link…" : "Send reset link"}
        </Button>
        <div className="text-muted-foreground text-center text-sm">
          Remember your password?{" "}
          <Link
            href={loginPath}
            className="text-primary font-semibold underline-offset-2 hover:underline"
          >
            Login
          </Link>
        </div>
      </form>
    </RecoveryCard>
  );
}
