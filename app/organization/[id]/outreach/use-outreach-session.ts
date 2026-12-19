"use client";

import { useRef, useState } from "react";
import type {
  OutreachDraft,
  OutreachResult,
} from "@/lib/organization/outreach/types";
import type { OutreachScope } from "./outreach-form";

const failures = {
  count: "Could not check this audience. Try again.",
  preview: "Could not prepare the announcement. Try again.",
  confirm:
    "Could not confirm the queue status. Retry this confirmation or check History.",
  stage: "Could not preview this file. Try again.",
  import: "Could not confirm the import. Retry to check its status.",
};

type Operation = keyof typeof failures;
export type OutreachSession = ReturnType<typeof useOutreachSession>;

export function useOutreachSession(scope: OutreachScope) {
  const lock = useRef(false);
  const request = useRef("");
  const [pending, setPending] = useState<Operation | null>(null);
  const [error, setError] = useState("");
  const [estimate, setEstimate] = useState<number | null>(null);
  const [draft, setDraft] = useState<OutreachDraft | null>(null);

  async function run<T>(
    operation: Operation,
    start: () => Promise<OutreachResult<T>>,
    accept: (data: T) => void,
  ) {
    if (lock.current) return;
    lock.current = true;
    setPending(operation);
    setError("");
    try {
      const result = await start();
      if (result.ok) accept(result.data);
      else setError(result.error);
    } catch {
      setError(failures[operation]);
    } finally {
      lock.current = false;
      setPending(null);
    }
  }

  function invalidate(resetAudience = true) {
    request.current = "";
    setDraft(null);
    if (resetAudience) setEstimate(null);
    setError("");
  }

  return {
    scope,
    pending,
    run,
    error,
    clearError: () => setError(""),
    draft,
    setDraft,
    estimate,
    setEstimate,
    invalidate,
    draftKey: () => (request.current ||= crypto.randomUUID()),
  };
}
