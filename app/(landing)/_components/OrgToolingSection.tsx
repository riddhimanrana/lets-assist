"use client";

import { CityApiSyncPluginTab, OrientationPluginTab } from "./DemoPluginTabs";
import {
  DemoPluginMarketplace,
  examplePlugins,
  initialPlugins,
} from "./DemoPluginMarketplace";
import { OrganizationPreview } from "@/components/organization/organization-preview";
import { DemoProjectDetails } from "./DemoProjectDetails";
import { useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Plug, ListChecks } from "lucide-react";
import OrganizationHeader from "@/components/organization/OrganizationHeader";
import OrganizationTabs from "@/components/organization/OrganizationTabs";
import type { OrganizationTabBehavior } from "@/types";

import {
  mockOrganization,
  mockMembers,
  buildOrganizationDemo,
} from "./organization-demo-data";
import { OrganizationDashboardDemo } from "./OrganizationDashboardDemo";

// The mock uses the phone section switcher, so the tab strip is never cut off.
const DEMO_NAVIGATION = { compactHeader: true, defaultTab: "reports" };

// Only the mock lives here. OrgToolingIntro renders the section, heading,
// features and links around it.
export default function OrgToolingSection({
  demoDateAnchor,
}: {
  demoDateAnchor: string;
}) {
  const {
    mockProjects,
    demoMemberHours,
    demoMemberDetails,
    demoReportSummary,
  } = useMemo(() => buildOrganizationDemo(demoDateAnchor), [demoDateAnchor]);
  const [plugins, setPlugins] = useState(initialPlugins);
  const demoPluginTabs: OrganizationTabBehavior[] = [];
  const park = mockProjects.find((project) => project.id === "#p6");
  if (plugins.city === "active" && park)
    demoPluginTabs.push({
      value: "san-ramon-api",
      label: examplePlugins.city.title,
      icon: <Plug className="size-4" />,
      content: (
        <CityApiSyncPluginTab project={park} updated={plugins.updated} />
      ),
    });
  if (plugins.welcome === "active")
    demoPluginTabs.push({
      value: "welcome-example",
      label: examplePlugins.welcome.title,
      icon: <ListChecks className="size-4" />,
      content: <OrientationPluginTab />,
    });
  const marketplace = (
    <DemoPluginMarketplace plugins={plugins} onChange={setPlugins} />
  );
  const [tab, selectTab] = useState(DEMO_NAVIGATION.defaultTab);
  // "View all" unmounts its own button. Keep keyboard users in the preview
  // without moving focus when they use the tabs or mobile menu directly.
  const focusProjects = useRef(false);
  const viewAllProjects = () => {
    focusProjects.current = true;
    selectTab("projects");
  };
  const projectsPanel = (panel: HTMLDivElement | null) => {
    if (!panel || !focusProjects.current) return;
    focusProjects.current = false;
    panel.focus();
  };
  const [currentProject, openProject] = useState<string | null>(null);

  return (
    <OrganizationPreview
      value={{ tab, selectTab, openProject, viewAllProjects, projectsPanel }}
    >
      <div className="relative mx-auto mt-12 w-full max-w-6xl">
        <div className="relative rounded-2xl border bg-card shadow-(--card-shadow)">
          <div className="p-4 sm:p-6">
            <OrganizationHeader
              organization={mockOrganization}
              userRole="admin"
              memberCount={mockMembers.length}
              demoActions={
                <Dialog>
                  <DialogTrigger render={<Button variant="outline" />}>
                    Preview invitations
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Invite your team</DialogTitle>
                      <DialogDescription>
                        In a real organization, admins can invite people in
                        three ways.
                      </DialogDescription>
                    </DialogHeader>
                    <dl className="grid gap-4">
                      <div>
                        <dt className="font-medium">Join code</dt>
                        <dd className="text-muted-foreground">
                          Share a short code with volunteers at a meeting.
                        </dd>
                      </div>
                      <div>
                        <dt className="font-medium">Staff link</dt>
                        <dd className="text-muted-foreground">
                          Give a trusted coordinator a link to join as staff.
                        </dd>
                      </div>
                      <div>
                        <dt className="font-medium">Email invitation</dt>
                        <dd className="text-muted-foreground">
                          Invite a specific person and choose their role.
                        </dd>
                      </div>
                    </dl>
                  </DialogContent>
                </Dialog>
              }
              headingLevel={2}
            />
            <div className="mt-6">
              <OrganizationTabs
                organization={mockOrganization}
                members={mockMembers}
                projects={mockProjects}
                userRole="admin"
                currentUserId={mockMembers[0].user_id}
                reportSummary={demoReportSummary}
                organizationCreatedLabel="January 1, 2025"
                demoReportsContent={
                  <OrganizationDashboardDemo
                    summary={demoReportSummary}
                    plugins={plugins}
                    marketplace={marketplace}
                  />
                }
                demoAdminToolsContent={marketplace}
                pluginTabs={demoPluginTabs}
                pluginNavigationOverrides={DEMO_NAVIGATION}
                demoMemberHours={demoMemberHours}
                demoMemberDetails={demoMemberDetails}
              />
            </div>
          </div>
        </div>
      </div>
      <DemoProjectDetails
        project={mockProjects.find((project) => project.id === currentProject)}
        totals={demoReportSummary.projectTotals.find(
          (record) => record.id === currentProject,
        )}
        onClose={() => openProject(null)}
      />
    </OrganizationPreview>
  );
}
