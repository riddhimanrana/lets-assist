"use client";

import { useEffect, useId, useState } from "react";
import dynamic from "next/dynamic";
import { Check, Copy, RefreshCw, Share } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { copyToClipboard } from "@/lib/utils";
import {
  normalizeJoinCode,
  organizationJoinPath,
} from "@/lib/organization/join-code";
import { getOrganizationJoinCode, regenerateJoinCode } from "../create/actions";

const JoinQr = dynamic(() => import("./JoinQr"), {
  loading: () => <Skeleton className="mx-auto size-44" />,
});

export function JoinCodePanel({
  organizationId,
  organizationName,
}: {
  organizationId: string;
  organizationName: string;
}) {
  const [code, setCode] = useState<string>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [regenerating, setRegenerating] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [copied, setCopied] = useState<string>();
  const id = useId();

  useEffect(() => {
    let current = true;
    getOrganizationJoinCode(organizationId)
      .then((result) => {
        if (!current) return;
        const value = normalizeJoinCode(result.joinCode);
        if (value) setCode(value);
        else setError(result.error || "No join code is available.");
      })
      .catch(() => {
        if (current) setError("We could not load the join code.");
      });
    return () => {
      current = false;
    };
  }, [organizationId, attempt]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(undefined), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy(value: string, label: string) {
    if (await copyToClipboard(value)) {
      setCopied(label);
      toast.success(`${label} copied`);
    } else
      toast.error(
        "Could not copy. Select the code or link and copy it manually.",
      );
  }

  async function rotate() {
    if (regenerating || !code) return;
    setConfirm(false);
    setRegenerating(true);
    setCopied(undefined);
    try {
      const result = await regenerateJoinCode(organizationId, code);
      if (result.success && result.joinCode) {
        setCode(result.joinCode);
        toast.success(
          "New join code ready. Replace any links or cards you shared.",
        );
      } else {
        setError(result.error || "We could not verify the new code.");
      }
    } catch {
      setError(
        "The connection was interrupted. Check the current code before sharing.",
      );
    } finally {
      setRegenerating(false);
    }
  }

  if (error)
    return (
      <div role="alert" className="grid justify-items-start gap-3">
        <p className="text-sm">{error}</p>
        <Button
          variant="outline"
          type="button"
          onClick={() => {
            setCode(undefined);
            setError(undefined);
            setAttempt((n) => n + 1);
          }}
        >
          Reload join code
        </Button>
      </div>
    );
  if (!code || regenerating)
    return (
      <div role="status" className="grid gap-3 text-muted-foreground text-sm">
        {regenerating ? "Replacing join code…" : "Loading join code…"}
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );

  const url = new URL(
    organizationJoinPath({ code, organizationId }),
    window.location.origin,
  ).href;
  const message = `Join ${organizationName} on Let's Assist. Open the link, sign in and choose "Join organization". You can also enter ${code} under Organizations → Join with code.`;
  async function share() {
    try {
      await navigator.share({
        title: `Join ${organizationName}`,
        text: message,
        url,
      });
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError"))
        toast.error("Could not share. Try copying the invitation instead.");
    }
  }

  return (
    <div className="grid min-w-0 gap-5 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="grid min-w-0 content-start gap-4">
        {[
          { label: "Join code", value: code },
          { label: "Invitation link", value: url },
        ].map(({ label, value }, index) => (
          <Field key={label}>
            <FieldLabel htmlFor={id + index}>{label}</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id={id + index}
                value={value}
                readOnly
                onFocus={(e) => e.target.select()}
                className={
                  index === 0 ? "font-mono text-lg tracking-widest" : undefined
                }
              />
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  type="button"
                  size="icon-sm"
                  aria-label={
                    index === 0 ? "Copy join code" : "Copy invitation link"
                  }
                  onClick={() => copy(value, label)}
                >
                  {copied === label ? (
                    <Check aria-hidden="true" />
                  ) : (
                    <Copy aria-hidden="true" />
                  )}
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          </Field>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => copy(message + "\n" + url, "Invitation message")}
          >
            <Copy data-icon="inline-start" aria-hidden="true" />
            Copy message
          </Button>
          {typeof navigator.share === "function" && (
            <Button type="button" variant="outline" onClick={share}>
              <Share aria-hidden="true" />
              Share
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            onClick={() => setConfirm(true)}
          >
            <RefreshCw aria-hidden="true" />
            Regenerate code
          </Button>
        </div>
      </div>
      <JoinQr key={url} url={url} code={code} name={organizationName} />
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Regenerate join code?</AlertDialogTitle>
            <AlertDialogDescription>
              The old code, join link and QR cards will stop working. Existing
              memberships and individual email invitations stay active.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button type="button" variant="destructive" onClick={rotate}>
              Regenerate code
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
