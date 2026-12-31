import { describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createInitialEventFormState } from "@/hooks/use-event-form";

// Render the real final step, without loading inactive editors or invoking server actions.
mock.module("./BasicInfo", () => ({ default: () => null }));
mock.module("./VerificationSettings", () => ({ default: () => null }));
mock.module("./CreateHeader", () => ({ CreateHeader: () => null }));
mock.module("next/navigation", () => ({ useRouter: () => ({}) }));
mock.module("./actions", () => ({
  autoSaveDraft: () => {},
  consumePublishedDraft: () => {},
  saveProjectAsNewDraft: () => {},
  createProject: () => {},
  publishWaiverStagedProject: () => {},
  uploadWaiverPdf: () => {},
  finalizeProject: () => {},
  checkProfanity: () => {},
  linkProjectUploadedAssets: () => {},
}));
mock.module("../[id]/actions", () => ({ saveWaiverDefinition: () => {} }));
const { default: ProjectCreator } = await import("./ProjectCreator");

const adminOrg = "fictional-admin-org";
function finalStep(organizationId?: string) {
  const draft = createInitialEventFormState({ organizationId });
  draft.step = 5;
  draft.schedule.oneTime.date = "2099-12-02";
  draft.outreachAudiences = ["attendees"];
  return renderToStaticMarkup(
    <ProjectCreator
      creationSessionId="fixture-creation"
      initialDraftData={draft}
      initialOrgOptions={[
        { id: adminOrg, name: "Admin chapter", role: "admin" },
        { id: "staff-org", name: "Staff chapter", role: "staff" },
      ]}
    />,
  );
}

describe("audience choices while creating a project", () => {
  test("a restored organization draft cannot accept clicks before its controls are ready", () => {
    const buttons =
      finalStep(adminOrg).match(/<button\b[^>]*>[\s\S]*?<\/button>/gu) ?? [];
    for (const name of ["Back", "Create project"]) {
      const button = buttons.find((html) => html.includes(name + "</button>"));
      expect(button).toMatch(/^<button\b[^>]*\sdisabled(?:=|\s|>)/u);
    }
  });

  test("an admin sees their choices before publishing and cannot submit a campaign from the wizard", () => {
    const html = finalStep(adminOrg);
    expect(html).toContain("Email volunteers");
    expect(html).toContain("Current members");
    expect(html).toContain("Previous attendees");
    expect(html).toContain("Imported contact list");
    expect(html).toMatch(
      /<input(?=[^>]*checked="")(?=[^>]*value="attendees")[^>]*>/u,
    );
    expect(html).not.toContain("/outreach");
    expect(html).toContain("Create project");
  });
  test("personal, staff and no longer authorized draft scopes keep the ordinary publish flow", () => {
    for (const org of [undefined, "staff-org", "former-org"]) {
      const html = finalStep(org);
      expect(html).toContain("Create project");
      expect(html).not.toContain("Email volunteers");
    }
  });
});
