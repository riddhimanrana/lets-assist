"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Copy, Mail } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useHydrated } from "@/hooks/useHydrated";
import {
  fieldLimits,
  inquirySubject,
  organizationEmail,
  prepareInquiry,
  volunteerRanges,
  type InquiryMessage,
} from "./organization-inquiry";

function ReviewMessage({
  message,
  onEdit,
}: {
  message: InquiryMessage;
  onEdit: () => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
  }, []);
  const text = useRef<HTMLTextAreaElement>(null);
  const [copy, setCopy] = useState<"ready" | "busy" | "copied" | "manual">(
    "ready",
  );

  async function copyMessage() {
    setCopy("busy");
    try {
      await navigator.clipboard.writeText(message.body);
      setCopy("copied");
    } catch {
      text.current?.focus();
      text.current?.select();
      setCopy("manual");
    }
  }

  return (
    <section
      className="grid min-w-0 grid-cols-1 gap-4"
      aria-labelledby="review-email"
    >
      <div className="grid gap-1">
        <h2
          id="review-email"
          ref={title}
          tabIndex={-1}
          className="scroll-mt-24 text-lg font-semibold outline-none"
        >
          Review your email
        </h2>
        <p className="text-muted-foreground text-sm">
          Nothing has been sent.{" "}
          {message.mailto
            ? "Open a draft in your mail app, or copy the message into an email. Send it when you’re ready."
            : "This draft is long. Copy the full message into an email so nothing gets cut off."}
        </p>
      </div>
      <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">To</dt>
        <dd className="font-medium wrap-anywhere">{organizationEmail}</dd>
        <dt className="text-muted-foreground">Subject</dt>
        <dd className="wrap-anywhere">{inquirySubject}</dd>
      </dl>
      <Textarea
        readOnly
        ref={text}
        value={message.body}
        aria-label="Email message"
        className="field-sizing-fixed min-h-64 resize-y text-sm leading-6"
      />
      <div className="flex flex-wrap gap-2 max-sm:flex-col">
        {message.mailto && (
          <a className={buttonVariants()} href={message.mailto}>
            <Mail aria-hidden="true" data-icon="inline-start" />
            Open mail app
          </a>
        )}
        <Button
          type="button"
          variant={message.mailto ? "outline" : "default"}
          disabled={copy === "busy"}
          onClick={copyMessage}
        >
          <Copy aria-hidden="true" data-icon="inline-start" />
          Copy message
        </Button>
        <Button type="button" variant="ghost" onClick={onEdit}>
          <ArrowLeft aria-hidden="true" data-icon="inline-start" />
          Edit details
        </Button>
      </div>
      <p role="status" className="text-muted-foreground text-sm">
        {copy === "copied"
          ? "Message copied. Paste it into your email and send it to our team."
          : copy === "manual"
            ? "Automatic copy is unavailable. Copy the selected message using your device’s Copy command."
            : "Keep this page open until you’ve saved or sent your email."}
      </p>
    </section>
  );
}

export default function ContactClient() {
  const form = useRef<HTMLFormElement>(null);
  const hydrated = useHydrated();
  const [message, setMessage] = useState<InquiryMessage | null>(null);
  const [problem, setProblem] = useState<{
    field: string;
    problem: string;
  } | null>(null);

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const result = prepareInquiry(new FormData(element));
    if ("problem" in result) {
      setProblem(result);
      const target = element.elements.namedItem(result.field);
      if (target instanceof HTMLElement) target.focus();
      return;
    }
    setProblem(null);
    setMessage(result.message);
  }
  function edit() {
    setMessage(null);
    requestAnimationFrame(() =>
      form.current?.querySelector<HTMLInputElement>("input")?.focus(),
    );
  }
  function invalid(field: string) {
    if (problem?.field !== field) return {};
    return {
      "aria-invalid": true as const,
      "aria-describedby": "inquiry-problem",
    };
  }
  return (
    <div className="min-w-0 rounded-2xl border bg-card p-4 sm:p-6">
      {message && <ReviewMessage message={message} onEdit={edit} />}
      <form
        method="post"
        ref={form}
        hidden={!!message}
        onSubmit={review}
        onInput={() => setProblem(null)}
      >
        <fieldset
          disabled={!hydrated || !!message}
          className="grid min-w-0 grid-cols-1 gap-4"
        >
          <div className="grid gap-1">
            <h2 className="text-lg font-semibold">Tell us about your group</h2>
            <p className="text-muted-foreground text-sm">
              Prepare a draft here, then send it from your email account. Your
              answers stay on this page until you copy them or open your mail
              app.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="organization-name">Your name</FieldLabel>
              <Input
                id="organization-name"
                name="name"
                autoComplete="name"
                maxLength={fieldLimits.name}
                {...invalid("name")}
                required
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="organization-email">Reply email</FieldLabel>
              <Input
                id="organization-email"
                name="email"
                type="email"
                autoComplete="email"
                maxLength={fieldLimits.email}
                {...invalid("email")}
                required
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="organization-field">Organization</FieldLabel>
              <Input
                id="organization-field"
                name="organization"
                autoComplete="organization"
                maxLength={fieldLimits.organization}
                {...invalid("organization")}
                required
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="estimated-monthly-volunteers">
                Volunteers per month
              </FieldLabel>
              <NativeSelect
                id="estimated-monthly-volunteers"
                name="volunteers"
                defaultValue=""
                className="w-full"
                {...invalid("volunteers")}
                required
              >
                <option value="" disabled>
                  Choose an estimate
                </option>
                {volunteerRanges.map((range) => (
                  <option key={range} value={range}>
                    {range}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="organization-use-case">
              What would you like help with?
            </FieldLabel>
            <Textarea
              id="organization-use-case"
              name="goals"
              maxLength={fieldLimits.goals}
              className="min-h-28"
              placeholder="We need to schedule 40 volunteers for a school fair and share a report with our advisor."
              aria-describedby="inquiry-privacy"
              {...invalid("goals")}
              required
            />
            <FieldDescription id="inquiry-privacy">
              Leave out student details, private links, passwords and roster
              files.
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="heard-about-us">
              How did you hear about us? (optional)
            </FieldLabel>
            <Input
              id="heard-about-us"
              name="source"
              maxLength={fieldLimits.source}
              {...invalid("source")}
            />
          </Field>
          {problem && (
            <p
              id="inquiry-problem"
              role="alert"
              className="text-destructive text-sm"
            >
              {problem.problem}
            </p>
          )}
          <Button type="submit" className="sm:justify-self-start">
            Review email
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          </Button>
        </fieldset>
      </form>
    </div>
  );
}
