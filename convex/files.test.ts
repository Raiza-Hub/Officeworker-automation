import { convexTest } from "convex-test";
import { beforeEach, describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const identityA = { subject: "user_a", name: "Alice", email: "a@example.com" };
const identityB = { subject: "user_b", name: "Bob", email: "b@example.com" };

const MB = 1024 * 1024;

async function createWorkflow(
  t: ReturnType<typeof convexTest>,
  identity: typeof identityA,
) {
  const asUser = t.withIdentity(identity);
  return await asUser.mutation(api.workflows.create, { name: "Flow" });
}

describe("files", () => {
  let t: ReturnType<typeof convexTest>;
  let workflowId: Id<"workflows">;

  beforeEach(async () => {
    t = convexTest(schema, modules);
    workflowId = await createWorkflow(t, identityA);
  });

  it("presigns a direct upload and records a pending first version", async () => {
    const asA = t.withIdentity(identityA);
    const result = await asA.action(api.filesActions.createUpload, {
      workflowId,
      nodeId: "node_file1",
      name: "scores.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      size: 12 * MB,
    });

    expect(result.version).toBe(1);
    expect(result.uploadUrl).toContain(
      `https://test-bucket.test-account.r2.cloudflarestorage.com/`,
    );
    expect(result.uploadUrl).toContain("X-Amz-Signature=");
    expect(result.uploadUrl).toContain("scores.xlsx");

    const record = await asA.query(api.files.listForNode, {
      workflowId,
      nodeId: "node_file1",
    });
    expect(record).not.toBeNull();
    expect(record!.name).toBe("scores.xlsx");
    expect(record!.latestVersion).toBe(1);
    expect(record!.latest.status).toBe("pending");
    expect(record!.latest.size).toBe(12 * MB);
  });

  it("rejects files above the 50 MB cap with a clear error", async () => {
    const asA = t.withIdentity(identityA);
    await expect(
      asA.action(api.filesActions.createUpload, {
        workflowId,
        nodeId: "node_file1",
        name: "huge.zip",
        mimeType: "application/zip",
        size: 51 * MB,
      }),
    ).rejects.toThrow(/50 MB/i);
  });

  it("creates a new version linked to the previous one on re-upload (append-only lineage)", async () => {
    const asA = t.withIdentity(identityA);
    const first = await asA.action(api.filesActions.createUpload, {
      workflowId,
      nodeId: "node_file1",
      name: "scores.xlsx",
      mimeType: "application/octet-stream",
      size: 1 * MB,
    });
    await asA.mutation(api.files.completeUpload, { versionId: first.versionId });

    const second = await asA.action(api.filesActions.createUpload, {
      workflowId,
      nodeId: "node_file1",
      name: "scores-v2.xlsx",
      mimeType: "application/octet-stream",
      size: 2 * MB,
    });

    expect(second.fileId).toBe(first.fileId);
    expect(second.version).toBe(2);

    const record = await asA.query(api.files.listForNode, {
      workflowId,
      nodeId: "node_file1",
    });
    expect(record!.latestVersion).toBe(2);
    expect(record!.latest.versionId).toBe(second.versionId);
    expect(record!.latest.derivedFrom).toBe(first.versionId);
    expect(record!.latest.status).toBe("pending");

    // The original version row is untouched (append-only).
    const all = await asA.query(api.files.listVersions, { fileId: first.fileId });
    expect(all).toHaveLength(2);
    const original = all.find((v) => v.version === 1)!;
    expect(original.status).toBe("uploaded");
    expect(original.derivedFrom).toBeUndefined();
  });

  it("resolves the latest uploaded version for downstream steps", async () => {
    const asA = t.withIdentity(identityA);
    const first = await asA.action(api.filesActions.createUpload, {
      workflowId,
      nodeId: "node_file1",
      name: "scores.xlsx",
      mimeType: "application/octet-stream",
      size: 1 * MB,
    });
    await asA.mutation(api.files.completeUpload, { versionId: first.versionId });

    // Second version still pending — latest *uploaded* version must resolve.
    await asA.action(api.filesActions.createUpload, {
      workflowId,
      nodeId: "node_file1",
      name: "scores-v2.xlsx",
      mimeType: "application/octet-stream",
      size: 2 * MB,
    });

    const latest = await asA.query(internal.files.getLatestVersion, {
      fileId: first.fileId,
    });
    expect(latest).not.toBeNull();
    expect(latest!.version).toBe(1);
    expect(latest!.status).toBe("uploaded");
  });

  it("returns a presigned download URL only for the owner", async () => {
    const asA = t.withIdentity(identityA);
    const upload = await asA.action(api.filesActions.createUpload, {
      workflowId,
      nodeId: "node_file1",
      name: "scores.xlsx",
      mimeType: "application/octet-stream",
      size: 1 * MB,
    });
    await asA.mutation(api.files.completeUpload, { versionId: upload.versionId });

    const asB = t.withIdentity(identityB);
    await expect(
      asB.query(internal.files.getLatestVersion, { fileId: upload.fileId }),
    ).rejects.toThrow();
    await expect(
      asB.action(api.filesActions.getDownloadUrl, { fileId: upload.fileId }),
    ).rejects.toThrow();

    const url = await asA.action(api.filesActions.getDownloadUrl, {
      fileId: upload.fileId,
    });
    expect(url).toContain(
      `https://test-bucket.test-account.r2.cloudflarestorage.com/`,
    );
    expect(url).toContain("X-Amz-Signature=");
  });

  it("presigns a download for one specific older version (owner-checked)", async () => {
    const asA = t.withIdentity(identityA);
    const first = await asA.action(api.filesActions.createUpload, {
      workflowId,
      nodeId: "node_file1",
      name: "scores.xlsx",
      mimeType: "application/octet-stream",
      size: 1 * MB,
    });
    await asA.mutation(api.files.completeUpload, { versionId: first.versionId });
    const second = await asA.action(api.filesActions.createUpload, {
      workflowId,
      nodeId: "node_file1",
      name: "scores-v2.xlsx",
      mimeType: "application/octet-stream",
      size: 2 * MB,
    });
    await asA.mutation(api.files.completeUpload, { versionId: second.versionId });

    // An older version stays downloadable: its own object key is presigned.
    const url = await asA.action(api.filesActions.getVersionDownloadUrl, {
      fileId: first.fileId,
      versionId: first.versionId,
    });
    expect(url).toContain("X-Amz-Signature=");
    expect(url).toContain(`${first.fileId}-v1-`);

    // Non-owners cannot presign any version.
    const asB = t.withIdentity(identityB);
    await expect(
      asB.action(api.filesActions.getVersionDownloadUrl, {
        fileId: first.fileId,
        versionId: first.versionId,
      }),
    ).rejects.toThrow();

    // A version row from a different file is rejected.
    const other = await asA.action(api.filesActions.createUpload, {
      workflowId,
      nodeId: "node_file2",
      name: "other.xlsx",
      mimeType: "application/octet-stream",
      size: 1 * MB,
    });
    await expect(
      asA.action(api.filesActions.getVersionDownloadUrl, {
        fileId: first.fileId,
        versionId: other.versionId,
      }),
    ).rejects.toThrow();

    // Pending versions are not downloadable.
    const pending = await asA.action(api.filesActions.createUpload, {
      workflowId,
      nodeId: "node_file1",
      name: "scores-v3.xlsx",
      mimeType: "application/octet-stream",
      size: 3 * MB,
    });
    await expect(
      asA.action(api.filesActions.getVersionDownloadUrl, {
        fileId: first.fileId,
        versionId: pending.versionId,
      }),
    ).rejects.toThrow(/not available/i);
  });

  it("refuses a download URL for a version that never completed uploading", async () => {
    const asA = t.withIdentity(identityA);
    const upload = await asA.action(api.filesActions.createUpload, {
      workflowId,
      nodeId: "node_file1",
      name: "scores.xlsx",
      mimeType: "application/octet-stream",
      size: 1 * MB,
    });
    await expect(
      asA.action(api.filesActions.getDownloadUrl, { fileId: upload.fileId }),
    ).rejects.toThrow(/upload/i);
  });

  it("completing an upload is owner-scoped", async () => {
    const asA = t.withIdentity(identityA);
    const upload = await asA.action(api.filesActions.createUpload, {
      workflowId,
      nodeId: "node_file1",
      name: "scores.xlsx",
      mimeType: "application/octet-stream",
      size: 1 * MB,
    });
    const asB = t.withIdentity(identityB);
    await expect(
      asB.mutation(api.files.completeUpload, { versionId: upload.versionId }),
    ).rejects.toThrow();
  });

  it("returns an empty version history for a deleted or foreign file instead of throwing", async () => {
    const asA = t.withIdentity(identityA);
    const upload = await asA.action(api.filesActions.createUpload, {
      workflowId,
      nodeId: "node_file1",
      name: "scores.xlsx",
      mimeType: "application/octet-stream",
      size: 1 * MB,
    });
    await asA.mutation(api.files.completeUpload, { versionId: upload.versionId });

    await asA.mutation(api.files.deleteForNode, { workflowId, nodeId: "node_file1" });

    // The preview modal runs this query during render; a throw here would
    // crash the whole editor page.
    const deleted = await asA.query(api.files.listVersions, { fileId: upload.fileId });
    expect(deleted).toEqual([]);

    // A foreign file must be indistinguishable from a missing one.
    const other = await asA.action(api.filesActions.createUpload, {
      workflowId,
      nodeId: "node_file2",
      name: "other.xlsx",
      mimeType: "application/octet-stream",
      size: 1 * MB,
    });
    const asB = t.withIdentity(identityB);
    const foreign = await asB.query(api.files.listVersions, { fileId: other.fileId });
    expect(foreign).toEqual([]);
  });
});
