"use client";

import type { Dispatch, SetStateAction } from "react";

import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { DetectedPdfField } from "@/lib/waiver/pdf-field-detect";
import { FieldListPanel, type FieldMapping } from "../FieldListPanel";
import type { CustomPlacement } from "../PdfViewerWithOverlay";
import { SignaturePlacementsEditor } from "../SignaturePlacementsEditor";
import {
  SignerRolesEditor,
  type WaiverDefinitionSignerInput,
} from "../SignerRolesEditor";

type ViewerMode = "view" | "add-signature" | "edit";

type Props = {
  activeTab: string;
  setActiveTab: Dispatch<SetStateAction<string>>;
  detectedFields: DetectedPdfField[];
  fieldMappings: Record<string, FieldMapping>;
  setFieldMappings: Dispatch<SetStateAction<Record<string, FieldMapping>>>;
  signers: WaiverDefinitionSignerInput[];
  setSigners: Dispatch<SetStateAction<WaiverDefinitionSignerInput[]>>;
  customPlacements: CustomPlacement[];
  setCustomPlacements: Dispatch<SetStateAction<CustomPlacement[]>>;
  highlightedField: DetectedPdfField | null;
  setHighlightedField: Dispatch<SetStateAction<DetectedPdfField | null>>;
  selectedPlacementId?: string;
  setSelectedPlacementId: Dispatch<SetStateAction<string | undefined>>;
  viewerMode: ViewerMode;
  setViewerMode: Dispatch<SetStateAction<ViewerMode>>;
};

export function WaiverBuilderSidebar(props: Props) {
  const {
    activeTab,
    setActiveTab,
    detectedFields,
    fieldMappings,
    setFieldMappings,
    signers,
    setSigners,
    customPlacements,
    setCustomPlacements,
    highlightedField,
    setHighlightedField,
    selectedPlacementId,
    setSelectedPlacementId,
    viewerMode,
    setViewerMode,
  } = props;

  const fields = [...detectedFields, ...customPlacements];
  const signatureCount = fields.filter(
    (field) => field.fieldType === "signature",
  ).length;

  return (
    <div className="h-full flex flex-col bg-background min-h-0">
      <Tabs
        value={activeTab}
        onValueChange={setActiveTab}
        className="flex-1 flex flex-col min-h-0"
      >
        <TabsList className="w-full justify-start h-auto px-2 py-1.5 sm:p-1 bg-muted/50 rounded-none border-b gap-1">
          <TabsTrigger
            value="signers"
            className="flex-1 py-2 text-xs sm:py-2.5 sm:text-sm"
          >
            1. Signers
          </TabsTrigger>
          <TabsTrigger
            value="fields"
            className="flex-1 py-2 text-xs sm:py-2.5 sm:text-sm"
          >
            2. Fields & signatures
          </TabsTrigger>
        </TabsList>

        <div className="flex-1 overflow-hidden min-h-0">
          <TabsContent
            value="signers"
            className="h-full m-0 p-3 sm:p-4 md:p-5 overflow-auto"
          >
            <div className="text-xs sm:text-sm text-muted-foreground mb-3 pb-3 border-b">
              Define roles that must sign this waiver (e.g., Volunteer, Parent,
              Guardian).
            </div>
            <SignerRolesEditor signers={signers} onSignersChange={setSigners} />
            <div className="mt-5 pt-4 border-t">
              <Button
                className="w-full"
                onClick={() => setActiveTab("fields")}
                variant="outline"
              >
                Next: Configure Fields
              </Button>
            </div>
          </TabsContent>

          <TabsContent value="fields" className="h-full m-0 overflow-auto">
            <div className="p-3 sm:p-4 md:p-5 space-y-5 sm:space-y-6">
              {/* Section 1: Detected Fields */}
              <div>
                <h3 className="text-sm font-semibold mb-2 flex items-center gap-2">
                  Waiver fields
                  <span className="text-xs font-normal text-muted-foreground ml-auto bg-muted px-2 py-0.5 rounded-full">
                    {fields.length}
                  </span>
                </h3>

                {/* Detection Summary Block */}
                <div className="bg-muted/30 p-3 rounded-md mb-4 text-xs border">
                  <div className="grid grid-cols-2 gap-2 mb-2">
                    <div className="flex flex-col">
                      <span className="text-muted-foreground">
                        Signer Roles
                      </span>
                      <span
                        className="font-medium"
                        data-testid="waiver-summary-signer-roles"
                      >
                        {signers.length}
                      </span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-muted-foreground">
                        Signature Fields
                      </span>
                      <span
                        className="font-medium"
                        data-testid="waiver-summary-signature-fields"
                      >
                        {signatureCount}
                      </span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-muted-foreground">
                        Other Fields
                      </span>
                      <span
                        className="font-medium"
                        data-testid="waiver-summary-other-fields"
                      >
                        {fields.length - signatureCount}
                      </span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-muted-foreground">
                        Custom Placements
                      </span>
                      <span
                        className="font-medium"
                        data-testid="waiver-summary-custom-placements"
                      >
                        {customPlacements.length}
                      </span>
                    </div>
                  </div>
                </div>

                <h4 className="text-sm font-semibold mb-2">
                  Embedded PDF fields
                </h4>
                <p className="text-xs text-muted-foreground mb-4">
                  Assign each embedded signature field to its signer.
                </p>

                {detectedFields.length > 0 ? (
                  <div className="border rounded-md max-h-88 sm:max-h-96 overflow-auto">
                    <FieldListPanel
                      detectedFields={detectedFields}
                      fieldMappings={fieldMappings}
                      signers={signers}
                      onFieldMappingChange={(key, mapping) =>
                        setFieldMappings((prev) => ({
                          ...prev,
                          [key]: mapping,
                        }))
                      }
                      onFieldClick={(field) => {
                        setHighlightedField(field);
                      }}
                      highlightedField={highlightedField}
                    />
                  </div>
                ) : (
                  <div className="text-sm text-muted-foreground border rounded-md p-4 text-center bg-muted/20">
                    This PDF has no embedded form fields.
                  </div>
                )}
              </div>

              <Separator />

              {/* Section 2: Custom Placements */}
              <div>
                <h3 className="text-sm font-semibold mb-2 flex items-center gap-2">
                  Custom Field Placements
                  <span className="text-xs font-normal text-muted-foreground ml-auto bg-muted px-2 py-0.5 rounded-full">
                    {customPlacements.length}
                  </span>
                </h3>
                <p className="text-xs text-muted-foreground mb-4">
                  Place labeled boxes, then choose type, signer, and e-sign
                  details.
                </p>

                <div className="border rounded-md max-h-96 sm:max-h-112 overflow-auto p-2">
                  <SignaturePlacementsEditor
                    placements={customPlacements}
                    signers={signers}
                    onPlacementsChange={setCustomPlacements}
                    onAddPlacement={() => setViewerMode("add-signature")}
                    selectedPlacementId={selectedPlacementId}
                    onSelectPlacement={(id) => {
                      setSelectedPlacementId(id);
                      setHighlightedField(null);
                    }}
                    isAddingPlacement={viewerMode === "add-signature"}
                  />
                </div>
              </div>
            </div>
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
