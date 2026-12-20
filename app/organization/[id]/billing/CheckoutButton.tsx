"use client";

import { useEffect, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

export function CheckoutButton({
  label,
  closing = false,
}: {
  label: string;
  closing?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      variant={closing ? "outline" : "default"}
      disabled={pending}
    >
      {pending ? (closing ? "Closing checkout…" : "Opening Stripe…") : label}
    </Button>
  );
}

export function CheckReceipt({ automatic = false }: { automatic?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  useEffect(() => {
    if (!automatic) return;
    const timers = [2, 6, 14, 30].map((delay) =>
      window.setTimeout(() => {
        if (document.visibilityState === "visible") router.refresh();
      }, delay * 1000),
    );
    return () => timers.forEach(window.clearTimeout);
  }, [automatic, router]);
  return (
    <Button
      type="button"
      variant="outline"
      disabled={pending}
      onClick={() => start(() => router.refresh())}
    >
      {pending ? "Checking…" : "Check receipt"}
    </Button>
  );
}
