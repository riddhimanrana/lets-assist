"use client";
import { safeConsole } from "@/lib/safe-console";

import { useState } from "react";
import { toast } from "sonner";

import { createClient as createBrowserSupabaseClient } from "@/lib/supabase/client";

import { linkProjectUploadedAssets } from "./actions";

export type UploadStatus =
  "idle" | "uploading" | "processing" | "error" | "done";

import {
  MAX_COVER_IMAGE_SIZE,
  MAX_DOCUMENT_SIZE,
  type UploadedProjectDocument,
} from "@/lib/projects/asset-limits";
import { storeProjectFile, projectDocument } from "@/lib/projects/asset-upload";

/**
 * Files the server has confirmed as attached, and the project they belong to.
 * A retry of the same attempt skips them without sending their bytes again.
 * Keyed by the File object, so a file picked again is a new entry.
 */
const confirmedAttachments = new WeakMap<File, string>();

/**
 * The cover image and supporting documents picked on the last step, and the
 * direct-to-storage upload that runs after the project row exists.
 *
 * The upload can be run again for the same project. Files already attached are
 * left alone, files already stored are not stored twice, and nothing is removed
 * from storage here, because a link whose answer was lost may have succeeded.
 */
export function useProjectFileUploads() {
  // File handling states
  const [coverImage, setCoverImage] = useState<File | null>(null);
  const [documents, setDocuments] = useState<File[]>([]);
  const [coverImageUploadState, setCoverImageUploadState] =
    useState<UploadStatus>("idle");
  const [documentUploadStates, setDocumentUploadStates] = useState<
    Record<string, UploadStatus>
  >({});

  // Improved function to check file sizes before upload
  const validateFileSize = (file: File, maxSize: number): boolean => {
    if (file.size > maxSize) {
      toast.error(`File ${file.name} exceeds the maximum size limit`);
      return false;
    }
    return true;
  };

  const getUploadKey = (file: File) =>
    `${file.name}-${file.size}-${file.lastModified}`;

  const uploadProjectFiles = async (projectId: string) => {
    if (!coverImage && documents.length === 0) {
      return { hasErrors: false };
    }

    const supabase = createBrowserSupabaseClient();
    const isAttached = (file: File) =>
      confirmedAttachments.get(file) === projectId;
    let hasErrors = false;
    let coverImageUrl: string | undefined;
    const uploadedDocuments: UploadedProjectDocument[] = [];
    const pendingDocumentFiles: File[] = [];

    const setDocumentStates = (files: File[], status: UploadStatus) =>
      setDocumentUploadStates((current) => {
        const next = { ...current };
        for (const file of files) next[getUploadKey(file)] = status;
        return next;
      });

    const coverAttached = coverImage ? isAttached(coverImage) : false;
    setCoverImageUploadState(coverAttached ? "done" : "idle");
    setDocumentUploadStates(
      Object.fromEntries(
        documents.map((document) => [
          getUploadKey(document),
          (isAttached(document) ? "done" : "idle") as UploadStatus,
        ]),
      ),
    );

    if (coverImage && !coverAttached) {
      if (validateFileSize(coverImage, MAX_COVER_IMAGE_SIZE)) {
        setCoverImageUploadState("uploading");
        try {
          coverImageUrl = await storeProjectFile(
            supabase,
            projectId,
            "project-images",
            coverImage,
          );
          setCoverImageUploadState("processing");
        } catch (error) {
          safeConsole.error("Cover image upload failed:", error);
          setCoverImageUploadState("error");
          hasErrors = true;
        }
      } else {
        setCoverImageUploadState("error");
        hasErrors = true;
      }
    }

    for (const document of documents) {
      if (isAttached(document)) continue;

      if (!validateFileSize(document, MAX_DOCUMENT_SIZE)) {
        setDocumentStates([document], "error");
        hasErrors = true;
        continue;
      }

      setDocumentStates([document], "uploading");

      try {
        const url = await storeProjectFile(
          supabase,
          projectId,
          "project-documents",
          document,
        );
        uploadedDocuments.push(projectDocument(document, url));
        pendingDocumentFiles.push(document);

        setDocumentStates([document], "processing");
      } catch (error) {
        safeConsole.error(
          `Document upload failed for ${document.name}:`,
          error,
        );
        setDocumentStates([document], "error");
        hasErrors = true;
      }
    }

    if (coverImageUrl || uploadedDocuments.length > 0) {
      const markLinkFailed = () => {
        if (coverImageUrl) setCoverImageUploadState("error");
        setDocumentStates(pendingDocumentFiles, "error");
      };

      let linkResult: Awaited<ReturnType<typeof linkProjectUploadedAssets>>;
      try {
        linkResult = await linkProjectUploadedAssets(projectId, {
          coverImageUrl,
          documents: uploadedDocuments,
        });
      } catch (error) {
        // No answer does not mean nothing was attached. The stored files stay,
        // and the next attempt finds them under the same keys.
        markLinkFailed();
        throw error;
      }

      if ("error" in linkResult && linkResult.error) {
        hasErrors = true;
        markLinkFailed();
      } else {
        if (coverImage && coverImageUrl) {
          confirmedAttachments.set(coverImage, projectId);
          setCoverImageUploadState("done");
        }
        for (const file of pendingDocumentFiles) {
          confirmedAttachments.set(file, projectId);
        }
        setDocumentStates(pendingDocumentFiles, "done");
      }
    }

    return { hasErrors };
  };

  return {
    setCoverImage,
    setDocuments,
    coverImageUploadState,
    setCoverImageUploadState,
    documentUploadStates,
    setDocumentUploadStates,
    getUploadKey,
    uploadProjectFiles,
  };
}
