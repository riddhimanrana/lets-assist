"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";

export function SwitchAccountButton({
  returnPath,
  variant = "outline",
}: {
  returnPath: string;
  variant?: "default" | "outline" | "ghost";
}) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function switchAccount() {
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      // A student using a shared computer should stay signed in on other devices.
      const { error } = await createClient().auth.signOut({ scope: "local" });
      if (error) throw error;
      window.location.replace(
        `/login?${new URLSearchParams({ redirect: returnPath })}`,
      );
    } catch {
      setFailed(true);
      setPending(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant={variant}
        onClick={switchAccount}
        disabled={pending}
      >
        {pending ? "Signing out…" : "Switch account"}
      </Button>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          We couldn&apos;t sign you out. Check your connection and try again.
        </p>
      )}
    </>
  );
}
