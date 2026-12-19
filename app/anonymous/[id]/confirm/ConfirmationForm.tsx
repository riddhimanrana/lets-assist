"use client";

import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { CalendarCheck2 } from "lucide-react";
import { NoticePage } from "@/components/projects/NoticePage";
import { Button } from "@/components/ui/button";
import type { ConfirmationResult } from "./review";

export function ConfirmationForm({
  title,
  shifts,
  action,
  children,
}: {
  title: string;
  shifts: string[];
  action: () => Promise<ConfirmationResult>;
  children: ReactNode;
}) {
  const [result, submit, pending] = useActionState<ConfirmationResult | null>(
    action,
    null,
  );
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (result?.state === "confirmed") status.current?.focus();
  }, [result]);
  if (result?.state === "confirmed")
    return (
      <div ref={status} tabIndex={-1}>
        {children}
      </div>
    );
  return (
    <NoticePage
      icon={<CalendarCheck2 aria-hidden="true" className="text-primary" />}
      title="Review your signup"
      description="Confirm your email and the shifts below. If you didn’t request this signup, you can close this page."
      actions={
        <form action={submit} className="grid w-full gap-3">
          {result?.state === "error" && (
            <p className="text-destructive text-sm" role="alert">
              {result.message}
            </p>
          )}
          <Button
            type="submit"
            disabled={pending}
            aria-busy={pending}
            className="min-h-11"
          >
            {pending ? "Confirming…" : "Confirm signup"}
          </Button>
        </form>
      }
    >
      <section className="grid gap-2 wrap-anywhere">
        <h2 className="font-semibold">{title}</h2>
        <ul className="divide-y border-y text-sm">
          {shifts.map((label, index) => (
            <li key={index} className="py-3">
              {label}
            </li>
          ))}
        </ul>
      </section>
    </NoticePage>
  );
}
