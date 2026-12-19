"use client";

import { useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { Button, buttonVariants } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";

const FeedbackDialog = dynamic(
  () =>
    import("@/components/feedback/FeedbackDialog").then(
      ({ FeedbackDialog }) => FeedbackDialog,
    ),
  {
    loading: () => (
      <span role="status" className="text-sm">
        Opening feedback…
      </span>
    ),
  },
);

export function SupportActions() {
  const { user } = useAuth();
  const [form, setForm] = useState<{
    actor: string;
    type: "issue" | "idea";
  } | null>(null);
  if (!user)
    return (
      <Link
        href="/login?redirect=%2Fcontact%23support"
        className={buttonVariants({ variant: "outline", className: "w-fit" })}
      >
        Sign in to send feedback
      </Link>
    );
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        onClick={() => setForm({ actor: user.id, type: "issue" })}
      >
        Report a bug
      </Button>
      <Button
        variant="outline"
        onClick={() => setForm({ actor: user.id, type: "idea" })}
      >
        Suggest a feature
      </Button>
      {form?.actor === user.id && (
        <FeedbackDialog
          initialType={form.type}
          onOpenChangeAction={(open) => {
            if (!open) setForm(null);
          }}
        />
      )}
    </div>
  );
}
