export async function createWaiverAnalysisRequest(
  file: File,
  requestKey = globalThis.crypto.randomUUID(),
) {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    await file.arrayBuffer(),
  );
  const contentDigest = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const body = new FormData();
  body.append("file", file);

  return {
    body,
    headers: {
      "Idempotency-Key": requestKey,
      "X-Waiver-Content-SHA256": contentDigest,
    },
  };
}

/** Matches the analysis route's own upload limit. */
export const MAX_WAIVER_ANALYSIS_BYTES = 20 * 1024 * 1024;

/**
 * The edit page has no local file, only the stored PDF the builder already
 * renders. Read those same bytes so AI scan goes through the normal upload
 * request; the analysis route still applies its own auth and quota checks.
 */
export async function loadStoredWaiverPdf(
  pdfUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<File> {
  const response = await fetchImpl(pdfUrl, { cache: "no-store" });
  if (!response.ok) throw new Error("The stored waiver PDF could not be read.");
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > MAX_WAIVER_ANALYSIS_BYTES)
    throw new Error("The stored waiver PDF is too large to analyze.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_WAIVER_ANALYSIS_BYTES)
    throw new Error("The stored waiver PDF is too large to analyze.");
  const signature = String.fromCharCode(...bytes.subarray(0, 5));
  if (signature !== "%PDF-")
    throw new Error("The stored waiver file is not a PDF.");
  const path = new URL(pdfUrl, "http://localhost").pathname;
  const name = decodeURIComponent(path.split("/").pop() || "") || "waiver.pdf";
  return new File([bytes], name.endsWith(".pdf") ? name : "waiver.pdf", {
    type: "application/pdf",
  });
}
