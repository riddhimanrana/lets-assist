"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { combineAttendanceReviewRows } from "./manual-actions";
import { rowLocation } from "./ReviewRows";
import type { PaperScanRowView } from "./PaperSignupsClient";

/** Join two lines written by the same person, such as a second visit. */
export function ReviewCombine({
  projectId,
  batchId,
  rows,
  busy,
  onBusyChange,
  onCombined,
}: {
  projectId: string;
  batchId: string;
  rows: PaperScanRowView[];
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onCombined: (targetRowId: string) => Promise<void>;
}) {
  const [targetId, setTargetId] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());

  const combine = async () => {
    if (!confirmed || !targetId || !sourceId || sourceId === targetId) return;
    onBusyChange(true);
    try {
      const result = await combineAttendanceReviewRows({
        projectId,
        batchId,
        targetRowId: targetId,
        sourceRowIds: [sourceId],
        requestId,
      });
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      setRequestId(crypto.randomUUID());
      setSourceId("");
      setConfirmed(false);
      await onCombined(targetId);
    } finally {
      onBusyChange(false);
    }
  };

  return (
    <details className="rounded-lg border">
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
        Combine repeated visits or separate sign-in/out rows
      </summary>
      <div className="grid gap-3 border-t p-4 text-sm">
        <p className="text-muted-foreground">
          Choose two rows for the same volunteer. Original scans remain
          unchanged. Review the combined times before saving attendance.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {(["target", "source"] as const).map((kind) => (
            <NativeSelect
              key={kind}
              className="w-full"
              aria-label={kind === "target" ? "Keep row" : "Combine source row"}
              value={kind === "target" ? targetId : sourceId}
              onChange={(event) => {
                if (kind === "target") setTargetId(event.target.value);
                else setSourceId(event.target.value);
                setConfirmed(false);
                setRequestId(crypto.randomUUID());
              }}
            >
              <NativeSelectOption value="">
                {kind === "target" ? "Keep row…" : "Combine with row…"}
              </NativeSelectOption>
              {rows.map((row) => (
                <NativeSelectOption key={row.id} value={row.id}>
                  {rowLocation(row).line}: {row.name || row.email || "Unnamed"}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          ))}
        </div>
        <FieldLabel htmlFor="combine-confirmed">
          <Field orientation="horizontal">
            <Checkbox
              id="combine-confirmed"
              checked={confirmed}
              onCheckedChange={(checked) => setConfirmed(checked === true)}
            />
            <FieldContent>
              <FieldTitle>
                I checked that both rows belong to the same volunteer.
              </FieldTitle>
            </FieldContent>
          </Field>
        </FieldLabel>
        <div>
          <Button
            variant="outline"
            disabled={
              busy ||
              !confirmed ||
              !sourceId ||
              !targetId ||
              sourceId === targetId
            }
            onClick={combine}
          >
            Combine and review
          </Button>
        </div>
      </div>
    </details>
  );
}
