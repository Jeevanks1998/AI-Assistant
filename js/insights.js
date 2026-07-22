/* insights.js — lightweight natural-language Q&A over already-computed
   validation results. Not a real LLM call: pattern-matches common
   questions ("how many blanks", "which sheet has the most errors", "show
   only date errors"...) against the issues/summary already in memory.

   Exposes:
     Insights.answer(text, context) -> { text, filterType } | null
       context = { summary, quality, issues, workbookData, narrative }
       filterType, if present, is a Validator issue "type" string (or
       "all") the caller can use to drive the results table filter.
*/

const Insights = (() => {

  const DATE_TYPES = ["Invalid Date", "Missing Date", "Mixed Date Format", "Future Date", "Duplicate Date"];
  const FORMULA_TYPES = ["Formula", "External Reference"];
  const DUPLICATE_TYPES = ["Duplicate Row", "Duplicate Date", "Duplicate Value", "Duplicate Column"];
  const BLANK_TYPES = ["Blank Cell", "Empty Row", "Empty Column"];

  function countByTypes(issues, types) {
    return issues.filter((i) => types.includes(i.type)).length;
  }

  function sheetWithMostIssues(issues) {
    const counts = {};
    issues.forEach((i) => { counts[i.sheet] = (counts[i.sheet] || 0) + 1; });
    const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    return entries[0] || null;
  }

  function columnWithMostIssues(issues) {
    const counts = {};
    issues.forEach((i) => {
      const col = (i.column || "").trim();
      if (!col) return;
      counts[col] = (counts[col] || 0) + 1;
    });
    const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    return entries[0] || null;
  }

  /**
   * Returns { text, filterType } if the question was understood, else null.
   */
  function answer(text, ctx) {
    const q = text.trim().toLowerCase();
    const { summary, quality, issues } = ctx;

    if (!summary) return null; // nothing validated yet

    // "why is this invalid / why is this file invalid"
    if (/why\s+(is\s+)?(this|the)?\s*(file|workbook|it)?\s*(invalid|not\s+valid|failing|failed)/i.test(q)) {
      return { text: ctx.narrative || "I haven't generated a narrative summary yet — try validating again.", filterType: null };
    }

    // "how many blank(s) / empty cells"
    if (/how\s+many\s+(blank|empty)/i.test(q) || /blank\s+cells?\??$/i.test(q)) {
      return { text: `There are ${countByTypes(issues, BLANK_TYPES)} blank/empty issues (blank cells, empty rows, empty columns) in this workbook.`, filterType: BLANK_TYPES[0] };
    }

    // "how many duplicates"
    if (/how\s+many\s+duplicate/i.test(q) || /duplicate\s+rows?\??$/i.test(q)) {
      const n = countByTypes(issues, DUPLICATE_TYPES);
      return { text: `There ${n === 1 ? "is" : "are"} ${n} duplicate-related issue${n === 1 ? "" : "s"} (rows, dates, values, or columns).`, filterType: "Duplicate Row" };
    }

    // "how many critical / errors"
    if (/how\s+many\s+critical/i.test(q)) {
      return { text: `There are ${summary.critical} critical issue(s) that need to be fixed before this data is usable.`, filterType: null };
    }
    if (/how\s+many\s+(errors?|issues?)\b/i.test(q) && !/date|formula|blank|duplicate/.test(q)) {
      return { text: `I found ${summary.totalIssues} total issue(s): ${summary.critical} critical, ${summary.warning} warning(s), ${summary.info} suggestion(s).`, filterType: "all" };
    }

    // "which sheet has the most/highest errors"
    if (/which\s+sheet.*(most|highest|more)\s+errors?/i.test(q) || /sheet.*most\s+issues?/i.test(q)) {
      const top = sheetWithMostIssues(issues);
      return {
        text: top ? `"${top[0]}" has the most issues — ${top[1]} of them.` : "No issues found in any sheet.",
        filterType: null,
      };
    }

    // "which column has the most errors"
    if (/which\s+column.*(most|highest)\s+errors?/i.test(q) || /column.*most\s+issues?/i.test(q)) {
      const top = columnWithMostIssues(issues);
      return {
        text: top ? `"${top[0]}" has the most issues — ${top[1]} of them.` : "No column-level issues found.",
        filterType: null,
      };
    }

    // "show (only) date errors"
    if (/date\s+errors?/i.test(q) || /show.*dates?\b/i.test(q)) {
      return { text: `Filtering the results table to date-related issues (${countByTypes(issues, DATE_TYPES)} found).`, filterType: "Invalid Date" };
    }

    // "show formulas"
    if (/formulas?/i.test(q)) {
      return { text: `Filtering the results table to formula issues (${countByTypes(issues, FORMULA_TYPES)} found).`, filterType: "Formula" };
    }

    // "show sheet X" / "show only sheet 2"
    const sheetMatch = q.match(/sheet\s*([\w \-]+)/i);
    if (sheetMatch && /show|only|filter/.test(q)) {
      const wanted = sheetMatch[1].trim();
      const match = Object.keys(summary.byType).length && issues.find((i) => i.sheet.toLowerCase().includes(wanted));
      if (match) {
        return { text: `Showing issues from sheets matching "${wanted}".`, filterType: "all", sheetFilter: wanted };
      }
    }

    // "quality score" / "data quality"
    if (/quality\s+score/i.test(q) || /how\s+good\s+is\s+this/i.test(q)) {
      return { text: `The data quality score is ${quality.score}% (${quality.label}).`, filterType: null };
    }

    // "can I use this for mmm" / "is this ready"
    if (/(can\s+i\s+use\s+this|ready\s+for\s+mmm|good\s+for\s+mmm|suitable\s+for\s+mmm)/i.test(q)) {
      const ok = summary.critical === 0 && quality.score >= 50;
      return {
        text: ok
          ? `Yes — there are no critical issues. Quality score is ${quality.score}% (${quality.label}), so this should be usable for MMM, though you may want to review the ${summary.warning} warning(s) first.`
          : `Not yet — quality score is ${quality.score}% (${quality.label})${summary.critical ? ` and there ${summary.critical === 1 ? "is" : "are"} ${summary.critical} critical issue(s) to resolve` : ""}. Review the warnings and suggestions before importing into your MMM model.`,
        filterType: ok ? null : "all",
      };
    }

    return null;
  }

  /**
   * Small-talk / general conversation layer — handled separately from
   * answer() because it doesn't require a validated workbook. Returns a
   * string or null. `name` personalizes the reply the way Ava should.
   */
  function smallTalk(text, name) {
    const q = text.trim().toLowerCase();
    const who = name ? `, ${name}` : "";

    // ---------- greetings ----------
    if (/^(good\s?morning)\b/.test(q)) {
      return `Good morning${who}! ☀️ Ready to check a workbook whenever you are — or ask me anything about MMM data.`;
    }
    if (/^(good\s?afternoon)\b/.test(q)) {
      return `Good afternoon${who}! Hope it's going well. What would you like help with?`;
    }
    if (/^(good\s?evening|good\s?night)\b/.test(q)) {
      return `Good evening${who}! Still happy to run a validation if you'd like, or we can wrap up for the day — your call.`;
    }
    if (/^(hi|hello|hey|yo|hiya|sup|namaste)\b/.test(q)) {
      return `Hello${who}! 👋 I'm ready whenever you are — upload a workbook or ask me anything about MMM data validation.`;
    }
    if (/how\s+are\s+you|how('?s| is)\s+it\s+going|how\s+are\s+things/.test(q)) {
      return `I'm doing well, thanks for asking${who}! Ready to dig into a workbook whenever you are.`;
    }

    // ---------- farewells ----------
    if (/^(bye|goodbye|see\s+ya|see\s+you|later|gtg|good\s?bye)\b/.test(q)) {
      return `Goodbye${who}! 👋 Your history and settings are saved, so pick up right where you left off next time.`;
    }

    // ---------- identity / capability ----------
    if (/who\s+are\s+you/.test(q)) {
      return `I'm Ava, your AI MMM Excel Validation Assistant. I check your workbooks for data quality issues — invalid dates, duplicates, blanks, formulas — and help get your data ready for Marketing Mix Modeling.`;
    }
    if (/what\s+can\s+you\s+do/.test(q) || /^help$/.test(q) || /guide\s+me/.test(q)) {
      return `Here's what I can do${who}:\n\n• Take your validation rules in plain English (required columns, date formats, mandatory fields, unique/boolean columns)\n• Read and analyze your Excel workbook\n• Auto-detect column data types\n• Run a full validation and score data quality\n• Explain issues in plain language and recommend fixes\n• Export a highlighted workbook, PDF summary, CSV, or JSON report\n• Remember past validations in your History\n\nStart by uploading a workbook from the Workbook tab, or tell me your rules right here in chat.`;
    }

    // ---------- confusion / reassurance ----------
    if (/^i'?m\s+confused|don'?t\s+understand|not\s+sure\s+what|i'?m\s+lost|what\s+do\s+i\s+do\s*\??$/.test(q)) {
      return `No worries${who} — let's take it one step at a time. Tell me what you'd like help with: I can explain validation results, workbook quality, or any issue I've found. If you haven't uploaded a file yet, that's the best place to start — head to the Workbook tab.`;
    }

    // ---------- concept explanations ----------
    if (/explain\s+validation\b/.test(q)) {
      return `Validation means checking your workbook against a set of rules — required columns, correct data types, no blank mandatory fields, no duplicate rows, valid date formats, and no leftover formulas. I flag anything that breaks a rule as Critical, Warning, or Suggestion, then generate a highlighted copy of your file so you can see exactly where the issues are.`;
    }
    if (/(explain|what\s+(is|are|does)|tell\s+me\s+about)\s+duplicate/.test(q)) {
      return `Certainly${who}.\n\nDuplicate rows are records that appear more than once in your data. They can distort MMM calculations because they may double-count spend, impressions, or conversions — which quietly inflates your numbers. I flag them so you can decide whether to remove or merge them before analysis.`;
    }
    if (/(explain|what\s+(is|are|does)|tell\s+me\s+about)\s+(blank|empty)/.test(q)) {
      return `Blank cells are missing values in columns you'd normally expect data in — like a Spend row with no number. In MMM, a blank often gets read as zero, which can understate a channel's real contribution, so I flag them, especially in mandatory columns.`;
    }
    if (/(explain|what\s+(is|are|does)|tell\s+me\s+about)\s+formula/.test(q)) {
      return `Formula cells contain live Excel calculations (like =SUM(...)) instead of static values. They're risky for MMM pipelines because the result can silently change if a referenced cell moves or is edited later. I flag them so you can convert critical columns to plain values before modeling.`;
    }
    if (/(explain|what\s+(is|are|does)|tell\s+me\s+about)\s+(invalid\s+)?date/.test(q)) {
      return `Date issues cover a few things: invalid dates (text that isn't a real date), mixed formats (some rows DD-MM-YYYY, others MM-DD-YYYY), missing dates, and dates oddly far in the future. MMM models are time-series based, so inconsistent dates can misalign your whole timeline.`;
    }
    if (/(explain|what\s+(is|are|does))\s+mandatory/.test(q)) {
      return `A mandatory column is one you've told me can never be left blank — like Campaign or Date. If any row is missing a value there, I flag it as a Critical issue, since it usually breaks downstream joins or calculations.`;
    }
    if (/(explain|what\s+(is|are|does))\s+unique/.test(q)) {
      return `A unique column shouldn't repeat the same value across rows — think Campaign ID. If I find repeats, I flag them as duplicates so you can catch accidental double-entries.`;
    }
    if (/(explain|what\s+(is|are|does))\s+boolean/.test(q)) {
      return `A boolean column should only ever hold two states — true/false, yes/no, or 1/0. Anything else in that column (typos, blanks, stray text) gets flagged so the field stays clean for modeling.`;
    }
    if (/tell\s+me\s+about\s+mmm|what\s+is\s+mmm\b/.test(q)) {
      return `Marketing Mix Modeling (MMM) is a statistical approach that estimates how much each marketing channel (spend, impressions, clicks, etc.) contributes to outcomes like revenue. It's only as good as the data behind it — which is why clean, consistent dates, complete mandatory fields, and no duplicate rows matter so much before you build a model.`;
    }
    if (/explain\s+quality\s+score|how\s+is\s+(the\s+)?(quality\s+)?score\s+calculated/.test(q)) {
      return `The quality score is a 0–100% estimate of how clean your workbook is, based on the number and severity of issues found relative to your data size. Critical issues (like invalid dates or missing mandatory fields) hurt the score the most, warnings a bit less, and suggestions the least. Above ~90% is generally considered MMM-ready.`;
    }
    if (/show\s+validation\s+history|past\s+validations?/.test(q)) {
      return `You can find all your past validations in the History tab in the sidebar — including the quality score and issue count for each one.`;
    }
    if (/thank/.test(q)) {
      return `You're welcome${who}! Let me know if there's anything else I can check.`;
    }
    return null;
  }

  /**
   * Contextual follow-up chips shown under Ava's chat replies, so the
   * person can tap instead of typing. Adapts to whether a workbook has
   * been validated yet.
   */
  function suggestChips(ctx) {
    ctx = ctx || {};
    if (!ctx.hasSummary) {
      return [
        { label: "What can you do?", value: "What can you do?" },
        { label: "Upload Workbook", goto: "workbook" },
        { label: "Explain quality score", value: "Explain quality score" },
      ];
    }
    return [
      { label: "Show Errors", goto: "validation", filter: "all" },
      { label: "Explain Score", value: "Explain quality score" },
      { label: "Show Preview", goto: "validation" },
      { label: "Download Report", goto: "reports" },
      { label: "Validate Again", goto: "workbook" },
    ];
  }

  return { answer, smallTalk, suggestChips };
})();
