/* excel.js
   Handles reading uploaded workbooks with SheetJS (structure + values) and
   ExcelJS (formatting metadata: hidden rows/columns, merges, fonts, fills),
   and writes a highlighted copy back out with ExcelJS.
*/

const ExcelHandler = (() => {

  function fileToArrayBuffer(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target.result);
      reader.onerror = reject;
      reader.readAsArrayBuffer(file);
    });
  }

  function fontKeyFor(cell) {
    const f = cell.font || {};
    const color = (f.color && f.color.argb) || "";
    return `${f.name || ""}|${f.size || ""}|${!!f.bold}|${!!f.italic}|${color}`;
  }

  function fillKeyFor(cell) {
    const fl = cell.fill || {};
    if (fl.fgColor && fl.fgColor.argb) return fl.fgColor.argb;
    return "none";
  }

  /**
   * Build per-sheet formatting metadata using ExcelJS: hidden rows, hidden
   * columns, merged cell ranges, and a font/fill style signature for every
   * data cell (aligned with workbookData rows, i.e. row 0 = first data row,
   * excel row 2).
   */
  async function readFormatting(arrayBuffer, workbookData) {
    const formatting = {};
    try {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(arrayBuffer);

      wb.worksheets.forEach((ws) => {
        const sheetName = ws.name;
        const sheet = workbookData[sheetName];
        if (!sheet) return;

        const hiddenRows = [];
        ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
          if (row.hidden) hiddenRows.push(rowNumber);
        });

        const hiddenColumns = [];
        sheet.headers.forEach((h, idx) => {
          const col = ws.getColumn(idx + 1);
          if (col && col.hidden) hiddenColumns.push(idx);
        });

        const merges = [];
        const modelMerges = (ws.model && ws.model.merges) || [];
        modelMerges.forEach((m) => merges.push(m));

        const cellStyles = sheet.rows.map((_, rIdx) => {
          const excelRow = rIdx + 2;
          return sheet.headers.map((__, cIdx) => {
            const cell = ws.getCell(excelRow, cIdx + 1);
            return { fontKey: fontKeyFor(cell), fillKey: fillKeyFor(cell) };
          });
        });

        formatting[sheetName] = { hiddenRows, hiddenColumns, merges, cellStyles };
      });
    } catch (err) {
      // Formatting metadata is a bonus layer — if it fails for any reason,
      // validation should still proceed without it.
      console.warn("Could not read formatting metadata:", err);
    }
    return formatting;
  }

  async function readWorkbook(file) {
    const arrayBuffer = await fileToArrayBuffer(file);
    const data = new Uint8Array(arrayBuffer);
    const wb = XLSX.read(data, { type: "array", cellFormula: true, cellDates: true });

    const hiddenSheets = [];
    if (wb.Workbook && wb.Workbook.Sheets) {
      wb.Workbook.Sheets.forEach((s) => {
        if (s.Hidden && s.Hidden !== 0) hiddenSheets.push(s.name);
      });
    }

    const workbookData = {};
    wb.SheetNames.forEach((name) => {
      const ws = wb.Sheets[name];
      const range = XLSX.utils.decode_range(ws["!ref"] || "A1:A1");
      const headers = [];
      for (let c = range.s.c; c <= range.e.c; c++) {
        const cellAddr = XLSX.utils.encode_cell({ r: range.s.r, c });
        const cell = ws[cellAddr];
        headers.push(cell ? String(cell.v).trim() : "");
      }

      const rawRows = [];
      for (let r = range.s.r + 1; r <= range.e.r; r++) {
        const rowCells = [];
        for (let c = range.s.c; c <= range.e.c; c++) {
          const cellAddr = XLSX.utils.encode_cell({ r, c });
          const cell = ws[cellAddr];
          rowCells.push(cell ? { value: cell.v, formula: cell.f || null } : { value: null, formula: null });
        }
        rawRows.push(rowCells);
      }

      // Trim fully-empty *trailing* rows (a common artifact of formatting
      // extending past the real data) but keep internal blank rows/gaps so
      // they can be reported as "Empty Row" issues.
      let lastDataIdx = -1;
      rawRows.forEach((rowCells, idx) => {
        const allEmpty = rowCells.every(
          (c) => c.value === null || c.value === undefined || String(c.value).trim() === ""
        );
        if (!allEmpty) lastDataIdx = idx;
      });
      const rows = lastDataIdx === -1 ? [] : rawRows.slice(0, lastDataIdx + 1);

      workbookData[name] = { headers, rows };
    });

    const formatting = await readFormatting(arrayBuffer, workbookData);

    return {
      workbookData,
      sheetNames: wb.SheetNames,
      hiddenSheets,
      arrayBuffer,
      formatting,
    };
  }

  /**
   * Build a highlighted copy of the workbook using ExcelJS, based on the
   * arrayBuffer of the original file and the list of detected issues.
   */
  async function buildHighlightedWorkbook(arrayBuffer, issues, workbookData) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(arrayBuffer);

    const colorFor = (type) => Validator.ISSUE_COLORS[type] || "FFEF4444";

    issues.forEach((issue) => {
      const ws = wb.getWorksheet(issue.sheet);
      if (!ws) return;
      const color = colorFor(issue.type);
      const fill = { type: "pattern", pattern: "solid", fgColor: { argb: color } };

      if (issue.cell && issue.cell.startsWith("Row ")) {
        const rowNum = parseInt(issue.cell.replace("Row ", ""), 10);
        const colCount = (workbookData[issue.sheet] && workbookData[issue.sheet].headers.length) || 1;
        for (let c = 1; c <= colCount; c++) {
          ws.getCell(rowNum, c).fill = fill;
        }
      } else if (issue.cell && /^[A-Z]+\d+:[A-Z]+\d+$/.test(issue.cell)) {
        // Range, e.g. a merged-cell range like "A1:B2"
        try {
          const range = XLSX.utils.decode_range(issue.cell);
          for (let r = range.s.r; r <= range.e.r; r++) {
            for (let c = range.s.c; c <= range.e.c; c++) {
              ws.getCell(r + 1, c + 1).fill = fill;
            }
          }
        } catch (e) {}
      } else if (issue.cell && issue.cell.includes(",")) {
        issue.cell.split(",").map((s) => s.trim()).forEach((addr) => {
          if (/^[A-Z]+\d+$/.test(addr)) {
            try { ws.getCell(addr).fill = fill; } catch (e) {}
          }
        });
      } else if (issue.cell && /^[A-Z]+\d+$/.test(issue.cell)) {
        try { ws.getCell(issue.cell).fill = fill; } catch (e) {}
      } else if (issue.type === "Missing Column") {
        ws.getCell(1, 1).fill = fill;
      }
    });

    const buffer = await wb.xlsx.writeBuffer();
    return new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return { readWorkbook, buildHighlightedWorkbook, triggerDownload };
})();
