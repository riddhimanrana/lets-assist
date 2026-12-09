"use client";

import { useState } from "react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { OutreachAnnouncement } from "./OutreachAnnouncement";
import { OutreachImport } from "./OutreachImport";
import { OutreachHistory } from "./OutreachHistory";
import type { OutreachProject } from "./outreach-form";
import type { OutreachAudience } from "./outreach-form";

export function OutreachWorkspace({
  organizationId,
  initialProject,
  centsPerThousand,
  initialAudiences,
}: {
  organizationId: string;
  initialProject?: OutreachProject;
  centsPerThousand: number | null;
  initialAudiences: OutreachAudience[];
}) {
  const [tab, setTab] = useState("compose");
  const [receipt, setReceipt] = useState("");
  return (
    <Tabs value={tab} onValueChange={setTab} className="grid min-w-0 gap-5">
      <TabsList className="max-w-full" aria-label="Email outreach">
        <TabsTrigger value="compose">Announcement</TabsTrigger>
        <TabsTrigger value="contacts">Contacts</TabsTrigger>
        <TabsTrigger value="history">History</TabsTrigger>
      </TabsList>
      <TabsContent value="compose">
        <OutreachAnnouncement
          organizationId={organizationId}
          centsPerThousand={centsPerThousand}
          initialProject={initialProject}
          initialAudiences={initialAudiences}
          onQueued={(count) => {
            setReceipt(`${count} ${count === 1 ? "email" : "emails"} queued.`);
            setTab("history");
          }}
        />
      </TabsContent>
      <TabsContent value="contacts">
        <OutreachImport organizationId={organizationId} />
      </TabsContent>
      <TabsContent value="history">
        {receipt && (
          <p role="status" className="mb-4 font-medium">
            {receipt}
          </p>
        )}
        {tab === "history" && (
          <OutreachHistory organizationId={organizationId} />
        )}
      </TabsContent>
    </Tabs>
  );
}
