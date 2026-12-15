"use client";

import { FileAttachmentsTable, type AttachmentVersion } from "@/components/file-node-attachments";

// Standalone preview of the file-node attachment table: renders the
// presentational FileAttachmentsTable with fixture data so every state
// (empty, dragging, uploading, history open/closed, long names, error)
// can be inspected without Convex auth.

const day = 24 * 60 * 60 * 1000;
const now = Date.now();

const invoiceVersions: AttachmentVersion[] = [
  { versionId: "v4", version: 4, size: 12_682_000, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", status: "uploaded", createdAt: now - 1 * day },
  { versionId: "v3", version: 3, size: 12_394_000, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", status: "uploaded", createdAt: now - 3 * day },
  { versionId: "v2", version: 2, size: 11_820_000, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", status: "uploaded", createdAt: now - 9 * day },
  { versionId: "v1", version: 1, size: 8_212_000, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", status: "uploaded", createdAt: now - 16 * day },
];

const pendingUpload: AttachmentVersion[] = [
  { versionId: "v5", version: 5, size: 12_682_000, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", status: "pending", createdAt: now },
  ...invoiceVersions,
];

const tinyFile: AttachmentVersion[] = [
  { versionId: "t1", version: 1, size: 962, mimeType: "text/plain", status: "uploaded", createdAt: now - 2 * day },
];

const longNameVersions: AttachmentVersion[] = [
  { versionId: "l2", version: 2, size: 48_200_000, mimeType: "application/pdf", status: "uploaded", createdAt: now - 1 * day },
  { versionId: "l1", version: 1, size: 47_900_000, mimeType: "application/pdf", status: "uploaded", createdAt: now - 5 * day },
];

function Case({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">{title}</h2>
      <div className="w-72 rounded-xl border border-white/[0.08] bg-[#141414] p-4">
        {children}
      </div>
    </section>
  );
}

export default function FilePanelPreviewPage() {
  return (
    <main className="flex min-h-svh flex-col gap-8 p-8">
      <header>
        <h1 className="text-lg font-semibold tracking-tight">File node attachment table</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Panel-width (288px) states of <code className="font-mono text-xs">FileAttachmentsTable</code>.
        </p>
      </header>
      <div className="flex flex-wrap items-start gap-8">
        <Case title="Loading">
          <FileAttachmentsTable fileName="" latest={null} versions={[]} loading />
        </Case>
        <Case title="Empty">
          <FileAttachmentsTable fileName="" latest={null} versions={[]} onPickFile={() => undefined} />
        </Case>
        <Case title="Empty · dragging">
          <FileAttachmentsTable fileName="" latest={null} versions={[]} dragging onPickFile={() => undefined} />
        </Case>
        <Case title="Single version">
          <FileAttachmentsTable
            fileName="notes.txt"
            latest={tinyFile[0]}
            versions={tinyFile}
            onPreview={() => undefined}
            onRemove={() => undefined}
          />
        </Case>
        <Case title="History collapsed">
          <FileAttachmentsTable
            fileName="invoice-final.xlsx"
            latest={invoiceVersions[0]}
            versions={invoiceVersions}
            onPreview={() => undefined}
            onPreviewVersion={() => undefined}
            onRemove={() => undefined}
          />
        </Case>
        <Case title="History open">
          <FileAttachmentsTable
            fileName="invoice-final.xlsx"
            latest={invoiceVersions[0]}
            versions={invoiceVersions}
            defaultHistoryOpen
            onPreview={() => undefined}
            onPreviewVersion={() => undefined}
            onRemove={() => undefined}
          />
        </Case>
        <Case title="Version uploading">
          <FileAttachmentsTable
            fileName="invoice-final.xlsx"
            latest={pendingUpload[0]}
            versions={pendingUpload}
            defaultHistoryOpen
            onPreview={() => undefined}
            onPreviewVersion={() => undefined}
            onRemove={() => undefined}
          />
        </Case>
        <Case title="Long name">
          <FileAttachmentsTable
            fileName="Q4 board deck — final approved scans (merged).pdf"
            latest={longNameVersions[0]}
            versions={longNameVersions}
            defaultHistoryOpen
            onPreview={() => undefined}
            onPreviewVersion={() => undefined}
            onRemove={() => undefined}
          />
        </Case>
        <Case title="Deleting · error">
          <FileAttachmentsTable
            fileName="invoice-final.xlsx"
            latest={invoiceVersions[0]}
            versions={invoiceVersions}
            deleting
            error="Delete failed: the file is referenced by a run step"
            onPreview={() => undefined}
            onPreviewVersion={() => undefined}
            onRemove={() => undefined}
          />
        </Case>
        <Case title="Busy upload">
          <FileAttachmentsTable fileName="" latest={null} versions={[]} busy onPickFile={() => undefined} />
        </Case>
      </div>
    </main>
  );
}
