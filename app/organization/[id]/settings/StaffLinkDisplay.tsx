"use client";
import { staffInvitationPath } from "@/lib/auth/account-entry";

import { useState, useEffect, useRef } from "react";
import { Check, Copy, Link as LinkIcon, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { SettingsSection } from "@/components/layout/SettingsSection";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { copyToClipboard } from "@/lib/utils";

import {
  generateStaffLink,
  revokeStaffLink,
  getStaffLinkDetails,
} from "./actions";

interface StaffLinkDisplayProps {
  organizationId: string;
  organizationUsername: string;
}

const expirationOptions = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
] as const;

const getExpirationLabel = (value: string | null | undefined) => {
  const normalized = value ?? "";
  return (
    expirationOptions.find((option) => option.value === normalized)?.label ||
    normalized
  );
};

type LinkDetails = Extract<
  Awaited<ReturnType<typeof getStaffLinkDetails>>,
  { success: true }
>;
type Operation = "generate" | "replace" | "revoke";
const title = "Staff invite link";
const description =
  "Anyone with the link can sign in and accept staff access. Share it privately with people you trust.";
const states = {
  active: "Active",
  expired: "Expired",
  inactive: "Unavailable",
  none: "No link",
};

export default function StaffLinkDisplay(props: StaffLinkDisplayProps) {
  return <StaffLinkPanel key={props.organizationId} {...props} />;
}

function StaffLinkPanel({
  organizationId,
  organizationUsername,
}: StaffLinkDisplayProps) {
  const [details, setDetails] = useState<LinkDetails | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<"replace" | "revoke" | null>(null);
  const [days, setDays] = useState("30");
  const [reload, setReload] = useState(0);
  const [copied, setCopied] = useState(false);
  const writing = useRef(false);

  const retry = () => {
    setDetails(null);
    setProblem("");
    setReview(null);
    setCopied(false);
    setReload((n) => n + 1);
  };

  useEffect(() => {
    let current = true;
    async function load() {
      try {
        const result = await getStaffLinkDetails(organizationId);
        if (!current) return;
        if (result.success) setDetails(result);
        else setProblem(result.error);
      } catch {
        if (current)
          setProblem(
            "We couldn't load the staff link. Check your connection and try again.",
          );
      }
    }
    void load();
    return () => {
      current = false;
    };
  }, [organizationId, reload]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  // Avoid offering a link to copy after it expires in an open tab.
  useEffect(() => {
    if (details?.state !== "active" || !details.expiresAt) return;
    const expires = new Date(details.expiresAt).getTime();
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const delay = expires - Date.now();
      if (delay > 0) {
        timer = setTimeout(check, Math.min(delay, 86_400_000));
        return;
      }
      setReview(null);
      setDetails(null);
      setProblem(
        "This staff link has expired. Check its status to issue a new one.",
      );
    };
    timer = setTimeout(
      check,
      Math.max(0, Math.min(expires - Date.now(), 86_400_000)),
    );
    return () => clearTimeout(timer);
  }, [details]);

  const apply = async (operation: Operation) => {
    if (!details || writing.current) return;
    writing.current = true;
    setBusy(true);
    setCopied(false);
    try {
      const result =
        operation === "revoke"
          ? await revokeStaffLink(organizationId, details.version)
          : await generateStaffLink(
              organizationId,
              Number(days),
              details.version,
              operation === "replace",
            );
      if (!result.success) {
        setProblem(result.error);
        setDetails(null);
        return;
      }
      setProblem("");
      setDetails(result);
      toast.success(
        operation === "revoke"
          ? "Staff link revoked"
          : operation === "replace"
            ? "Staff link replaced"
            : "Staff link generated",
      );
    } catch {
      setDetails(null);
      setProblem(
        "We couldn't confirm the change. Check the current link before trying again.",
      );
    } finally {
      writing.current = false;
      setBusy(false);
      setReview(null);
    }
  };

  if (problem)
    return (
      <SettingsSection
        title={title}
        description={description}
        footer={
          <Button variant="outline" disabled={busy} onClick={retry}>
            <RefreshCw aria-hidden="true" />
            Check link status
          </Button>
        }
      >
        <p role="alert" className="text-destructive text-sm">
          {problem}
        </p>
      </SettingsSection>
    );
  if (!details)
    return (
      <SettingsSection title={title} description={description}>
        <div role="status">
          <span className="sr-only">Checking staff link</span>
          <Skeleton className="h-9 w-full" />
        </div>
      </SettingsSection>
    );

  const active = details.state === "active";
  const link =
    active && details.token
      ? window.location.origin +
        staffInvitationPath(details.token, organizationUsername)
      : "";
  const expires = details.expiresAt
    ? new Date(details.expiresAt).toLocaleString("en-US", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : null;
  const copy = async () => {
    if (
      !link ||
      busy ||
      (details.expiresAt && Date.parse(details.expiresAt) <= Date.now())
    )
      return;
    if (await copyToClipboard(link)) {
      setCopied(true);
      toast.success("Staff link copied");
    } else toast.error("Select the link and copy it manually.");
  };
  const replace = review === "replace";
  return (
    <SettingsSection
      title={title}
      description={description}
      status={
        <Badge
          variant={
            active
              ? "success"
              : details.state === "none"
                ? "neutral"
                : "warning"
          }
        >
          {states[details.state]}
        </Badge>
      }
      footerHint={
        active
          ? "Replacing or revoking the link keeps current staff members in place."
          : "The link stops working after the expiration you choose."
      }
      footer={
        <>
          {details.state !== "none" ? (
            <Button
              variant="destructive-ghost"
              disabled={busy}
              onClick={() => setReview("revoke")}
            >
              <Trash2 aria-hidden="true" />
              Revoke
            </Button>
          ) : null}
          <Button
            variant="outline"
            onClick={() =>
              active ? setReview("replace") : void apply("generate")
            }
            disabled={busy}
          >
            {active ? (
              <RefreshCw aria-hidden="true" />
            ) : (
              <LinkIcon aria-hidden="true" />
            )}
            {busy ? "Saving…" : active ? "Replace link" : "Generate link"}
          </Button>
        </>
      }
    >
      {active ? (
        <Field>
          <FieldLabel htmlFor="staff-invite-link">Link</FieldLabel>
          <div className="flex min-w-0 items-center gap-2">
            <Input
              id="staff-invite-link"
              readOnly
              value={link}
              className="min-w-0 font-mono"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button
              variant="outline"
              size="icon"
              aria-label="Copy staff invite link"
              onClick={copy}
              disabled={busy}
            >
              {copied ? (
                <Check className="text-success" aria-hidden="true" />
              ) : (
                <Copy aria-hidden="true" />
              )}
            </Button>
          </div>
          <FieldDescription>
            Expires {expires}. Recipients review the organization and confirm
            before joining.
          </FieldDescription>
        </Field>
      ) : null}
      {details.state === "expired" ? (
        <p className="text-muted-foreground text-sm">
          The previous link expired{expires ? ` on ${expires}` : ""}. Generate a
          new link to invite staff.
        </p>
      ) : null}
      {details.state === "inactive" ? (
        <p className="text-muted-foreground text-sm">
          The previous link can no longer be used. Generate one from an active
          administrator account.
        </p>
      ) : null}
      <Field>
        <FieldLabel htmlFor="staff-link-duration">
          {active ? "Replacement link expiration" : "Link expiration"}
        </FieldLabel>
        <Select
          value={days}
          disabled={busy}
          onValueChange={(val) => val && setDays(val)}
        >
          <SelectTrigger id="staff-link-duration" className="w-full sm:w-48">
            <SelectValue>{getExpirationLabel(days)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {expirationOptions.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <AlertDialog
        open={review !== null}
        onOpenChange={(open) => {
          if (!open && !writing.current) setReview(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {replace ? "Replace the staff link?" : "Revoke the staff link?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {replace
                ? `The current link will stop working immediately. Share the new link with anyone who still needs access. It will expire in ${getExpirationLabel(days)}.`
                : "Anyone still holding this link will lose the ability to join as staff. Existing staff will keep their roles."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              variant={replace ? "default" : "destructive"}
              onClick={() => {
                if (review) void apply(review);
              }}
            >
              {busy ? "Saving…" : replace ? "Replace link" : "Revoke link"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
}
