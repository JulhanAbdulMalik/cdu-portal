// src/lib/excel-export-utils.ts
// Utilitas keamanan untuk sanitasi sel & header workbook ExcelJS sebelum diekspor.

import type ExcelJS from "exceljs";
import { sanitizeSpreadsheetCell } from "@/lib/security";

/**
 * Menormalkan seluruh nilai string di setiap worksheet dalam Workbook ExcelJS
 * agar aman dari Excel/CSV Formula Injection (=, +, -, @, tab, CR).
 */
export function sanitizeWorkbookCells(workbook: ExcelJS.Workbook): void {
  workbook.worksheets.forEach((worksheet) => {
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        if (typeof cell.value === "string") {
          cell.value = sanitizeSpreadsheetCell(cell.value);
        }
      });
    });
  });
}
