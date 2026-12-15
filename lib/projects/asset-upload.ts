import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ALLOWED_DOCUMENT_TYPES,
  ALLOWED_IMAGE_TYPES,
  MAX_COVER_IMAGE_SIZE,
  MAX_DOCUMENT_SIZE,
  projectDocumentLimit,
} from "./asset-limits";

export type ProjectAssetBucket = "project-images" | "project-documents";

const fileExtension: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "docx",
  "text/plain": "txt",
};

// Match the existing creation keys for the same file on retry, including
// .jpeg. Never use a filename or an untrusted suffix as a storage path.
export async function projectAssetKey(
  projectId: string,
  bucket: ProjectAssetBucket,
  file: File,
) {
  const cover = bucket === "project-images";
  if (
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu.test(projectId) ||
    !(cover ? ALLOWED_IMAGE_TYPES : ALLOWED_DOCUMENT_TYPES).includes(
      file.type,
    ) ||
    !file.name.trim() ||
    file.name.length > 255 ||
    !file.size ||
    file.size > (cover ? MAX_COVER_IMAGE_SIZE : MAX_DOCUMENT_SIZE)
  )
    throw new Error("Invalid project file.");
  const extension =
    file.type === "image/jpeg" && /\.jpeg$/iu.test(file.name)
      ? "jpeg"
      : fileExtension[file.type];
  const identity = new Blob([file.name, "\0", file.type, "\0", file]);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    await identity.arrayBuffer(),
  );
  const key = Array.from(new Uint8Array(digest, 0, 16), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `project_${projectId}_${cover ? "cover_" : ""}${key}.${extension}`;
}

function alreadyStored(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const result = error as {
    statusCode?: unknown;
    status?: unknown;
    error?: unknown;
    message?: unknown;
  };
  return (
    result.error === "Duplicate" ||
    result.error === "ResourceAlreadyExists" ||
    (String(result.statusCode ?? result.status) === "409" &&
      /already exists|duplicate/i.test(String(result.message ?? "")))
  );
}

type StorageClient = Pick<SupabaseClient, "storage">;

async function prepareFile(
  db: StorageClient,
  projectId: string,
  bucket: ProjectAssetBucket,
  file: File,
) {
  const key = await projectAssetKey(projectId, bucket, file);
  const storage = db.storage.from(bucket);
  const url = storage.getPublicUrl(key).data.publicUrl;
  return {
    file,
    url,
    store: async () => {
      const { error } = await storage.upload(key, file, {
        contentType: file.type,
        cacheControl: "3600",
        upsert: false,
      });
      if (error && !alreadyStored(error)) throw error;
      return url;
    },
  };
}

export async function storeProjectFile(
  db: StorageClient,
  projectId: string,
  bucket: ProjectAssetBucket,
  file: File,
) {
  const prepared = await prepareFile(db, projectId, bucket, file);
  return prepared.store();
}

// Hash the bounded selection before counting existing links against the limit.
// The server rechecks both the object metadata and the current project row.
export async function storeProjectDocuments(
  db: StorageClient,
  projectId: string,
  files: File[],
  existing: readonly { url: string; size: number }[],
) {
  const invalid = projectDocumentLimit(files);
  if (invalid) return { error: invalid };
  const batch = await Promise.all(
    files.map((file) => prepareFile(db, projectId, "project-documents", file)),
  );
  const unique = [...new Map(batch.map((item) => [item.url, item])).values()];
  const linked = new Set(existing.map((item) => item.url));
  const missing = unique.filter((item) => !linked.has(item.url));
  const problem = projectDocumentLimit([
    ...existing,
    ...missing.map((item) => item.file),
  ]);
  if (problem) return { error: problem };
  const results = await Promise.allSettled(missing.map((item) => item.store()));
  if (results.some((result) => result.status === "rejected"))
    return {
      error: "Could not confirm the documents. You can retry the same files.",
    };
  return {
    documents: unique.map((item) => projectDocument(item.file, item.url)),
  };
}

export function projectDocument(file: File, url: string) {
  return {
    name: file.name,
    originalName: file.name,
    type: file.type,
    size: file.size,
    url,
  };
}
