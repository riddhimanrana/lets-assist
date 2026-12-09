"use client";

import { Button } from "@/components/ui/button";

export default function BillingError({ retry }: { retry: () => void }) {
  return (
    <div
      className="mx-auto grid w-full max-w-3xl justify-items-start gap-4 px-4 py-8"
      role="alert"
    >
      <h1 className="text-xl font-semibold">
        Billing is temporarily unavailable
      </h1>
      <p>
        We couldn’t load the current estimate. Try again to view your
        organization’s billing details.
      </p>
      <Button onClick={retry} variant="outline">
        Try again
      </Button>
    </div>
  );
}
