// Each scenario runs in a child process to keep mocked browser boundaries local.
import assert from "node:assert/strict";
import { mock } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PaperScanBatchView } from "./PaperSignupsClient";

type ButtonProps = {
  children: ReactNode;
  disabled?: boolean;
  onClick?: () => void | Promise<void>;
};
const buttons: ButtonProps[] = [];
const errors: string[] = [];
const requests: Array<{ url: string; body: unknown }> = [];
const recoveryFilters: Array<[string, unknown]> = [];
let reloads = 0;
let cameraInputs = 0;
let selectFiles: ((files: File[]) => void | Promise<void>) | undefined;
let uploads = 0;
let startedFresh = false;
const extracted: PaperScanBatchView[] = [];
const scenario = process.argv[2];

if (scenario !== "before-hydration") {
  mock.module("@/hooks/useHydrated", () => ({ useHydrated: () => true }));
}

mock.module("@/components/ui/button", () => ({
  Button: (props: ButtonProps) => {
    buttons.push(props);
    return <button disabled={props.disabled}>{props.children}</button>;
  },
}));
mock.module("@/components/projects/paper-signup/PaperScanCameraInput", () => ({
  PaperScanCameraInput: (props: {
    onFiles: NonNullable<typeof selectFiles>;
  }) => {
    selectFiles = props.onFiles;
    cameraInputs++;
    return <input aria-label="Add photos" type="file" />;
  },
}));
mock.module("@/components/projects/paper-signup/useImageDownscale", () => ({
  drawPaperPhotoPreview: () => {},
  downscaleImageFiles: (files: File[]) => {
    if (scenario === "automatic")
      return Promise.resolve(files.map((file) => ({ file })));
    throw new Error("A saved scan must not compress or upload photos again");
  },
}));
mock.module("./actions", () => ({
  createPaperScanBatch: () => {
    if (scenario === "automatic")
      return Promise.resolve({ batchId: "fresh-batch" });
    throw new Error("A saved scan must not create another batch");
  },
  queueOrphanedPaperScanUploads: () => {
    throw new Error("Registered photos must never be queued for deletion");
  },
}));
mock.module("sonner", () => ({
  toast: {
    error: (message: string) => errors.push(message),
    success: () => {},
    warning: () => {},
  },
}));
mock.module("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => {
      assert.equal(table, "project_paper_scan_batches");
      const query = {
        select: (columns: string) => {
          assert.equal(columns, "status");
          return query;
        },
        eq: (column: string, value: unknown) => {
          recoveryFilters.push([column, value]);
          return query;
        },
        maybeSingle: async () => ({
          data: { status: scenario === "refused" ? "failed" : "review" },
          error: null,
        }),
      };
      return query;
    },
    storage: {
      from: () => {
        if (scenario === "automatic")
          return {
            upload: async () => {
              uploads++;
              return { error: null };
            },
          };
        throw new Error("Retry must not touch stored photo objects");
      },
    },
  }),
}));

Object.defineProperty(globalThis, "window", {
  value: {
    setTimeout: (callback: () => void, ms: number) => {
      if (ms === 1000) {
        queueMicrotask(callback);
        return 0;
      }
      return setTimeout(callback, ms);
    },
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    location: {
      replace: (url: string) => {
        assert.equal(
          url,
          "/projects/fictional-project/paper-signups?batch=saved-batch",
        );
        reloads++;
      },
      reload: () => {
        reloads++;
      },
    },
  },
  configurable: true,
});
Object.defineProperty(globalThis, "fetch", {
  value: async (url: string, init: RequestInit) => {
    assert.equal(init.method, "POST");
    assert.ok(init.signal instanceof AbortSignal);
    requests.push({ url, body: JSON.parse(String(init.body)) });
    if (scenario === "lost-response")
      throw new Error("Fictional response lost after server success");
    if (scenario === "refused")
      return Response.json(
        { error: "No readable attendance rows were found." },
        { status: 422 },
      );
    if (scenario === "partial")
      return Response.json({
        rowCount: 2,
        imagesProcessed: 1,
        // A page the backup reader read, a doubtful page reported twice, a
        // page from another session's sheet, and a code that is not a page.
        warnings: [
          "image_0_fallback",
          "image_1_illegible",
          "image_1_no_rows",
          "image_3_other_session",
          "image_5_escalated",
        ],
      });
    return Response.json({ rowCount: 2, imagesProcessed: 2 });
  },
  configurable: true,
});
const { CaptureStep } = await import("./CaptureStep");
const batch: PaperScanBatchView = {
  id: "saved-batch",
  scheduleId: "oneTime",
  status: "draft",
  imageCount: 2,
};
// The page passes persisted failed status through to the client view.
if (scenario === "failed" || scenario === "refused") batch.status = "failed";
if (scenario === "empty") batch.imageCount = 0;
if (scenario === "different-slot") batch.scheduleId = "other-slot";
if (scenario === "extracting") batch.status = "extracting";
const slot = {
  id: "oneTime",
  aliases: ["oneTime", "0", "default"],
  label: "Fictional session",
  windowStartsAt: 0,
  windowEndsAt: 3600000,
};
if (scenario === "oneTime-alias") batch.scheduleId = "default";
if (scenario === "multiDay-alias") {
  slot.id = "2026-09-20-0-0";
  slot.aliases = [slot.id, "2026-09-20-0", "0-0", "day-0-slot-0"];
  batch.scheduleId = "0-0";
}
if (scenario === "role-alias") {
  slot.id = "Setup";
  slot.aliases = ["Setup", "role-0"];
  batch.scheduleId = "role-0";
}
const markup = renderToStaticMarkup(
  <CaptureStep
    projectId="fictional-project"
    slot={slot}
    existingBatch={scenario === "automatic" ? null : batch}
    onBack={() => {}}
    onUseNewPhotos={() => {
      startedFresh = true;
    }}
    onExtracted={(result) => extracted.push(result)}
  />,
);
const retry = buttons.find((button) =>
  renderToStaticMarkup(<>{button.children}</>).includes("Retry scan"),
);
if (scenario === "automatic") {
  assert.ok(selectFiles);
  const page = new File(["fictional"], "sheet.jpg", { type: "image/jpeg" });
  await Promise.all([selectFiles([page, page]), selectFiles([page])]);
  assert.equal(uploads, 1);
  assert.deepEqual(requests, [
    { url: "/api/ai/scan-signup-sheet", body: { batchId: "fresh-batch" } },
  ]);
  assert.equal(extracted[0]?.id, "fresh-batch");
} else if (scenario === "before-hydration") {
  assert.ok(retry, "The server should render the saved scan");
  assert.ok(buttons.length >= 3);
  assert.ok(buttons.every((button) => button.disabled));
} else if (scenario === "empty" || scenario === "different-slot") {
  assert.equal(retry, undefined);
  assert.equal(cameraInputs, 1);
  assert.ok(markup.includes("Scan your attendance sheet"));
  assert.ok(markup.includes("Choose a clear photo of each page."));
  assert.equal(requests.length, 0);
} else if (scenario === "extracting") {
  assert.equal(retry, undefined);
  assert.equal(cameraInputs, 0);
  assert.ok(markup.includes("Reading the uploaded sheet"));
  assert.equal(requests.length, 0);
} else {
  assert.ok(
    retry,
    "Saved draft and failed batches need an explicit retry action",
  );
  assert.equal(retry.disabled, false, "Retry does not require local photos");
  assert.equal(
    cameraInputs,
    0,
    "Saved retry should not ask for another upload",
  );
  assert.ok(markup.includes("2 uploaded photos are saved"));
  const useNew = buttons.find((button) =>
    renderToStaticMarkup(<>{button.children}</>).includes(
      "Start with new photos",
    ),
  );
  assert.ok(useNew?.onClick);
  useNew.onClick();
  assert.equal(startedFresh, true);
  assert.equal(requests.length, 0);
  assert.ok(retry.onClick);
  await retry.onClick();
  assert.deepEqual(requests, [
    { url: "/api/ai/scan-signup-sheet", body: { batchId: "saved-batch" } },
  ]);
  if (scenario === "lost-response" || scenario === "refused") {
    assert.equal(extracted.length, 0);
    assert.equal(errors.length, 1);
    assert.equal(
      reloads,
      1,
      "Recovery reloads authoritative saved batch state",
    );
    assert.deepEqual(recoveryFilters, [
      ["id", "saved-batch"],
      ["project_id", "fictional-project"],
    ]);
  } else {
    assert.deepEqual(extracted, [
      {
        id: "saved-batch",
        scheduleId: batch.scheduleId,
        status: "review",
        imageCount: 2,
        ...(scenario === "partial" ? { pagesNeedingReview: [1, 2, 4] } : {}),
      },
    ]);
    assert.equal(errors.length, 0);
    assert.equal(reloads, 0);
  }
}
