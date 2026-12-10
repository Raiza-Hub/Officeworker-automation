import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { csvToXlsxBytes, xlsxBytesToCsv } from "./csv-sheet";

describe("csv-sheet conversion", () => {
  it("converts CSV to a workbook and back, preserving rows and types where possible", async () => {
    const csv = "city,pop\nBerlin,3000000\nParis,2000000\n";
    const xlsx = await csvToXlsxBytes(csv);
    expect(xlsx.byteLength).toBeGreaterThan(0);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(xlsx) as unknown as Parameters<typeof wb.xlsx.load>[0]);
    expect(wb.worksheets[0].name).toBe("Sheet1");
    expect(wb.worksheets[0].rowCount).toBe(3);

    const back = await xlsxBytesToCsv(xlsx);
    expect(back).toContain("city,pop");
    expect(back).toContain("Berlin");
    expect(back).toContain("3000000");
    expect(back).toContain("Paris");
  });

  it("preserves edits made in the workbook between conversions", async () => {
    const csv = "name,qty\nWidget,2\n";
    const xlsx = await csvToXlsxBytes(csv);

    // Simulate the Excel editor editing a cell, then save back to CSV.
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(xlsx) as unknown as Parameters<typeof wb.xlsx.load>[0]);
    wb.worksheets[0].getRow(2).getCell(2).value = 10;
    const edited = new Uint8Array(await wb.xlsx.writeBuffer());

    const out = await xlsxBytesToCsv(edited);
    expect(out).toBe("name,qty\r\nWidget,10");
  });

  it("round-trips quoted CSV values", async () => {
    const csv = 'name,note\nWidget,"two, words"\n';
    const xlsx = await csvToXlsxBytes(csv);
    const out = await xlsxBytesToCsv(xlsx);
    expect(out).toContain('"two, words"');
  });
});
