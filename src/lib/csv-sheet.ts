import Papa from "papaparse";
import ExcelJS from "exceljs";

// CSV opens in the same Excel editor as XLSX (no separate CSV viewer): the
// CSV is converted to a workbook for editing, and saved back as CSV.

function asExcelInput(bytes: Uint8Array): Parameters<typeof ExcelJS.Workbook.prototype.xlsx.load>[0] {
  return Buffer.from(bytes) as unknown as Parameters<typeof ExcelJS.Workbook.prototype.xlsx.load>[0];
}

export async function csvToXlsxBytes(csvText: string): Promise<Uint8Array> {
  const parsed = Papa.parse<string[]>(csvText, { skipEmptyLines: false });
  const rows = parsed.data as string[][];
  // Drop only trailing fully-empty rows (a trailing newline is not content);
  // interior blank rows are preserved through the round trip.
  while (rows.length > 0 && rows[rows.length - 1].every((cell) => (cell ?? "").trim() === "")) {
    rows.pop();
  }
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Sheet1");
  for (const row of rows) sheet.addRow(row);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

export async function xlsxBytesToCsv(bytes: Uint8Array): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(asExcelInput(bytes));
  const sheet = wb.worksheets[0];
  if (!sheet) return "";
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row) => {
    const values: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell) => {
      const value = cell.value;
      let text = "";
      if (value !== null && value !== undefined) {
        if (typeof value === "object") {
          if ("richText" in value && Array.isArray(value.richText)) {
            text = value.richText.map((part) => String(part.text ?? "")).join("");
          } else if ("text" in value && value.text !== null) {
            text = String(value.text);
          } else if ("result" in value) {
            text = String(value.result);
          } else if ("hyperlink" in value && "text" in value) {
            text = String(value.text);
          } else if (value instanceof Date) {
            text = value.toISOString().slice(0, 10);
          }
        } else {
          text = String(value);
        }
      }
      values.push(text);
    });
    rows.push(values);
  });
  return Papa.unparse(rows);
}
