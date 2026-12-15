export const MAX_COVER_IMAGE_SIZE = 5 * 1024 * 1024;
export const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024;
export const MAX_DOCUMENTS_COUNT = 5;
export const ALLOWED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/jpg",
];
export const ALLOWED_DOCUMENT_TYPES = [
  ...ALLOWED_IMAGE_TYPES,
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
];

export type UploadedProjectDocument = {
  name: string;
  originalName: string;
  type: string;
  size: number;
  url: string;
};

export function projectDocumentLimit(documents: readonly { size: number }[]) {
  if (documents.length > MAX_DOCUMENTS_COUNT)
    return `Maximum ${MAX_DOCUMENTS_COUNT} documents allowed`;
  let bytes = 0;
  for (const item of documents) {
    if (!Number.isSafeInteger(item?.size) || item.size < 0)
      return "Could not verify the size of an existing document.";
    bytes += item.size;
  }
  return bytes > MAX_DOCUMENT_SIZE
    ? "Total document size limit exceeded"
    : null;
}
