"use client";

import { AlertCircle, FileSpreadsheet } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  getInvitationDurationLabel,
  type InvitationDuration,
} from "@/lib/organization/invitation-utils";
import type { ContactImportRole } from "@/types/contact-import";

import {
  INVITATION_DURATION_OPTIONS,
  ROLE_OPTIONS,
  formatFileSize,
  type ImportMode,
} from "./bulk-import-shared";

type BulkImportInputStepProps = {
  mode: ImportMode;
  role: ContactImportRole;
  invitationDuration: InvitationDuration;
  emailInput: string;
  validEmailCount: number;
  duplicates: number;
  invalid: string[];
  selectedFile: File | null;
  uploadError: string | null;
  onModeChange: (mode: ImportMode) => void;
  onRoleChange: (role: ContactImportRole) => void;
  onInvitationDurationChange: (duration: InvitationDuration) => void;
  onEmailInputChange: (value: string) => void;
  onFileChange: (file: File | null) => void;
  onCancel: () => void;
  onPreview: () => void;
};

/** First step: who to invite, for how long, and the file or pasted list. */
export default function BulkImportInputStep({
  mode,
  role,
  invitationDuration,
  emailInput,
  validEmailCount,
  duplicates,
  invalid,
  selectedFile,
  uploadError,
  onModeChange,
  onRoleChange,
  onInvitationDurationChange,
  onEmailInputChange,
  onFileChange,
  onCancel,
  onPreview,
}: BulkImportInputStepProps) {
  const hasValidEmails = validEmailCount > 0;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Invite people</DialogTitle>
        <DialogDescription>
          Enter one or more email addresses, or upload a roster. Each person
          gets a private invitation link.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="role">Invite as</FieldLabel>
            <Select
              items={ROLE_OPTIONS}
              value={role}
              onValueChange={(v) => onRoleChange(v as ContactImportRole)}
            >
              <SelectTrigger id="role" className="w-full">
                <SelectValue placeholder="Invite as" />
              </SelectTrigger>
              <SelectContent>
                {ROLE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription>
              {role === "staff"
                ? "Choose staff only for people who help manage the organization."
                : "Choose members for students and volunteers."}
            </FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor="invitation-duration">
              Link expires after
            </FieldLabel>
            <Select
              items={INVITATION_DURATION_OPTIONS}
              value={invitationDuration}
              onValueChange={(v) =>
                onInvitationDurationChange(v as InvitationDuration)
              }
            >
              <SelectTrigger id="invitation-duration" className="w-full">
                <SelectValue placeholder="Link expires after" />
              </SelectTrigger>
              <SelectContent>
                {INVITATION_DURATION_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription>
              New invitations in this run will expire in{" "}
              {getInvitationDurationLabel(invitationDuration)}.
            </FieldDescription>
          </Field>
        </div>

        <Tabs
          value={mode}
          onValueChange={(value) => onModeChange(value as ImportMode)}
        >
          <TabsList className="w-full">
            <TabsTrigger value="manual" className="w-full">
              Paste emails
            </TabsTrigger>
            <TabsTrigger value="file" className="w-full">
              File upload
            </TabsTrigger>
          </TabsList>

          <TabsContent value="file" className="grid gap-4 pt-2">
            <Field>
              <FieldLabel htmlFor="import-file">CSV or Excel file</FieldLabel>
              <Input
                id="import-file"
                type="file"
                accept=".csv,.xlsx,.xls"
                onChange={(event) =>
                  onFileChange(event.target.files?.[0] || null)
                }
              />
              <FieldDescription>
                Use an email column and one contact per row.{" "}
                <a
                  download="member-import-template.csv"
                  href="data:text/csv;charset=utf-8,email%2Cname%0A"
                  className="text-primary underline underline-offset-4"
                >
                  Download CSV template
                </a>
              </FieldDescription>
            </Field>

            {selectedFile && (
              <Alert>
                <FileSpreadsheet />
                <AlertTitle className="wrap-anywhere">
                  {selectedFile.name}
                </AlertTitle>
                <AlertDescription>
                  {formatFileSize(selectedFile.size)} · ready for review. No
                  emails will be sent until you confirm.
                </AlertDescription>
              </Alert>
            )}
          </TabsContent>

          <TabsContent value="manual" className="grid gap-4 pt-2">
            <Field>
              <FieldLabel htmlFor="emails">Email addresses</FieldLabel>
              <Textarea
                id="emails"
                placeholder={"lea@example.org, sam@example.org"}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                aria-describedby="email-help"
                value={emailInput}
                onChange={(e) => onEmailInputChange(e.target.value)}
                className="min-h-40 font-mono text-sm"
              />
              <FieldDescription id="email-help">
                Separate addresses with commas, semicolons or new lines. You can
                also paste Name &lt;email&gt;.
              </FieldDescription>
            </Field>

            {emailInput.trim() && (
              <Alert
                role="status"
                variant={
                  hasValidEmails
                    ? invalid.length
                      ? "warning"
                      : "default"
                    : "destructive"
                }
              >
                <AlertCircle />
                <AlertTitle>
                  {validEmailCount} unique address
                  {validEmailCount === 1 ? "" : "es"} ready
                </AlertTitle>
                <AlertDescription className="wrap-anywhere">
                  {duplicates > 0 && (
                    <p>
                      {duplicates} duplicate{duplicates === 1 ? "" : "s"}{" "}
                      removed.
                    </p>
                  )}
                  {invalid.length > 0 && (
                    <p>
                      Check {invalid.length} unrecognized{" "}
                      {invalid.length === 1 ? "entry" : "entries"}. These will
                      be skipped. {invalid.slice(0, 3).join(", ")}
                      {invalid.length > 3 ? "…" : ""}
                    </p>
                  )}
                  {!invalid.length &&
                    !duplicates &&
                    "Preview the recipients before sending."}
                </AlertDescription>
              </Alert>
            )}
          </TabsContent>
        </Tabs>

        {uploadError && (
          <Alert variant="destructive">
            <AlertCircle />
            <AlertTitle>Import error</AlertTitle>
            <AlertDescription>{uploadError}</AlertDescription>
          </Alert>
        )}
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          onClick={onPreview}
          disabled={mode === "manual" ? !hasValidEmails : !selectedFile}
        >
          {mode === "manual" ? "Preview" : "Review import"}
        </Button>
      </DialogFooter>
    </>
  );
}
