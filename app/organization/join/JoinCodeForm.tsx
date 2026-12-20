"use client";

import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import {
  organizationJoinPath,
  readJoinInput,
} from "@/lib/organization/join-code";

export function JoinCodeForm({
  organizationId,
  onCancel,
  initialError,
}: {
  organizationId?: string;
  onCancel?: () => void;
  initialError?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [inputError, setInputError] = useState<string>();
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();
  // Query-only navigation can preserve this form. Use the latest server
  // feedback after submission, even when the same code is entered twice.
  const error = inputError ?? (editing || pending ? undefined : initialError);
  const router = useRouter();
  return (
    <form
      className="grid min-w-0 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!input.current || pending) return;
        const parsed = readJoinInput(
          input.current.value,
          window.location.origin,
          organizationId,
        );
        if ("error" in parsed) {
          setInputError(parsed.error);
          input.current.focus();
          return;
        }
        setInputError(undefined);
        setEditing(false);
        startTransition(() => router.push(organizationJoinPath(parsed.target)));
      }}
    >
      <Field>
        <FieldLabel htmlFor={id}>Join code</FieldLabel>
        <Input
          ref={input}
          id={id}
          disabled={pending}
          inputMode="numeric"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="123 456 or paste a join link"
          aria-invalid={!!error}
          aria-describedby={error ? id + "-error" : undefined}
          onChange={() => {
            setEditing(true);
            setInputError(undefined);
          }}
        />
        {error && (
          <p
            role="alert"
            id={id + "-error"}
            className="text-destructive text-sm"
          >
            {error}
          </p>
        )}
      </Field>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onCancel && (
          <Button
            variant="outline"
            type="button"
            disabled={pending}
            onClick={onCancel}
          >
            Cancel
          </Button>
        )}
        <Button
          type="submit"
          className={onCancel ? undefined : "w-full"}
          disabled={pending}
        >
          {pending && <Spinner data-icon="inline-start" />}
          {pending ? "Checking code…" : "Review organization"}
        </Button>
      </div>
    </form>
  );
}
