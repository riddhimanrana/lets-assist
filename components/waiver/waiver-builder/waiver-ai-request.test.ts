import { createHash } from "node:crypto";

import { describe, expect, test } from "bun:test";

import {
  createWaiverAnalysisRequest,
  loadStoredWaiverPdf,
  MAX_WAIVER_ANALYSIS_BYTES,
} from "./waiver-ai-request";

describe("createWaiverAnalysisRequest", () => {
  test("binds a stable request key to the uploaded PDF digest", async () => {
    const file = new File(["waiver-pdf"], "waiver.pdf", {
      type: "application/pdf",
    });

    const request = await createWaiverAnalysisRequest(
      file,
      "018f47f2-b63a-7f2a-9d9e-8f0c5b6a7c8d",
    );

    expect(request.headers).toEqual({
      "Idempotency-Key": "018f47f2-b63a-7f2a-9d9e-8f0c5b6a7c8d",
      "X-Waiver-Content-SHA256": createHash("sha256")
        .update("waiver-pdf")
        .digest("hex"),
    });
    const uploaded = request.body.get("file");
    expect(uploaded).toBeInstanceOf(File);
    expect(uploaded).toMatchObject({
      name: "waiver.pdf",
      type: "application/pdf",
      size: 10,
    });
    expect(await (uploaded as File).text()).toBe("waiver-pdf");
  });
});

describe("loadStoredWaiverPdf", () => {
  const url =
    "http://127.0.0.1:54321/storage/v1/object/public/waiver-uploads/project_waivers/p/1_fictional%20waiver.pdf";
  const respond = (body: BodyInit, init: ResponseInit = {}): typeof fetch =>
    (async () =>
      new Response(body, { status: 200, ...init })) as unknown as typeof fetch;

  test("returns the stored bytes as a PDF file for the normal analysis request", async () => {
    const requested: Array<[string, RequestInit | undefined]> = [];
    const file = await loadStoredWaiverPdf(url, (async (
      input: string,
      init?: RequestInit,
    ) => {
      requested.push([input, init]);
      return new Response("%PDF-1.7 fictional");
    }) as unknown as typeof fetch);
    expect(requested).toEqual([[url, { cache: "no-store" }]]);
    expect(file.name).toBe("1_fictional waiver.pdf");
    expect(file.type).toBe("application/pdf");
    expect(await file.text()).toBe("%PDF-1.7 fictional");
    const request = await createWaiverAnalysisRequest(file, "key");
    expect(request.headers["X-Waiver-Content-SHA256"]).toBe(
      createHash("sha256").update("%PDF-1.7 fictional").digest("hex"),
    );
  });

  test("refuses failed reads, non-PDF bytes and oversized files", async () => {
    await expect(
      loadStoredWaiverPdf(url, respond("nope", { status: 403 })),
    ).rejects.toThrow("could not be read");
    await expect(
      loadStoredWaiverPdf(url, respond("<html>not a pdf</html>")),
    ).rejects.toThrow("not a PDF");
    await expect(
      loadStoredWaiverPdf(
        url,
        respond("%PDF-", {
          headers: {
            "content-length": String(MAX_WAIVER_ANALYSIS_BYTES + 1),
          },
        }),
      ),
    ).rejects.toThrow("too large");
  });
});
