"use client";

import { useId, useState } from "react";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { BillingEstimate } from "@/lib/payments/organization/store";

import { amount } from "./format";

type Quote = BillingEstimate["quote"];
/** Only membership varies. The quote already accounts for plugin sponsorship. */
export function projectMonthlyBudget(quote: Quote, input: string) {
  const digits = input.trim();
  const members = Number(digits);
  // Keep the planner bounded while always allowing the actual roster size.
  const maximum = Math.max(1_000_000, quote.activeMembers);
  if (!/^\d+$/u.test(digits) || members > maximum) {
    return {
      error: `Enter a whole number from 0 to ${maximum.toLocaleString("en-US")}.`,
    };
  }
  const additional = Math.max(0, members - quote.includedMembers);
  const subtotalCents = additional * quote.unitCents + quote.pluginCents;
  if (!Number.isSafeInteger(subtotalCents))
    return { error: "This estimate is too large. Try a smaller member count." };
  const change = subtotalCents - quote.subtotalCents;
  return {
    additional,
    subtotalCents,
    comparison:
      change === 0
        ? "Same as the current estimate"
        : `${amount(Math.abs(change))} ${change > 0 ? "more" : "less"} than the current estimate`,
  };
}

export function BudgetPlanner({ quote }: { quote: Quote }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const current = String(quote.activeMembers);
  const value = draft ?? current;
  const result = projectMonthlyBudget(quote, value);
  return (
    <SettingsSection
      title="Membership budget planner"
      description="Try a different headcount. Your roster, enabled plugins and checkout stay unchanged."
      contentClassName="sm:grid-cols-2 sm:gap-6"
    >
      <div className="grid min-w-0 content-start gap-2">
        <Label htmlFor={id}>Expected active members</Label>
        <div className="flex items-center gap-2">
          <Input
            id={id}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={value}
            onChange={(event) => setDraft(event.target.value)}
            aria-invalid={Boolean(result.error)}
            aria-describedby={`${id}-rate${result.error ? ` ${id}-error` : ""}`}
          />
          <Button
            type="button"
            variant="outline"
            disabled={value === current}
            onClick={() => setDraft(null)}
          >
            Reset
          </Button>
        </div>
        <p id={`${id}-rate`} className="text-muted-foreground text-sm">
          {quote.includedMembers.toLocaleString("en-US")} included ·{" "}
          {amount(quote.unitCents)} per additional member each month
        </p>
        {result.error && (
          <p
            id={`${id}-error`}
            role="alert"
            className="text-destructive text-sm"
          >
            {result.error}
          </p>
        )}
      </div>
      <div className="grid min-w-0 content-start gap-1 text-sm">
        <div role="status" aria-atomic="true" className="grid gap-1">
          {result.subtotalCents !== undefined && (
            <>
              <span className="font-medium">
                {quote.customRequired
                  ? "Partial monthly estimate"
                  : "Monthly estimate"}
              </span>
              <span className="text-xl font-semibold tabular-nums">
                {amount(result.subtotalCents)}
              </span>
              <span>{result.comparison}</span>
              <span className="text-muted-foreground">
                {result.additional.toLocaleString("en-US")} additional{" "}
                {result.additional === 1 ? "member" : "members"} ·{" "}
                {amount(quote.pluginCents)} in priced plugins
              </span>
            </>
          )}
        </div>
        {quote.customRequired && (
          <p className="text-muted-foreground">
            Both estimates exclude enabled plugins that need a custom quote.
          </p>
        )}
      </div>
    </SettingsSection>
  );
}
