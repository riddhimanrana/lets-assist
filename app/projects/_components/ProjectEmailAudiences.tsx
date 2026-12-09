"use client";

import { useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import {
  PROJECT_EMAIL_AUDIENCES,
  type ProjectEmailAudience,
} from "@/lib/projects/outreach";

export function ProjectEmailAudiences({
  selected,
  onChange,
  description,
  disabled,
}: {
  selected: ProjectEmailAudience[];
  onChange: (audiences: ProjectEmailAudience[]) => void;
  description: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <FieldSet
      className="gap-2"
      disabled={disabled}
      aria-describedby={`${id}-description`}
    >
      <FieldLegend>Email volunteers</FieldLegend>
      <FieldDescription id={`${id}-description`}>
        {description}
      </FieldDescription>
      {PROJECT_EMAIL_AUDIENCES.map(({ value, label }) => (
        <Field orientation="horizontal" key={value}>
          <Checkbox
            id={`${id}-${value}`}
            name="audience"
            value={value}
            checked={selected.includes(value)}
            disabled={disabled}
            onCheckedChange={(checked) =>
              onChange(
                checked
                  ? [...selected, value]
                  : selected.filter((item) => item !== value),
              )
            }
          />
          <FieldLabel className="py-1" htmlFor={`${id}-${value}`}>
            {label}
          </FieldLabel>
        </Field>
      ))}
    </FieldSet>
  );
}
