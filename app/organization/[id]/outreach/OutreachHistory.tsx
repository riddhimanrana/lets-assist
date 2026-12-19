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
import { adminOutreachData, type OutreachScope } from "./outreach-form";

type HistoryResult = Awaited<ReturnType<typeof getOutreachHistory>>;

export function OutreachHistory({
  scope,
  currentDraft,
  resume,
}: {
  scope: OutreachScope;
  currentDraft?: string;
  resume: () => void;
}) {
  const [result, setResult] = useState<HistoryResult | null>(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let current = true;
    setResult(null);
    getOutreachHistory(adminOutreachData(scope))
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
  }, [scope, refresh]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Announcement history</h2>
        </CardTitle>
        <CardDescription>
          The last 30 previews and confirmations. Provider acceptance means the
          provider received an email for processing. Delivery is counted
          separately.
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
          <>
            {!result.data.workerEnabled &&
              result.data.campaigns.some((c) => c.queuedCount > 0) && (
                <p role="status" className="text-muted-foreground mb-4 text-sm">
                  Dispatch is paused. Pending emails will wait in the queue.
                </p>
              )}
            <ul className="divide-y">
              {result.data.campaigns.map((c) => (
                <li
                  key={c.campaignId}
                  className="grid min-w-0 gap-2 py-4 first:pt-0 last:pb-0 [overflow-wrap:anywhere]"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="break-words text-sm font-medium">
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
                  {c.status === "draft" && (
                    <div className="flex flex-wrap items-center gap-3">
                      <p className="text-muted-foreground text-sm">
                        Nothing queued from this preview.
                      </p>
                      {c.campaignId === currentDraft && (
                        <Button variant="outline" size="sm" onClick={resume}>
                          Return to review
                        </Button>
                      )}
                    </div>
                  )}
                  {c.status === "queued" && (
                    <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                      {[
                        ["Pending", c.queuedCount],
                        ["Provider accepted", c.acceptedCount],
                        ["Delivered", c.deliveredCount],
                        ["Suppressed", c.suppressedCount],
                        ["Failed", c.failedCount],
                        ["Outcome unknown", c.unknownCount],
                      ].map(([label, count]) => (
                        <div key={label} className="flex gap-1">
                          <dt>{label}</dt>
                          <dd className="font-semibold tabular-nums">
                            {count}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}
