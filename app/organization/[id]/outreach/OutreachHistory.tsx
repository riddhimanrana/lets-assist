"use client";

import { useState, useEffect } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardAction,
} from "@/components/ui/card";
import { getOutreachHistory } from "./actions";
import { outreachData } from "./outreach-form";

type HistoryResult = Awaited<ReturnType<typeof getOutreachHistory>>;

export function OutreachHistory({
  organizationId,
}: {
  organizationId: string;
}) {
  const [result, setResult] = useState<HistoryResult | null>(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let current = true;
    setResult(null);
    getOutreachHistory(outreachData(organizationId))
      .then((data) => {
        if (current) setResult(data);
      })
      .catch(() => {
        if (current)
          setResult({
            ok: false,
            error: "Could not load announcement history.",
          });
      });
    return () => {
      current = false;
    };
  }, [organizationId, refresh]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Announcement history</h2>
        </CardTitle>
        <CardDescription>
          Includes the 30 most recent drafts and announcements. A confirmed
          announcement is queued for sending. Check Delivered for email
          receipts.
        </CardDescription>
        <CardAction>
          <Button
            size="icon"
            variant="outline"
            aria-label="Refresh history"
            disabled={!result}
            onClick={() => setRefresh((n) => n + 1)}
          >
            <RefreshCw aria-hidden="true" />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {!result ? (
          <p role="status">Loading announcements…</p>
        ) : !result.ok ? (
          <p role="alert">{result.error}</p>
        ) : result.data.campaigns.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No announcements yet. Preview an event announcement to create a
            draft.
          </p>
        ) : (
          <ul className="divide-y">
            {result.data.campaigns.map((c) => (
              <li
                key={c.campaignId}
                className="grid gap-2 py-4 first:pt-0 last:pb-0"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-medium wrap-anywhere">
                    {c.subject}
                  </h3>
                  <Badge variant={c.status === "draft" ? "neutral" : "info"}>
                    {c.status === "draft" ? "Draft" : "Confirmed"}
                  </Badge>
                </div>
                <p className="text-muted-foreground text-xs">
                  <time dateTime={c.createdAt}>
                    {new Date(c.createdAt).toLocaleString()}
                  </time>{" "}
                  · {c.recipientCount} eligible at preview
                </p>
                {c.status === "queued" && (
                  <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                    {[
                      ["Queued", c.queuedCount],
                      ["Provider accepted", c.acceptedCount],
                      ["Delivered", c.deliveredCount],
                      ["Suppressed", c.suppressedCount],
                      ["Failed", c.failedCount],
                      ["Outcome unknown", c.unknownCount],
                    ].map(([label, count]) => (
                      <div key={label} className="flex gap-1">
                        <dt>{label}</dt>
                        <dd className="font-semibold tabular-nums">{count}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
