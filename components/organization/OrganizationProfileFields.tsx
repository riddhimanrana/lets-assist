"use client";
import { useEffect, useRef, useState } from "react";
import { Controller, useFormContext, useWatch } from "react-hook-form";
import { CheckCircle2, Globe } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  DESCRIPTION_MAX_LENGTH,
  NAME_MAX_LENGTH,
  ORG_TYPE_LABELS,
  ORG_TYPE_OPTIONS,
  USERNAME_MAX_LENGTH,
  WEBSITE_MAX_LENGTH,
  suggestOrganizationUsername,
  organizationAddressCheck,
  type OrganizationFormValues,
} from "@/lib/organization/profile-fields";
import OrganizationLogoInput from "./OrganizationLogoInput";

interface ProfileProps {
  currentUsername?: string;
  checkUsername: (value: string) => Promise<boolean>;
}

type Availability = "available" | "taken" | "unknown";
function AddressHint({
  username,
  currentUsername,
  checkUsername,
  invalid,
}: ProfileProps & { username: string; invalid: boolean }) {
  const [last, setLast] = useState<{
    username: string;
    status: Availability;
  } | null>(null);
  const decision = organizationAddressCheck(username, currentUsername);
  const shouldCheck = decision.kind === "check" && !invalid;
  useEffect(() => {
    if (!shouldCheck) return;
    let current = true;
    const timer = setTimeout(async () => {
      let status: Availability = "unknown";
      try {
        status = (await checkUsername(username)) ? "available" : "taken";
      } catch {
        // Submission still performs the definitive uniqueness check.
      }
      if (current) setLast({ username, status });
    }, 450);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [username, shouldCheck, checkUsername]);

  if (!username || decision.kind === "unchanged" || invalid) return null;
  const verdict = last?.username === username ? last.status : null;
  return (
    <span role="status" className="block text-sm">
      {decision.kind === "invalid" ? (
        <span className="text-destructive">{decision.message}</span>
      ) : verdict === "available" ? (
        <span className="text-success inline-flex items-center gap-1.5">
          <CheckCircle2 className="size-4" aria-hidden />
          Address available
        </span>
      ) : verdict === "taken" ? (
        <span className="text-destructive">
          This address is in use. Try adding your city or school.
        </span>
      ) : verdict === "unknown" ? (
        "Couldn’t check availability. You can still submit to check."
      ) : (
        "Checking address…"
      )}
    </span>
  );
}

export default function OrganizationProfileFields({
  currentUsername,
  checkUsername,
}: ProfileProps) {
  const { control, setValue, clearErrors } =
    useFormContext<OrganizationFormValues>();
  const edited = useRef(false);
  const creating = currentUsername === undefined;
  const name = useWatch({ control, name: "name" }) ?? "";
  const suggestion = suggestOrganizationUsername(name);
  const required = creating ? " *" : "";

  return (
    <>
      <div className="grid min-w-0 items-start gap-5 md:grid-cols-2">
        <Controller
          control={control}
          name="name"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>
                Organization name{required}
              </FieldLabel>
              <Input
                id={field.name}
                {...field}
                placeholder="Riverside Service Club"
                maxLength={NAME_MAX_LENGTH}
                aria-invalid={fieldState.invalid}
                aria-required
                onChange={(e) => {
                  field.onChange(e);
                  if (creating && !edited.current) {
                    setValue(
                      "username",
                      suggestOrganizationUsername(e.target.value),
                      { shouldDirty: true },
                    );
                    clearErrors("username");
                  }
                }}
              />
              <FieldDescription>
                Use the name volunteers know you by.
              </FieldDescription>
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <Controller
          control={control}
          name="type"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>
                Organization type{required}
              </FieldLabel>
              <Select onValueChange={field.onChange} value={field.value}>
                <SelectTrigger
                  id={field.name}
                  className="w-full"
                  aria-invalid={fieldState.invalid}
                  aria-required
                >
                  <SelectValue placeholder="Select organization type">
                    {ORG_TYPE_LABELS[field.value]}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {ORG_TYPE_OPTIONS.map((option) => (
                      <SelectItem key={option} value={option}>
                        {ORG_TYPE_LABELS[option]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
      </div>
      <Controller
        control={control}
        name="username"
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel htmlFor={field.name}>Username{required}</FieldLabel>
              {creating && suggestion && suggestion !== field.value && (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto min-w-0 max-w-full px-0 whitespace-normal break-all"
                  onClick={() => {
                    edited.current = false;
                    field.onChange(suggestion);
                    clearErrors("username");
                  }}
                >
                  Use @{suggestion}
                </Button>
              )}
            </div>
            <InputGroup>
              <InputGroupAddon>
                <InputGroupText>@</InputGroupText>
              </InputGroupAddon>
              <InputGroupInput
                id={field.name}
                {...field}
                placeholder="riverside-service-club"
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={fieldState.invalid}
                aria-describedby="organization-address"
                aria-required
                maxLength={USERNAME_MAX_LENGTH}
                onChange={(event) => {
                  edited.current = true;
                  field.onChange(
                    event.target.value
                      .toLowerCase()
                      .replace(/^@/u, "")
                      .replace(/\s+/gu, ""),
                  );
                  clearErrors("username");
                }}
              />
            </InputGroup>
            <FieldDescription id="organization-address" className="break-all">
              lets-assist.com/organization/{field.value || "username"}
            </FieldDescription>
            <AddressHint
              username={field.value}
              currentUsername={currentUsername}
              checkUsername={checkUsername}
              invalid={fieldState.invalid}
            />
            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
          </Field>
        )}
      />
      <Controller
        control={control}
        name="description"
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor={field.name}>
                Description{required}
              </FieldLabel>
              <span className="text-muted-foreground text-xs tabular-nums">
                {field.value?.length ?? 0}/{DESCRIPTION_MAX_LENGTH}
              </span>
            </div>
            <Textarea
              id={field.name}
              {...field}
              placeholder="We run a neighborhood food pantry. Volunteers sort donations and pack groceries on Saturday mornings."
              rows={4}
              maxLength={DESCRIPTION_MAX_LENGTH}
              aria-required={creating}
              aria-invalid={fieldState.invalid}
            />
            <FieldDescription>
              Tell volunteers who you help and what they can do.
            </FieldDescription>
            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
          </Field>
        )}
      />
      <Controller
        control={control}
        name="website"
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor={field.name}>Website</FieldLabel>
            <InputGroup>
              <InputGroupAddon>
                <Globe />
              </InputGroupAddon>
              <InputGroupInput
                id={field.name}
                {...field}
                inputMode="url"
                autoCapitalize="none"
                placeholder="example.org"
                maxLength={WEBSITE_MAX_LENGTH}
                aria-invalid={fieldState.invalid}
              />
            </InputGroup>
            <FieldDescription>
              Optional. You can paste a link or type the domain.
            </FieldDescription>
            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
          </Field>
        )}
      />
      <Controller
        control={control}
        name="logoUrl"
        render={({ field }) => (
          <OrganizationLogoInput
            value={field.value}
            onChange={field.onChange}
          />
        )}
      />
    </>
  );
}
