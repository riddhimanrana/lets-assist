import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ComponentProps } from "react";
import { WaiverBuilderSidebar } from "./WaiverBuilderSidebar";

test("the field summary includes custom signature and contact placements on a flat PDF", () => {
  const bounds = { x: 50, y: 400, width: 150, height: 18 };
  const roles = ["volunteer", "guardian"];
  const placements: ComponentProps<
    typeof WaiverBuilderSidebar
  >["customPlacements"] = roles.map((role, index) => ({
    id: role,
    label: role,
    fieldType: "signature",
    signerRoleKey: role,
    required: index === 0,
    pageIndex: 0,
    rect: { ...bounds, y: bounds.y + index * 30 },
  }));
  placements.push({
    ...placements[1],
    id: "guardian_phone",
    label: "Guardian phone",
    fieldType: "phone",
    rect: { ...bounds, y: 460 },
  });
  const noop = () => {};
  const html = renderToStaticMarkup(
    <WaiverBuilderSidebar
      activeTab="fields"
      setActiveTab={noop}
      detectedFields={[]}
      fieldMappings={{}}
      setFieldMappings={noop}
      signers={roles.map((role, index) => ({
        roleKey: role,
        label: role,
        required: index === 0,
        orderIndex: index,
      }))}
      setSigners={noop}
      customPlacements={placements}
      setCustomPlacements={noop}
      highlightedField={null}
      setHighlightedField={noop}
      setSelectedPlacementId={noop}
      viewerMode="edit"
      setViewerMode={noop}
    />,
  );
  expect(html).toMatch(/data-testid="waiver-summary-signature-fields"[^>]*>2</);
  expect(html).toMatch(/data-testid="waiver-summary-other-fields"[^>]*>1</);
  expect(html).not.toContain("No signature fields detected");
  expect(html).not.toContain("no contact fields found");
});
