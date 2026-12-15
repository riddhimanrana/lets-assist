"use client";
import { safeConsole } from "@/lib/safe-console";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { Project } from "@/types";
import { formatBytes } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import type { DetectedPdfField } from "@/lib/waiver/pdf-field-detect";
import type { WaiverDefinitionInput } from "@/components/waiver/WaiverBuilderDialog";
import { WaiverDefinitionFull } from "@/types/waiver-definitions";
import {
  getWaiverDefinition,
  removeProjectWaiverPdf,
  saveWaiverDefinition,
  uploadProjectWaiverPdf,
} from "../actions";
import {
  ALLOWED_DOCUMENT_TYPES,
  ALLOWED_IMAGE_TYPES,
  MAX_COVER_IMAGE_SIZE,
} from "@/lib/projects/asset-limits";
import {
  storeProjectFile,
  storeProjectDocuments,
} from "@/lib/projects/asset-upload";
import {
  linkProjectUploadedAssets,
  removeProjectAsset,
} from "../../create/server/assets";
import { MAX_WAIVER_PDF_SIZE } from "./edit-project-form";

/**
 * Uploads that save immediately, outside the main form: the cover image,
 * supporting documents, and the project's waiver PDF and its field setup.
 */
export function useEditProjectMedia(project: Project) {
  const router = useRouter();
  const [uploadingCoverImage, setUploadingCoverImage] = useState(false);
  const [uploadingDocuments, setUploadingDocuments] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewDocName, setPreviewDocName] = useState<string>("Document");
  const [previewDocType, setPreviewDocType] = useState<string>("");
  const totalDocumentsSize = (project.documents ?? []).reduce(
    (sum, doc) => sum + (doc.size || 0),
    0,
  );
  const busy = useRef({ cover: false, document: false });
  const [waiverPdfUploading, setWaiverPdfUploading] = useState(false);
  const [waiverPdfError, setWaiverPdfError] = useState<string | null>(null);
  const [waiverPdfValidation, setWaiverPdfValidation] = useState<{
    hasSignatureFields: boolean;
    warnings: string[];
  } | null>(null);
  const waiverPdfInputRef = useRef<HTMLInputElement | null>(null);

  // Waiver Builder State
  const [waiverBuilderOpen, setWaiverBuilderOpen] = useState(false);
  const [waiverDefinition, setWaiverDefinition] =
    useState<WaiverDefinitionFull | null>(null);
  const [lastDetectedFields, setLastDetectedFields] = useState<
    DetectedPdfField[]
  >([]);
  const [waiverPdfUrl, setWaiverPdfUrl] = useState<string | null>(
    project.waiver_pdf_url ?? null,
  );

  // Fetch waiver definition if exists
  useEffect(() => {
    async function fetchDefinition() {
      if (waiverPdfUrl) {
        try {
          const result = await getWaiverDefinition(project.id);
          if (result.success && result.definition) {
            setWaiverDefinition(result.definition);
          }
        } catch (error) {
          safeConsole.error("Error fetching waiver definition:", error);
        }
      }
    }
    fetchDefinition();
  }, [project.id, waiverPdfUrl]);

  // Handler for saving waiver definition
  const handleWaiverSave = async (definition: WaiverDefinitionInput) => {
    const loadingToast = toast.loading("Saving waiver configuration...");
    try {
      const result = await saveWaiverDefinition(project.id, definition);
      if (result.success) {
        // Fetch the saved definition to update local state
        const updatedResult = await getWaiverDefinition(project.id);
        if (updatedResult.success && updatedResult.definition) {
          setWaiverDefinition(updatedResult.definition);
        }
        setWaiverBuilderOpen(false);
        toast.dismiss(loadingToast);
        toast.success("Waiver configuration saved successfully");
      } else {
        throw new Error(result.error || "Failed to save waiver configuration");
      }
    } catch (error) {
      safeConsole.error("Error saving waiver definition:", error);
      toast.dismiss(loadingToast);
      toast.error("Failed to save waiver configuration");
    }
  };

  // Media & Documents handlers
  const validateImage = (file: File): boolean => {
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      toast.error("Invalid image type. Please use JPEG, PNG, or WebP");
      return false;
    }
    if (file.size > MAX_COVER_IMAGE_SIZE) {
      toast.error(
        `Image too large. Maximum size is ${formatBytes(MAX_COVER_IMAGE_SIZE)}`,
      );
      return false;
    }
    return true;
  };

  const validateWaiverPdf = async (file: File) => {
    setWaiverPdfError(null);

    if (file.type !== "application/pdf") {
      setWaiverPdfError("Please upload a PDF file.");
      return null;
    }

    if (file.size > MAX_WAIVER_PDF_SIZE) {
      setWaiverPdfError(
        `File size must be less than ${formatBytes(MAX_WAIVER_PDF_SIZE)}.`,
      );
      return null;
    }

    try {
      const arrayBuffer = await file.slice(0, 5).arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      const header = String.fromCharCode(...bytes.slice(0, 5));

      if (header !== "%PDF-") {
        setWaiverPdfError("Invalid PDF file.");
        return null;
      }

      const { detectPdfWidgets } =
        await import("@/lib/waiver/pdf-field-detect");
      const detectionResult = await detectPdfWidgets(file);

      // Store detected fields for builder
      if (detectionResult.success) {
        setLastDetectedFields(detectionResult.fields);
      } else {
        setLastDetectedFields([]);
      }

      const warnings: string[] = [];

      if (!detectionResult.success) {
        // PDF.js failed, but we have fallback detection result
        warnings.push("Could not fully analyze PDF structure.");
        if (detectionResult.errors) {
          warnings.push(...detectionResult.errors);
        }
      }

      if (!detectionResult.hasSignatureFields) {
        warnings.push(
          "No signature fields detected. Volunteers will sign electronically alongside the PDF.",
        );
      } else if (detectionResult.success && detectionResult.fields.length > 0) {
        const sigFields = detectionResult.fields.filter(
          (f) => f.fieldType === "signature",
        );
        warnings.push(
          `Detected ${sigFields.length} signature field(s) and ${detectionResult.fields.length - sigFields.length} other form field(s) across ${detectionResult.pageCount} page(s).`,
        );
      }

      const validation = {
        hasSignatureFields: detectionResult.hasSignatureFields,
        warnings,
      };
      setWaiverPdfValidation(validation);
      return validation;
    } catch (error) {
      safeConsole.error("Error validating waiver PDF:", error);
      setWaiverPdfError("Error reading PDF file. Please try again.");
      return null;
    }
  };

  const handleCoverImageChange = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busy.current.cover || !validateImage(file)) return;
    busy.current.cover = true;
    setUploadingCoverImage(true);
    const toastId = toast.loading("Uploading cover image…");
    try {
      const coverImageUrl = await storeProjectFile(
        createClient(),
        project.id,
        "project-images",
        file,
      );
      const result = await linkProjectUploadedAssets(project.id, {
        coverImageUrl,
        expectedCoverImageUrl: project.cover_image_url ?? null,
      });
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      toast.success("Cover image saved");
    } catch {
      toast.error(
        "Could not confirm the cover image. Check the project before retrying.",
      );
    } finally {
      toast.dismiss(toastId);
      busy.current.cover = false;
      setUploadingCoverImage(false);
      router.refresh();
    }
  };

  const handleDocumentUpload = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length || busy.current.document) return;
    if (
      files.some(
        (file) =>
          !ALLOWED_DOCUMENT_TYPES.includes(file.type) ||
          !file.size ||
          file.name.length > 255,
      )
    ) {
      toast.error("Choose supported, non-empty files with shorter names.");
      return;
    }
    busy.current.document = true;
    setUploadingDocuments(true);
    const toastId = toast.loading("Uploading documents…");
    try {
      const stored = await storeProjectDocuments(
        createClient(),
        project.id,
        files,
        project.documents ?? [],
      );
      if (!stored.documents) {
        toast.error(stored.error);
        return;
      }
      const result = await linkProjectUploadedAssets(project.id, {
        documents: stored.documents,
      });
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      toast.success("Project documents saved");
    } catch {
      toast.error(
        "Could not confirm the documents. You can retry the same files.",
      );
    } finally {
      toast.dismiss(toastId);
      busy.current.document = false;
      setUploadingDocuments(false);
      router.refresh();
    }
  };

  async function detach(kind: "document" | "cover", url?: string | null) {
    if (!url || busy.current[kind]) return;
    const pending =
      kind === "document" ? setUploadingDocuments : setUploadingCoverImage;
    busy.current[kind] = true;
    pending(true);
    try {
      const result = await removeProjectAsset(project.id, kind, url);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      if (result.removedFromStorage)
        toast.success(
          kind === "cover" ? "Cover image removed" : "Document removed",
        );
      else
        toast.info(
          "Removed from this project. The file may still be available at its original link.",
        );
    } catch {
      toast.error(
        "Could not confirm file removal. Check the project before retrying.",
      );
    } finally {
      busy.current[kind] = false;
      pending(false);
      router.refresh();
    }
  }
  const removeCoverImage = () => detach("cover", project.cover_image_url);
  const handleDeleteDocument = (url: string) => detach("document", url);

  const uploadingWaiver = useRef(false);
  const handleWaiverPdfUpload = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    if (!file || uploadingWaiver.current) return;
    uploadingWaiver.current = true;
    setWaiverPdfUploading(true);
    const loadingToast = toast.loading("Checking waiver PDF…");

    try {
      const validation = await validateWaiverPdf(file);
      if (!validation) return;
      toast.loading("Uploading waiver PDF…", { id: loadingToast });
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error("Failed to read file"));
        reader.readAsDataURL(file);
      });

      const result = await uploadProjectWaiverPdf(
        project.id,
        dataUrl,
        file.name,
      );
      if (result.error) {
        throw new Error(result.error);
      }

      if (result.waiverPdfUrl) {
        setWaiverPdfUrl(result.waiverPdfUrl);
        // Automatically open builder after upload
        setWaiverBuilderOpen(true);
      }

      toast.success("Waiver PDF uploaded successfully");
      router.refresh();
    } catch (error) {
      safeConsole.error("Upload waiver PDF error:", error);
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : "Failed to upload waiver PDF",
      );
    } finally {
      toast.dismiss(loadingToast);
      uploadingWaiver.current = false;
      setWaiverPdfUploading(false);
      if (waiverPdfInputRef.current) {
        waiverPdfInputRef.current.value = "";
      }
    }
  };

  const handleRemoveWaiverPdf = async () => {
    setWaiverPdfUploading(true);
    const loadingToast = toast.loading("Removing waiver PDF...");

    try {
      const result = await removeProjectWaiverPdf(project.id);
      if (result.error) {
        throw new Error(result.error);
      }

      setWaiverPdfUrl(null);
      setWaiverDefinition(null);
      setLastDetectedFields([]);

      toast.dismiss(loadingToast);
      toast.success("Waiver PDF removed");
      setWaiverPdfValidation(null);
      router.refresh();
    } catch (error) {
      safeConsole.error("Remove waiver PDF error:", error);
      toast.dismiss(loadingToast);
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : "Failed to remove waiver PDF",
      );
    } finally {
      setWaiverPdfUploading(false);
    }
  };

  const openPreview = (
    url: string,
    fileName: string = "Document",
    fileType: string = "",
  ) => {
    setPreviewDoc(url);
    setPreviewDocName(fileName);
    setPreviewDocType(fileType);
    setPreviewOpen(true);
  };

  const isPreviewable = (type: string) => {
    return type.includes("pdf") || type.includes("image");
  };

  return {
    uploadingCoverImage,
    uploadingDocuments,
    previewDoc,
    previewOpen,
    setPreviewOpen,
    previewDocName,
    previewDocType,
    totalDocumentsSize,
    waiverPdfUploading,
    waiverPdfError,
    waiverPdfValidation,
    waiverPdfInputRef,
    waiverBuilderOpen,
    setWaiverBuilderOpen,
    waiverDefinition,
    lastDetectedFields,
    waiverPdfUrl,
    handleWaiverSave,
    handleCoverImageChange,
    removeCoverImage,
    handleDocumentUpload,
    handleWaiverPdfUpload,
    handleRemoveWaiverPdf,
    handleDeleteDocument,
    openPreview,
    isPreviewable,
  };
}

export type EditProjectMedia = ReturnType<typeof useEditProjectMedia>;
