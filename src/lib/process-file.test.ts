import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import sharp from "sharp";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { processFile, kindForMime, type FileDecisionRequest } from "./process-file";

// The mocked LLM decide fn: the seam under test is read -> decide -> write.
function decideWith(decision: Record<string, unknown>) {
  return async (req: FileDecisionRequest) => {
    expect(req.goal).toBeTypeOf("string");
    expect(req.system).toContain("JSON");
    return decision;
  };
}

async function makeXlsx(rows: (string | number)[][]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Data");
  for (const row of rows) sheet.addRow(row);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

async function readXlsx(buf: Uint8Array): Promise<string[][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(buf) as unknown as Parameters<typeof wb.xlsx.load>[0]);
  const sheet = wb.worksheets[0];
  const rows: string[][] = [];
  sheet.eachRow((row) => {
    const values: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell) => values.push(String(cell.value ?? "")));
    rows.push(values);
  });
  return rows;
}

async function makeFormPdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([300, 200]);
  const form = pdf.getForm();
  const field = form.createTextField("fullName");
  field.addToPage(page, { x: 20, y: 150, width: 200, height: 24 });
  return await pdf.save();
}

async function makeDocxTemplate(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Hello {name}, your total is {total}.</w:t></w:r></w:p>
  </w:body>
</w:document>`,
  );
  return new Uint8Array(await zip.generateAsync({ type: "nodebuffer" }));
}

describe("kindForMime", () => {
  it("maps mimes and filenames to process kinds", () => {
    expect(kindForMime("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "a.xlsx")).toBe("xlsx");
    expect(kindForMime("text/csv", "a.csv")).toBe("csv");
    expect(kindForMime("application/pdf", "a.pdf")).toBe("pdf");
    expect(kindForMime("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "a.docx")).toBe("docx");
    expect(kindForMime("image/png", "a.png")).toBe("image");
    expect(kindForMime("", "a.xlsx")).toBe("xlsx");
    expect(kindForMime("application/octet-stream", "a.weird")).toBe("unknown");
  });
});

describe("processFile round trips", () => {
  it("xlsx: parses rows, mocked LLM rewrites them, writer produces readable xlsx", async () => {
    const bytes = await makeXlsx([["item", "qty"], ["Widget", 2], ["Gadget", 5]]);
    const seen: FileDecisionRequest[] = [];
    const result = await processFile({
      kind: "xlsx",
      name: "inventory.xlsx",
      bytes,
      goal: "Double every quantity",
      decide: async (req) => {
        seen.push(req);
        return {
          operation: "write-rows",
          sheetName: "Data",
          header: ["item", "qty"],
          rows: [["Widget", 4], ["Gadget", 10]],
          note: "doubled",
        };
      },
    });

    // The decide step saw the parsed sheet contents.
    expect(seen).toHaveLength(1);
    expect(seen[0].dataPreview).toContain("Widget");
    expect(seen[0].dataPreview).toContain("qty");

    expect(result.mimeType).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(result.ext).toBe("xlsx");
    const rows = await readXlsx(result.buffer);
    expect(rows).toEqual([["item", "qty"], ["Widget", "4"], ["Gadget", "10"]]);
    expect(result.summary).toContain("doubled");
  });

  it("csv: round-trips rows through papaparse", async () => {
    const csv = "city,pop\nBerlin,3000000\nParis,2000000\n";
    const result = await processFile({
      kind: "csv",
      name: "cities.csv",
      bytes: new TextEncoder().encode(csv),
      goal: "Keep only rows with population above 2500000",
      decide: async () => ({
        operation: "write-rows",
        header: ["city", "pop"],
        rows: [["Berlin", 3000000]],
        note: "filtered",
      }),
    });

    expect(result.mimeType).toBe("text/csv");
    expect(result.ext).toBe("csv");
    const text = new TextDecoder().decode(result.buffer);
    expect(text).toContain("Berlin");
    expect(text).not.toContain("Paris");
  });

  it("pdf: extracts form fields, mocked LLM fills them, output re-reads correctly", async () => {
    const bytes = await makeFormPdf();
    const seen: FileDecisionRequest[] = [];
    const result = await processFile({
      kind: "pdf",
      name: "form.pdf",
      bytes,
      goal: "Fill the full name with Ada Lovelace",
      decide: async (req) => {
        seen.push(req);
        return { operation: "fill-form", values: { fullName: "Ada Lovelace" }, note: "filled" };
      },
    });

    expect(seen[0].dataPreview).toContain("fullName");
    expect(result.mimeType).toBe("application/pdf");

    const pdf = await PDFDocument.load(result.buffer);
    const value = pdf.getForm().getTextField("fullName").getText();
    expect(value).toBe("Ada Lovelace");
  });

  it("pdf: stamps annotate-text on a non-fillable PDF", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage([300, 200]);
    const bytes = await pdf.save();
    const seen: FileDecisionRequest[] = [];
    const result = await processFile({
      kind: "pdf",
      name: "note.pdf",
      bytes,
      goal: "Stamp the review verdict",
      decide: async (req) => {
        seen.push(req);
        return { operation: "annotate-text", text: "REVIEWED", note: "stamped" };
      },
    });
    // Vision input: non-form PDFs ride along as a data URL for GLM 5.3.
    expect(seen[0].imageDataUrl).toMatch(/^data:application\/pdf;base64,/);
    expect(result.mimeType).toBe("application/pdf");
    const out = await PDFDocument.load(result.buffer);
    expect(out.getPageCount()).toBe(1);
  });

  it("docx: renders template tags with LLM-decided values", async () => {
    const bytes = await makeDocxTemplate();
    const result = await processFile({
      kind: "docx",
      name: "letter.docx",
      bytes,
      goal: "Address the letter to Grace Hopper with total 42",
      decide: async () => ({
        operation: "fill-template",
        values: { name: "Grace Hopper", total: "42" },
        note: "filled",
      }),
    });

    expect(result.mimeType).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    const mammoth = await import("mammoth");
    const text = (await mammoth.extractRawText({ buffer: Buffer.from(result.buffer) })).value;
    expect(text).toContain("Hello Grace Hopper, your total is 42.");
  });

  it("image: resizes via sharp on the LLM decision", async () => {
    const png = await sharp({
      create: { width: 200, height: 100, channels: 3, background: { r: 255, g: 0, b: 0 } },
    }).png().toBuffer();
    const seen: FileDecisionRequest[] = [];
    const result = await processFile({
      kind: "image",
      name: "banner.png",
      bytes: png,
      goal: "Make it a 64x64 thumbnail",
      decide: async (req) => {
        seen.push(req);
        return { operation: "resize", width: 64, height: 64, note: "thumbnail" };
      },
    });

    // Vision input: the image rides along as a data URL.
    expect(seen[0].imageDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(result.mimeType).toBe("image/png");
    const meta = await sharp(result.buffer).metadata();
    expect(meta.width).toBe(64);
    expect(meta.height).toBe(64);
  });

  it("image: stamps LLM-decided text via sharp composite", async () => {
    const png = await sharp({
      create: { width: 200, height: 100, channels: 3, background: { r: 255, g: 255, b: 255 } },
    }).png().toBuffer();
    const result = await processFile({
      kind: "image",
      name: "doc.png",
      bytes: png,
      goal: "Stamp APPROVED on the image",
      decide: async () => ({ operation: "annotate-text", text: "APPROVED", color: "#008000", note: "stamped" }),
    });
    const meta = await sharp(result.buffer).metadata();
    expect(meta.width).toBe(200);
    expect(meta.height).toBe(100);
  });

  it("rejects decisions for the wrong kind and malformed JSON", async () => {
    const bytes = await makeXlsx([["a", 1]]);
    await expect(
      processFile({
        kind: "xlsx",
        name: "a.xlsx",
        bytes,
        goal: "do thing",
        decide: async () => ({ operation: "fill-form", values: { x: "y" } }),
      }),
    ).rejects.toThrow(/operation/i);

    await expect(
      processFile({
        kind: "xlsx",
        name: "a.xlsx",
        bytes,
        goal: "do thing",
        decide: async () => { throw new Error("LLM returned no content"); },
      }),
    ).rejects.toThrow(/LLM returned no content/);
  });
});
