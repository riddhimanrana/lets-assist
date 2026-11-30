"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { AlertCircle, Mail, RotateCcw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { normalizeRedirectPath } from "@/app/signup/redirect-utils";
import { resendVerificationEmail } from "@/app/signup/actions";
import { toast } from "sonner";
import { BotVerificationDialog } from "@/components/shared/BotVerificationDialog";

interface EmailExpiredClientProps {
  email: string;
  redirectAfterAuth?: string | null;
}

export default function EmailExpiredClient({
  email,
  redirectAfterAuth,
}: EmailExpiredClientProps) {
  const continuation = normalizeRedirectPath(redirectAfterAuth);
  const continuationQuery = continuation
    ? `?redirect=${encodeURIComponent(continuation)}`
    : "";
  type ResendAttempt = { scope: string; status: "pending" | "sent" | "idle" };
  const resendScope = JSON.stringify([email, continuation]);
  const attemptRef = useRef<ResendAttempt | null>(null);
  const [attemptState, setAttemptState] = useState<ResendAttempt | null>(null);
  const isCurrentAttempt = attemptState?.scope === resendScope;
  const isResending = isCurrentAttempt && attemptState?.status === "pending";
  const hasResent = isCurrentAttempt && attemptState?.status === "sent";
  const [isCaptchaOpen, setIsCaptchaOpen] = useState(false);
  const challengeArmed = useRef<string | null>(null);

  const handleVerified = async (token: string) => {
    if (challengeArmed.current !== resendScope) return;
    challengeArmed.current = null;
    if (!email) {
      toast.error("Email address not found. Please sign up again.");
      return;
    }

    // Repeated challenge callbacks must not replace the verifier for the email just sent.
    if (
      attemptRef.current?.scope === resendScope &&
      attemptRef.current.status !== "idle"
    )
      return;

    const attempt: ResendAttempt = { scope: resendScope, status: "pending" };
    attemptRef.current = attempt;
    setAttemptState(attempt);
    const finish = (status: ResendAttempt["status"]) => {
      if (attemptRef.current !== attempt) return false;
      const settled = { ...attempt, status };
      attemptRef.current = settled;
      setAttemptState(settled);
      return true;
    };
    try {
      const result = await resendVerificationEmail(email, token, continuation);

      if (result.success) {
        if (!finish("sent")) return;
        toast.success(result.message || "Verification email resent!");
        setIsCaptchaOpen(false);
      } else {
        if (!finish("idle")) return;
        if ("code" in result) {
          if (result.code === "link_expired") {
            toast.error(
              "The verification link has expired. Please sign up again with this email.",
            );
          } else if (result.code === "captcha_required") {
            toast.error(
              "Too many resend attempts. Please try again later or sign up with a new email.",
            );
          } else {
            toast.error(result.error || "Failed to resend email");
          }
        } else {
          toast.error(result.error || "Failed to resend email");
        }
      }
    } catch {
      if (!finish("idle")) return;
      toast.error("An unexpected error occurred. Please try again.");
    }
  };

  return (
    <div className="flex items-center justify-center min-h-screen p-4">
      <Card className="w-full max-w-md mx-auto">
        <CardHeader className="space-y-4">
          <div className="flex justify-center">
            <AlertCircle className="h-12 w-12 text-amber-600" />
          </div>
          <CardTitle className="text-2xl text-center">
            <h1>
              {email
                ? "Request a new verification link"
                : "Continue to sign in"}
            </h1>
          </CardTitle>
          <CardDescription className="text-center">
            {email
              ? "Request a new verification link to continue."
              : "Your email may already be verified. Try signing in to continue."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <Alert
            className="border"
            style={{
              backgroundColor: "var(--secondary)",
              borderColor: "var(--border)",
              color: "var(--muted-foreground)",
            }}
          >
            <AlertCircle
              className="h-4 w-4"
              style={{ color: "var(--muted-foreground)" }}
            />
            <AlertDescription className="text-foreground/70">
              {email
                ? `We can send a new verification link to ${email}.`
                : "Sign in with the account you used to join."}
            </AlertDescription>
          </Alert>

          {email ? (
            <div className="space-y-3">
              {hasResent ? (
                <div
                  className="flex items-center gap-2 p-3 rounded-md border"
                  style={{
                    backgroundColor: "var(--primary)",
                    borderColor: "var(--border)",
                    color: "var(--primary-foreground)",
                  }}
                >
                  <Mail
                    className="h-5 w-5"
                    style={{ color: "var(--primary-foreground)" }}
                  />
                  <p className="text-sm">
                    Email resent! Check your inbox and junk folder.
                  </p>
                </div>
              ) : null}

              <p className="text-sm text-center text-muted-foreground">
                Complete a quick verification step before we resend another
                link.
              </p>

              <Button
                onClick={() => {
                  challengeArmed.current = resendScope;
                  setIsCaptchaOpen(true);
                }}
                disabled={isResending || hasResent}
                className="w-full"
                size="lg"
              >
                {isResending ? (
                  <>
                    <RotateCcw className="mr-2 h-4 w-4 animate-spin" />
                    Sending...
                  </>
                ) : hasResent ? (
                  <>
                    <Mail className="mr-2 h-4 w-4" />
                    Verification Email Resent
                  </>
                ) : (
                  <>
                    <Mail className="mr-2 h-4 w-4" />
                    Resend Verification Email
                  </>
                )}
              </Button>
            </div>
          ) : null}

          {email ? (
            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-card px-2 text-muted-foreground">
                  Other options
                </span>
              </div>
            </div>
          ) : null}

          <div className="space-y-3">
            <Link href={`/login${continuationQuery}`} className="block">
              <Button variant="outline" className="w-full">
                Go to Login
              </Button>
            </Link>
            <Link href={`/signup${continuationQuery}`} className="block">
              <Button variant="ghost" className="w-full">
                Create New Account
              </Button>
            </Link>
          </div>

          <p className="text-xs text-center text-muted-foreground">
            Having trouble?{" "}
            <Link href="/help" className="text-primary underline">
              Contact Support
            </Link>
          </p>
        </CardContent>
      </Card>

      {email ? (
        <BotVerificationDialog
          isOpen={isCaptchaOpen}
          onClose={() => {
            challengeArmed.current = null;
            setIsCaptchaOpen(false);
          }}
          onVerified={handleVerified}
          title="Verify before resending"
          description="Complete this security challenge to resend your verification email."
          submitLabel="Resend Email"
          isLoading={isResending}
          isSingleStep={true}
        />
      ) : null}
    </div>
  );
}
