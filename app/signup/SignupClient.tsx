"use client";

import Image from "next/image";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { signup, signInWithGoogle } from "./actions";
import Link from "next/link";
import { signupContinuationDescription } from "./signup-continuation";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Field,
  FieldLabel,
  FieldError as FormMessage,
} from "@/components/ui/field";
import { Controller } from "react-hook-form";
import { authCopy } from "@/lib/i18n/auth";
import { authErrorMessage } from "@/lib/i18n/auth-errors";
import { localizedHref, type Locale } from "@/lib/i18n/locale";
import { toast } from "sonner";
import { TurnstileComponent } from "@/components/ui/turnstile";
import { useBotVerification } from "@/hooks/useBotVerification";
import { useRouter } from "next/navigation";
import { SecureCheckPanel } from "@/components/auth/SecureCheckPanel";
import { isSecureCheckBlockingSubmit } from "@/lib/auth/secure-check";
import { passwordSchema } from "@/lib/auth/password-policy";
import { PasswordRules } from "./PasswordRules";

interface SignupClientProps {
  locale?: Locale;
  redirectPath?: string;
  staffToken?: string;
  orgUsername?: string;
  prefilledEmail?: string;
}

const signupSchema = z.object({
  fullName: z.string().min(3, "Full name must be at least 3 characters"),
  email: z.string().email("Invalid email address"),
  phone: z.string().optional(),
  password: passwordSchema,
});

type SignupValues = z.infer<typeof signupSchema>;

export default function SignupClient({
  locale = "en",
  redirectPath,
  staffToken,
  orgUsername,
  prefilledEmail,
}: SignupClientProps) {
  const copy = authCopy[locale];
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  const verification = useBotVerification({
    onError: () => {
      toast.error(copy.checkFailed);
    },
  });

  const router = useRouter();
  const isStaffInvite = !!(staffToken && orgUsername);
  const normalizedPrefilledEmail = prefilledEmail?.trim() ?? "";

  const form = useForm<SignupValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: {
      fullName: "",
      email: normalizedPrefilledEmail,
      phone: "",
      password: "",
    },
  });

  async function onSubmit(data: SignupValues) {
    const turnstileToken = verification.token;

    if (!turnstileToken?.trim()) {
      toast.error(copy.completeSignupCheck);
      return;
    }

    setIsLoading(true);
    const formData = new FormData();
    Object.entries(data).forEach(([key, value]) => formData.append(key, value));
    if (redirectPath) {
      formData.append("redirectUrl", redirectPath);
    }

    formData.append("turnstileToken", turnstileToken);

    if (staffToken) {
      formData.append("staffToken", staffToken);
    }
    if (orgUsername) {
      formData.append("orgUsername", orgUsername);
    }

    const result = await signup(formData);

    if (result.error) {
      const errors = result.error;

      Object.keys(errors).forEach((key) => {
        if (key in signupSchema.shape) {
          form.setError(key as keyof SignupValues, {
            type: "server",
            message: errors[key as keyof typeof errors]?.[0],
          });
        } else if (key !== "server") {
          toast.error(
            `${copy.error}${authErrorMessage(locale, errors[key as keyof typeof errors]?.[0]) ?? copy.retry}`,
          );
        }
      });

      if ("server" in errors && errors.server) {
        toast.error(authErrorMessage(locale, errors.server[0]) ?? copy.retry);
      }
    } else if (result.success && result.email) {
      const params = new URLSearchParams({ email: result.email });
      if (redirectPath) params.set("redirect", redirectPath);
      router.push(localizedHref(`/signup/success?${params}`, locale));
      return;
    }

    setIsLoading(false);
    verification.reset();
  }

  const handleGoogleSignIn = async () => {
    try {
      setIsGoogleLoading(true);
      const inviteContext =
        staffToken || orgUsername ? { staffToken, orgUsername } : null;

      const result = await signInWithGoogle(
        redirectPath ?? null,
        inviteContext,
      );

      if (result.error) {
        if (result.error.server?.[0]?.includes("email-password")) {
          toast.error(copy.usePassword);
        } else {
          toast.error(copy.googleFailed);
        }
        return;
      }

      if (result.url) {
        window.location.href = result.url;
      }
    } catch {
      toast.error(copy.retry);
    } finally {
      setIsGoogleLoading(false);
    }
  };

  return (
    <section className="relative isolate flex min-h-[calc(100svh-4.5rem)] items-center justify-center overflow-hidden bg-background px-4 py-10 sm:px-6 lg:px-8">
      <Card className="relative mx-auto w-full max-w-[430px] gap-0 overflow-hidden rounded-2xl py-0">
        <CardHeader className="space-y-2 px-6 pt-6 pb-0 sm:px-7">
          <CardTitle className="text-left text-2xl font-semibold tracking-tight">
            <h1>{isStaffInvite ? copy.staffInvite : copy.createTitle}</h1>
          </CardTitle>
          <CardDescription className="text-left text-sm leading-5">
            {isStaffInvite
              ? copy.signupStaff
              : signupContinuationDescription(redirectPath, locale)}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 p-6 sm:p-7 sm:pt-6">
          <form
            method="post"
            noValidate
            onSubmit={form.handleSubmit(onSubmit)}
            aria-busy={isLoading}
            className="space-y-3.5"
          >
            <Button
              type="button"
              variant="outline"
              className="min-h-10 h-auto w-full whitespace-normal rounded-full font-semibold"
              onClick={handleGoogleSignIn}
              disabled={isGoogleLoading}
            >
              {isGoogleLoading ? (
                copy.connecting
              ) : (
                <>
                  <Image
                    src="/resources/google-logo-2026.png"
                    alt=""
                    width={18}
                    height={18}
                    className="mr-2 h-4.5 w-4.5 object-contain"
                  />
                  {copy.googleSignup}
                </>
              )}
            </Button>
            <div className="flex items-center gap-3">
              <span className="bg-border h-px flex-1" aria-hidden="true" />
              <span className="text-muted-foreground text-xs font-medium">
                {copy.alternative}
              </span>
              <span className="bg-border h-px flex-1" aria-hidden="true" />
            </div>
            <Controller
              control={form.control}
              name="fullName"
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel
                    htmlFor={field.name}
                    className="text-[13px] font-semibold"
                  >
                    {copy.fullName}
                  </FieldLabel>
                  <Input
                    id={field.name}
                    autoComplete="name"
                    placeholder={copy.nameExample}
                    {...field}
                    aria-invalid={fieldState.invalid}
                    aria-describedby={
                      fieldState.invalid ? `${field.name}-error` : undefined
                    }
                    className="h-10 rounded-xl px-4"
                  />
                  {fieldState.invalid && (
                    <FormMessage id={`${field.name}-error`}>
                      {authErrorMessage(locale, fieldState.error?.message)}
                    </FormMessage>
                  )}
                </Field>
              )}
            />
            <Controller
              control={form.control}
              name="email"
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel
                    htmlFor={field.name}
                    className="text-[13px] font-semibold"
                  >
                    {copy.email}
                  </FieldLabel>
                  <Input
                    id={field.name}
                    type="email"
                    autoComplete="email"
                    placeholder="m@example.com"
                    {...field}
                    aria-invalid={fieldState.invalid}
                    aria-describedby={
                      fieldState.invalid ? `${field.name}-error` : undefined
                    }
                    className="h-10 rounded-xl px-4"
                  />
                  {fieldState.invalid && (
                    <FormMessage id={`${field.name}-error`}>
                      {authErrorMessage(locale, fieldState.error?.message)}
                    </FormMessage>
                  )}
                </Field>
              )}
            />
            <Controller
              control={form.control}
              name="phone"
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel
                    htmlFor={field.name}
                    className="text-[13px] font-semibold"
                  >
                    {copy.phone}
                  </FieldLabel>
                  <Input
                    id={field.name}
                    type="tel"
                    autoComplete="tel"
                    placeholder="+1 555-1234"
                    {...field}
                    aria-invalid={fieldState.invalid}
                    aria-describedby={
                      fieldState.invalid ? `${field.name}-error` : undefined
                    }
                    className="h-10 rounded-xl px-4"
                  />
                  {fieldState.invalid && (
                    <FormMessage id={`${field.name}-error`}>
                      {authErrorMessage(locale, fieldState.error?.message)}
                    </FormMessage>
                  )}
                </Field>
              )}
            />
            <Controller
              control={form.control}
              name="password"
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel
                    htmlFor={field.name}
                    className="text-[13px] font-semibold"
                  >
                    {copy.password}
                  </FieldLabel>
                  <Input
                    id={field.name}
                    type="password"
                    autoComplete="new-password"
                    {...field}
                    aria-invalid={fieldState.invalid}
                    aria-describedby={
                      fieldState.invalid
                        ? "signup-password-rules password-error"
                        : "signup-password-rules"
                    }
                    className="h-10 rounded-xl px-4"
                  />
                  {fieldState.invalid && (
                    <FormMessage id={`${field.name}-error`}>
                      {authErrorMessage(locale, fieldState.error?.message)}
                    </FormMessage>
                  )}
                  <PasswordRules
                    locale={locale}
                    id="signup-password-rules"
                    value={field.value}
                    showUnmet={fieldState.isTouched || fieldState.invalid}
                  />
                </Field>
              )}
            />
            <div className="flex justify-center">
              <SecureCheckPanel
                locale={locale}
                phase={verification.phase}
                onRetry={verification.retry}
                fallbackClassName="max-w-75"
              >
                <TurnstileComponent
                  locale={locale}
                  key={verification.widgetKey}
                  ref={verification.ref}
                  onLoad={verification.onLoad}
                  onVerify={verification.onVerify}
                  onError={verification.onError}
                  onExpire={() => verification.reset()}
                />
              </SecureCheckPanel>
            </div>
            {/* Keep submission blocked until the widget returns a token. */}
            <p
              className="text-center text-sm text-muted-foreground"
              role="status"
              aria-live="polite"
            >
              {isLoading
                ? copy.creatingStatus
                : verification.phase === "loading"
                  ? copy.checking
                  : verification.phase === "ready" && !verification.token
                    ? copy.checkRequired
                    : ""}
            </p>
            <Button
              type="submit"
              className="min-h-10 h-auto w-full whitespace-normal rounded-full font-semibold"
              disabled={
                isLoading ||
                isSecureCheckBlockingSubmit(
                  verification.phase,
                  verification.token,
                )
              }
            >
              {isLoading ? copy.creating : copy.create}
            </Button>
            <div className="pt-1 text-center text-sm text-muted-foreground">
              {copy.haveAccount}{" "}
              <Link
                href={(() => {
                  const params = new URLSearchParams();
                  if (redirectPath) {
                    params.set("redirect", redirectPath);
                  }
                  if (staffToken) {
                    params.set("staff_token", staffToken);
                  }
                  if (orgUsername) {
                    params.set("org", orgUsername);
                  }
                  if (normalizedPrefilledEmail) {
                    params.set("email", normalizedPrefilledEmail);
                  }
                  const query = params.toString();
                  return localizedHref(
                    query ? `/login?${query}` : "/login",
                    locale,
                  );
                })()}
                className="font-semibold text-primary underline underline-offset-2 hover:text-primary/80"
              >
                {copy.login}
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}
