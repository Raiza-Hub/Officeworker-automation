import { convexTest } from "convex-test";
import { beforeEach, describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");
const identityA = { subject: "user_a", name: "Alice", email: "a@example.com" };
const identityB = { subject: "user_b", name: "Bob", email: "b@example.com" };

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

describe("beginEditedSave (preview modal version creation)", () => {
  let workflowId: Awaited<ReturnType<typeof createFixture>>["workflowId"];
  let fileId: Awaited<ReturnType<typeof createFixture>>["fileId"];
  let firstVersionId: Awaited<ReturnType<typeof createFixture>>["versionId"];

  async function createFixture() {
    const t = convexTest(schema, modules);
    const asA = t.withIdentity(identityA);
    const wid = await asA.mutation(api.workflows.create, { name: "W" });
    const upload = await asA.action(api.filesActions.createUpload, {
      workflowId: wid,
      nodeId: "f1",
      name: "book.xlsx",
      mimeType: XLSX_MIME,
      size: 8,
    });
    await asA.mutation(api.files.completeUpload, { versionId: upload.versionId });
    return { t, asA, workflowId: wid, fileId: upload.fileId, versionId: upload.versionId };
  }

  beforeEach(async () => {
    const fixture = await createFixture();
    workflowId = fixture.workflowId;
    fileId = fixture.fileId;
    firstVersionId = fixture.versionId;
  });

  it("creates a new lineage version derived from the current latest, with a presigned PUT", async () => {
    const fixture = await createFixture();
    const saved = await fixture.asA.action(api.filesActions.beginEditedSave, {
      fileId: fixture.fileId,
      mimeType: XLSX_MIME,
      size: 12,
    });
    expect(saved.version).toBe(2);
    expect(saved.uploadUrl).toContain("test-bucket");

    const versions = await fixture.asA.query(api.files.listVersions, { fileId: fixture.fileId });
    expect(versions).toHaveLength(2);
    expect(versions[1].version).toBe(2);
    expect(versions[1].status).toBe("pending");
    expect(versions[1].derivedFrom).toBe(versions[0].versionId);
  });

  it("downstream latest-version handoff picks up the saved edit once uploaded", async () => {
    const fixture = await createFixture();
    const saved = await fixture.asA.action(api.filesActions.beginEditedSave, {
      fileId: fixture.fileId,
      mimeType: XLSX_MIME,
      size: 12,
    });
    await fixture.asA.mutation(api.files.completeUpload, { versionId: saved.versionId });

    // Run-engine consumer (file nodes -> process file).
    const nodeFile = await fixture.asA.query(internal.files.listUploadedForNode, {
      workflowId: fixture.workflowId,
      nodeId: "f1",
      subject: identityA.subject,
    });
    expect(nodeFile?.versionId).toBe(saved.versionId);

    // Process-file / download consumer.
    const latest = await fixture.asA.query(internal.files.getLatestVersionForOwner, {
      fileId: fixture.fileId,
      subject: identityA.subject,
    });
    expect(latest?.versionId).toBe(saved.versionId);
    expect(latest?.version).toBe(2);
    void fileId;
    void firstVersionId;
  });

  it("rejects non-owners, unknown files, and oversized edits", async () => {
    const fixture = await createFixture();
    const asB = fixture.t.withIdentity(identityB);

    await expect(
      asB.action(api.filesActions.beginEditedSave, {
        fileId: fixture.fileId,
        mimeType: XLSX_MIME,
        size: 12,
      }),
    ).rejects.toThrow(/not found/i);

    await expect(
      fixture.asA.action(api.filesActions.beginEditedSave, {
        fileId: fixture.fileId,
        mimeType: XLSX_MIME,
        size: 51 * 1024 * 1024,
      }),
    ).rejects.toThrow(/50 MB/i);

    await expect(
      fixture.asA.action(api.filesActions.beginEditedSave, {
        fileId: fixture.fileId,
        mimeType: XLSX_MIME,
        size: 0,
      }),
    ).rejects.toThrow(/invalid/i);
  });
});
