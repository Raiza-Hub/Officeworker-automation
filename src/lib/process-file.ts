import Papa from "papaparse";
import ExcelJS from "exceljs";
import sharp from "sharp";
import { rgb, StandardFonts, PDFDocument, PDFForm, PDFTextField, PDFCheckBox, PDFOptionList, PDFRadioGroup, PDFField } from "pdf-lib";

// "AI reasons, code writes": deterministic readers extract structured data
// from a file, an injected LLM decide step returns a JSON operation, and
// deterministic writers produce the output bytes. This module is pure (no
// network, no Convex) so the whole read -> decide -> write seam is testable
// with a mocked decide fn.

export type ProcessedKind = "xlsx" | "csv" | "pdf" | "docx" | "image" | "unknown";

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export function kindForMime(mimeType: string, name: string): ProcessedKind {
  const mime = (mimeType || "").toLowerCase();
  const lower = (name || "").toLowerCase();
  if (mime.includes("spreadsheetml") || lower.endsWith(".xlsx")) return "xlsx";
  if (mime === "text/csv" || mime.includes("csv") || lower.endsWith(".csv")) return "csv";
  if (mime === "application/pdf" || lower.endsWith(".pdf")) return "pdf";
  if (mime.includes("wordprocessingml") || lower.endsWith(".docx")) return "docx";
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|tiff?)$/.test(lower)) return "image";
  return "unknown";
}

export type FileDecisionRequest = {
  kind: ProcessedKind;
  name: string;
  goal: string;
  /** Structured preview of the parsed file content (JSON string). */
  dataPreview: string;
  /** Base64 data URL for image inputs (GLM vision reads it directly). */
  imageDataUrl?: string;
  system: string;
};

export type FileDecision = Record<string, unknown>;

export type DecideFn = (req: FileDecisionRequest) => Promise<FileDecision>;

const SYSTEM_PROMPT =
  "You are a file-processing planner. You receive structured content extracted from a file and " +
  "decide exactly how deterministic code should write the output file. Return ONLY a JSON object " +
  "matching the requested schema for the file kind. No markdown.";

export function buildDecisionPrompt(args: {
  kind: ProcessedKind;
  name: string;
  goal: string;
  dataPreview: string;
}): string {
  const schemas: Record<string, string> = {
    "xlsx": '{"operation":"write-rows","sheetName":string,"header":string[],"rows":(string|number)[][],"note":string}',
    "csv": '{"operation":"write-rows","header":string[],"rows":(string|number)[][],"note":string}',
    "pdf": '{"operation":"fill-form"|"annotate-text","values"?:Record<string,string>,"text"?:string,"note":string}',
    "docx": '{"operation":"fill-template","values":Record<string,string>,"note":string}',
    "image": '{"operation":"resize"|"annotate-text","width"?:number,"height"?:number,"text"?:string,"color"?:string,"note":string}',
  };
  const schema = schemas[args.kind] ?? "{}";
  return [
    `File: ${args.name} (${args.kind})`,
    `Task goal: ${args.goal}`,
    "",
    "Extracted content from the file:",
    args.dataPreview,
    "",
    "Decide how to produce the output. Respond with JSON matching this schema:",
    schema,
    "Rules: keep data truthful to the source; never invent business data; fill every required slot.",
  ].join("\n");
}

// ---------- Deterministic readers ----------

// exceljs bundles an older @types/node whose Buffer differs from ours; cast
// at the boundary (same pattern the codebase uses elsewhere for exceljs).
function asExcelInput(bytes: Uint8Array): Parameters<typeof ExcelJS.Workbook.prototype.xlsx.load>[0] {
  return Buffer.from(bytes) as unknown as Parameters<typeof ExcelJS.Workbook.prototype.xlsx.load>[0];
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => String(part.text ?? "")).join("");
    }
    if ("text" in value && value.text !== null) return String(value.text);
    if ("result" in value) return String(value.result);
    if ("hyperlink" in value && "text" in value) return String(value.text);
    if (value instanceof Date) return value.toISOString().slice(0, 10);
  }
  return String(value);
}

async function parseXlsxPreview(bytes: Uint8Array): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(asExcelInput(bytes));
  const sheets: Record<string, string[][]> = {};
  for (const sheet of wb.worksheets) {
    const rows: string[][] = [];
    sheet.eachRow((row) => {
      const values: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell) => values.push(cellText(cell.value)));
      rows.push(values);
    });
    sheets[sheet.name] = rows.slice(0, 500);
  }
  return JSON.stringify({ sheets, note: "rows truncated to 500 per sheet for the decision; write-rows replaces the whole sheet" });
}

function parseCsvPreview(bytes: Uint8Array): string {
  const parsed = Papa.parse<string[]>(new TextDecoder().decode(bytes), { skipEmptyLines: true });
  const rows = (parsed.data as string[][]).slice(0, 500);
  return JSON.stringify({ rows, note: "rows truncated to 500 for the decision; write-rows replaces the whole file" });
}

function pdfFieldType(field: PDFField): string {
  if (field instanceof PDFTextField) return "text";
  if (field instanceof PDFCheckBox) return "checkbox";
  if (field instanceof PDFOptionList) return "optionlist";
  if (field instanceof PDFRadioGroup) return "radiogroup";
  return field.constructor.name.replace(/^PDF/, "").replace(/AcroField$/, "").toLowerCase() || "unknown";
}

function formFields(form: PDFForm): Array<{ name: string; type: string }> {
  return form.getFields().map((f) => ({ name: f.getName(), type: pdfFieldType(f) }));
}

async function parsePdfPreview(bytes: Uint8Array): Promise<{ preview: string; hasFormFields: boolean }> {
  const pdf = await PDFDocument.load(bytes);
  const fields = formFields(pdf.getForm());
  if (fields.length > 0) {
    return { preview: JSON.stringify({ formFields: fields }), hasFormFields: true };
  }
  return { preview: JSON.stringify({ formFields: [], pages: pdf.getPageCount() }), hasFormFields: false };
}

async function parseDocxPreview(bytes: Uint8Array): Promise<string> {
  const mammoth = await import("mammoth");
  const text = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
  return JSON.stringify({ text: text.slice(0, 20_000) });
}

// ---------- Deterministic writers ----------

type WriteRowsDecision = {
  operation: "write-rows";
  sheetName?: string;
  header: string[];
  rows: Array<Array<string | number>>;
  note?: string;
};

function assertWriteRows(decision: FileDecision): WriteRowsDecision {
  if (decision.operation !== "write-rows") {
    throw new Error(`Unexpected operation "${String(decision.operation)}" for a spreadsheet; expected "write-rows"`);
  }
  const header = decision.header;
  const rows = decision.rows;
  if (!Array.isArray(header) || header.some((h) => typeof h !== "string")) {
    throw new Error("Decision is missing a string[] header");
  }
  if (!Array.isArray(rows) || rows.some((r) => !Array.isArray(r))) {
    throw new Error("Decision is missing rows arrays");
  }
  if (rows.length > 5000) {
    throw new Error("Decision exceeds 5000 rows; process the file in smaller steps");
  }
  return {
    operation: "write-rows",
    sheetName: typeof decision.sheetName === "string" ? decision.sheetName : "Sheet1",
    header,
    rows,
    note: typeof decision.note === "string" ? decision.note : undefined,
  };
}

async function writeXlsx(decision: WriteRowsDecision): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet(decision.sheetName || "Sheet1");
  sheet.addRow(decision.header);
  for (const row of decision.rows) sheet.addRow(row);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

function writeCsv(decision: WriteRowsDecision): Uint8Array {
  return new TextEncoder().encode(Papa.unparse({ fields: decision.header, data: decision.rows }));
}

async function writePdf(args: { bytes: Uint8Array; decision: FileDecision }): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(args.bytes);
  const form = pdf.getForm();
  const fields = formFields(form);
  if (args.decision.operation === "fill-form") {
    if (fields.length === 0) throw new Error("PDF has no form fields to fill");
    const values = args.decision.values;
    if (!values || typeof values !== "object") throw new Error("Decision is missing a values object");
    for (const field of fields) {
      const value = (values as Record<string, string>)[field.name];
      if (value === undefined) continue;
      if (form.getTextField(field.name)) {
        form.getTextField(field.name).setText(String(value));
      } else if (form.getCheckBox(field.name)) {
        if (String(value).toLowerCase() === "true" || String(value) === "1") form.getCheckBox(field.name).check();
        else form.getCheckBox(field.name).uncheck();
      } else if (form.getDropdown(field.name)) {
        form.getDropdown(field.name).select(String(value));
      } else if (form.getRadioGroup(field.name)) {
        form.getRadioGroup(field.name).select(String(value));
      }
    }
    return await pdf.save({ updateFieldAppearances: true });
  }
  if (args.decision.operation === "annotate-text") {
    const text = args.decision.text;
    if (typeof text !== "string" || !text.trim()) throw new Error("Decision is missing annotation text");
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.getPages()[0];
    page.drawText(text.slice(0, 200), { x: 40, y: 40, size: 14, font, color: rgb(0.8, 0.1, 0.1) });
    return await pdf.save();
  }
  throw new Error(`Unexpected operation "${String(args.decision.operation)}" for a PDF`);
}

async function writeDocx(bytes: Uint8Array, decision: FileDecision): Promise<Uint8Array> {
  if (decision.operation !== "fill-template") {
    throw new Error(`Unexpected operation "${String(decision.operation)}" for a DOCX; expected "fill-template"`);
  }
  const values = decision.values;
  if (!values || typeof values !== "object") throw new Error("Decision is missing a values object");
  const Docxtemplater = (await import("docxtemplater")).default;
  const Pizip = (await import("pizzip")).default;
  const doc = new Docxtemplater(new Pizip(bytes), {
    paragraphLoop: true,
    linebreaks: true,
  });
  doc.render(values as Record<string, string | number>);
  return new Uint8Array(doc.getZip().generate({ type: "nodebuffer", compression: "DEFLATE" }));
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function writeImage(bytes: Uint8Array, decision: FileDecision): Promise<Uint8Array> {
  if (decision.operation === "resize") {
    const width = typeof decision.width === "number" ? Math.max(1, Math.round(decision.width)) : undefined;
    const height = typeof decision.height === "number" ? Math.max(1, Math.round(decision.height)) : undefined;
    if (!width && !height) throw new Error("Resize decision is missing width/height");
    return await sharp(bytes).resize(width, height).png().toBuffer();
  }
  if (decision.operation === "annotate-text") {
    const text = typeof decision.text === "string" ? decision.text : "";
    if (!text.trim()) throw new Error("Decision is missing annotation text");
    const color = typeof decision.color === "string" && /^#[0-9a-fA-F]{6}$/.test(decision.color) ? decision.color : "#cc0000";
    const meta = await sharp(bytes).metadata();
    const width = meta.width ?? 400;
    const height = meta.height ?? 200;
    const svg = `<svg width="${width}" height="${height}"><text x="16" y="${Math.max(28, height - 24)}" font-size="32" font-family="sans-serif" fill="${color}" stroke="#ffffff" stroke-width="0.5">${escapeXml(text.slice(0, 80))}</text></svg>`;
    return await sharp(bytes).composite([{ input: Buffer.from(svg), top: 0, left: 0 }]).png().toBuffer();
  }
  throw new Error(`Unexpected operation "${String(decision.operation)}" for an image`);
}

// ---------- Orchestrator (the seam) ----------

export type ProcessedFile = {
  buffer: Uint8Array;
  mimeType: string;
  ext: string;
  summary: string;
};

export async function processFile(args: {
  kind: ProcessedKind;
  name: string;
  bytes: Uint8Array;
  goal: string;
  decide: DecideFn;
}): Promise<ProcessedFile> {
  const { kind } = args;
  if (kind === "unknown") {
    throw new Error("Unsupported input file type for processing");
  }

  let dataPreview = "";
  let imageDataUrl: string | undefined;

  if (kind === "xlsx") dataPreview = await parseXlsxPreview(args.bytes);
  else if (kind === "csv") dataPreview = parseCsvPreview(args.bytes);
  else if (kind === "pdf") {
    dataPreview = (await parsePdfPreview(args.bytes)).preview;
    // GLM 5.3 reads PDFs directly (native File input) — no lossy text extraction.
    imageDataUrl = `data:application/pdf;base64,${Buffer.from(args.bytes).toString("base64")}`;
  }
  else if (kind === "docx") dataPreview = await parseDocxPreview(args.bytes);
  else if (kind === "image") {
    const meta = await sharp(args.bytes).metadata();
    const mime = meta.format === "jpeg" ? "image/jpeg" : `image/${meta.format ?? "png"}`;
    imageDataUrl = `data:${mime};base64,${Buffer.from(args.bytes).toString("base64")}`;
    dataPreview = JSON.stringify({ width: meta.width, height: meta.height, format: meta.format });
  }

  const request: FileDecisionRequest = {
    kind,
    name: args.name,
    goal: args.goal,
    dataPreview,
    imageDataUrl,
    system: SYSTEM_PROMPT,
  };

  const decision = await args.decide(request);
  if (!decision || typeof decision !== "object" || typeof decision.operation !== "string") {
    throw new Error("The model decision did not include an operation");
  }

  switch (kind) {
    case "xlsx": {
      const buffer = await writeXlsx(assertWriteRows(decision));
      return { buffer, mimeType: XLSX_MIME, ext: "xlsx", summary: decisionNote(decision, "Spreadsheet rewritten") };
    }
    case "csv": {
      const buffer = writeCsv(assertWriteRows(decision));
      return { buffer, mimeType: "text/csv", ext: "csv", summary: decisionNote(decision, "CSV rewritten") };
    }
    case "pdf": {
      const buffer = await writePdf({ bytes: args.bytes, decision });
      return { buffer, mimeType: "application/pdf", ext: "pdf", summary: decisionNote(decision, "PDF processed") };
    }
    case "docx": {
      const buffer = await writeDocx(args.bytes, decision);
      return { buffer, mimeType: DOCX_MIME, ext: "docx", summary: decisionNote(decision, "Document filled") };
    }
    case "image": {
      const buffer = await writeImage(args.bytes, decision);
      return { buffer, mimeType: "image/png", ext: "png", summary: decisionNote(decision, "Image processed") };
    }
    default:
      throw new Error("Unsupported input file type for processing");
  }
}

function decisionNote(decision: FileDecision, fallback: string): string {
  return typeof decision.note === "string" && decision.note.trim() ? decision.note.trim() : fallback;
}
