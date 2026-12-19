import { beforeEach, expect, mock, test } from "bun:test";

const projectId = "dab72100-0000-4000-8000-000000000001";
const otherProject = "dab72100-0000-4000-8000-000000000002";
const folder = "dab72100-0000-4000-8000-000000000003";
const cleanupToken = "dab72100-0000-4000-8000-000000000004";
const prefix = `paper_signups/${projectId}/${folder}/`;
const path = prefix + "0_page-A_1.jpg";
const writes: string[] = [];
const reads: string[] = [];
const queues: string[][] = [];
let storedToken: string;

const admin = {
  from(table: string) {
    return {
      insert(input: unknown) {
        writes.push(table);
        if (table === "project_paper_scan_batches") {
          expect(input).toMatchObject({ project_id: projectId });
          return {
            select: () => ({ single: async () => ({ data: { id: folder } }) }),
          };
        }
        expect(table).toBe("project_paper_scan_images");
        expect(input).toMatchObject([
          { project_id: projectId, object_path: path },
        ]);
        return { error: null };
      },
    };
  },
  storage: {
    from(bucket: string) {
      expect(bucket).toBe("paper-signup-scans");
      return {
        info: async (objectPath: string) => {
          reads.push(objectPath);
          return { data: { metadata: { cleanupToken: storedToken } } };
        },
      };
    },
  },
  rpc: async (name: string, input: { p_object_paths: string[] }) => {
    expect(name).toBe("queue_orphaned_paper_scan_uploads");
    queues.push(input.p_object_paths);
    return { data: { registered: false } };
  },
};

mock.module("./access", () => ({
  requirePaperScanAccess: async () => ({
    ok: true,
    admin,
    project: { id: projectId },
    userId: "organizer",
  }),
}));
mock.module("@/lib/auth/verified-action-user", () => ({
  verifiedActionUser: async () => ({ id: "organizer" }),
}));
mock.module("@/lib/supabase/admin", () => ({ getAdminClient: () => admin }));
mock.module("@/lib/attendance/challenge", () => ({
  getAttendanceScheduleWindow: () => ({}),
}));
mock.module("@/utils/project", () => ({ resolveScheduleId: () => "oneTime" }));
mock.module("@/lib/projects/hours-publication-email-service", () => ({
  drainPublicationEmails: mock(),
  loadDurablePublicationForRetry: mock(),
}));
mock.module("../hours/certificate-issuance", () => ({
  getPublishStateKey: mock(),
  issueCertificatesForSignups: mock(),
}));

const { createPaperScanBatch, queueOrphanedPaperScanUploads } =
  await import("./actions");
const batch = (objectPaths: string[], id = projectId) =>
  createPaperScanBatch({
    projectId: id,
    scheduleId: "oneTime",
    images: objectPaths.map((objectPath, sequence) => ({
      objectPath,
      sequence,
      byteSize: 128,
      contentType: "image/jpeg",
    })),
  });
const cleanup = (objectPaths: string[], id = projectId) =>
  queueOrphanedPaperScanUploads({ projectId: id, objectPaths, cleanupToken });

beforeEach(() => {
  writes.length = reads.length = queues.length = 0;
  storedToken = cleanupToken;
});

test("registration and orphan recovery accept the uploader’s project path", async () => {
  expect(await batch([path])).toEqual({ batchId: folder });
  expect(writes).toEqual([
    "project_paper_scan_batches",
    "project_paper_scan_images",
  ]);
  for (const extension of ["jpg", "jpeg", "png", "webp"]) {
    const object = prefix + "12_scan_2." + extension;
    expect(await cleanup([object])).toEqual({ success: true });
    expect(queues.at(-1)).toEqual([object]);
  }
});

test("reject a whole request before storage access or writes if any path is outside the project", async () => {
  for (const invalid of [
    path.replace(projectId, otherProject),
    path.replace(projectId, projectId + "0"),
    path.replace(folder, "other"),
    "nested/" + path,
    prefix + "../0_file.jpg",
    prefix + "0_file.jpg/extra",
    prefix + "0_file.jpg?dl",
    prefix + "file.png",
    prefix + "3_photo.pdf",
    path + "\n",
  ]) {
    expect(await batch([path, invalid])).toEqual({
      error: "One or more uploaded photos are not valid for this project.",
    });
    expect(await cleanup([path, invalid])).toEqual({
      error: "Invalid scan cleanup path.",
    });
  }
  expect(writes).toEqual([]);
  expect(reads).toEqual([]);
  expect(queues).toEqual([]);
});

test("reject a non-UUID project before checking a path", async () => {
  expect(await batch([path], "not.a.project")).toEqual({
    error: "Invalid scan batch request.",
  });
  expect(await cleanup([path], "not.a.project")).toEqual({
    error: "Invalid scan cleanup request.",
  });
  expect(writes).toEqual([]);
  expect(reads).toEqual([]);
});

test("a matching project path alone never authorizes cleanup", async () => {
  storedToken = otherProject;
  expect(await cleanup([path])).toEqual({
    error: "Could not verify the uploaded photos for cleanup.",
  });
  expect(reads).toEqual([path]);
  expect(queues).toEqual([]);
});
