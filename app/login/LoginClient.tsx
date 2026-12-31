"use client";
import { safeConsole } from "@/lib/safe-console";

import { passwordRecoveryPath } from "@/app/reset-password/continuation";

import Link from "next/link";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

import { applyPostLoginAffiliations, signInWithGoogle } from "./actions";
import { SecureCheckPanel } from "@/components/auth/SecureCheckPanel";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { TurnstileComponent, TurnstileRef } from "@/components/ui/turnstile";
import { useHydrated } from "@/hooks/useHydrated";
import { useSecureCheck } from "@/hooks/useSecureCheck";
import { resolvePostAuthRedirectPath } from "@/lib/auth/mfa";
import { isSecureCheckBlockingSubmit } from "@/lib/auth/secure-check";
import { buildStaffInviteRedirectPath } from "@/lib/organization/staff-invite-outcome";
import {
  getAccountAccessErrorCode,
  isAccountBlockedStatus,
  readAccountAccessFromMetadata,
} from "@/lib/auth/account-access";
import { createClient } from "@/lib/supabase/client";
import { authCopy } from "@/lib/i18n/auth";
import { authErrorMessage } from "@/lib/i18n/auth-errors";
import { localizedHref, type Locale } from "@/lib/i18n/locale";
import { toast } from "sonner";

const loginSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(1, "Password is required"),
  turnstileToken: z.string().optional(),
});

type LoginValues = z.infer<typeof loginSchema>;

interface LoginClientProps {
  locale?: Locale;
  redirectPath?: string;
  staffToken?: string;
  orgUsername?: string;
  prefilledEmail?: string;
  localFixtureMode?: boolean;
}

export default function LoginClient({
  locale = "en",
  redirectPath,
  staffToken,
  orgUsername,
  prefilledEmail,
  localFixtureMode = false,
}: LoginClientProps) {
  const copy = authCopy[locale];
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const isHydrated = useHydrated();
  const [_turnstileVerified, setTurnstileVerified] = useState(false);
  const turnstileRef = useRef<TurnstileRef>(null);
  const normalizedPrefilledEmail = prefilledEmail?.trim() ?? "";

  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: normalizedPrefilledEmail,
      password: "",
      turnstileToken: "",
    },
  });

  const secureCheck = useSecureCheck({
    onRetry: () => {
      setTurnstileVerified(false);
      form.setValue("turnstileToken", "");
    },
  });

  const searchParams = useSearchParams();
  const isVerified = searchParams.get("verified") === "true";
  const authError = searchParams.get("error");
  const authReason = searchParams.get("reason");

  const navigateAfterAuth = (path: string) => {
    // Use hard navigation to ensure the next request includes the freshest auth cookies.
    // This avoids SSR redirects caused by stale prefetched payloads right after sign-in.
    window.location.assign(path);
  };

  useEffect(() => {
    if (authError === "network-timeout") {
      toast.error(copy.connectionIssue);
      return;
    }

    if (authError === "auth-flow-expired") {
      toast.error(copy.expiredLink, {
        description: copy.restartLogin,
      });
      return;
    }

    if (authError === "account-banned") {
      toast.error(copy.banned, {
        description: authReason || copy.bannedHelp,
      });
      return;
    }

    if (authError === "account-restricted") {
      toast.error(copy.restricted, {
        description: authReason || copy.restrictedHelp,
      });
    }
  }, [authError, authReason, copy]);

  async function onSubmit(data: LoginValues) {
    const turnstileToken = turnstileRef.current?.getResponse();

    if (isSecureCheckBlockingSubmit(secureCheck.phase, turnstileToken)) {
      toast.error(
        secureCheck.phase === "unavailable"
          ? copy.retryLoginCheck
          : copy.completeLoginCheck,
      );
      return;
    }

    setIsLoading(true);

    try {
      const supabase = createClient();

      const isBypassToken = turnstileToken === "turnstile-bypass";
      const { data: authData, error } = await supabase.auth.signInWithPassword({
        email: data.email,
        password: data.password,
        options:
          turnstileToken && !isBypassToken
            ? { captchaToken: turnstileToken }
            : undefined,
      });

      if (error) {
        if (error.message.includes("captcha verification process failed")) {
          toast.error(copy.captchaFailed);
          turnstileRef.current?.reset();
          setTurnstileVerified(false);
        } else if (error.message.includes("provider")) {
          toast.error(copy.useProvider);
        } else if (error.message.includes("Invalid login credentials")) {
          toast.error(copy.invalidCredentials);
        } else {
          toast.error(
            authErrorMessage(locale, error.message) || copy.loginFailed,
          );
        }

        setIsLoading(false);
        turnstileRef.current?.reset();
        setTurnstileVerified(false);
        return;
      }

      const accessState = readAccountAccessFromMetadata(
        authData.user?.app_metadata ?? null,
      );

      if (isAccountBlockedStatus(accessState.status)) {
        await supabase.auth.signOut();

        const errorCode = getAccountAccessErrorCode(accessState.status);
        if (errorCode === "account-banned") {
          toast.error(copy.banned, {
            description: accessState.reason || copy.bannedHelp,
          });
        } else {
          toast.error(copy.restricted, {
            description: accessState.reason || copy.restrictedHelp,
          });
        }

        turnstileRef.current?.reset();
        setTurnstileVerified(false);
        setIsLoading(false);
        return;
      }

      const defaultRedirectUrl =
        isVerified && !redirectPath
          ? "/home?confirmed=true"
          : resolvePostAuthRedirectPath(redirectPath);

      let finalRedirectUrl = defaultRedirectUrl;

      const affiliationResult = await applyPostLoginAffiliations(
        staffToken,
        orgUsername,
      );

      // An explicit join link takes precedence over an older saved staff link.
      if (
        affiliationResult.inviteOutcome &&
        !/^\/organization\/join(?:\/invite)?\?/.test(defaultRedirectUrl)
      ) {
        finalRedirectUrl = buildStaffInviteRedirectPath(
          affiliationResult.inviteOutcome,
          {
            fallbackPath: defaultRedirectUrl,
          },
        );
      }

      navigateAfterAuth(finalRedirectUrl);
      return;
    } catch (error) {
      safeConsole.error("[LoginClient] Login error:", error);

      if (
        error instanceof TypeError &&
        error.message.includes("Failed to fetch")
      ) {
        toast.error(copy.unreachable, {
          description: copy.unreachableHelp,
        });
      } else {
        toast.error(copy.retry);
      }

      setIsLoading(false);
      turnstileRef.current?.reset();
      setTurnstileVerified(false);
    }
  }

  const handleGoogleSignIn = async () => {
    try {
      setIsGoogleLoading(true);

      const inviteContext =
        staffToken || orgUsername ? { staffToken, orgUsername } : null;

      const result = await signInWithGoogle(
        redirectPath ? resolvePostAuthRedirectPath(redirectPath) : null,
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
    <section className="relative isolate flex min-h-[calc(100svh-4.5rem)] items-center justify-center overflow-hidden bg-background px-4 py-14 sm:px-6 lg:px-8">
      <Card className="relative mx-auto w-full max-w-[410px] gap-0 overflow-hidden rounded-2xl py-0">
        <CardHeader className="space-y-2 px-6 pt-7 pb-0 sm:px-7">
          {/* CardTitle renders a plain div, so the page had no h1 at all. */}
          <CardTitle>
            <h1 className="text-2xl font-semibold tracking-tight">
              {copy.login}
            </h1>
          </CardTitle>
          <CardDescription className="text-sm leading-5">
            {redirectPath?.startsWith("/organization/join/invite?")
              ? copy.loginInvite
              : redirectPath?.startsWith("/organization/join?")
                ? copy.loginJoin
                : redirectPath
                  ? copy.loginContinue
                  : copy.loginIntro}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5 p-6 sm:p-7">
          <form
            method="post"
            // The schema owns validation and its messages. Without this,
            // type="email" would let the browser block submit first.
            noValidate
            onSubmit={form.handleSubmit(onSubmit)}
            className="space-y-5"
            data-hydrated={isHydrated ? "true" : "false"}
          >
            {localFixtureMode ? (
              <div className="rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm">
                <p className="font-semibold">{copy.fixtureAccount}</p>
                <p className="mt-1 text-muted-foreground">
                  {copy.fixtureUse}
                  <span className="font-medium text-foreground">
                    csf.officer@local.test
                  </span>
                  {copy.fixturePassword}
                  <span className="font-medium text-foreground">
                    bun run dev
                  </span>
                  {copy.fixtureEnd}
                </p>
              </div>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-10 h-auto w-full whitespace-normal rounded-full font-semibold"
                  onClick={handleGoogleSignIn}
                  disabled={isGoogleLoading || !isHydrated}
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
                      {copy.googleLogin}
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
              </>
            )}

            <div className="grid gap-4">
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
                      className="h-11 rounded-xl px-4"
                    />
                    <FieldError id={`${field.name}-error`}>
                      {authErrorMessage(locale, fieldState.error?.message)}
                    </FieldError>
                  </Field>
                )}
              />

              <Controller
                control={form.control}
                name="password"
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <FieldLabel
                        htmlFor={field.name}
                        className="text-[13px] font-semibold"
                      >
                        {copy.password}
                      </FieldLabel>
                      <Link
                        href={passwordRecoveryPath(
                          "/reset-password",
                          redirectPath,
                        )}
                        className="text-xs font-semibold text-muted-foreground transition-colors hover:text-primary"
                      >
                        {copy.forgotPassword}
                      </Link>
                    </div>
                    <Input
                      id={field.name}
                      type="password"
                      autoComplete="current-password"
                      {...field}
                      aria-invalid={fieldState.invalid}
                      aria-describedby={
                        fieldState.invalid ? `${field.name}-error` : undefined
                      }
                      className="h-11 rounded-xl px-4"
                    />
                    <FieldError id={`${field.name}-error`}>
                      {authErrorMessage(locale, fieldState.error?.message)}
                    </FieldError>
                  </Field>
                )}
              />

              <SecureCheckPanel
                locale={locale}
                phase={secureCheck.phase}
                onRetry={secureCheck.retry}
                className="h-auto min-h-16.25 min-w-0 max-w-none rounded-xl"
                fallbackClassName="rounded-xl"
              >
                {/* Keep the provider's 300px frame intact; a narrow card can scroll instead of clipping it. */}
                <div className="w-full min-w-0 overflow-x-auto">
                  <div className="mx-auto w-max px-2 py-1">
                    <TurnstileComponent
                      locale={locale}
                      key={secureCheck.widgetKey}
                      ref={turnstileRef}
                      onLoad={secureCheck.handleLoad}
                      onVerify={(token: string) => {
                        setTurnstileVerified(true);
                        form.setValue("turnstileToken", token);
                      }}
                      onError={() => {
                        const wasReady = secureCheck.isReady;
                        secureCheck.handleError();
                        setTurnstileVerified(false);

                        if (wasReady) {
                          toast.error(copy.checkFailed);
                        }
                      }}
                      onExpire={() => {
                        setTurnstileVerified(false);
                        form.setValue("turnstileToken", "");
                      }}
                    />
                  </div>
                </div>
              </SecureCheckPanel>

              <Button
                type="submit"
                className="min-h-10 h-auto w-full whitespace-normal rounded-full font-semibold"
                disabled={isLoading || !isHydrated}
              >
                {isLoading ? copy.loggingIn : copy.login}
              </Button>
            </div>

            <div className="pt-1 text-center text-sm text-muted-foreground">
              {copy.noAccount}{" "}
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
                    query ? `/signup?${query}` : "/signup",
                    locale,
                  );
                })()}
                className="font-semibold text-primary underline underline-offset-2 hover:text-primary/80"
              >
                {copy.signup}
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}
