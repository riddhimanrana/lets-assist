"use client";

import { useRef, useState } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { updateOrganization, checkUsernameAvailability } from "./actions";
import {
  ORG_TYPE_OPTIONS,
  orgUpdateSchema,
  organizationAddressSchema,
  type OrganizationFormValues,
  type OrganizationWithSettings,
} from "@/lib/organization/profile-fields";
import { hasOrganizationFormChanges } from "./organization-form-change";
import OrganizationProfileFields from "@/components/organization/OrganizationProfileFields";
import OrganizationMemberVisibility from "@/components/organization/OrganizationMemberVisibility";

interface EditOrganizationFormProps {
  organization: OrganizationWithSettings;
  userId: string;
  section?: "general" | "members";
}

export default function EditOrganizationForm({
  organization,
  section = "general",
}: EditOrganizationFormProps) {
  const router = useRouter();
  const visibilityOnly = section === "members";
  const initial: OrganizationFormValues = {
    name: organization.name || "",
    username: organization.username || "",
    description: organization.description || "",
    website: organization.website || "",
    type:
      ORG_TYPE_OPTIONS.find((type) => type === organization.type) ??
      "nonprofit",
    logoUrl: organization.logo_url || null,
    showMembersPublicly: organization.show_members_publicly !== false,
  };
  const form = useForm<OrganizationFormValues>({
    // A membership preference never depends on unrelated legacy profile fields.
    resolver: visibilityOnly
      ? undefined
      : zodResolver(
          orgUpdateSchema.extend({
            username: organizationAddressSchema(organization.username),
          }),
        ),
    defaultValues: initial,
  });
  const [notice, setNotice] = useState<string | null>(null);
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const values = form.watch();
  const changed = hasOrganizationFormChanges(initial, values);
  const submit = async (data: OrganizationFormValues) => {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    setNotice(null);
    try {
      const result = await updateOrganization(
        visibilityOnly
          ? {
              id: organization.id,
              visibilityOnly: true,
              showMembersPublicly: data.showMembersPublicly === true,
            }
          : {
              id: organization.id,
              name: data.name,
              username: data.username,
              type: data.type,
              website: data.website,
              description: data.description,
              logoUrl:
                data.logoUrl === initial.logoUrl ? undefined : data.logoUrl,
            },
      );
      if (!("success" in result) || !result.success) {
        setNotice(
          result.error || "Couldn’t confirm that update. Please refresh.",
        );
        return;
      }
      toast.success(
        visibilityOnly
          ? "Member visibility saved."
          : "Organization profile saved.",
      );
      form.reset(data);
      if (!visibilityOnly && data.username !== organization.username) {
        router.replace("/organization/" + data.username + "/settings");
      } else {
        router.refresh();
      }
    } catch {
      setNotice("Couldn’t confirm your changes. Refresh before trying again.");
    } finally {
      setSaving(false);
      pending.current = false;
    }
  };

  return (
    <>
      <FormProvider {...form}>
        <form
          noValidate
          onSubmit={form.handleSubmit(submit)}
          aria-busy={saving}
        >
          <SettingsSection
            title={visibilityOnly ? "Member visibility" : "Profile"}
            description={
              visibilityOnly
                ? "Choose whether visitors can see who belongs to your organization."
                : "How your organization appears across Let’s Assist."
            }
            contentClassName="gap-6"
            footerHint={changed ? "You have unsaved changes." : undefined}
            footer={
              <Button type="submit" disabled={saving || !changed}>
                {saving && <Spinner />}
                {saving ? "Saving…" : "Save changes"}
              </Button>
            }
          >
            <fieldset className="grid min-w-0 gap-6" disabled={saving}>
              {visibilityOnly ? (
                <OrganizationMemberVisibility />
              ) : (
                <OrganizationProfileFields
                  currentUsername={initial.username}
                  checkUsername={checkUsernameAvailability}
                />
              )}
            </fieldset>
            {notice && (
              <Alert variant="destructive" role="alert">
                <AlertDescription>{notice}</AlertDescription>
              </Alert>
            )}
          </SettingsSection>
        </form>
      </FormProvider>
      {!visibilityOnly && (
        <SettingsSection
          title="Billing"
          description="Review monthly member and plugin estimates."
          footer={
            <Link
              href={
                "/organization/" +
                (organization.username || organization.id) +
                "/billing"
              }
              prefetch={false}
              className="text-sm font-medium underline"
            >
              View organization billing
            </Link>
          }
        />
      )}
    </>
  );
}
