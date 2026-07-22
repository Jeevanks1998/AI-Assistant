/* app.js — wires splash, welcome, sidebar navigation, chat, upload,
   validation, dashboard, reports, history, and settings together.
*/

const App = (() => {
  let currentFile = null;
  let currentParsed = null;
  let lastIssues = [];
  let lastSummary = null;
  let lastQuality = null;
  let lastNarrative = "";
  let highlightedBlob = null;
  let currentView = "dashboard";

  const SUGGESTED_PROMPTS = [
    "What can you do?",
    "How many sheets?",
    "Explain quality score",
    "Can I use this for MMM?",
  ];

  function init() {
    UI.initSplashParticles();
    UI.initBgParticles();
    applyTheme(Ava.get("theme") || "light");
    initSplash();
    wireNav();
    wireWelcome();
    wireChat();
    wireUpload();
    wireResults();
    wireReports();
    wireSettings();
    wireHistory();
    UI.renderSuggestedPrompts(SUGGESTED_PROMPTS, (p) => submitChat(p));
    UI.renderHistory();
  }

  // ---------------- Splash & Welcome ----------------

  function initSplash() {
    setTimeout(() => {
      document.getElementById("splash").classList.add("hide");
      const savedName = Ava.getName();
      if (savedName) {
        enterApp(savedName, true);
      } else {
        document.getElementById("welcomeScreen").classList.add("show");
        document.getElementById("welcomeNameInput").focus();
      }
    }, 2400);
  }

  function wireWelcome() {
    const input = document.getElementById("welcomeNameInput");
    const goBtn = document.getElementById("welcomeContinueBtn");
    const skipBtn = document.getElementById("welcomeSkipBtn");
    const submit = () => {
      const name = input.value.trim();
      enterApp(name, false);
    };
    goBtn.addEventListener("click", submit);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
    skipBtn.addEventListener("click", () => enterApp("", false));
  }

  function enterApp(name, skipGreeting) {
    if (name) Ava.setName(name);
    document.getElementById("welcomeScreen").classList.remove("show");
    document.getElementById("app").classList.add("show");
    document.getElementById("sidebarUserName").textContent = name || "Guest";
    document.getElementById("settingsNameInput").value = name || "";
    updateDashHero();

    if (!skipGreeting) {
      UI.botReply(
        name
          ? `Nice to meet you, ${name}! I'm ready whenever you are. Upload a workbook from the Workbook tab, or tell me your validation rules right here in chat.`
          : `No problem — I'm ready whenever you are. Upload a workbook from the Workbook tab, or tell me your validation rules right here in chat.`,
        [], 500
      );
    } else {
      UI.addMessage(
        `Welcome back${name ? ", " + name : ""}! I'm ready whenever you are.`,
        "bot"
      );
    }
  }

  function updateDashHero() {
    const name = Ava.getName();
    document.getElementById("dashHeroTitle").textContent = name ? `Welcome back, ${name} 👋` : "Welcome back 👋";
    const emptyHeading = document.getElementById("dashEmptyHeading");
    if (emptyHeading) emptyHeading.textContent = name ? `Hello, ${name} 👋` : "Hello 👋";
  }

  function hasValidatedWorkbook() {
    return !!lastSummary;
  }

  // ---------------- Sidebar navigation ----------------

  function wireNav() {
    document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => goToView(btn.dataset.view));
    });
    document.querySelectorAll("[data-goto]").forEach((btn) => {
      btn.addEventListener("click", () => goToView(btn.dataset.goto));
    });
    document.getElementById("themeToggleBtn").addEventListener("click", () => {
      applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
    });
    const menuBtn = document.getElementById("menuToggleBtn");
    menuBtn.style.display = "";
    menuBtn.addEventListener("click", () => document.getElementById("sidebar").classList.toggle("open"));
  }

  const VIEW_TITLES = {
    dashboard: "Dashboard", chat: "Chat", workbook: "Workbook Upload",
    validation: "Validation Results", reports: "Reports", history: "History", settings: "Settings",
  };

  function goToView(view) {
    currentView = view;
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    document.getElementById(`view-${view}`).classList.add("active");
    document.querySelectorAll(".nav-item[data-view]").forEach((btn) => btn.classList.toggle("active", btn.dataset.view === view));
    document.getElementById("topbarTitle").textContent = VIEW_TITLES[view] || view;
    document.getElementById("sidebar").classList.remove("open");
    if (view === "validation") {
      document.getElementById("validationEmpty").hidden = !!lastSummary;
    }
    if (view === "history") UI.renderHistory();
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    Ava.set("theme", theme);
    const icon = document.querySelector("#themeToggleBtn i");
    if (icon) icon.className = theme === "dark" ? "fa-solid fa-sun" : "fa-solid fa-moon";
    document.querySelectorAll("[data-theme-choice]").forEach((b) => b.classList.toggle("active", b.dataset.themeChoice === theme));
  }

  // ---------------- Chat ----------------

  function wireChat() {
    const chatForm = document.getElementById("chatForm");
    const chatInput = document.getElementById("chatInput");
    const quickRules = document.getElementById("quickRules");
    const clearChatBtn = document.getElementById("clearChatBtn");

    chatForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = chatInput.value.trim();
      if (!text) return;
      chatInput.value = "";
      submitChat(text);
    });

    quickRules.addEventListener("click", (e) => {
      const btn = e.target.closest(".chip");
      if (!btn) return;
      const rule = btn.dataset.rule;
      const templates = {
        columns: "Required columns: Date, Campaign, Spend, Impressions, Clicks, Revenue",
        date: "Date → DD-MM-YYYY",
        mandatory: "Campaign → Mandatory",
        noformula: "Formulas not allowed",
        unique: "Campaign → Unique",
        boolean: "Active → Boolean",
      };
      if (rule === "reset") {
        Chat.reset();
        UI.botReply("Reset rules. Starting fresh — tell me your required columns and validation rules.", [], 300);
        return;
      }
      if (!rule) return;
      chatInput.value = templates[rule] || "";
      chatInput.focus();
    });

    clearChatBtn.addEventListener("click", () => {
      UI.clearChat();
      UI.addMessage(`Chat cleared${Ava.greetingName()}. How can I help?`, "bot");
    });
  }

  function submitChat(text) {
    UI.addMessage(text, "user");

    // 1) small talk / general conversation
    const smallTalk = Insights.smallTalk(text, Ava.getName());
    if (smallTalk) { UI.botReply(smallTalk, [], 500); return; }

    // 2) structured rule parsing
    const ack = Chat.parseMessage(text);
    if (ack) {
      UI.botReply(`Got it. ${ack}.\n\nCurrent rules:\n${Chat.rulesSummaryText()}`, [], 500);
      if (currentParsed && /required\s+columns?/i.test(text)) suggestMappingsForCurrentFile();
      return;
    }

    // 3) "validate"
    if (/^validate/i.test(text)) {
      if (currentParsed) { runValidation(); }
      else { UI.botReply("Please upload an Excel workbook first, then I'll validate it.", [], 400); }
      return;
    }

    // 4) natural-language question about computed results
    const insight = lastSummary
      ? Insights.answer(text, { summary: lastSummary, quality: lastQuality, issues: lastIssues, narrative: lastNarrative })
      : null;

    if (insight) {
      UI.botReply(insight.text, [], 500).then(() => { if (insight.filterType) { goToView("validation"); UI.setFilter(insight.filterType); } });
      return;
    }

    if (!lastSummary) {
      UI.botReply(
        "I didn't catch a rule in that message. Try formats like:\n" +
        '"Required columns: Date, Campaign, Spend"\n"Date → DD-MM-YYYY"\n"Campaign → Mandatory"\n"Formulas not allowed"\n\n' +
        'Or upload a file and validate it — then ask things like "how many blanks?" or "which sheet has the most errors?"',
        [], 500
      );
    } else {
      UI.botReply(
        'I\'m not sure how to answer that. Try questions like "how many blank cells?", "which sheet has the most errors?", ' +
        '"show date errors", "how many duplicates?", or "can I use this for MMM?" — or give me a new rule to add.',
        [], 500
      );
    }
  }

  // ---------------- Upload ----------------

  function wireUpload() {
    const dropzone = document.getElementById("dropzone");
    const fileInput = document.getElementById("fileInput");
    const browseBtn = document.getElementById("browseBtn");

    browseBtn.addEventListener("click", () => fileInput.click());
    dropzone.addEventListener("click", () => fileInput.click());

    ["dragenter", "dragover"].forEach((evt) => dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.add("dragover"); }));
    ["dragleave", "drop"].forEach((evt) => dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.remove("dragover"); }));
    dropzone.addEventListener("drop", (e) => { const file = e.dataTransfer.files[0]; if (file) handleFile(file); });
    fileInput.addEventListener("change", (e) => { const file = e.target.files[0]; if (file) handleFile(file); });

    document.getElementById("validateBtn").addEventListener("click", runValidation);
  }

  async function handleFile(file) {
    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      UI.botReply(`"${file.name}" isn't a supported Excel file. Please upload a .xlsx or .xls file.`, [], 400);
      UI.setStatus("Unsupported file", "error");
      return;
    }
    currentFile = file;
    const fileInfo = document.getElementById("fileInfo");
    fileInfo.hidden = false;
    document.getElementById("fileName").textContent = file.name;
    document.getElementById("fileMeta").textContent = `${(file.size / 1024).toFixed(1)} KB — reading…`;

    const bar = document.getElementById("uploadBar");
    const fill = document.getElementById("uploadBarFill");
    bar.hidden = false;
    fill.style.width = "0%";
    requestAnimationFrame(() => { fill.style.width = "70%"; });

    UI.setStatus("Reading file…", "busy");
    try {
      currentParsed = await ExcelHandler.readWorkbook(file);
      fill.style.width = "100%";
      setTimeout(() => { bar.hidden = true; document.getElementById("fileInfo").querySelector(".file-info-row").classList.add("success-pop"); }, 300);

      document.getElementById("fileMeta").textContent = `${(file.size / 1024).toFixed(1)} KB — ready to validate`;

      const sheetCount = currentParsed.sheetNames.length;
      const hidden = currentParsed.hiddenSheets.length;
      UI.botReply(
        `Uploaded "${file.name}" — workbook read successfully.\nSheets: ${sheetCount}${hidden ? ` (${hidden} hidden)` : ""}\n` +
        `Sheet names: ${currentParsed.sheetNames.join(", ")}`,
        [], 500
      );

      announceColumnTypes();
      UI.setStatus("Ready to validate", "ok");
      suggestMappingsForCurrentFile();
      offerAutoRuleGeneration();
    } catch (err) {
      UI.botReply(`I couldn't read that file: ${err.message}`, [], 400);
      UI.setStatus("Read error", "error");
      bar.hidden = true;
    }
  }

  function offerAutoRuleGeneration() {
    if (!currentParsed) return;
    const rules = Chat.getRules();
    if (rules.requiredColumns.length) return;

    const firstSheetName = currentParsed.sheetNames[0];
    const firstSheet = currentParsed.workbookData[firstSheetName];
    if (!firstSheet || !firstSheet.headers.filter(Boolean).length) return;

    const columnList = firstSheet.headers.filter(Boolean).map((h) => `• ${h}`).join("\n");
    UI.botReply(
      `You haven't defined any rules yet. I found these columns:\n\n${columnList}\n\nWould you like me to generate validation rules automatically (required columns, date/number/boolean checks based on the detected types)?`,
      [
        { label: "Yes, generate rules", onClick: () => {
          const types = Intelligence.detectAllColumnTypes(firstSheet);
          const ack = Chat.applyAutoRules(types);
          UI.botReply(`${ack}\n\nCurrent rules:\n${Chat.rulesSummaryText()}\n\nHead to the Workbook tab and click "Validate Workbook" whenever you're ready.`, [], 500);
        } },
        { label: "No, I'll set rules myself", onClick: () => UI.botReply("No problem — tell me your rules whenever you're ready.", [], 400) },
      ],
      600
    );
  }

  function announceColumnTypes() {
    if (!currentParsed) return;
    const firstSheetName = currentParsed.sheetNames[0];
    const firstSheet = currentParsed.workbookData[firstSheetName];
    if (!firstSheet) return;
    const types = Intelligence.detectAllColumnTypes(firstSheet);
    const lines = Object.entries(types).map(([h, info]) => `${h} → ${info.type}`);
    if (lines.length) {
      const extra = currentParsed.sheetNames.length > 1
        ? `\n\n(Showing "${firstSheetName}" — types are detected per-sheet and appear in the summary panel after validation.)`
        : "";
      UI.botReply(`I scanned the columns and detected these data types automatically:\n${lines.join("\n")}${extra}`, [], 550);
    }
  }

  function suggestMappingsForCurrentFile() {
    if (!currentParsed) return;
    const rules = Chat.getRules();
    if (!rules.requiredColumns.length) return;

    const allHeaders = new Set();
    Object.values(currentParsed.workbookData).forEach((sheet) => sheet.headers.forEach((h) => { if (h && h.trim()) allHeaders.add(h.trim()); }));

    const suggestions = Intelligence.suggestColumnMappings(Array.from(allHeaders), rules.requiredColumns, rules.columnAliases);
    suggestions.forEach((s) => {
      UI.botReply(
        `I found a column similar to "${s.expected}": "${s.uploaded}" (${s.score}% match). Would you like me to map it?`,
        [
          { label: `Yes, map "${s.uploaded}" → ${s.expected}`, onClick: () => {
            Chat.setAlias(s.expected, s.uploaded);
            UI.botReply(`Mapped "${s.uploaded}" → ${s.expected}. This column will now count as present when validating.`, [], 400);
          } },
          { label: "No, keep separate", onClick: () => UI.botReply("Okay, keeping it as a separate column.", [], 300) },
        ],
        500
      );
    });
  }

  // ---------------- Validate ----------------

  async function runValidation() {
    if (!currentParsed) return;
    const rules = Chat.getRules();

    if (!rules.requiredColumns.length) {
      UI.botReply(
        "You haven't given me any required columns yet — I'll still run generic data-quality checks " +
        "(blank cells, formulas, duplicates, dates already detected), but for full validation, define required columns first.",
        [], 400
      );
    }

    goToView("workbook");
    UI.setStatus("Validating…", "busy");
    UI.initProgress();
    summaryPanelsHidden(true);

    await UI.stepThroughProgress();

    const issues = Validator.validateWorkbook(currentParsed.workbookData, rules, currentParsed.formatting);
    lastIssues = issues;
    const summary = Validator.summarize(issues, currentParsed.workbookData);
    const quality = Intelligence.calculateQualityScore(summary);
    const narrative = Intelligence.generateNarrativeSummary(summary, quality, issues);
    lastSummary = summary; lastQuality = quality; lastNarrative = narrative;

    const columnTypesBySheet = {};
    Object.entries(currentParsed.workbookData).forEach(([name, sheet]) => { columnTypesBySheet[name] = Intelligence.detectAllColumnTypes(sheet); });

    UI.renderSummary(summary, quality);
    UI.renderColumnTypes(columnTypesBySheet);
    UI.renderResults(issues);
    UI.renderPreviewTable(currentParsed.workbookData, issues, currentParsed.sheetNames[0]);
    document.getElementById("validationEmpty").hidden = true;

    const workbookMeta = { name: currentFile.name, size: `${(currentFile.size / 1024).toFixed(1)} KB` };
    UI.renderDashboard(summary, quality, workbookMeta);
    updateDashHero();

    const name = Ava.getName();
    const listedIssues = Object.entries(summary.byType).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([type, count]) => `• ${count} ${type.toLowerCase()}${count === 1 ? "" : "s"}`).join("\n");

    UI.botReply(
      quality.score === 100
        ? `✅ Excellent work${name ? ", " + name : ""}! "${currentFile.name}" came back perfectly clean — 100% ready for MMM, no issues found at all.\n\n` +
          `Check the Dashboard for the full breakdown, or head to Reports to export it.`
        : `Hello${name ? " " + name : ""},\n\nI've completed the workbook analysis for "${currentFile.name}".\n\n` +
          `Overall, your workbook is ${quality.score}% ready for MMM.\n\n` +
          (listedIssues ? `I found:\n${listedIssues}\n\n` : `I didn't find any issues — nice and clean!\n\n`) +
          `${summary.critical ? "I recommend correcting these issues before importing the workbook." : "This looks ready to use."}\n\n` +
          `Critical: ${summary.critical}   Warnings: ${summary.warning}   Suggestions: ${summary.info}\n\n` +
          `Check the Dashboard for a full breakdown, or ask me things like "how many blanks?" or "which sheet has the most errors?".`,
      [], 700
    );

    Ava.addHistoryEntry({ name: currentFile.name, date: Date.now(), score: quality.score, issues: summary.totalIssues });
    UI.renderHistory();

    try {
      highlightedBlob = await ExcelHandler.buildHighlightedWorkbook(currentParsed.arrayBuffer, issues, currentParsed.workbookData);
      UI.showDownloadBar();
      UI.setStatus("Validation complete", "ok");
      if (Ava.get("notifications") !== false) UI.confetti(quality.score === 100 ? 120 : summary.critical === 0 ? 70 : 30);
    } catch (err) {
      UI.botReply(`I validated the data, but couldn't build the highlighted file: ${err.message}`, [], 400);
      UI.setStatus("Export error", "error");
    }
  }

  function summaryPanelsHidden(val) {
    ["summaryPanel", "previewPanel", "resultsPanel", "downloadBar"].forEach((id) => { document.getElementById(id).hidden = val; });
  }

  // ---------------- Results / download ----------------

  function wireResults() {
    document.getElementById("downloadBtn").addEventListener("click", () => {
      if (!highlightedBlob || !currentFile) return;
      const base = currentFile.name.replace(/\.(xlsx|xls)$/i, "");
      ExcelHandler.triggerDownload(highlightedBlob, `${base}_validated.xlsx`);
    });
  }

  // ---------------- Reports ----------------

  function wireReports() {
    document.getElementById("reportExcelBtn").addEventListener("click", () => {
      if (!highlightedBlob || !currentFile) { UI.botReply("Validate a workbook first, then I can export the highlighted Excel file.", [], 300); goToView("chat"); return; }
      const base = currentFile.name.replace(/\.(xlsx|xls)$/i, "");
      ExcelHandler.triggerDownload(highlightedBlob, `${base}_validated.xlsx`);
    });

    document.getElementById("reportCsvBtn").addEventListener("click", () => {
      if (!lastSummary) { requireValidation(); return; }
      const header = ["Sheet", "Cell", "Column", "Issue Type", "Details", "Severity"];
      const rows = lastIssues.map((i) => [i.sheet, i.cell || "", i.column || "", i.type, i.details, i.severity]);
      const csv = [header, ...rows].map((r) => r.map(csvEscape).join(",")).join("\n");
      downloadBlob(new Blob([csv], { type: "text/csv" }), `${baseName()}_issues.csv`);
    });

    document.getElementById("reportJsonBtn").addEventListener("click", () => {
      if (!lastSummary) { requireValidation(); return; }
      const payload = { workbook: currentFile ? currentFile.name : null, summary: lastSummary, quality: lastQuality, narrative: lastNarrative, issues: lastIssues };
      downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }), `${baseName()}_report.json`);
    });

    document.getElementById("reportPdfBtn").addEventListener("click", () => {
      if (!lastSummary) { requireValidation(); return; }
      openPrintSummary();
    });
  }

  function requireValidation() {
    UI.botReply("I don't have a validated workbook yet — upload and validate one first, then reports will be available.", [], 300);
    goToView("workbook");
  }

  function csvEscape(v) {
    const s = String(v == null ? "" : v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function baseName() { return currentFile ? currentFile.name.replace(/\.(xlsx|xls)$/i, "") : "workbook"; }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function openPrintSummary() {
    const s = lastSummary, q = lastQuality;
    const win = window.open("", "_blank");
    if (!win) return;
    const rows = Object.entries(s.byType).map(([t, c]) => `<tr><td>${UI.escapeHtml(t)}</td><td>${c}</td></tr>`).join("");
    win.document.write(`
      <html><head><title>MMM Validation Summary — ${UI.escapeHtml(baseName())}</title>
      <style>body{font-family:Arial,sans-serif;padding:32px;color:#12142B} h1{margin-bottom:4px} table{border-collapse:collapse;width:100%;margin-top:16px} td,th{border:1px solid #ddd;padding:8px;text-align:left} .score{font-size:32px;font-weight:800;color:${q.score>=90?"#22C55E":q.score>=60?"#F59E0B":"#EF4444"}}</style>
      </head><body>
      <h1>MMM Validation Summary</h1>
      <p>${UI.escapeHtml(baseName())} — ${new Date().toLocaleString()}</p>
      <div class="score">${q.score}% — ${UI.escapeHtml(q.label)}</div>
      <p>${UI.escapeHtml(lastNarrative)}</p>
      <p>Rows: ${s.rowCount} · Sheets: ${s.sheetCount} · Columns: ${s.colCount}</p>
      <p>Critical: ${s.critical} · Warnings: ${s.warning} · Suggestions: ${s.info}</p>
      <table><thead><tr><th>Issue Type</th><th>Count</th></tr></thead><tbody>${rows}</tbody></table>
      <script>window.print()</script>
      </body></html>`);
    win.document.close();
  }

  // ---------------- History ----------------

  function wireHistory() {
    document.getElementById("historySearch").addEventListener("input", (e) => UI.renderHistory(e.target.value));
    document.getElementById("historyList").addEventListener("click", (e) => {
      const del = e.target.closest(".hi-del");
      if (del) { Ava.removeHistoryEntry(del.dataset.id); UI.renderHistory(document.getElementById("historySearch").value); return; }
      const item = e.target.closest(".history-item");
      if (item) {
        UI.botReply(`That validation (${item.querySelector("b").textContent}) was from a previous session, so I don't have the live data anymore — upload it again if you'd like me to revalidate it.`, [], 400);
        goToView("chat");
      }
    });
  }

  // ---------------- Settings ----------------

  function wireSettings() {
    const nameInput = document.getElementById("settingsNameInput");
    nameInput.value = Ava.getName();
    nameInput.addEventListener("change", () => {
      Ava.setName(nameInput.value.trim());
      document.getElementById("sidebarUserName").textContent = Ava.getName() || "Guest";
      updateDashHero();
      UI.botReply(`Got it — I'll call you ${Ava.getName() || "friend"} from now on.`, [], 300);
    });

    document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
      btn.addEventListener("click", () => applyTheme(btn.dataset.themeChoice));
    });
    applyTheme(Ava.get("theme") || "light");

    const formulaSwitch = document.getElementById("settingsFormulaSwitch");
    formulaSwitch.checked = Ava.get("noFormulasDefault") !== false;
    formulaSwitch.addEventListener("change", () => Ava.set("noFormulasDefault", formulaSwitch.checked));

    const notifSwitch = document.getElementById("settingsNotifSwitch");
    notifSwitch.checked = Ava.get("notifications") !== false;
    notifSwitch.addEventListener("change", () => Ava.set("notifications", notifSwitch.checked));

    document.getElementById("settingsClearBtn").addEventListener("click", () => {
      if (!confirm("This will clear your saved name, preferences, and validation history. Continue?")) return;
      Ava.clearAll();
      UI.renderHistory();
      UI.resetDashboard();
      document.getElementById("sidebarUserName").textContent = "Guest";
      nameInput.value = "";
      updateDashHero();
      UI.botReply("All cleared. Refresh the page whenever you'd like a fresh start.", [], 300);
    });
  }

  return { init, goToView, submitChat, hasValidatedWorkbook };
})();

document.addEventListener("DOMContentLoaded", App.init);
