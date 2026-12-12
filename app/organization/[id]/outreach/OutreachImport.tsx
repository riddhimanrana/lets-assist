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
import { outreachData } from "./outreach-form";

import type { OutreachImportPreview as ImportPreview } from "@/lib/organization/outreach/types";

export function OutreachImport({ organizationId }: { organizationId: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [inputKey, setInputKey] = useState(0);
  async function stage() {
    if (!file || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const form = outreachData(organizationId);
      form.set("csv", file);
      const response = await previewOutreachImport(form);
      if (response.ok) {
        setPreview(response.data);
        setConsent(false);
      } else setError(response.error);
    } catch {
      setError("Could not preview this file. Try again.");
    } finally {
      setBusy(false);
    }
  }
  async function confirm() {
    if (!preview || !consent || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await confirmOutreachImport(
        outreachData(organizationId, {
          importId: preview.importId,
          consent: "true",
        }),
      );
      if (response.ok) {
        setNotice(
          `${response.data.importedCount} ${response.data.importedCount === 1 ? "contact" : "contacts"} imported.`,
        );
        setPreview(null);
        setFile(null);
        setConsent(false);
        setInputKey((k) => k + 1);
      } else setError(response.error);
    } catch {
      setError("Could not confirm the import. Retry to check its status.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Import marketing contacts</h2>
        </CardTitle>
        <CardDescription>
          Upload a CSV with an email column and up to 2,000 contacts (512 KB).
          Preview the addresses before importing.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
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
              setError("");
              setConsent(false);
            }}
          />
        </div>
        {preview ? (
          <>
            <dl className="grid grid-cols-3 gap-2 rounded-lg border p-4 text-sm">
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
            <div>
              <Button
                disabled={busy || !consent || !preview.validCount}
                onClick={confirm}
              >
                {busy ? "Importing…" : "Confirm import"}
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
