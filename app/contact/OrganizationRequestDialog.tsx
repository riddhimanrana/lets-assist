import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createFeedbackWriter } from "@/components/feedback/general-feedback";
import {
  contactAddress,
  prepareRequest,
  volunteerRanges,
} from "./organization-request";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

type Props = {
  userId?: string;
  email?: string;
  loading: boolean;
  saving: boolean;
  setSaving: (busy: boolean) => void;
  onClose: () => void;
};

export function OrganizationRequestDialog({
  userId,
  email,
  loading,
  saving,
  setSaving,
  onClose,
}: Props) {
  const [estimatedVolunteers, setEstimatedVolunteers] = useState("");
  const [draft, setDraft] = useState<ReturnType<typeof prepareRequest>>(null);
  const [save] = useState(createFeedbackWriter);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [copyState, setCopyState] = useState("");
  const preview = useRef<HTMLTextAreaElement>(null);

  const heading = useRef<HTMLHeadingElement>(null);
  const editing = useRef(false);

  useEffect(() => {
    if (draft || editing.current) heading.current?.focus();
    editing.current = !!draft;
  }, [draft, saved]);

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const request = prepareRequest(new FormData(form), estimatedVolunteers);
    if (!request) {
      if (!estimatedVolunteers) {
        setError("Choose a volunteer range.");
        form
          .querySelector<HTMLElement>("#estimated-monthly-volunteers")
          ?.focus();
      } else {
        setError("Fill in the required fields with more than spaces.");
        Array.from(
          form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
            "input[required], textarea[required]",
          ),
        )
          .find((field) => !field.value.trim())
          ?.focus();
      }
      return;
    }
    setError("");
    setCopyState("");
    setDraft(request);
  }

  async function submit() {
    if (!userId || !draft || saving) return;
    setSaving(true);
    setError("");
    try {
      await save({
        userId,
        email: draft.email,
        section: "other",
        title: draft.title,
        message: draft.message,
      });
      setSaved(true);
    } catch {
      setError(
        "We couldn't confirm your request. Retry with the same details or email us below.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function copy() {
    if (!draft) return;
    try {
      await navigator.clipboard.writeText(draft.message);
      setCopyState("Request copied.");
    } catch {
      preview.current?.select();
      setCopyState("Copy the selected text and paste it into your email.");
    }
  }

  return (
    <DialogContent className="sm:max-w-xl" showCloseButton={!saving}>
      <DialogHeader>
        <DialogTitle className="pr-6" ref={heading} tabIndex={-1}>
          {saved
            ? "Request received"
            : draft
              ? "Review your request"
              : "Tell us about your organization"}
        </DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {saved
            ? `Our team can reply to ${draft?.email}.`
            : draft && userId
              ? "Submit your request to the Let's Assist team. You can edit it before sending."
              : draft
                ? `Send this message to ${contactAddress} from your email app. Nothing has been sent yet.`
                : userId
                  ? "Review your details before submitting them to our team. Leave out student information."
                  : "Prepare an email to our team. Leave out student information."}
        </DialogDescription>
      </DialogHeader>

      <form hidden={!!draft} onSubmit={prepare} className="space-y-5">
        <FieldGroup>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="organization-name">Name *</FieldLabel>
              <Input
                id="organization-name"
                name="name"
                maxLength={90}
                autoComplete="name"
                placeholder="Your full name"
                required
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="organization-email">Email *</FieldLabel>
              <Input
                id="organization-email"
                name="email"
                defaultValue={email}
                maxLength={254}
                type="email"
                autoComplete="email"
                placeholder="you@organization.org"
                required
              />
            </Field>
          </div>

          <Field>
            <FieldLabel htmlFor="organization-field">Organization *</FieldLabel>
            <Input
              id="organization-field"
              name="organization"
              maxLength={120}
              autoComplete="organization"
              placeholder="School, nonprofit, troop, club, or city program"
              required
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="estimated-monthly-volunteers">
              Estimated monthly volunteers *
            </FieldLabel>
            <Select
              name="estimatedMonthlyVolunteers"
              value={estimatedVolunteers}
              onValueChange={(value) => {
                setEstimatedVolunteers(value ?? "");
                setError("");
              }}
            >
              <SelectTrigger
                id="estimated-monthly-volunteers"
                aria-required="true"
                aria-invalid={!!error && !estimatedVolunteers}
                className="w-full"
              >
                <SelectValue placeholder="Select a range" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {volunteerRanges.map((range) => (
                    <SelectItem key={range} value={range}>
                      {range}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <FieldDescription>An estimate is fine.</FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor="organization-use-case">
              What do you need help with? *
            </FieldLabel>
            <Textarea
              id="organization-use-case"
              name="useCase"
              maxLength={1200}
              className="min-h-32"
              placeholder="For example, we need to move our signup sheets online."
              required
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="heard-about-us">
              How did you hear about us? (optional)
            </FieldLabel>
            <Input
              id="heard-about-us"
              name="heardAboutUs"
              maxLength={140}
              placeholder="Friend, school, Google, event, social media..."
            />
          </Field>
        </FieldGroup>

        {!draft && error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={loading}>
            Review request
          </Button>
        </div>
      </form>
      {draft && !saved && (
        <>
          <Textarea
            ref={preview}
            aria-label="Request preview"
            readOnly
            value={draft.message}
            className="max-h-64 min-h-40 resize-none"
          />
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          {(!userId || error) && (
            <div className="space-y-2">
              {userId && (
                <p className="wrap-anywhere">
                  Email {contactAddress} if you prefer.
                </p>
              )}
              {!draft.href && (
                <p>
                  Copy this long request into your email so nothing gets cut
                  off.
                </p>
              )}
              <div className="flex flex-col gap-2 sm:flex-row">
                {draft.href && (
                  <a className={buttonVariants()} href={draft.href}>
                    Open email app
                  </a>
                )}
                <Button
                  variant={draft.href ? "outline" : "default"}
                  onClick={copy}
                >
                  Copy request
                </Button>
              </div>
              <p role="status" className="text-muted-foreground">
                {copyState}
              </p>
            </div>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => {
                setDraft(null);
                setError("");
              }}
            >
              Edit details
            </Button>
            {userId && (
              <Button disabled={saving} onClick={submit}>
                {saving ? "Submitting..." : "Submit request"}
              </Button>
            )}
          </div>
        </>
      )}
      {saved && <Button onClick={onClose}>Done</Button>}
    </DialogContent>
  );
}
