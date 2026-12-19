"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { FormProvider, useForm, useWatch, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Building2 } from "lucide-react";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import OrganizationProfileFields from "@/components/organization/OrganizationProfileFields";
import OrganizationMemberVisibility from "@/components/organization/OrganizationMemberVisibility";
import {
  orgCreationSchema,
  ORG_TYPE_LABELS,
  type OrganizationCreationValues,
} from "@/lib/organization/profile-fields";
import { createOrganization, checkOrgUsername } from "./actions";

function PublicPreview({
  control,
}: {
  control: Control<OrganizationCreationValues>;
}) {
  const [name, username, description, type, logo, visible] = useWatch({
    control,
    name: [
      "name",
      "username",
      "description",
      "type",
      "logoUrl",
      "showMembersPublicly",
    ],
  });
  return (
    <section
      aria-label="Public page preview"
      className="bg-muted/40 grid min-w-0 gap-4 rounded-xl border p-4 sm:p-5"
    >
      <h2 className="text-muted-foreground text-sm font-medium">
        Public page preview
      </h2>
      <div className="flex min-w-0 items-center gap-3">
        <Avatar className="size-12">
          <AvatarImage src={logo || undefined} alt="" />
          <AvatarFallback>
            <Building2 className="size-5" />
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <p className="text-lg font-semibold [overflow-wrap:anywhere]">
            {name?.trim() || "Your organization"}
          </p>
          <p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">
            @{username || "username"} · {ORG_TYPE_LABELS[type]}
          </p>
        </div>
      </div>
      {description?.trim() && (
        <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
          {description.trim()}
        </p>
      )}
      <p className="text-muted-foreground border-t pt-3 text-sm">
        {visible
          ? "Visitors can see members who share their membership."
          : "Your member list is private."}
      </p>
    </section>
  );
}

export default function OrganizationCreator({ userId }: { userId: string }) {
  const router = useRouter();
  const saving = useRef(false);
  const request = useRef<string | null>(null);
  const [status, setStatus] = useState<"idle" | "creating" | "opening">("idle");
  const [error, setError] = useState<string | null>(null);
  const form = useForm<OrganizationCreationValues>({
    resolver: zodResolver(orgCreationSchema),
    defaultValues: {
      name: "",
      username: "",
      description: "",
      website: "",
      type: "nonprofit",
      logoUrl: null,
      showMembersPublicly: false,
    },
  });

  const onSubmit = async (data: OrganizationCreationValues) => {
    if (saving.current) return;
    saving.current = true;
    setStatus("creating");
    setError(null);
    try {
      request.current ??= crypto.randomUUID();
      const result = await createOrganization({
        ...data,
        createdBy: userId,
        requestId: request.current,
      });
      if (result.success) {
        setStatus("opening");
        toast.success(
          result.recovered
            ? "Organization found. Opening your page."
            : "Organization created.",
        );
        if (result.logoWarning) toast.warning(result.logoWarning);
        router.push(`/organization/${data.username}`);
        return;
      }
      setError(result.error || "Couldn’t confirm creation. Try again.");
    } catch {
      setError(
        "We couldn’t confirm creation. Submit these same details again to check for your organization.",
      );
    }
    saving.current = false;
    setStatus("idle");
  };
  return (
    <FormProvider {...form}>
      <form
        noValidate
        onSubmit={form.handleSubmit(onSubmit, () => setError(null))}
        aria-busy={status !== "idle"}
      >
        <SettingsSection
          title="Organization profile"
          description="Your page is public. You choose whether visitors can see the member list."
          contentClassName="gap-6"
          footerHint="You’ll be the first administrator. You can invite people and publish a project next."
          footer={
            <>
              <Link
                href="/organization"
                className={buttonVariants({ variant: "ghost" })}
              >
                Cancel
              </Link>
              <Button type="submit" disabled={status !== "idle"}>
                {status !== "idle" && <Spinner data-icon="inline-start" />}
                {status === "creating"
                  ? "Creating…"
                  : status === "opening"
                    ? "Opening…"
                    : "Create organization"}
              </Button>
            </>
          }
        >
          <fieldset className="grid min-w-0 gap-6" disabled={status !== "idle"}>
            <OrganizationProfileFields checkUsername={checkOrgUsername} />
            <OrganizationMemberVisibility />
          </fieldset>
          <PublicPreview control={form.control} />
          <p className="text-muted-foreground text-sm">
            After Let’s Assist verifies your organization, you can request
            automatic membership for people with a matching email domain.
          </p>
          {error && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>
                {error}{" "}
                <Link className="underline" href="/organization">
                  View organizations
                </Link>
              </AlertDescription>
            </Alert>
          )}
        </SettingsSection>
      </form>
    </FormProvider>
  );
}
