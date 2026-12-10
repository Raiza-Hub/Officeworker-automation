// Preview modal kinds (UI-facing; distinct from src/lib/process-file.ts
// processing kinds). CSV intentionally maps to "xlsx": it opens in the same
// Excel editor and is saved back as CSV (no separate CSV viewer component).
export type PreviewKind = "image" | "pdf" | "xlsx" | "csv" | "docx" | "unsupported";

export function getPreviewKind(filename: string, mediaType = ""): PreviewKind {
  const mime = (mediaType || "").toLowerCase();
  const lower = (filename || "").toLowerCase();
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|tiff?)$/.test(lower)) return "image";
  if (mime === "application/pdf" || lower.endsWith(".pdf")) return "pdf";
  if (mime === "text/csv" || mime.includes("csv") || lower.endsWith(".csv")) return "csv";
  if (mime.includes("spreadsheetml") || lower.endsWith(".xlsx")) return "xlsx";
  if (mime.includes("wordprocessingml") || lower.endsWith(".docx")) return "docx";
  return "unsupported";
}

export const PREVIEW_SAVE_MIME: Record<"xlsx" | "csv" | "pdf" | "docx", string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
