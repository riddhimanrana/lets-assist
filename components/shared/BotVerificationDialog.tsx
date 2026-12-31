"use client";

import React from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { TurnstileComponent } from "@/components/ui/turnstile";
import { SecureCheckPanel } from "@/components/auth/SecureCheckPanel";
import { useBotVerification } from "@/hooks/useBotVerification";
import { authCheckCopy } from "@/lib/i18n/auth-check";
import type { Locale } from "@/lib/i18n/locale";

interface BotVerificationDialogProps {
  locale?: Locale;
  isOpen: boolean;
  onClose: () => void;
  onVerified: (token: string) => void;
  title?: string;
  description?: string;
  submitLabel?: string;
  isLoading?: boolean;
  isSingleStep?: boolean; // If true, auto-verifies and closes on success
}

export function BotVerificationDialog({
  locale,
  isOpen,
  onClose,
  onVerified,
  title,
  description,
  submitLabel,
  isLoading = false,
  isSingleStep = false,
}: BotVerificationDialogProps) {
  const copy = authCheckCopy[locale ?? "en"];
  const submit = submitLabel ?? copy.verify;
  const verification = useBotVerification({
    onSuccess: (token) => {
      if (isSingleStep) {
        // Auto-close and verify if single step
        onVerified(token);
        onClose();
      }
    },
  });

  const handleSubmit = () => {
    if (verification.isVerified()) {
      const token = verification.token;
      if (token) {
        onVerified(token);
        // Only close if not auto-closing (non-single-step)
        if (!isSingleStep) {
          onClose();
        }
      }
    }
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      onClose();
      verification.reset();
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-sm" closeLabel={copy.close}>
        <DialogHeader>
          <DialogTitle className="pr-8">
            {title ?? copy.dialogTitle}
          </DialogTitle>
          <DialogDescription>
            {description ?? copy.dialogDescription}
          </DialogDescription>
        </DialogHeader>

        <div className="flex justify-center">
          <SecureCheckPanel
            locale={locale}
            phase={verification.phase}
            onRetry={verification.retry}
            className="w-75"
            fallbackClassName="w-75"
          >
            <TurnstileComponent
              locale={locale}
              key={verification.widgetKey}
              ref={verification.ref}
              onVerify={verification.onVerify}
              onError={verification.onError}
              onLoad={verification.onLoad}
              theme="auto"
            />
          </SecureCheckPanel>
        </div>

        {verification.error && (
          <p role="alert" className="text-destructive text-sm">
            {copy.failed}
          </p>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={isLoading}
          >
            {copy.cancel}
          </Button>
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={!verification.isVerified() || isLoading}
          >
            {isLoading ? (
              <>
                <Loader2
                  data-icon="inline-start"
                  aria-hidden="true"
                  className="animate-spin"
                />
                {submit}...
              </>
            ) : (
              submit
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
