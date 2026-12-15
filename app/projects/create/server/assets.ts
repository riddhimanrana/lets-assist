"use server";
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { canUserManageProject } from "../../[id]/server/access-helpers";
import {
  ALLOWED_DOCUMENT_TYPES,
  ALLOWED_IMAGE_TYPES,
  MAX_COVER_IMAGE_SIZE,
  MAX_DOCUMENT_SIZE,
  MAX_DOCUMENTS_COUNT,
  projectDocumentLimit,
  type UploadedProjectDocument,
} from "@/lib/projects/asset-limits";
import {
  projectDocument,
  storeProjectFile,
  type ProjectAssetBucket,
} from "@/lib/projects/asset-upload";

type Assets = {
  coverImageUrl?: string;
  expectedCoverImageUrl?: string | null;
  documents?: UploadedProjectDocument[];
};
type DB = Awaited<ReturnType<typeof createClient>>;
type AssetRow = {
  id: string;
  creator_id: string;
  organization_id: string | null;
  can_be_managed_by_staff?: boolean | null;
  cover_image_url: string | null;
  documents: UploadedProjectDocument[] | null;
};

const linkFailure = {
  error: "Uploaded files could not be attached to the project.",
};
const conflict = {
  error: "Project files changed. Refresh the project and try again.",
};

async function authorizeAssets(projectId: string) {
  const { user, error, requiresMfa } = await getAuthUser({
    sensitive: true,
    checkMfa: true,
  });
  if (error || !user || requiresMfa)
    return { error: "You must be logged in to upload files." } as const;
  const db = await createClient();
  const load = async () => {
    const { data, error } = await db
      .from("projects")
      .select(
        "id,creator_id,organization_id,can_be_managed_by_staff,cover_image_url,documents",
      )
      .eq("id", projectId)
      .single();
    if (error || !data || data.id !== projectId) return null;
    return data as AssetRow;
  };
  const row = await load();
  if (!row) return { error: "Project not found." } as const;
  if (!(await canUserManageProject(db, row, user.id)))
    return {
      error: "You don't have permission to update this project.",
    } as const;
  return { db, row, load } as const;
}
type Session = Extract<Awaited<ReturnType<typeof authorizeAssets>>, { db: DB }>;

// Use only the storage client's own canonical URL, with this project's
// precise bucket and prefix. A matching filename on another host, a nested
// key or a cloned project's link is never authority to delete an object.
function ownedKey(
  db: DB,
  id: string,
  bucket: ProjectAssetBucket,
  url: unknown,
) {
  if (typeof url !== "string" || url.length > 2048) return null;
  const key = url.slice(url.lastIndexOf("/") + 1);
  if (
    key.length > 255 ||
    !key.startsWith("project_" + id + "_") ||
    !/^[A-Za-z0-9._-]+$/u.test(key)
  )
    return null;
  return db.storage.from(bucket).getPublicUrl(key).data.publicUrl === url
    ? key
    : null;
}

// Validate metadata for new links once per action. In particular a client
// cannot turn a missing object or an understated byte count into a receipt.
async function matchesUpload(
  db: DB,
  id: string,
  bucket: ProjectAssetBucket,
  url: string,
  doc?: UploadedProjectDocument,
) {
  const key = ownedKey(db, id, bucket, url);
  if (!key) return false;
  try {
    const { data, error } = await db.storage.from(bucket).info(key);
    if (error || !data || data.name !== key || data.isDeleteMarker)
      return false;
    const size = data.size ?? data.metadata?.size;
    const type = (data.contentType ?? data.metadata?.mimetype)
      ?.split(";", 1)[0]
      .trim()
      .toLowerCase();
    if (!type || !size || !Number.isSafeInteger(size) || size <= 0)
      return false;
    return doc
      ? size === doc.size && type === doc.type
      : size <= MAX_COVER_IMAGE_SIZE && ALLOWED_IMAGE_TYPES.includes(type);
  } catch {
    return false;
  }
}

// Compatibility actions and direct browser uploads use the same immutable keys
// and compare-and-set attachment. A lost reply never authorizes a delete.
async function storeEncodedFile(
  projectId: string,
  encoded: string,
  name: string,
  cover: boolean,
  declared?: string,
) {
  const session = await authorizeAssets(projectId);
  if (!session.db) return { error: session.error };
  const limit = cover ? MAX_COVER_IMAGE_SIZE : MAX_DOCUMENT_SIZE;
  if (
    typeof encoded !== "string" ||
    encoded.length > 4 * Math.ceil(limit / 3) + 128
  )
    return { error: "Invalid project file." };
  const comma = encoded.indexOf(",");
  const type = /^data:([^;,]+);base64$/u.exec(encoded.slice(0, comma))?.[1];
  if (
    !type ||
    (declared && type !== declared) ||
    !(cover ? ALLOWED_IMAGE_TYPES : ALLOWED_DOCUMENT_TYPES).includes(type)
  )
    return { error: "Invalid project file type." };
  const body = encoded.slice(comma + 1);
  const bytes = Buffer.from(body, "base64");
  if (
    !bytes.length ||
    bytes.length > limit ||
    bytes.toString("base64") !== body
  )
    return { error: "Invalid project file." };
  try {
    const file = new File([bytes], name, { type });
    const url = await storeProjectFile(
      session.db,
      projectId,
      cover ? "project-images" : "project-documents",
      file,
    );
    const document = projectDocument(file, url);
    const result = await linkUploads(
      session,
      cover
        ? {
            coverImageUrl: url,
            expectedCoverImageUrl: session.row.cover_image_url,
          }
        : { documents: [document] },
    );
    return "error" in result ? result : { success: true, url, document };
  } catch {
    return { error: "Could not confirm the file upload. Try again." };
  }
}

export async function uploadCoverImage(projectId: string, imageBase64: string) {
  if (!imageBase64) return { success: true };
  const result = await storeEncodedFile(projectId, imageBase64, "cover", true);
  return "error" in result ? result : { success: true, url: result.url };
}
export async function uploadProjectDocument(
  projectId: string,
  documentBase64: string,
  fileName: string,
  fileType: string,
) {
  if (!documentBase64) return { success: true };
  const result = await storeEncodedFile(
    projectId,
    documentBase64,
    fileName,
    false,
    fileType,
  );
  return "error" in result
    ? result
    : { success: true, document: result.document };
}

export async function linkProjectUploadedAssets(
  projectId: string,
  assets: Assets,
) {
  const session = await authorizeAssets(projectId);
  if (!session.db) return { error: session.error };
  return linkUploads(session, assets);
}

async function linkUploads({ db, row, load }: Session, assets: Assets) {
  const projectId = row.id;
  if (
    !assets ||
    (assets.documents !== undefined &&
      (!Array.isArray(assets.documents) ||
        assets.documents.length > MAX_DOCUMENTS_COUNT))
  )
    return linkFailure;
  const urls = new Set<string>();
  const documents: UploadedProjectDocument[] = [];
  for (const doc of assets.documents ?? []) {
    if (
      !doc ||
      typeof doc.type !== "string" ||
      !ALLOWED_DOCUMENT_TYPES.includes(doc.type)
    )
      continue;
    if (
      typeof doc.name !== "string" ||
      !doc.name.trim() ||
      doc.name.length > 255 ||
      typeof doc.originalName !== "string" ||
      !doc.originalName.trim() ||
      doc.originalName.length > 255 ||
      !Number.isSafeInteger(doc.size) ||
      doc.size <= 0 ||
      !ownedKey(db, projectId, "project-documents", doc.url)
    )
      return linkFailure;
    if (urls.has(doc.url)) continue;
    urls.add(doc.url);
    const { name, originalName, type, size, url } = doc;
    documents.push({ name, originalName, type, size, url });
  }
  if (assets.documents?.length && !documents.length) return linkFailure;
  const cover = assets.coverImageUrl;
  if (cover !== undefined && !ownedKey(db, projectId, "project-images", cover))
    return linkFailure;

  // Rebuild a racing document append from the current row. A stale cover
  // replacement never overwrites somebody else's edit. A successful retry
  // can observe the desired state before issuing any mutation.
  const verified = new Set<string>();
  let current = row;
  const expectedCover =
    assets.expectedCoverImageUrl === undefined
      ? row.cover_image_url
      : assets.expectedCoverImageUrl;
  for (let pass = 0; pass <= 3; pass++) {
    const previous = current.documents ?? [];
    if (!Array.isArray(previous)) return linkFailure;
    const attached = new Set(previous.map((doc) => doc?.url));
    const missing = documents.filter((doc) => !attached.has(doc.url));
    const replace = cover !== undefined && current.cover_image_url !== cover;
    if (!missing.length && !replace) return { success: true };
    if (replace && current.cover_image_url !== expectedCover) return conflict;
    if (pass === 3) return linkFailure;
    const next = [...previous, ...missing];
    if (missing.length) {
      const problem = projectDocumentLimit(next);
      if (problem) return { error: problem };
    }
    const checks = missing
      .filter((doc) => !verified.has(doc.url))
      .map((doc) =>
        matchesUpload(db, projectId, "project-documents", doc.url, doc),
      );
    if (replace && !verified.has(cover))
      checks.push(matchesUpload(db, projectId, "project-images", cover));
    if (checks.length && !(await Promise.all(checks)).every(Boolean))
      return linkFailure;
    for (const doc of missing) verified.add(doc.url);
    if (replace) verified.add(cover);
    const update = {
      ...(replace ? { cover_image_url: cover } : {}),
      ...(missing.length ? { documents: next } : {}),
    };
    let write = db.from("projects").update(update).eq("id", projectId);
    if (missing.length)
      write =
        current.documents === null
          ? write.is("documents", null)
          : write.eq("documents", JSON.stringify(previous));
    if (replace)
      write =
        expectedCover === null
          ? write.is("cover_image_url", null)
          : write.eq("cover_image_url", expectedCover);
    const { error } = await write;
    if (error) return linkFailure;
    const stored = await load();
    if (!stored) return linkFailure;
    current = stored;
  }
  return linkFailure;
}

export async function removeProjectAsset(
  projectId: string,
  kind: "cover" | "document",
  url: string,
) {
  const session = await authorizeAssets(projectId);
  if (!session.db) return { error: session.error };
  const { db, row } = session;
  if (
    typeof url !== "string" ||
    !url ||
    (kind !== "document" && kind !== "cover")
  )
    return conflict;
  const cover = kind === "cover";
  const documents = row.documents ?? [];
  if (!Array.isArray(documents)) return conflict;
  if (
    cover
      ? row.cover_image_url !== url
      : !documents.some((doc) => doc?.url === url)
  )
    return conflict;
  const next = documents.filter((doc) => doc?.url !== url);
  const update = db
    .from("projects")
    .update(cover ? { cover_image_url: null } : { documents: next })
    .eq("id", projectId);
  const guarded = cover
    ? update.eq("cover_image_url", url)
    : update.eq("documents", JSON.stringify(documents));
  const { data, error } = await guarded
    .select("id,cover_image_url,documents")
    .maybeSingle();
  if (
    error ||
    data?.id !== projectId ||
    (cover
      ? data.cover_image_url !== null
      : !Array.isArray(data.documents) ||
        data.documents.some((doc: UploadedProjectDocument) => doc?.url === url))
  )
    return conflict;

  // A confirmed unlink is durable even if object cleanup fails. Migration 749
  // also protects references added after this response, including by clones.
  const bucket = cover ? "project-images" : "project-documents";
  const key = ownedKey(db, projectId, bucket, url);
  if (!key) return { success: true, removedFromStorage: false };
  try {
    const removal = await db.storage.from(bucket).remove([key]);
    return {
      success: true,
      removedFromStorage:
        !removal.error &&
        removal.data?.length === 1 &&
        removal.data[0].name === key,
    };
  } catch {
    return { success: true, removedFromStorage: false };
  }
}

// Keep the creation signature, while enforcing the same permission, bytes,
// publication lock and concurrent-edit checks as the editor.
export async function uploadWaiverPdf(
  projectId: string,
  pdfBase64: string,
  fileName: string,
) {
  const { uploadProjectWaiverPdf } =
    await import("../../[id]/server/waiver-assets");
  const result = await uploadProjectWaiverPdf(projectId, pdfBase64, fileName);
  if (!result.success) return { error: result.error };
  return { success: true, url: result.waiverPdfUrl };
}
