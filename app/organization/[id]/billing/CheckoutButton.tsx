"use client";

import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";

export function CheckoutButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? "Opening Stripe…" : "Open Stripe test checkout"}
    </Button>
  );
}
