"use client";

import { ListChecks, PenLine } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type {
  AttendanceGroupField,
  AttendancePrintSession,
} from "@/lib/attendance/print-types";
import {
  ATTENDANCE_SHEET_LIMITS,
  type AttendanceSheetOptions,
} from "@/lib/attendance/sheet-layout";

const STYLES = [
  {
    value: "roster",
    title: "Names already printed",
    description:
      "Everyone who signed up is listed. They find their name and write their times.",
    icon: ListChecks,
  },
  {
    value: "blank",
    title: "Blank sign-in lines",
    description:
      "Empty lines. People write their own name and times as they arrive.",
    icon: PenLine,
  },
] as const;

function clampInteger(value: number, limits: { min: number; max: number }) {
  if (!Number.isFinite(value)) return limits.min;
  return Math.min(Math.max(Math.trunc(value), limits.min), limits.max);
}

export function SheetOptionsPanel({
  disabled,
  sessions,
  sessionCounts,
  timezone,
  selected,
  onSelectedChange,
  groupFields,
  groupFieldKey,
  onGroupFieldChange,
  options,
  onOptionsChange,
}: {
  disabled: boolean;
  sessions: AttendancePrintSession[];
  sessionCounts: Record<string, number>;
  timezone: string;
  selected: string[];
  onSelectedChange: (selected: string[]) => void;
  groupFields: AttendanceGroupField[];
  groupFieldKey: string;
  onGroupFieldChange: (key: string) => void;
  options: AttendanceSheetOptions;
  onOptionsChange: (patch: Partial<AttendanceSheetOptions>) => void;
}) {
  const when = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    dateStyle: "medium",
    timeStyle: "short",
  });
  const roster = options.style === "roster";

  return (
    <FieldGroup>
      <FieldSet disabled={disabled}>
        <FieldLegend variant="label">Sheet style</FieldLegend>
        <RadioGroup
          value={options.style}
          onValueChange={(value) =>
            onOptionsChange({
              style: value as AttendanceSheetOptions["style"],
            })
          }
          aria-label="Sheet style"
          className="grid gap-2"
        >
          {STYLES.map((style) => (
            <FieldLabel
              key={style.value}
              htmlFor={`sheet-style-${style.value}`}
            >
              <Item variant="outline" className="w-full">
                <ItemMedia>
                  <RadioGroupItem
                    id={`sheet-style-${style.value}`}
                    value={style.value}
                  />
                </ItemMedia>
                <ItemMedia variant="icon">
                  <style.icon aria-hidden="true" />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{style.title}</ItemTitle>
                  <ItemDescription>{style.description}</ItemDescription>
                </ItemContent>
              </Item>
            </FieldLabel>
          ))}
        </RadioGroup>
      </FieldSet>

      {sessions.length > 1 && (
        <FieldSet disabled={disabled}>
          <FieldLegend variant="label">Sessions</FieldLegend>
          <FieldDescription>
            Each session prints its own sheet.
          </FieldDescription>
          <div className="grid gap-2">
            {sessions.map((session) => {
              const id = `print-session-${session.id}`;
              const count = sessionCounts[session.id] ?? 0;
              return (
                <FieldLabel key={session.id} htmlFor={id}>
                  <Field orientation="horizontal">
                    <Checkbox
                      id={id}
                      checked={selected.includes(session.id)}
                      onCheckedChange={(checked) =>
                        onSelectedChange(
                          checked
                            ? [...selected, session.id]
                            : selected.filter((value) => value !== session.id),
                        )
                      }
                    />
                    <FieldContent>
                      <FieldTitle>{session.label}</FieldTitle>
                      <FieldDescription>
                        {when.format(session.startsAt)} · {count} signed up
                      </FieldDescription>
                    </FieldContent>
                  </Field>
                </FieldLabel>
              );
            })}
          </div>
        </FieldSet>
      )}

      <FieldSeparator />

      {roster ? (
        <>
          <Field>
            <FieldLabel htmlFor="sheet-group">Separate lists</FieldLabel>
            <NativeSelect
              id="sheet-group"
              className="w-full"
              value={options.grouped ? groupFieldKey : ""}
              disabled={disabled || groupFields.length === 0}
              onChange={(event) => onGroupFieldChange(event.target.value)}
            >
              <NativeSelectOption value="">
                One list for everyone
              </NativeSelectOption>
              {groupFields.map((field) => (
                <NativeSelectOption key={field.key} value={field.key}>
                  By “{field.label}”
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription>
              {groupFields.length === 0
                ? "To print separate lists, such as Students and Adults, add a multiple-choice question to this project’s signup form."
                : "Each answer gets its own list that starts on a new page."}
            </FieldDescription>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="sheet-sort">Name order</FieldLabel>
              <NativeSelect
                id="sheet-sort"
                className="w-full"
                value={options.sort}
                disabled={disabled}
                onChange={(event) =>
                  onOptionsChange({
                    sort: event.target.value as AttendanceSheetOptions["sort"],
                  })
                }
              >
                <NativeSelectOption value="last_name">
                  Last name
                </NativeSelectOption>
                <NativeSelectOption value="first_name">
                  First name
                </NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="sheet-walk-ins">
                Blank lines for walk-ins
              </FieldLabel>
              <Input
                id="sheet-walk-ins"
                type="number"
                inputMode="numeric"
                min={ATTENDANCE_SHEET_LIMITS.walkInLines.min}
                max={ATTENDANCE_SHEET_LIMITS.walkInLines.max}
                value={options.walkInLines}
                disabled={disabled}
                onChange={(event) =>
                  onOptionsChange({
                    walkInLines: clampInteger(
                      event.target.valueAsNumber,
                      ATTENDANCE_SHEET_LIMITS.walkInLines,
                    ),
                  })
                }
              />
            </Field>
          </div>
        </>
      ) : (
        <Field>
          <FieldLabel htmlFor="sheet-blank-pages">Pages per session</FieldLabel>
          <Input
            id="sheet-blank-pages"
            type="number"
            inputMode="numeric"
            min={ATTENDANCE_SHEET_LIMITS.blankPages.min}
            max={ATTENDANCE_SHEET_LIMITS.blankPages.max}
            value={options.blankPages}
            disabled={disabled}
            onChange={(event) =>
              onOptionsChange({
                blankPages: clampInteger(
                  event.target.valueAsNumber,
                  ATTENDANCE_SHEET_LIMITS.blankPages,
                ),
              })
            }
          />
        </Field>
      )}

      <FieldLabel htmlFor="sheet-email">
        <Field orientation="horizontal">
          <Checkbox
            id="sheet-email"
            checked={options.emailColumn}
            disabled={disabled}
            onCheckedChange={(checked) =>
              onOptionsChange({ emailColumn: checked === true })
            }
          />
          <FieldContent>
            <FieldTitle>Ask for an email on blank lines</FieldTitle>
            <FieldDescription>
              People who did not sign up online need an email to receive hours
              and a certificate.
            </FieldDescription>
          </FieldContent>
        </Field>
      </FieldLabel>

      <FieldLabel htmlFor="sheet-second-visit">
        <Field orientation="horizontal">
          <Checkbox
            id="sheet-second-visit"
            checked={options.secondVisit}
            disabled={disabled}
            onCheckedChange={(checked) =>
              onOptionsChange({ secondVisit: checked === true })
            }
          />
          <FieldContent>
            <FieldTitle>Add a second time in and time out</FieldTitle>
            <FieldDescription>
              For people who leave for a break and come back.
            </FieldDescription>
          </FieldContent>
        </Field>
      </FieldLabel>

      <FieldSeparator />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="sheet-density">Line height</FieldLabel>
          <NativeSelect
            id="sheet-density"
            className="w-full"
            value={options.density}
            disabled={disabled}
            onChange={(event) =>
              onOptionsChange({
                density: event.target
                  .value as AttendanceSheetOptions["density"],
              })
            }
          >
            <NativeSelectOption value="compact">
              Compact, more lines per page
            </NativeSelectOption>
            <NativeSelectOption value="comfortable">
              Roomy, easier to write in
            </NativeSelectOption>
          </NativeSelect>
        </Field>
        <Field>
          <FieldLabel htmlFor="sheet-paper">Paper size</FieldLabel>
          <NativeSelect
            id="sheet-paper"
            className="w-full"
            value={options.paper}
            disabled={disabled}
            onChange={(event) =>
              onOptionsChange({
                paper: event.target.value as AttendanceSheetOptions["paper"],
              })
            }
          >
            <NativeSelectOption value="letter">US Letter</NativeSelectOption>
            <NativeSelectOption value="a4">A4</NativeSelectOption>
          </NativeSelect>
        </Field>
      </div>
    </FieldGroup>
  );
}
