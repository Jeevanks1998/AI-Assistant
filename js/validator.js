/* validator.js — all validation logic for workbook data produced by excel.js.
   Exposes:
     Validator.validateWorkbook(workbookData, rules, formatting) -> issues[]
     Validator.summarize(issues, workbookData)                    -> summary object
     Validator.ISSUE_COLORS                                       -> type -> ARGB hex for highlighting
*/

const Validator = (() => {

  // Highlight colors. Core five follow the README spec exactly; extra types
  // reuse the same color family so the meaning stays intuitive at a glance.
  const ISSUE_COLORS = {
    "Blank Cell": "FFEF4444",             // red
    "Empty Row": "FFEF4444",
    "Empty Column": "FFEF4444",
    "Invalid Date": "FFF59E0B",            // orange
    "Missing Date": "FFF59E0B",
    "Mixed Date Format": "FFF59E0B",
    "Future Date": "FFFCD34D",
    "Formula": "FFFDE047",                 // yellow
    "External Reference": "FFFDE047",
    "Duplicate Row": "FF8B5CF6",            // purple
    "Duplicate Date": "FF8B5CF6",
    "Duplicate Value": "FF8B5CF6",
    "Missing Column": "FF2F6FED",           // blue
    "Extra Column": "FF60A5FA",
    "Duplicate Column": "FFA855F7",
    "Blank Header": "FF64748B",
    "Column Order": "FF64748B",
    "Negative Value": "FFF97316",
    "Text In Number Field": "FFEF4444",
    "Invalid Decimal": "FFEF4444",
    "Currency As Text": "FFF97316",
    "Invalid Boolean": "FFEF4444",
    "Leading/Trailing Space": "FFFBBF24",
    "Hidden Row": "FF9CA3AF",
    "Hidden Column": "FF9CA3AF",
    "Merged Cells": "FF9CA3AF",
    "Different Font Style": "FF14B8A6",
    "Different Color": "FF14B8A6",
  };

  const SEVERITY_ORDER = { critical: 0, warning: 1, info: 2 };
  const CURRENCY_RE = /^[₹$€£]\s?-?[\d,]+(\.\d+)?$|^-?[\d,]+(\.\d+)?\s?(USD|INR|EUR|GBP)$/i;
  const BOOLEAN_TRUE = new Set(["true", "yes", "y", "1"]);
  const BOOLEAN_FALSE = new Set(["false", "no", "n", "0"]);

  // ---------- helpers ----------

  function cellAddr(colIdx, rowNum) {
    let n = colIdx + 1;
    let s = "";
    while (n > 0) {
      const rem = (n - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      n = Math.floor((n - 1) / 26);
    }
    return `${s}${rowNum}`;
  }

  function makeIssue(sheet, cell, column, type, details, severity) {
    return { sheet, cell, column, type, details, severity };
  }

  function isEmptyValue(v) {
    return v === null || v === undefined || String(v).trim() === "";
  }

  function normHeader(h) {
    return (h || "").trim().toLowerCase();
  }

  // Resolve a rule's column name to its index in the sheet, following any
  // "Uploaded Header" -> "Expected Name" alias recorded via intelligent
  // column mapping (see intelligence.js / Chat.setAlias) if there's no
  // direct header match.
  function resolveIdx(col, colIndex, aliases) {
    const key = normHeader(col);
    if (colIndex[key] !== undefined) return colIndex[key];
    const alias = aliases && aliases[key];
    if (alias) return colIndex[normHeader(alias)];
    return undefined;
  }

  function toNumber(v) {
    if (typeof v === "number") return v;
    if (typeof v === "string") return Number(v.replace(/,/g, "").trim());
    return NaN;
  }

  function toDate(v) {
    if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
    if (typeof v === "number") {
      // Excel serial date (days since 1899-12-30)
      const ms = Math.round((v - 25569) * 86400 * 1000);
      const d = new Date(ms);
      return isNaN(d.getTime()) ? null : d;
    }
    if (typeof v === "string") {
      const d = new Date(v.trim());
      return isNaN(d.getTime()) ? null : d;
    }
    return null;
  }

  function classifyDatePattern(v) {
    if (v instanceof Date) return { valid: true, bucket: "NATIVE" };
    if (typeof v === "number") return { valid: true, bucket: "NATIVE" };
    if (typeof v === "string") {
      const s = v.trim();
      if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(s)) return { valid: true, bucket: "YYYY-MM-DD" };
      if (/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(s)) return { valid: true, bucket: "YYYY/MM/DD" };
      if (/^\d{1,2}-\d{1,2}-\d{4}$/.test(s)) return { valid: true, bucket: "DD-MM-YYYY" };
      if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(s)) return { valid: true, bucket: "DD/MM/YYYY" };
      if (!isNaN(Date.parse(s))) return { valid: true, bucket: "OTHER" };
      return { valid: false, bucket: null };
    }
    return { valid: false, bucket: null };
  }

  function mostFrequent(values) {
    const counts = {};
    values.forEach((v) => { counts[v] = (counts[v] || 0) + 1; });
    let best = null, bestCount = -1;
    Object.entries(counts).forEach(([k, c]) => { if (c > bestCount) { best = k; bestCount = c; } });
    return best;
  }

  // ---------- column-level checks ----------

  function checkColumns(sheetName, headers, rules, issues) {
    const trimmed = headers.map((h) => (h || "").trim());

    // Blank headers
    trimmed.forEach((h, i) => {
      if (!h) {
        issues.push(makeIssue(sheetName, cellAddr(i, 1), "", "Blank Header",
          `Column ${i + 1} has a blank header`, "warning"));
      }
    });

    // Duplicate headers
    const seen = {};
    trimmed.forEach((h, i) => {
      if (!h) return;
      const key = h.toLowerCase();
      (seen[key] = seen[key] || []).push(i);
    });
    Object.values(seen).forEach((idxs) => {
      if (idxs.length > 1) {
        idxs.slice(1).forEach((i) => {
          issues.push(makeIssue(sheetName, cellAddr(i, 1), headers[i], "Duplicate Column",
            `Duplicate header "${headers[i]}"`, "warning"));
        });
      }
    });

    if (rules.requiredColumns.length) {
      const lowerSet = new Set(trimmed.filter(Boolean).map((h) => h.toLowerCase()));
      const aliases = rules.columnAliases || {};

      // Missing required columns (an accepted column-mapping suggestion
      // counts as present, since the uploaded header alias resolves to it)
      rules.requiredColumns.forEach((col) => {
        const key = col.trim().toLowerCase();
        const aliasTarget = aliases[key];
        const satisfiedByAlias = aliasTarget && lowerSet.has(aliasTarget.trim().toLowerCase());
        if (!lowerSet.has(key) && !satisfiedByAlias) {
          issues.push(makeIssue(sheetName, "A1", col, "Missing Column",
            `Required column "${col}" was not found in this sheet`, "critical"));
        }
      });

      // Extra columns (present but not required, and not mapped as an alias)
      const reqSet = new Set(rules.requiredColumns.map((c) => c.trim().toLowerCase()));
      const aliasedHeaders = new Set(Object.values(aliases).map((h) => (h || "").trim().toLowerCase()));
      trimmed.forEach((h, i) => {
        if (h && !reqSet.has(h.toLowerCase()) && !aliasedHeaders.has(h.toLowerCase())) {
          issues.push(makeIssue(sheetName, cellAddr(i, 1), h, "Extra Column",
            `Column "${h}" is not in the required column list`, "info"));
        }
      });

      // Column order (optional — only checked when explicitly enabled)
      if (rules.enforceColumnOrder) {
        const actualOrder = trimmed.filter((h) => h && reqSet.has(h.toLowerCase())).map((h) => h.toLowerCase());
        const expectedOrder = rules.requiredColumns
          .map((c) => c.trim().toLowerCase())
          .filter((c) => lowerSet.has(c));
        const matches = actualOrder.length === expectedOrder.length &&
          actualOrder.every((h, i) => h === expectedOrder[i]);
        if (!matches) {
          issues.push(makeIssue(sheetName, "A1", "", "Column Order",
            `Column order does not match the required order: ${rules.requiredColumns.join(", ")}`, "info"));
        }
      }
    }
  }

  // ---------- formatting-based checks ----------

  function checkFormatting(sheetName, headers, sheetFormatting, issues) {
    if (!sheetFormatting) return;

    (sheetFormatting.hiddenRows || []).forEach((rowNumber) => {
      issues.push(makeIssue(sheetName, `Row ${rowNumber}`, "", "Hidden Row",
        `Row ${rowNumber} is hidden`, "warning"));
    });

    (sheetFormatting.hiddenColumns || []).forEach((idx) => {
      issues.push(makeIssue(sheetName, cellAddr(idx, 1), headers[idx] || "", "Hidden Column",
        `Column "${headers[idx] || cellAddr(idx, 1)}" is hidden`, "warning"));
    });

    (sheetFormatting.merges || []).forEach((range) => {
      issues.push(makeIssue(sheetName, range, "", "Merged Cells",
        `Cells ${range} are merged`, "info"));
    });

    const cellStyles = sheetFormatting.cellStyles || [];
    if (!cellStyles.length) return;

    const colCount = headers.length;
    for (let c = 0; c < colCount; c++) {
      const fontKeys = cellStyles.map((row) => row[c] && row[c].fontKey).filter(Boolean);
      const fillKeys = cellStyles.map((row) => row[c] && row[c].fillKey).filter(Boolean);

      if (new Set(fontKeys).size > 1) {
        const modeFont = mostFrequent(fontKeys);
        cellStyles.forEach((row, rIdx) => {
          const cell = row[c];
          if (cell && cell.fontKey && cell.fontKey !== modeFont) {
            issues.push(makeIssue(sheetName, cellAddr(c, rIdx + 2), headers[c] || "", "Different Font Style",
              `Font style differs from the rest of column "${headers[c] || ""}"`, "info"));
          }
        });
      }

      if (new Set(fillKeys).size > 1) {
        const modeFill = mostFrequent(fillKeys);
        cellStyles.forEach((row, rIdx) => {
          const cell = row[c];
          if (cell && cell.fillKey && cell.fillKey !== modeFill) {
            issues.push(makeIssue(sheetName, cellAddr(c, rIdx + 2), headers[c] || "", "Different Color",
              `Cell color differs from the rest of column "${headers[c] || ""}"`, "info"));
          }
        });
      }
    }
  }

  // ---------- row-level checks ----------

  function validateSheet(sheetName, sheet, rules, issues, sheetFormatting) {
    const headers = sheet.headers;
    const rows = sheet.rows;

    checkColumns(sheetName, headers, rules, issues);
    checkFormatting(sheetName, headers, sheetFormatting, issues);

    const colIndex = {};
    headers.forEach((h, i) => {
      const key = normHeader(h);
      if (key) colIndex[key] = i;
    });
    const aliases = rules.columnAliases || {};

    const seenRowKeys = new Map();      // rowKey -> [excelRow, ...]
    const seenDatesByCol = {};          // col -> { value -> [excelRow, ...] }
    const dateEntriesByCol = {};        // col -> [{ excelRow, value, valid, bucket }]
    const uniqueValuesByCol = {};       // col -> { value -> [excelRow, ...] }
    const colHasData = new Array(headers.length).fill(false);
    const today = new Date();

    rows.forEach((row, rIdx) => {
      const excelRow = rIdx + 2; // header occupies row 1

      const allEmpty = row.every((c) => !c || isEmptyValue(c.value));
      if (allEmpty) {
        issues.push(makeIssue(sheetName, `Row ${excelRow}`, "", "Empty Row",
          `Row ${excelRow} is completely empty`, "warning"));
        return; // skip further per-cell checks for a fully empty row
      }

      row.forEach((cell, cIdx) => {
        if (cell && !isEmptyValue(cell.value)) colHasData[cIdx] = true;
      });

      // Mandatory columns -> blank cell check (critical — user explicitly marked these)
      const mandatoryIdxSet = new Set();
      rules.mandatoryColumns.forEach((col) => {
        const idx = resolveIdx(col, colIndex, aliases);
        if (idx === undefined) return;
        mandatoryIdxSet.add(idx);
        const cell = row[idx];
        if (!cell || isEmptyValue(cell.value)) {
          issues.push(makeIssue(sheetName, cellAddr(idx, excelRow), col, "Blank Cell",
            `Mandatory field "${col}" is empty`, "critical"));
        }
      });

      // Baseline blank-cell check for every other column with a header. This runs
      // regardless of whether the user has configured any rules, so an obviously
      // empty cell always shows up in Validation Results instead of silently
      // passing just because no mandatory/date rule was set up for that column.
      const dateIdxSet = new Set(
        Object.keys(rules.dateColumns).map((c) => resolveIdx(c, colIndex, aliases)).filter((i) => i !== undefined)
      );
      headers.forEach((h, idx) => {
        if (!h || !h.trim()) return;
        if (mandatoryIdxSet.has(idx) || dateIdxSet.has(idx)) return; // already handled above with their own severity/type
        const cell = row[idx];
        if (!cell || isEmptyValue(cell.value)) {
          issues.push(makeIssue(sheetName, cellAddr(idx, excelRow), h, "Blank Cell",
            `Field "${h}" is empty`, "warning"));
        }
      });

      // Date columns -> collect for a second pass (invalid / missing / mixed format / future / duplicate)
      Object.keys(rules.dateColumns).forEach((col) => {
        const idx = resolveIdx(col, colIndex, aliases);
        if (idx === undefined) return;
        const cell = row[idx];
        const format = rules.dateColumns[col];
        const isMandatoryToo = rules.mandatoryColumns.some((m) => normHeader(m) === normHeader(col));

        if (!cell || isEmptyValue(cell.value)) {
          if (!isMandatoryToo) {
            issues.push(makeIssue(sheetName, cellAddr(idx, excelRow), col, "Missing Date",
              `Date field "${col}" is empty`, "warning"));
          }
          return;
        }

        const { valid, bucket } = classifyDatePattern(cell.value);
        if (!valid) {
          issues.push(makeIssue(sheetName, cellAddr(idx, excelRow), col, "Invalid Date",
            `Value "${cell.value}" is not a valid date (expected ${format})`, "critical"));
          return;
        }

        (dateEntriesByCol[col] = dateEntriesByCol[col] || []).push({ idx, excelRow, value: cell.value, bucket });

        const key = String(cell.value);
        seenDatesByCol[col] = seenDatesByCol[col] || {};
        (seenDatesByCol[col][key] = seenDatesByCol[col][key] || []).push(excelRow);

        const d = toDate(cell.value);
        if (d && d.getTime() > today.getTime()) {
          issues.push(makeIssue(sheetName, cellAddr(idx, excelRow), col, "Future Date",
            `Date "${cell.value}" is in the future`, "info"));
        }
      });

      // Number columns -> currency-as-text / invalid decimal / text-in-number / negative value
      rules.numberColumns.forEach((col) => {
        const idx = resolveIdx(col, colIndex, aliases);
        if (idx === undefined) return;
        const cell = row[idx];
        if (!cell || isEmptyValue(cell.value)) return;
        const raw = cell.value;

        if (typeof raw === "string" && CURRENCY_RE.test(raw.trim())) {
          issues.push(makeIssue(sheetName, cellAddr(idx, excelRow), col, "Currency As Text",
            `"${raw}" looks like currency stored as text`, "warning"));
          return;
        }

        if (typeof raw === "string" && /\d\.\d+\.\d+/.test(raw)) {
          issues.push(makeIssue(sheetName, cellAddr(idx, excelRow), col, "Invalid Decimal",
            `"${raw}" has more than one decimal point`, "critical"));
          return;
        }

        const num = toNumber(raw);
        if (isNaN(num)) {
          issues.push(makeIssue(sheetName, cellAddr(idx, excelRow), col, "Text In Number Field",
            `"${raw}" is not numeric`, "critical"));
        } else if (num < 0) {
          issues.push(makeIssue(sheetName, cellAddr(idx, excelRow), col, "Negative Value",
            `Negative value ${num}`, "warning"));
        }
      });

      // Boolean columns
      rules.booleanColumns.forEach((col) => {
        const idx = resolveIdx(col, colIndex, aliases);
        if (idx === undefined) return;
        const cell = row[idx];
        if (!cell || isEmptyValue(cell.value)) return;
        if (typeof cell.value === "boolean") return;
        const s = String(cell.value).trim().toLowerCase();
        if (!BOOLEAN_TRUE.has(s) && !BOOLEAN_FALSE.has(s)) {
          issues.push(makeIssue(sheetName, cellAddr(idx, excelRow), col, "Invalid Boolean",
            `"${cell.value}" is not a recognized boolean value (true/false, yes/no, 1/0)`, "critical"));
        }
      });

      // Unique columns -> collect for duplicate-value check
      rules.uniqueColumns.forEach((col) => {
        const idx = resolveIdx(col, colIndex, aliases);
        if (idx === undefined) return;
        const cell = row[idx];
        if (!cell || isEmptyValue(cell.value)) return;
        const key = String(cell.value).trim().toLowerCase();
        uniqueValuesByCol[col] = uniqueValuesByCol[col] || {};
        (uniqueValuesByCol[col][key] = uniqueValuesByCol[col][key] || []).push({ excelRow, idx, value: cell.value });
      });

      // Formulas + external references (whole row)
      if (rules.noFormulas) {
        row.forEach((cell, cIdx) => {
          if (!cell || !cell.formula) return;
          const isExternal = /\[.*\]/.test(cell.formula) || /'[^']*'!/.test(cell.formula);
          issues.push(makeIssue(sheetName, cellAddr(cIdx, excelRow), headers[cIdx] || "",
            isExternal ? "External Reference" : "Formula",
            `Formula found: =${cell.formula}`, "warning"));
        });
      }

      // Leading / trailing whitespace on any text cell
      row.forEach((cell, cIdx) => {
        if (cell && typeof cell.value === "string" && cell.value.trim() !== "" && cell.value !== cell.value.trim()) {
          issues.push(makeIssue(sheetName, cellAddr(cIdx, excelRow), headers[cIdx] || "",
            "Leading/Trailing Space", `"${cell.value}" has leading/trailing whitespace`, "info"));
        }
      });

      // Duplicate row detection
      const rowKey = row.map((c) => (c ? c.value : "")).join("|");
      (seenRowKeys.get(rowKey) || seenRowKeys.set(rowKey, []).get(rowKey)).push(excelRow);
    });

    // Empty columns (header present, but every data cell in the column is blank)
    headers.forEach((h, idx) => {
      if (h && h.trim() && !colHasData[idx] && rows.length > 0) {
        issues.push(makeIssue(sheetName, cellAddr(idx, 1), h, "Empty Column",
          `Column "${h}" has no data in any row`, "warning"));
      }
    });

    // Duplicate rows (everything after the first occurrence)
    seenRowKeys.forEach((rowNums) => {
      if (rowNums.length > 1) {
        rowNums.slice(1).forEach((rn) => {
          issues.push(makeIssue(sheetName, `Row ${rn}`, "", "Duplicate Row",
            `Duplicate of row ${rowNums[0]}`, "warning"));
        });
      }
    });

    // Duplicate dates per date column
    Object.entries(seenDatesByCol).forEach(([col, valMap]) => {
      const idx = resolveIdx(col, colIndex, aliases);
      Object.entries(valMap).forEach(([val, rowNums]) => {
        if (rowNums.length > 1) {
          rowNums.slice(1).forEach((rn) => {
            issues.push(makeIssue(sheetName, cellAddr(idx, rn), col, "Duplicate Date",
              `Duplicate date value "${val}"`, "info"));
          });
        }
      });
    });

    // Mixed date formats per date column (only meaningful across text-formatted values)
    Object.entries(dateEntriesByCol).forEach(([col, entries]) => {
      const textEntries = entries.filter((e) => e.bucket !== "NATIVE");
      const buckets = textEntries.map((e) => e.bucket);
      if (new Set(buckets).size > 1) {
        const majority = mostFrequent(buckets);
        textEntries.forEach((e) => {
          if (e.bucket !== majority) {
            issues.push(makeIssue(sheetName, cellAddr(e.idx, e.excelRow), col, "Mixed Date Format",
              `Date "${e.value}" uses a different format (${e.bucket}) than the rest of the column (${majority})`, "warning"));
          }
        });
      }
    });

    // Duplicate values per unique column (everything after the first occurrence)
    Object.entries(uniqueValuesByCol).forEach(([col, valMap]) => {
      Object.values(valMap).forEach((entries) => {
        if (entries.length > 1) {
          entries.slice(1).forEach((e) => {
            issues.push(makeIssue(sheetName, cellAddr(e.idx, e.excelRow), col, "Duplicate Value",
              `Duplicate value "${e.value}" in unique column "${col}"`, "warning"));
          });
        }
      });
    });
  }

  // ---------- public API ----------

  function validateWorkbook(workbookData, rules, formatting) {
    const issues = [];
    const fmt = formatting || {};
    Object.entries(workbookData).forEach(([sheetName, sheet]) => {
      validateSheet(sheetName, sheet, rules, issues, fmt[sheetName]);
    });
    issues.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
    return issues;
  }

  function summarize(issues, workbookData) {
    const sheetNames = Object.keys(workbookData);
    let rowCount = 0;
    let colCount = 0;
    sheetNames.forEach((name) => {
      rowCount += workbookData[name].rows.length;
      colCount = Math.max(colCount, workbookData[name].headers.length);
    });

    const byType = {};
    let critical = 0, warning = 0, info = 0;
    issues.forEach((i) => {
      byType[i.type] = (byType[i.type] || 0) + 1;
      if (i.severity === "critical") critical++;
      else if (i.severity === "warning") warning++;
      else info++;
    });

    return {
      sheetCount: sheetNames.length,
      rowCount,
      colCount,
      totalIssues: issues.length,
      critical,
      warning,
      info,
      byType,
    };
  }

  return { validateWorkbook, summarize, ISSUE_COLORS };
})();
