"use client";

import { useState } from "react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { OutreachAnnouncement } from "./OutreachAnnouncement";
import { OutreachImport } from "./OutreachImport";
import { OutreachHistory } from "./OutreachHistory";
import { useOutreachSession } from "./use-outreach-session";
import type {
  OutreachProject,
  OutreachAudience,
  OutreachScope,
} from "./outreach-form";

export function OutreachWorkspace({
  scope,
  initialProject,
  centsPerThousand,
  initialAudiences,
}: {
  scope: OutreachScope;
  initialProject?: OutreachProject;
  centsPerThousand: number | null;
  initialAudiences: OutreachAudience[];
}) {
  const [tab, setTab] = useState("compose");
  const [receipt, setReceipt] = useState("");
  const session = useOutreachSession(scope);
  function switchTab(next: string) {
    if (session.pending || next === tab) return;
    session.clearError();
    setReceipt("");
    setTab(next);
  }
  return (
    <Tabs value={tab} onValueChange={switchTab} className="grid min-w-0 gap-5">
      <TabsList className="max-w-full" aria-label="Email outreach">
        {(
          [
            ["compose", "Announcement"],
            ["contacts", "Contacts"],
            ["history", "History"],
          ] as const
        ).map(([key, label]) => (
          <TabsTrigger
            key={key}
            value={key}
            disabled={!!session.pending && tab !== key}
          >
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="compose" keepMounted className="min-w-0">
        <OutreachAnnouncement
          session={session}
          centsPerThousand={centsPerThousand}
          initialProject={initialProject}
          initialAudiences={initialAudiences}
          onQueued={(count, reviewed) => {
            const difference = reviewed - count;
            setReceipt(
              `${count} ${count === 1 ? "email" : "emails"} queued.` +
                (difference > 0
                  ? ` ${difference} from the preview no longer qualified or were already queued.`
                  : ""),
            );
            setTab("history");
          }}
        />
      </TabsContent>
      <TabsContent value="contacts" className="min-w-0">
        <OutreachImport session={session} />
      </TabsContent>
      <TabsContent value="history" className="min-w-0">
        {receipt && (
          <p role="status" className="mb-4 font-medium">
            {receipt}
          </p>
        )}
        {tab === "history" && (
          <OutreachHistory
            scope={scope}
            currentDraft={session.draft?.campaignId}
            resume={() => switchTab("compose")}
          />
        )}
      </TabsContent>
    </Tabs>
  );
}
