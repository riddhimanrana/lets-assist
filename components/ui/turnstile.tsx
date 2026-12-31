"use client";
import { authCheckCopy } from "@/lib/i18n/auth-check";
import type { Locale } from "@/lib/i18n/locale";
import { safeConsole } from "@/lib/safe-console";

import {
  DEFAULT_SCRIPT_ID,
  SCRIPT_URL,
  Turnstile,
  TurnstileInstance,
} from "@marsidev/react-turnstile";
import { ShieldCheck } from "lucide-react";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

import {
  isSecureCheckBypassed,
  shouldReinjectTurnstileScript,
} from "@/lib/auth/secure-check";

type WindowWithTurnstile = Window & {
  turnstile?: Window["turnstile"];
};

/**
 * Drop a Turnstile script tag that never initialized so the next mount fetches
 * it again. Without this, a blocked first load leaves a dead tag behind and no
 * amount of remounting would reach Cloudflare.
 */
export function clearStaleTurnstileScript(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }

  const scripts = Array.from(
    document.querySelectorAll<HTMLScriptElement>(
      `script#${DEFAULT_SCRIPT_ID}, script[src^="${SCRIPT_URL}"]`,
    ),
  );

  const shouldReinject = shouldReinjectTurnstileScript({
    hasScriptTag: scripts.length > 0,
    hasTurnstileGlobal: Boolean((window as WindowWithTurnstile).turnstile),
  });

  if (!shouldReinject) {
    return false;
  }

  scripts.forEach((script) => script.remove());
  return true;
}

interface TurnstileComponentProps {
  locale?: Locale;
  onVerify?: (token: string) => void;
  onError?: (errorCode?: string) => void;
  onExpire?: () => void;
  onLoad?: () => void;
  className?: string;
  theme?: "light" | "dark" | "auto";
  action?: string;
}

export interface TurnstileRef {
  reset: () => void;
  getResponse: () => string | undefined;
}

export const TurnstileComponent = forwardRef<
  TurnstileRef,
  TurnstileComponentProps
>(
  (
    {
      locale,
      onVerify,
      onError,
      onExpire,
      onLoad,
      className,
      theme = "auto",
      action,
    },
    ref,
  ) => {
    const copy = authCheckCopy[locale ?? "en"];
    const turnstileRef = useRef<TurnstileInstance>(null);
    const bypassEnabled = isSecureCheckBypassed({
      nodeEnv: process.env.NODE_ENV,
      bypass: process.env.NEXT_PUBLIC_TURNSTILE_BYPASS,
      siteKey: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
      siteUrl: process.env.NEXT_PUBLIC_SITE_URL,
      supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
      remoteSupabaseUrl: process.env.NEXT_PUBLIC_REMOTE_SUPABASE_URL,
    });

    useImperativeHandle(ref, () => ({
      reset: () => {
        if (!bypassEnabled) {
          turnstileRef.current?.reset();
        }
      },
      getResponse: () => {
        if (bypassEnabled) {
          return "turnstile-bypass";
        }
        return turnstileRef.current?.getResponse();
      },
    }));

    useEffect(() => {
      if (bypassEnabled) {
        onLoad?.();
        onVerify?.("turnstile-bypass");
        return;
      }

      if (typeof window === "undefined") {
        return;
      }

      const checkReady = () => {
        if ((window as WindowWithTurnstile).turnstile) {
          onLoad?.();
          return true;
        }
        return false;
      };

      if (checkReady()) {
        return;
      }

      const interval = window.setInterval(() => {
        if (checkReady()) {
          window.clearInterval(interval);
        }
      }, 300);

      return () => window.clearInterval(interval);
    }, [onLoad]);

    if (bypassEnabled) {
      return (
        <div className="flex h-full w-full items-center justify-center gap-3 text-sm text-muted-foreground">
          <span className="flex size-8 items-center justify-center rounded-full border border-primary/20 bg-primary/10 text-primary">
            <ShieldCheck className="size-4" />
          </span>
          <span className="flex flex-col">
            <span className="text-xs font-semibold text-foreground">
              {copy.ready}
            </span>
            <span className="text-[0.7rem]">{copy.local}</span>
          </span>
        </div>
      );
    }

    const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

    if (!siteKey) {
      if (process.env.NODE_ENV !== "production") {
        safeConsole.error(
          "Turnstile site key is not configured (NEXT_PUBLIC_TURNSTILE_SITE_KEY)",
        );
      }
      return (
        <div className="flex h-full w-full items-center justify-center gap-3 text-sm text-muted-foreground">
          <span className="flex size-8 items-center justify-center rounded-full border border-border bg-muted/50">
            <ShieldCheck className="size-4" />
          </span>
          <span className="flex flex-col">
            <span className="text-xs font-semibold text-foreground">
              {copy.unavailable}
            </span>
            <span className="text-[0.7rem]">{copy.unconfigured}</span>
          </span>
        </div>
      );
    }

    const handleError = (errorCode?: string) => {
      if (process.env.NODE_ENV !== "production") {
        safeConsole.warn("[Turnstile] Error", errorCode);
      }
      onError?.(errorCode);
    };

    return (
      <Turnstile
        ref={turnstileRef}
        siteKey={siteKey}
        onSuccess={onVerify}
        onError={handleError}
        onExpire={onExpire}
        options={{
          theme,
          language: locale === "zh" ? "zh-CN" : locale,
          size: "normal",
          execution: "render",
          action,
        }}
        className={className}
      />
    );
  },
);

TurnstileComponent.displayName = "TurnstileComponent";
