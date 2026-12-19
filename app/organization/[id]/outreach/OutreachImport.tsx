"use client";

import { useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { previewOutreachImport, confirmOutreachImport } from "./actions";
import { adminOutreachData } from "./outreach-form";
import type { OutreachSession } from "./use-outreach-session";

import type { OutreachImportPreview as ImportPreview } from "@/lib/organization/outreach/types";

export function OutreachImport({ session }: { session: OutreachSession }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [consent, setConsent] = useState(false);
  const { pending, error, run, scope } = session;
  const busy = !!pending;
  const [notice, setNotice] = useState("");
  const [inputKey, setInputKey] = useState(0);
  function stage() {
    if (!file) return;
    return run(
      "stage",
      () => {
        setNotice("");
        const form = adminOutreachData(scope);
        form.set("csv", file);
        return previewOutreachImport(form);
      },
      (result) => {
        setPreview(result);
        setConsent(false);
      },
    );
  }

  function discard() {
    setPreview(null);
    setFile(null);
    setConsent(false);
    setInputKey((k) => k + 1);
    session.clearError();
  }

  function confirm() {
    if (!preview || !consent) return;
    return run(
      "import",
      () =>
        confirmOutreachImport(
          adminOutreachData(scope, {
            importId: preview.importId,
            consent: "true",
          }),
        ),
      ({ importedCount }) => {
        setNotice(
          `Import receipt for ${importedCount} new ${importedCount === 1 ? "contact" : "contacts"}. Existing addresses and opt-outs stay unchanged. Preview your message again to include eligible contacts.`,
        );
        discard();
        session.invalidate();
      },
    );
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Import marketing contacts</h2>
        </CardTitle>
        <CardDescription>
          Upload a CSV with one email column and up to 2,000 contacts (512 KB).
          Import only addresses with permission to receive this organization’s
          event emails. Importing adds no members and sends no invitations.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid min-w-0 gap-4 [overflow-wrap:anywhere]">
        <div className="grid gap-2">
          <Label htmlFor="outreach-csv">Contact list</Label>
          <Input
            id="outreach-csv"
            key={inputKey}
            type="file"
            accept=".csv,text/csv"
            disabled={busy}
            onChange={(e) => {
              setFile(e.target.files?.[0] || null);
              setPreview(null);
              setNotice("");
              session.clearError();
              setConsent(false);
            }}
          />
        </div>
        {preview ? (
          <>
            <dl className="grid grid-cols-3 gap-2 rounded-lg border p-3 text-sm">
              {[
                ["Valid", preview.validCount],
                ["Duplicates", preview.duplicateCount],
                ["Invalid", preview.invalidCount],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            {preview.sample.length > 0 && (
              <div className="grid gap-1">
                <h3 className="text-sm font-medium">Sample addresses</h3>
                <ul className="text-muted-foreground text-sm">
                  {preview.sample.map((s) => (
                    <li className="break-all" key={s}>
                      {s}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <Label className="flex items-start gap-2">
              <Checkbox
                disabled={busy}
                checked={consent}
                onCheckedChange={(v) => setConsent(v === true)}
              />
              These contacts agreed to receive marketing email from this
              organization.
            </Label>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy || !consent || !preview.validCount}
                onClick={confirm}
              >
                {busy ? "Importing…" : "Confirm import"}
              </Button>
              <Button variant="outline" disabled={busy} onClick={discard}>
                Discard preview
              </Button>
            </div>
          </>
        ) : (
          <div>
            <Button disabled={busy || !file} onClick={stage}>
              {busy ? "Reading file…" : "Preview contacts"}
            </Button>
          </div>
        )}
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="text-sm">
            {notice}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
