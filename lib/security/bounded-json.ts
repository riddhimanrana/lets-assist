export class JsonBodyError extends Error {
  constructor(readonly code: "invalid" | "too_large") {
    super(code);
    this.name = "JsonBodyError";
  }
}

export async function readBoundedJson(
  request: Request,
  maxBytes: number,
): Promise<unknown> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    if (!/^\d+$/u.test(declaredLength)) {
      throw new JsonBodyError("invalid");
    }
    if (Number(declaredLength) > maxBytes) {
      throw new JsonBodyError("too_large");
    }
  }

  if (!request.body) throw new JsonBodyError("invalid");

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        void reader.cancel("JSON body exceeded the byte limit").catch(() => {});
        throw new JsonBodyError("too_large");
      }
      if (value.byteLength) chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new JsonBodyError("invalid");
  }
}
