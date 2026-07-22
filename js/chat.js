/* chat.js — parses chat input into structured validation rules
   and drives the conversational side of the app.
*/

const Chat = (() => {

  const rules = {
    requiredColumns: [],
    mandatoryColumns: [],
    dateColumns: {},
    numberColumns: [],
    uniqueColumns: [],
    booleanColumns: [],
    noFormulas: true,
    enforceColumnOrder: false,
    columnAliases: {}, // normalized(expected name) -> actual uploaded header text
  };

  function reset() {
    rules.requiredColumns = [];
    rules.mandatoryColumns = [];
    rules.dateColumns = {};
    rules.numberColumns = [];
    rules.uniqueColumns = [];
    rules.booleanColumns = [];
    rules.noFormulas = true;
    rules.enforceColumnOrder = false;
    rules.columnAliases = {};
  }

  /** Record that an uploaded header should be treated as the given expected
   *  (required) column name for validation purposes — used by the
   *  intelligent column-mapping suggestions in the upload flow. */
  function setAlias(expectedCol, uploadedHeader) {
    const key = expectedCol.trim().toLowerCase();
    rules.columnAliases[key] = uploadedHeader;
  }

  /**
   * Bulk-populate rules from Intelligence.detectAllColumnTypes() output for
   * a sheet — used by the "Would you like me to generate validation rules
   * automatically?" prompt when a user uploads a file with no rules yet.
   * columnTypes: { header: {type, confidence} }
   */
  function applyAutoRules(columnTypes) {
    const headers = Object.keys(columnTypes);
    rules.requiredColumns = Array.from(new Set([...rules.requiredColumns, ...headers]));

    headers.forEach((h) => {
      const type = columnTypes[h].type;
      if (type === "Date" && !rules.dateColumns[h]) {
        rules.dateColumns[h] = "Auto-detected";
      } else if ((type === "Number" || type === "Currency" || type === "Percentage")) {
        rules.numberColumns = Array.from(new Set([...rules.numberColumns, h]));
      } else if (type === "Boolean") {
        rules.booleanColumns = Array.from(new Set([...rules.booleanColumns, h]));
      } else if (type === "ID") {
        rules.uniqueColumns = Array.from(new Set([...rules.uniqueColumns, h]));
      }
    });

    return `Generated rules for ${headers.length} column(s): required columns set, ` +
      `${Object.keys(rules.dateColumns).length} date column(s), ${rules.numberColumns.length} number column(s), ` +
      `${rules.booleanColumns.length} boolean column(s), ${rules.uniqueColumns.length} unique column(s).`;
  }

  function splitList(str) {
    return str.split(/,|\n|;/).map((s) => s.trim()).filter(Boolean);
  }

  /**
   * Parse a free-text chat message and merge any recognized rules into
   * the shared rules object. Returns a human-readable acknowledgement.
   */
  function parseMessage(text) {
    const lower = text.toLowerCase();
    const acks = [];

    // Required columns: "Required columns: Date, Campaign, Spend"
    const reqMatch = text.match(/required\s+columns?\s*[:\-]?\s*(.+)/i);
    if (reqMatch) {
      const cols = splitList(reqMatch[1]);
      rules.requiredColumns = Array.from(new Set([...rules.requiredColumns, ...cols]));
      acks.push(`Added ${cols.length} required column(s): ${cols.join(", ")}`);
    }

    // Mandatory field: "Campaign is mandatory" or "Campaign -> Mandatory"
    const mandatoryMatches = [...text.matchAll(/([A-Za-z0-9 _]+?)\s*(?:→|->|is)?\s*mandatory/gi)];
    mandatoryMatches.forEach((m) => {
      const col = m[1].trim().replace(/^[•\-]\s*/, "");
      if (col && col.length < 40 && !lower.includes("mandatory field")) {
        rules.mandatoryColumns = Array.from(new Set([...rules.mandatoryColumns, col]));
        acks.push(`Marked "${col}" as mandatory`);
      }
    });

    // Date rule: "Date -> DD-MM-YYYY" or "Date should be DD-MM-YYYY"
    const dateMatches = [...text.matchAll(/([A-Za-z0-9 _]+?)\s*(?:→|->)\s*(DD[-/]MM[-/]YYYY|MM[-/]DD[-/]YYYY|YYYY[-/]MM[-/]DD|Number|Date)/gi)];
    dateMatches.forEach((m) => {
      const col = m[1].trim().replace(/^[•\-]\s*/, "");
      const type = m[2].trim();
      if (/date/i.test(type) || /[-/]/.test(type)) {
        rules.dateColumns[col] = type;
        acks.push(`Set date format for "${col}": ${type}`);
      } else if (/number/i.test(type)) {
        rules.numberColumns = Array.from(new Set([...rules.numberColumns, col]));
        acks.push(`Marked "${col}" as a number column`);
      }
    });

    // Formula rule
    if (/formulas?\s+not\s+allowed/i.test(text) || /no\s+formulas/i.test(text)) {
      rules.noFormulas = true;
      acks.push("Formulas will be flagged as issues");
    }
    if (/formulas?\s+(are\s+)?allowed/i.test(text)) {
      rules.noFormulas = false;
      acks.push("Formulas will be allowed");
    }

    // Number column shorthand: "Spend is a number" / "Spend -> Number" handled above
    const numberMatch = [...text.matchAll(/([A-Za-z0-9 _]+?)\s*(?:→|->|is)\s*(?:a\s+)?number/gi)];
    numberMatch.forEach((m) => {
      const col = m[1].trim().replace(/^[•\-]\s*/, "");
      if (col && col.length < 40) {
        rules.numberColumns = Array.from(new Set([...rules.numberColumns, col]));
      }
    });

    // Unique column: "Campaign -> Unique" / "Campaign ID is unique"
    const uniqueMatches = [...text.matchAll(/([A-Za-z0-9 _]+?)\s*(?:→|->|is|must be)?\s*unique/gi)];
    uniqueMatches.forEach((m) => {
      const col = m[1].trim().replace(/^[•\-]\s*/, "");
      if (col && col.length < 40) {
        rules.uniqueColumns = Array.from(new Set([...rules.uniqueColumns, col]));
        acks.push(`Marked "${col}" as unique — duplicate values will be flagged`);
      }
    });

    // Boolean column: "Active -> Boolean" / "Active is boolean"
    const booleanMatches = [...text.matchAll(/([A-Za-z0-9 _]+?)\s*(?:→|->|is)?\s*boolean/gi)];
    booleanMatches.forEach((m) => {
      const col = m[1].trim().replace(/^[•\-]\s*/, "");
      if (col && col.length < 40) {
        rules.booleanColumns = Array.from(new Set([...rules.booleanColumns, col]));
        acks.push(`Marked "${col}" as a boolean column (true/false, yes/no, 1/0)`);
      }
    });

    // Column order: "enforce column order" / "check column order"
    if (/(enforce|check|validate)\s+column\s+order/i.test(text) || /column\s+order\s+matters/i.test(text)) {
      rules.enforceColumnOrder = true;
      acks.push("Column order will be checked against the required column list");
    }

    if (!acks.length) {
      return null; // nothing recognized
    }
    return acks.join(". ");
  }

  function getRules() {
    return rules;
  }

  function rulesSummaryText() {
    const parts = [];
    if (rules.requiredColumns.length) parts.push(`Required columns: ${rules.requiredColumns.join(", ")}`);
    if (rules.mandatoryColumns.length) parts.push(`Mandatory: ${rules.mandatoryColumns.join(", ")}`);
    if (Object.keys(rules.dateColumns).length) {
      parts.push(`Date rules: ${Object.entries(rules.dateColumns).map(([k, v]) => `${k} → ${v}`).join(", ")}`);
    }
    if (rules.numberColumns.length) parts.push(`Number columns: ${rules.numberColumns.join(", ")}`);
    if (rules.uniqueColumns.length) parts.push(`Unique columns: ${rules.uniqueColumns.join(", ")}`);
    if (rules.booleanColumns.length) parts.push(`Boolean columns: ${rules.booleanColumns.join(", ")}`);
    parts.push(`Formulas allowed: ${rules.noFormulas ? "No" : "Yes"}`);
    parts.push(`Column order enforced: ${rules.enforceColumnOrder ? "Yes" : "No"}`);
    const aliasEntries = Object.entries(rules.columnAliases);
    if (aliasEntries.length) {
      parts.push(`Column mappings: ${aliasEntries.map(([k, v]) => `"${v}" → ${k}`).join(", ")}`);
    }
    return parts.join("\n");
  }

  return { parseMessage, getRules, reset, rulesSummaryText, setAlias, applyAutoRules };
})();
