"use client";

import { useState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Loader2, Mail } from "lucide-react";
import { resendVerificationEmail } from "../actions";
import { toast } from "sonner";
import { BotVerificationDialog } from "@/components/shared/BotVerificationDialog";
import { authCopy } from "@/lib/i18n/auth";
import { verificationCopy } from "@/lib/i18n/auth-verification";
import type { Locale } from "@/lib/i18n/locale";

interface ResendVerificationButtonProps {
  locale?: Locale;
  email: string;
  redirectPath?: string | null;
}

const RESEND_DELAY_SECONDS = 60;

export function ResendVerificationButton({
  locale = "en",
  email,
  redirectPath,
}: ResendVerificationButtonProps) {
  const copy = verificationCopy[locale];
  const [isLoading, setIsLoading] = useState(false);
  const [countdown, setCountdown] = useState(RESEND_DELAY_SECONDS);
  const [challenge, setChallenge] = useState<symbol | null>(null);
  const activeChallenge = useRef<symbol | null>(null);

  useEffect(() => {
    if (countdown === 0) return;
    const timer = setTimeout(() => setCountdown(countdown - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  // A canceled widget can still call back after the next dialog opens.
  const closeChallenge = () => {
    if (!challenge || activeChallenge.current !== challenge) return false;
    activeChallenge.current = null;
    setChallenge(null);
    return true;
  };

  const handleVerified = async (token: string) => {
    if (isLoading || !closeChallenge()) return;
    setIsLoading(true);

    try {
      const result = await resendVerificationEmail(
        email,
        token,
        redirectPath ?? null,
      );

      if (result.success) {
        toast.success(copy.requested);
        setCountdown(RESEND_DELAY_SECONDS);
      } else {
        toast.error(authCopy[locale].retry);
      }
    } catch {
      toast.error(authCopy[locale].retry);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <>
      <Button
        type="button"
        onClick={() => {
          const attempt = Symbol();
          activeChallenge.current = attempt;
          setChallenge(attempt);
        }}
        disabled={countdown > 0 || isLoading}
        variant="outline"
        className="h-auto min-h-10 w-full whitespace-normal py-2"
      >
        {isLoading ? (
          <>
            <Loader2
              className="size-4 motion-safe:animate-spin"
              aria-hidden="true"
            />
            {copy.sending}
          </>
        ) : (
          <>
            <Mail className="size-4" aria-hidden="true" />
            {countdown > 0 ? copy.countdown(countdown) : copy.resend}
          </>
        )}
      </Button>

      {challenge && (
        <BotVerificationDialog
          locale={locale}
          isOpen
          onClose={closeChallenge}
          onVerified={handleVerified}
          title={copy.verifyTitle}
          description={copy.verifyDescription}
          submitLabel={copy.submit}
          isLoading={isLoading}
          isSingleStep
        />
      )}
    </>
  );
}
