"use client";

import { Controller, useFormContext } from "react-hook-form";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import type { OrganizationFormValues } from "@/lib/organization/profile-fields";

export default function OrganizationMemberVisibility() {
  const { control } =
    useFormContext<Pick<OrganizationFormValues, "showMembersPublicly">>();
  return (
    <Controller
      control={control}
      name="showMembersPublicly"
      render={({ field, fieldState }) => (
        <Field orientation="horizontal" data-invalid={fieldState.invalid}>
          <FieldContent>
            <FieldLabel htmlFor={field.name}>Show members publicly</FieldLabel>
            <FieldDescription id="show-members-publicly-description">
              Show visitors the members who allow a public listing. New members
              can opt in from profile settings. The internal roster stays the
              same.
            </FieldDescription>
            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
          </FieldContent>
          <Switch
            id={field.name}
            aria-label="Show members publicly"
            aria-describedby="show-members-publicly-description"
            checked={field.value === true}
            onCheckedChange={field.onChange}
            aria-invalid={fieldState.invalid}
          />
        </Field>
      )}
    />
  );
}
