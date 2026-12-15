import type { Id } from "@convex/_generated/dataModel";

// Save payload a preview panel hands to the modal for lineage versioning.
export type PanelSavePayload = { bytes: Uint8Array; mimeType: string };

// A file to preview. versionId/version target a specific lineage version
// (version history); omitted means "latest uploaded version".
export type PreviewTarget = {
  fileId: Id<"files">;
  name: string;
  mimeType?: string;
  versionId?: Id<"fileVersions">;
  version?: number;
};
