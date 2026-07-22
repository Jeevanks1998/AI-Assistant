/* intelligence.js — "AI-style" helpers that don't need a model call:
     - fuzzy/synonym column mapping suggestions
     - automatic column data-type detection
     - workbook data-quality scoring

   Exposes:
     Intelligence.suggestColumnMappings(headers, requiredColumns, aliases) -> [{expected, uploaded, score}]
     Intelligence.detectAllColumnTypes(sheet)                              -> { header: {type, confidence} }
     Intelligence.calculateQualityScore(summary)                          -> { score, label, tone }
*/

const Intelligence = (() => {

  // Common MMM header abbreviations -> canonical name. Not exhaustive —
  // just enough to make the common cases feel "smart" out of the box.
  const SYNONYMS = {
    "dt": "date",
    "camp": "campaign",
    "campaign name": "campaign",
    "cost": "spend",
    "budget": "spend",
    "rev": "revenue",
    "imp": "impressions",
    "imps": "impressions",
    "clk": "clicks",
    "clks": "clicks",
    "ctr%": "ctr",
    "id": "id",
    "channel name": "channel",
  };

  function norm(s) {
    return (s || "").toString().trim().toLowerCase();
  }

  function levenshtein(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    const dp = new Array(n + 1);
    for (let j = 0; j <= n; j++) dp[j] = j;
    for (let i = 1; i <= m; i++) {
      let prev = dp[0];
      dp[0] = i;
      for (let j = 1; j <= n; j++) {
        const tmp = dp[j];
        dp[j] = a[i - 1] === b[j - 1]
          ? prev
          : 1 + Math.min(prev, dp[j], dp[j - 1]);
        prev = tmp;
      }
    }
    return dp[n];
  }

  function similarity(a, b) {
    const na = norm(a), nb = norm(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    if (SYNONYMS[na] === nb || SYNONYMS[nb] === na) return 0.95;
    if (na.includes(nb) || nb.includes(na)) return 0.8;
    const dist = levenshtein(na, nb);
    const maxLen = Math.max(na.length, nb.length);
    return maxLen ? 1 - dist / maxLen : 0;
  }

  /**
   * For every required column not already present verbatim (and not already
   * aliased), find the closest uploaded header and suggest it if the match
   * is plausible.
   */
  function suggestColumnMappings(headers, requiredColumns, aliases) {
    aliases = aliases || {};
    const trimmedHeaders = (headers || []).map((h) => (h || "").trim()).filter(Boolean);
    const headerSetLower = new Set(trimmedHeaders.map((h) => h.toLowerCase()));
    const suggestions = [];

    (requiredColumns || []).forEach((expected) => {
      const key = norm(expected);
      if (headerSetLower.has(key)) return;      // already present exactly
      if (aliases[key]) return;                  // already mapped

      let best = null, bestScore = 0;
      trimmedHeaders.forEach((h) => {
        // Don't suggest a header that's already an exact match for a
        // *different* required column.
        if (headerSetLower.has(norm(h)) && requiredColumns.some((c) => norm(c) === norm(h))) return;
        const score = similarity(expected, h);
        if (score > bestScore) {
          bestScore = score;
          best = h;
        }
      });

      if (best && bestScore >= 0.5) {
        suggestions.push({ expected, uploaded: best, score: Math.round(bestScore * 100) });
      }
    });

    return suggestions;
  }

  // ---------- data-type detection ----------

  function isDateLike(v) {
    if (v instanceof Date) return !isNaN(v.getTime());
    if (typeof v === "string") {
      const s = v.trim();
      return /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(s) || /^\d{1,2}[-/]\d{1,2}[-/]\d{4}$/.test(s);
    }
    return false;
  }

  function isBooleanLike(v) {
    if (typeof v === "boolean") return true;
    const s = String(v).trim().toLowerCase();
    return ["true", "false", "yes", "no", "y", "n"].includes(s);
  }

  function isPercentLike(v, headerHint) {
    if (typeof v === "string" && /%\s*$/.test(v.trim())) return true;
    if (headerHint && /(%|percent|pct|rate|ctr|cvr|roas)/i.test(headerHint) && typeof v === "number" && v >= -1 && v <= 1) return true;
    return false;
  }

  function isCurrencyLike(v, headerHint) {
    if (typeof v === "string" && /^[₹$€£]/.test(v.trim())) return true;
    if (headerHint && /(spend|cost|revenue|budget|price|amount)/i.test(headerHint)) return true;
    return false;
  }

  function isIdLike(v, headerHint) {
    return !!(headerHint && /(^id$|\bid\b|_id$|campaign\s*id)/i.test(headerHint));
  }

  /**
   * Sample up to 200 non-empty values from a column and classify the
   * dominant type. Returns { type, confidence } where confidence is 0-1.
   */
  function detectColumnType(values, headerHint) {
    const sample = values.filter((v) => v !== null && v !== undefined && String(v).trim() !== "").slice(0, 200);
    if (!sample.length) return { type: "Empty", confidence: 0 };

    let dateCount = 0, numCount = 0, boolCount = 0, pctCount = 0, curCount = 0;
    sample.forEach((v) => {
      if (isDateLike(v)) dateCount++;
      else if (isBooleanLike(v)) boolCount++;
      else if (typeof v === "number" || (typeof v === "string" && !isNaN(Number(v.replace(/,/g, ""))))) {
        numCount++;
        if (isPercentLike(v, headerHint)) pctCount++;
        if (isCurrencyLike(v, headerHint)) curCount++;
      }
    });

    const total = sample.length;
    if (isIdLike(null, headerHint) && numCount / total > 0.6) {
      return { type: "ID", confidence: numCount / total };
    }
    if (dateCount / total >= 0.6) return { type: "Date", confidence: dateCount / total };
    if (boolCount / total >= 0.6) return { type: "Boolean", confidence: boolCount / total };
    if (numCount / total >= 0.6) {
      if (pctCount / numCount >= 0.5) return { type: "Percentage", confidence: numCount / total };
      if (curCount / numCount >= 0.5) return { type: "Currency", confidence: numCount / total };
      return { type: "Number", confidence: numCount / total };
    }
    return { type: "Text", confidence: (total - numCount - dateCount - boolCount) / total };
  }

  function detectAllColumnTypes(sheet) {
    const result = {};
    if (!sheet || !sheet.headers) return result;
    sheet.headers.forEach((h, idx) => {
      if (!h || !h.trim()) return;
      const colValues = sheet.rows.map((row) => row[idx] && row[idx].value);
      result[h] = detectColumnType(colValues, h);
    });
    return result;
  }

  // ---------- quality score ----------

  /**
   * Weighted score out of 100. Critical issues hurt the most, warnings a
   * little, info/suggestions barely at all — scaled against row count so a
   * huge workbook with a handful of issues doesn't get unfairly punished.
   */
  function calculateQualityScore(summary) {
    const rows = Math.max(summary.rowCount, 1);
    const penalty =
      (summary.critical * 3 + summary.warning * 1.2 + summary.info * 0.3) / rows * 100;
    let score = Math.round(Math.max(0, 100 - penalty));
    score = Math.min(100, score);

    let label, tone;
    if (score >= 90) { label = "Excellent"; tone = "success"; }
    else if (score >= 75) { label = "Good"; tone = "success"; }
    else if (score >= 50) { label = "Needs Attention"; tone = "warning"; }
    else { label = "Poor"; tone = "error"; }

    return { score, label, tone };
  }

  // ---------- narrative "AI summary" ----------

  /**
   * Turns raw counts into a short narrative paragraph, e.g.:
   * "The workbook contains 28,540 rows across 4 sheets. The data quality
   *  score is 96%. Most issues are concentrated in the 'Spend' column,
   *  where 18 negative values and 6 formulas were found. Review Spend
   *  before importing into your MMM model."
   * No LLM call — built entirely from the already-computed summary/issues.
   */
  function generateNarrativeSummary(summary, quality, issues) {
    const sentences = [];
    sentences.push(
      `The workbook contains ${summary.rowCount.toLocaleString()} rows across ${summary.sheetCount} sheet${summary.sheetCount === 1 ? "" : "s"}, ` +
      `with a data quality score of ${quality.score}% (${quality.label}).`
    );

    if (!issues.length) {
      sentences.push("No issues were found — this workbook looks ready to use.");
      return sentences.join(" ");
    }

    // Which column has the most issues?
    const byColumn = {};
    issues.forEach((i) => {
      const col = i.column && i.column.trim();
      if (!col) return;
      byColumn[col] = byColumn[col] || {};
      byColumn[col][i.type] = (byColumn[col][i.type] || 0) + 1;
      byColumn[col]._total = (byColumn[col]._total || 0) + 1;
    });
    const topColEntry = Object.entries(byColumn).sort((a, b) => b[1]._total - a[1]._total)[0];

    if (topColEntry) {
      const [col, typeCounts] = topColEntry;
      const total = typeCounts._total;
      const typeList = Object.entries(typeCounts)
        .filter(([k]) => k !== "_total")
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([type, count]) => `${count} ${type.toLowerCase()}${count === 1 ? "" : "s"}`)
        .join(" and ");
      const pct = Math.round((total / issues.length) * 100);
      sentences.push(
        `Most issues are concentrated in the "${col}" column (${pct}% of all issues), including ${typeList}.`
      );
    }

    if (summary.critical > 0) {
      sentences.push(`There ${summary.critical === 1 ? "is" : "are"} ${summary.critical} critical issue${summary.critical === 1 ? "" : "s"} that should be resolved before importing this data into your MMM model.`);
    } else if (summary.warning > 0) {
      sentences.push(`No critical issues, but ${summary.warning} warning${summary.warning === 1 ? "" : "s"} are worth reviewing.`);
    } else {
      sentences.push("Remaining items are minor suggestions only.");
    }

    return sentences.join(" ");
  }

  return {
    suggestColumnMappings,
    detectAllColumnTypes,
    detectColumnType,
    calculateQualityScore,
    generateNarrativeSummary,
  };
})();
