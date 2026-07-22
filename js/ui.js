/* ui.js — DOM rendering for the Ava app: chat, dashboard KPIs, error
   dashboard, recommendations, progress animation, results table, data
   preview, reports, history, and small visual flourishes (confetti,
   count-up numbers, ripple buttons).
*/

const UI = (() => {
  const chatWindow = document.getElementById("chatWindow");
  const headerStatus = document.getElementById("headerStatus");
  const progressList = document.getElementById("progressList");
  const summaryPanel = document.getElementById("summaryPanel");
  const summaryGrid = document.getElementById("summaryGrid");
  const issueBreakdown = document.getElementById("issueBreakdown");
  const resultsPanel = document.getElementById("resultsPanel");
  const resultsFilter = document.getElementById("resultsFilter");
  const resultsTableBody = document.getElementById("resultsTableBody");
  const downloadBar = document.getElementById("downloadBar");

  const PROGRESS_STEPS = [
    { label: "Reading workbook…", icon: "fa-folder-open" },
    { label: "Detecting sheets…", icon: "fa-layer-group" },
    { label: "Understanding structure…", icon: "fa-brain" },
    { label: "Running validation…", icon: "fa-magnifying-glass-chart" },
    { label: "Calculating quality score…", icon: "fa-chart-line" },
    { label: "Writing AI summary…", icon: "fa-pen-nib" },
  ];

  const STATUS_COLORS = { ok: "var(--success)", busy: "var(--warning)", error: "var(--error)" };

  let allIssues = [];
  let activeFilter = "all";

  function escapeHtml(str) {
    return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  // ============================================================
  // Chat
  // ============================================================

  function timeNow() {
    return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  function avaAvatarHtml() {
    return `<div class="ava-avatar" data-state="ready">
      <svg viewBox="0 0 24 24" fill="none"><path d="M12 2a1 1 0 0 1 1 1v1.06A7.002 7.002 0 0 1 19 11v1a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-.17A3 3 0 0 1 16 19.83V20a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2v-.17A3 3 0 0 1 5.17 17H5a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1v-1a7.002 7.002 0 0 1 6-6.94V3a1 1 0 0 1 1-1Z" fill="white"/><circle cx="9" cy="12" r="1.4" fill="#2F6FED"/><circle cx="15" cy="12" r="1.4" fill="#2F6FED"/></svg>
      <span class="ava-dot"></span>
    </div>`;
  }

  function userInitial() {
    const name = (typeof Ava !== "undefined" && Ava.getName()) || "";
    return name ? name.trim()[0].toUpperCase() : "U";
  }

  function addMessage(text, sender) {
    return addMessageWithActions(text, sender, []);
  }

  function addMessageWithActions(text, sender, actions, chips) {
    const row = document.createElement("div");
    row.className = `msg-row ${sender}`;

    const avatarHtml = sender === "bot" ? avaAvatarHtml() : `<div class="user-avatar">${userInitial()}</div>`;

    const col = document.createElement("div");
    col.className = "msg-col";

    const meta = document.createElement("div");
    meta.className = "msg-meta";
    meta.innerHTML = `<span>${sender === "bot" ? "Ava" : "You"}</span><span>·</span><span>${timeNow()}</span>`;

    const bubble = document.createElement("div");
    bubble.className = "msg-bubble";
    bubble.textContent = text;

    col.appendChild(meta);
    col.appendChild(bubble);

    if (sender === "bot") {
      const copyBtn = document.createElement("button");
      copyBtn.className = "msg-copy-btn";
      copyBtn.innerHTML = `<i class="fa-solid fa-copy"></i> Copy`;
      copyBtn.addEventListener("click", () => {
        navigator.clipboard && navigator.clipboard.writeText(text).catch(() => {});
        copyBtn.innerHTML = `<i class="fa-solid fa-check"></i> Copied`;
        setTimeout(() => (copyBtn.innerHTML = `<i class="fa-solid fa-copy"></i> Copy`), 1400);
      });
      col.appendChild(copyBtn);
    }

    if (actions && actions.length) {
      const actionRow = document.createElement("div");
      actionRow.className = "msg-actions";
      actions.forEach((action) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "msg-action-btn";
        btn.textContent = action.label;
        btn.addEventListener("click", () => {
          actionRow.querySelectorAll("button").forEach((b) => (b.disabled = true));
          btn.classList.add("chosen");
          action.onClick();
        });
        actionRow.appendChild(btn);
      });
      col.appendChild(actionRow);
    }

    if (sender === "bot" && chips && chips.length) {
      const chipRow = document.createElement("div");
      chipRow.className = "msg-suggestions";
      chips.forEach((c) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "msg-suggestion-chip";
        btn.innerHTML = `<i class="fa-solid fa-reply"></i>${escapeHtml(c.label)}`;
        btn.addEventListener("click", () => {
          chipRow.remove();
          if (typeof App !== "undefined" && c.goto) App.goToView(c.goto);
          if (c.filter) setFilter(c.filter);
          if (c.value && typeof App !== "undefined" && App.submitChat) App.submitChat(c.value);
        });
        chipRow.appendChild(btn);
      });
      col.appendChild(chipRow);
    }

    row.innerHTML = avatarHtml;
    row.appendChild(col);
    chatWindow.appendChild(row);
    chatWindow.scrollTop = chatWindow.scrollHeight;
    return row;
  }

  let typingRow = null;
  function showTyping() {
    if (typingRow) return;
    typingRow = document.createElement("div");
    typingRow.className = "typing-row";
    typingRow.innerHTML = `${avaAvatarHtml()}<div class="typing-dots"><span></span><span></span><span></span></div>`;
    chatWindow.appendChild(typingRow);
    chatWindow.scrollTop = chatWindow.scrollHeight;
  }
  function hideTyping() {
    if (typingRow) { typingRow.remove(); typingRow = null; }
  }

  /** Shows typing indicator, waits a believable delay, then posts the message. */
  function botReply(text, actions, delay, chips) {
    if (typeof Ava !== "undefined") Ava.pulse("thinking", (delay || 550) + 150);
    showTyping();
    return new Promise((resolve) => {
      setTimeout(() => {
        hideTyping();
        let resolvedChips = chips;
        if (resolvedChips === undefined && (!actions || !actions.length) && typeof Insights !== "undefined" && typeof App !== "undefined") {
          resolvedChips = Insights.suggestChips({ hasSummary: App.hasValidatedWorkbook ? App.hasValidatedWorkbook() : false });
        }
        const row = addMessageWithActions(text, "bot", actions || [], resolvedChips || []);
        if (typeof Ava !== "undefined") Ava.speak(1300);
        resolve(row);
      }, delay || 550);
    });
  }

  function clearChat() {
    chatWindow.innerHTML = "";
  }

  function renderSuggestedPrompts(prompts, onPick) {
    const el = document.getElementById("suggestedPrompts");
    if (!el) return;
    el.innerHTML = prompts.map((p) => `<button class="sp-chip">${escapeHtml(p)}</button>`).join("");
    el.querySelectorAll(".sp-chip").forEach((btn, i) => {
      btn.addEventListener("click", () => onPick(prompts[i]));
    });
  }

  // ============================================================
  // Header status
  // ============================================================

  function setStatus(text, state) {
    const dot = headerStatus.querySelector(".status-dot");
    const label = headerStatus.querySelector("span:last-child");
    if (label) label.textContent = text;
    if (dot) dot.style.background = STATUS_COLORS[state] || STATUS_COLORS.ok;
    if (typeof Ava !== "undefined") {
      Ava.setState(state === "busy" ? "processing" : state === "error" ? "error" : "ready");
    }
  }

  // ============================================================
  // Progress animation
  // ============================================================

  function initProgress() {
    progressList.hidden = false;
    progressList.innerHTML = PROGRESS_STEPS.map(
      (s, i) => `<div class="progress-item" data-step="${i}"><span class="pi-icon"><i class="fa-solid ${s.icon}"></i></span><span>${s.label}</span></div>`
    ).join("");
  }

  function stepThroughProgress() {
    return new Promise((resolve) => {
      const items = progressList.querySelectorAll(".progress-item");
      let i = 0;
      function next() {
        if (i >= items.length) { resolve(); return; }
        items[i].classList.add("active");
        setTimeout(() => {
          items[i].classList.remove("active");
          items[i].classList.add("done");
          i++;
          next();
        }, 320);
      }
      next();
    });
  }

  // ============================================================
  // Summary (Validation view)
  // ============================================================

  function hexFromArgb(argb) { return `#${(argb || "FFEF4444").slice(2)}`; }

  function renderSummary(summary, quality) {
    summaryPanel.hidden = false;
    quality = quality || Intelligence.calculateQualityScore(summary);

    summaryGrid.innerHTML = `
      <div class="summary-card quality-card tone-${quality.tone}"><div class="val">${quality.score}%</div><div class="lbl">Data Quality — ${quality.label}</div></div>
      <div class="summary-card"><div class="val">${summary.rowCount.toLocaleString()}</div><div class="lbl">Rows</div></div>
      <div class="summary-card"><div class="val">${summary.sheetCount}</div><div class="lbl">Sheets</div></div>
      <div class="summary-card"><div class="val">${summary.colCount}</div><div class="lbl">Columns</div></div>
      <div class="summary-card badge-critical-bg"><div class="val">${summary.critical}</div><div class="lbl">Critical</div></div>
      <div class="summary-card badge-warning-bg"><div class="val">${summary.warning}</div><div class="lbl">Warnings</div></div>
      <div class="summary-card badge-info-bg"><div class="val">${summary.info}</div><div class="lbl">Suggestions</div></div>
    `;

    const entries = Object.entries(summary.byType).sort((a, b) => b[1] - a[1]);
    issueBreakdown.innerHTML = entries.length
      ? entries.map(([type, count]) => `
        <div class="issue-row">
          <span class="swatch" style="background:${hexFromArgb(Validator.ISSUE_COLORS[type])}"></span>
          <span>${escapeHtml(type)}</span>
          <span class="count">${count}</span>
        </div>`).join("")
      : `<div class="empty-state">No issues found — this workbook looks clean.</div>`;
  }

  const TYPE_ICONS = {
    Date: "fa-calendar-day", Number: "fa-hashtag", Currency: "fa-money-bill-wave",
    Percentage: "fa-percent", Boolean: "fa-toggle-on", ID: "fa-fingerprint", Text: "fa-font", Empty: "fa-ban",
  };

  function renderColumnTypes(columnTypesBySheet) {
    const container = document.getElementById("columnTypesGrid");
    const heading = document.getElementById("columnTypesHeading");
    if (!container) return;
    const sheetNames = Object.keys(columnTypesBySheet || {});
    if (!sheetNames.length) { container.innerHTML = ""; container.hidden = true; if (heading) heading.hidden = true; return; }
    container.hidden = false;
    if (heading) heading.hidden = false;
    container.innerHTML = sheetNames.map((sheetName) => {
      const cols = columnTypesBySheet[sheetName];
      const chips = Object.entries(cols).map(([header, info]) => `
        <div class="type-chip" title="${Math.round((info.confidence || 0) * 100)}% confidence">
          <i class="fa-solid ${TYPE_ICONS[info.type] || "fa-question"}"></i>
          <span class="type-chip-col">${escapeHtml(header)}</span>
          <span class="type-chip-type">${info.type}</span>
        </div>`).join("");
      return `<div class="type-sheet-block"><p class="type-sheet-title">${escapeHtml(sheetName)}</p><div class="type-chip-row">${chips}</div></div>`;
    }).join("");
  }

  // ============================================================
  // Results table
  // ============================================================

  function severityBadge(sev) {
    const map = { critical: "badge-critical", warning: "badge-warning", info: "badge-info" };
    return `<span class="badge ${map[sev] || "badge-info"}">${sev}</span>`;
  }

  function renderResults(issues) {
    allIssues = issues;
    resultsPanel.hidden = false;

    const types = Array.from(new Set(issues.map((i) => i.type)));
    resultsFilter.innerHTML = ["all", ...types]
      .map((t) => `<button class="filter-chip ${t === activeFilter ? "active" : ""}" data-filter="${t}">${t === "all" ? "All" : t}</button>`)
      .join("");

    resultsFilter.querySelectorAll(".filter-chip").forEach((chip) => {
      chip.addEventListener("click", () => { activeFilter = chip.dataset.filter; renderResults(allIssues); });
    });

    const filtered = activeFilter === "all" ? issues : issues.filter((i) => i.type === activeFilter);

    if (!filtered.length) {
      resultsTableBody.innerHTML = `<tr><td colspan="6"><div class="empty-state">No issues to show.</div></td></tr>`;
      return;
    }

    resultsTableBody.innerHTML = filtered.map((i) => `
      <tr class="result-row" data-sheet="${escapeHtml(i.sheet)}" data-cell="${escapeHtml(i.cell || "")}">
        <td>${escapeHtml(i.sheet)}</td><td>${escapeHtml(i.cell || "—")}</td><td>${escapeHtml(i.column || "—")}</td>
        <td>${escapeHtml(i.type)}</td><td>${escapeHtml(i.details)}</td><td>${severityBadge(i.severity)}</td>
      </tr>`).join("");

    resultsTableBody.querySelectorAll(".result-row").forEach((row) => {
      row.addEventListener("click", () => focusPreviewCell(row.dataset.sheet, row.dataset.cell));
    });
  }

  function setFilter(type) {
    activeFilter = type || "all";
    if (allIssues.length) renderResults(allIssues);
  }

  // ============================================================
  // Data preview table
  // ============================================================

  const PREVIEW_ROW_CAP = 200;
  let previewWorkbookData = null;
  let previewIssuesBySheetCell = null;
  let previewLastIssues = [];
  let activePreviewSheet = null;

  function buildIssueLookup(issues) {
    const map = {};
    issues.forEach((i) => {
      if (!i.cell || !/^[A-Z]+\d+$/.test(i.cell)) return;
      const key = `${i.sheet}|${i.cell}`;
      if (!map[key]) map[key] = { type: i.type, details: [] };
      map[key].details.push(`${i.type}: ${i.details}`);
    });
    return map;
  }

  function colLetter(idx) {
    let n = idx + 1, s = "";
    while (n > 0) { const rem = (n - 1) % 26; s = String.fromCharCode(65 + rem) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }

  function renderPreviewTable(workbookData, issues, defaultSheet) {
    const panel = document.getElementById("previewPanel");
    const tabs = document.getElementById("previewTabs");
    const wrap = document.getElementById("previewTableWrap");
    if (!panel || !tabs || !wrap) return;

    const sheetNames = Object.keys(workbookData || {});
    if (!sheetNames.length) { panel.hidden = true; return; }

    previewWorkbookData = workbookData;
    previewLastIssues = issues;
    previewIssuesBySheetCell = buildIssueLookup(issues);
    activePreviewSheet = sheetNames.includes(defaultSheet) ? defaultSheet : sheetNames[0];

    panel.hidden = false;
    tabs.innerHTML = sheetNames.map((name) => `<button class="preview-tab ${name === activePreviewSheet ? "active" : ""}" data-sheet="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join("");
    tabs.querySelectorAll(".preview-tab").forEach((tab) => {
      tab.addEventListener("click", () => { activePreviewSheet = tab.dataset.sheet; renderPreviewSheet(); });
    });

    renderPreviewSheet();

    function renderPreviewSheet() {
      tabs.querySelectorAll(".preview-tab").forEach((t) => t.classList.toggle("active", t.dataset.sheet === activePreviewSheet));
      const sheet = previewWorkbookData[activePreviewSheet];
      if (!sheet) { wrap.innerHTML = `<div class="empty-state">No data.</div>`; return; }

      const rowsToShow = sheet.rows.slice(0, PREVIEW_ROW_CAP);
      const headHtml = `<tr><th class="row-num-col">#</th>${sheet.headers.map((h) => `<th>${escapeHtml(h || "—")}</th>`).join("")}</tr>`;

      const bodyHtml = rowsToShow.map((row, rIdx) => {
        const excelRow = rIdx + 2;
        const cells = sheet.headers.map((_, cIdx) => {
          const addr = `${colLetter(cIdx)}${excelRow}`;
          const key = `${activePreviewSheet}|${addr}`;
          const issue = previewIssuesBySheetCell[key];
          const cellObj = row[cIdx];
          const val = cellObj && cellObj.value !== null && cellObj.value !== undefined ? String(cellObj.value) : "";
          const style = issue ? ` style="background:${hexFromArgb(Validator.ISSUE_COLORS[issue.type])}"` : "";
          const title = issue ? ` title="${escapeHtml(issue.details.join(" | "))}"` : "";
          return `<td data-cell="${addr}"${style}${title}>${escapeHtml(val)}</td>`;
        }).join("");
        return `<tr data-row="${excelRow}"><td class="row-num-col">${excelRow}</td>${cells}</tr>`;
      }).join("");

      const truncNote = sheet.rows.length > PREVIEW_ROW_CAP
        ? `<div class="preview-trunc-note">Showing first ${PREVIEW_ROW_CAP.toLocaleString()} of ${sheet.rows.length.toLocaleString()} rows.</div>` : "";

      wrap.innerHTML = `<div class="table-wrap preview-scroll"><table class="preview-table"><thead>${headHtml}</thead><tbody>${bodyHtml}</tbody></table></div>${truncNote}`;
    }
  }

  function focusPreviewCell(sheet, cellAddr) {
    if (!previewWorkbookData || !previewWorkbookData[sheet]) return;
    if (typeof App !== "undefined" && App.goToView) App.goToView("validation");
    if (activePreviewSheet !== sheet) renderPreviewTable(previewWorkbookData, previewLastIssues, sheet);
    const panel = document.getElementById("previewPanel");
    if (panel) panel.scrollIntoView({ behavior: "smooth", block: "start" });

    requestAnimationFrame(() => {
      let target = null;
      if (/^Row \d+$/.test(cellAddr || "")) {
        const rowNum = cellAddr.replace("Row ", "");
        target = document.querySelector(`#previewTableWrap tr[data-row="${rowNum}"]`);
      } else if (cellAddr) {
        target = document.querySelector(`#previewTableWrap td[data-cell="${cellAddr}"]`);
      }
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
        target.classList.add("cell-flash");
        setTimeout(() => target.classList.remove("cell-flash"), 1600);
      }
    });
  }

  function showDownloadBar() { downloadBar.hidden = false; }

  // ============================================================
  // Dashboard: KPIs, overview, error cards, recommendations
  // ============================================================

  function animateCount(el, target, suffix) {
    const dur = 900;
    const start = performance.now();
    function frame(now) {
      const p = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(target * eased).toLocaleString() + (suffix || "");
      if (p < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function revealDashboardBlocks() {
    const blocks = document.querySelectorAll("#dashContent .reveal-block");
    blocks.forEach((b) => b.classList.remove("shown"));
    blocks.forEach((b, i) => {
      setTimeout(() => b.classList.add("shown"), 120 + i * 220);
    });
  }

  function renderDashboard(summary, quality, workbookMeta) {
    document.getElementById("dashEmpty").hidden = true;
    document.getElementById("dashContent").hidden = false;

    const kpis = [
      { icon: "fa-chart-simple", val: quality.score, suffix: "%", label: `Quality — ${quality.label}`, tone: quality.tone === "good" ? "tone-good" : quality.tone === "warn" ? "tone-warn" : "tone-bad" },
      { icon: "fa-layer-group", val: summary.sheetCount, label: "Sheets" },
      { icon: "fa-table-cells", val: summary.rowCount, label: "Rows" },
      { icon: "fa-table-columns", val: summary.colCount, label: "Columns" },
      { icon: "fa-circle-exclamation", val: summary.critical, label: "Critical Errors", tone: summary.critical ? "tone-bad" : "tone-good" },
      { icon: "fa-triangle-exclamation", val: summary.warning, label: "Warnings", tone: summary.warning ? "tone-warn" : "tone-good" },
      { icon: "fa-lightbulb", val: summary.info, label: "Suggestions" },
      { icon: "fa-circle-check", val: summary.totalIssues === 0 ? 100 : Math.max(0, 100 - Math.round((summary.critical * 3 + summary.warning) / Math.max(1, summary.rowCount) * 100)), suffix: "%", label: "Success Rate", tone: "tone-good" },
    ];

    const grid = document.getElementById("kpiGrid");
    grid.innerHTML = kpis.map((k, i) => `
      <div class="kpi-card glass ${k.tone || ""}" style="animation-delay:${i * 45}ms">
        <i class="fa-solid ${k.icon}"></i>
        <div class="kpi-val" data-target="${k.val}" data-suffix="${k.suffix || ""}">0</div>
        <div class="kpi-lbl">${k.label}</div>
      </div>`).join("");
    grid.querySelectorAll(".kpi-val").forEach((el) => animateCount(el, Number(el.dataset.target), el.dataset.suffix));

    if (workbookMeta) {
      document.getElementById("overviewGrid").innerHTML = `
        <div class="overview-item"><div class="lbl">Workbook</div><div class="val">${escapeHtml(workbookMeta.name)}</div></div>
        <div class="overview-item"><div class="lbl">Size</div><div class="val">${workbookMeta.size}</div></div>
        <div class="overview-item"><div class="lbl">Sheets</div><div class="val">${summary.sheetCount}</div></div>
        <div class="overview-item"><div class="lbl">Rows</div><div class="val">${summary.rowCount.toLocaleString()}</div></div>
        <div class="overview-item"><div class="lbl">Columns</div><div class="val">${summary.colCount}</div></div>
        <div class="overview-item"><div class="lbl">Ready for MMM</div><div class="val">${summary.critical === 0 ? "✅ Yes" : "⚠️ Not yet"}</div></div>
      `;
    }

    renderErrorCards(summary);
    renderRecommendations(summary, quality);
    revealDashboardBlocks();

    const qualityCard = grid.querySelector(".kpi-card");
    if (qualityCard) {
      qualityCard.classList.remove("celebrate-glow");
      if (quality.score === 100) {
        void qualityCard.offsetWidth; // restart animation if triggered again
        qualityCard.classList.add("celebrate-glow");
      }
    }
  }

  const ERROR_CARD_DEFS = [
    { key: "date", icon: "fa-calendar-day", label: "Date Errors", match: (t) => /date/i.test(t) },
    { key: "col", icon: "fa-table-columns", label: "Missing / Blank Columns", match: (t) => /column|header/i.test(t) },
    { key: "blank", icon: "fa-eraser", label: "Blank Cells", match: (t) => /blank|empty/i.test(t) },
    { key: "dup", icon: "fa-clone", label: "Duplicate Rows", match: (t) => /duplicate/i.test(t) },
    { key: "formula", icon: "fa-square-root-variable", label: "Formula Errors", match: (t) => /formula|reference/i.test(t) },
    { key: "other", icon: "fa-circle-question", label: "Other Issues", match: () => true },
  ];

  function renderErrorCards(summary) {
    const container = document.getElementById("errorCards");
    if (!container) return;
    const byType = summary.byType || {};
    const buckets = {};
    ERROR_CARD_DEFS.forEach((d) => (buckets[d.key] = 0));
    Object.entries(byType).forEach(([type, count]) => {
      const def = ERROR_CARD_DEFS.find((d) => d.key !== "other" && d.match(type)) || ERROR_CARD_DEFS[ERROR_CARD_DEFS.length - 1];
      buckets[def.key] += count;
    });

    container.innerHTML = ERROR_CARD_DEFS.map((d, i) => `
      <div class="error-card" data-key="${d.key}" style="animation-delay:${i*40}ms">
        <div class="ec-icon"><i class="fa-solid ${d.icon}" style="color:${buckets[d.key] ? "var(--error)" : "var(--success)"}"></i></div>
        <div class="ec-count">${buckets[d.key]}</div>
        <div class="ec-label">${d.label}</div>
      </div>`).join("");

    container.querySelectorAll(".error-card").forEach((card) => {
      card.addEventListener("click", () => {
        const def = ERROR_CARD_DEFS.find((d) => d.key === card.dataset.key);
        const matchType = Object.keys(byType).find((t) => def.key === "other" ? true : def.match(t));
        if (typeof App !== "undefined") App.goToView("validation");
        setFilter(matchType || "all");
        setTimeout(() => resultsPanel.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
      });
    });
  }

  function renderRecommendations(summary, quality) {
    const list = document.getElementById("recoList");
    const calloutEl = document.getElementById("recoCallout");
    if (!list) return;
    const items = [];
    const byType = summary.byType || {};
    const sorted = Object.entries(byType).sort((a, b) => b[1] - a[1]);
    sorted.slice(0, 4).forEach(([type, count]) => {
      items.push(`Fix ${count} "${type}" issue${count === 1 ? "" : "s"}.`);
    });
    if (items.length) items.push("Revalidate the workbook after making corrections.");
    if (!items.length) items.push("No issues found — this workbook is ready for MMM.");

    list.innerHTML = items.map((text, i) => `
      <div class="reco-item" style="animation-delay:${i*60}ms"><div class="reco-num">${i + 1}</div><p>${escapeHtml(text)}</p></div>
    `).join("");

    if (calloutEl) {
      const name = (typeof Ava !== "undefined" && Ava.getName()) || "";
      const who = name ? `${name}, ` : "";
      let line;
      if (quality && quality.score === 100) {
        line = `${who}excellent work — this workbook is fully clean and ready for MMM. No fixes needed.`;
      } else if (sorted.length) {
        const [topType, topCount] = sorted[0];
        line = `${who}I'd recommend fixing the ${topCount} "${topType.toLowerCase()}" issue${topCount === 1 ? "" : "s"} first` +
          `${sorted.length > 1 ? `, since it's the most common problem in this workbook` : ""}. ` +
          `After that, work through the remaining items and re-run validation to confirm your score improves.`;
      } else {
        line = `${who}this workbook looks clean — no issues to prioritize.`;
      }
      calloutEl.innerHTML = `
        <div class="ava-reco-callout">
          ${avaAvatarHtml()}
          <div class="arc-body"><b>Ava's Recommendation</b><p>${escapeHtml(line)}</p></div>
        </div>`;
    }
  }

  function resetDashboard() {
    document.getElementById("dashEmpty").hidden = false;
    document.getElementById("dashContent").hidden = true;
  }

  // ============================================================
  // History view
  // ============================================================

  function renderHistory(searchTerm) {
    const list = document.getElementById("historyList");
    const empty = document.getElementById("historyEmpty");
    const badge = document.getElementById("historyBadge");
    if (!list) return;
    let history = (typeof Ava !== "undefined" ? Ava.getHistory() : []) || [];
    if (badge) badge.textContent = history.length;
    if (searchTerm) {
      const q = searchTerm.toLowerCase();
      history = history.filter((h) => h.name.toLowerCase().includes(q));
    }
    if (!history.length) { list.innerHTML = ""; empty.hidden = false; return; }
    empty.hidden = true;

    function dayLabel(ts) {
      const d = new Date(ts), now = new Date();
      const startOf = (dt) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
      const diffDays = Math.round((startOf(now) - startOf(d)) / 86400000);
      if (diffDays === 0) return "Today";
      if (diffDays === 1) return "Yesterday";
      return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() !== now.getFullYear() ? "numeric" : undefined });
    }

    let lastGroup = null;
    list.innerHTML = history.map((h) => {
      const group = dayLabel(h.date);
      const heading = group !== lastGroup ? `<div class="history-group-label">${escapeHtml(group)}</div>` : "";
      lastGroup = group;
      return `${heading}<div class="history-item" data-id="${h.id}">
        <div class="hi-icon"><i class="fa-solid fa-file-excel"></i></div>
        <div class="hi-main"><b>${escapeHtml(h.name)}</b><span>${new Date(h.date).toLocaleString()} · ${h.issues} issue(s)</span></div>
        <div class="hi-score" style="color:${h.score >= 90 ? "var(--success)" : h.score >= 60 ? "var(--warning)" : "var(--error)"}">${h.score}%</div>
        <button class="hi-del" data-id="${h.id}" title="Remove"><i class="fa-solid fa-xmark"></i></button>
      </div>`;
    }).join("");
  }

  // ============================================================
  // Misc flourishes
  // ============================================================

  function ripple(e) {
    const btn = e.currentTarget;
    const rect = btn.getBoundingClientRect();
    const circle = document.createElement("span");
    const size = Math.max(rect.width, rect.height);
    circle.className = "ripple";
    circle.style.width = circle.style.height = `${size}px`;
    circle.style.left = `${(e.clientX || rect.left + rect.width / 2) - rect.left - size / 2}px`;
    circle.style.top = `${(e.clientY || rect.top + rect.height / 2) - rect.top - size / 2}px`;
    btn.appendChild(circle);
    setTimeout(() => circle.remove(), 600);
  }
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".btn, .send-btn");
    if (btn) ripple.call(null, Object.assign(e, { currentTarget: btn }));
  });

  function confetti(count) {
    const colors = ["#2F6FED", "#7C5CFC", "#00C2D1", "#22C55E", "#F59E0B"];
    for (let i = 0; i < (count || 60); i++) {
      const el = document.createElement("div");
      el.className = "confetti-piece";
      el.style.left = `${Math.random() * 100}vw`;
      el.style.background = colors[Math.floor(Math.random() * colors.length)];
      el.style.animationDuration = `${1.6 + Math.random() * 1.4}s`;
      el.style.opacity = String(0.7 + Math.random() * 0.3);
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 3200);
    }
  }

  function initSplashParticles() {
    const container = document.getElementById("splashParticles");
    if (!container) return;
    for (let i = 0; i < 26; i++) {
      const span = document.createElement("span");
      span.style.left = `${Math.random() * 100}%`;
      span.style.animationDuration = `${3 + Math.random() * 4}s`;
      span.style.animationDelay = `${Math.random() * 3}s`;
      container.appendChild(span);
    }
  }

  function initBgParticles() {
    const container = document.getElementById("bgParticles");
    if (!container) return;
    for (let i = 0; i < 18; i++) {
      const span = document.createElement("span");
      span.style.left = `${Math.random() * 100}%`;
      span.style.animationDuration = `${10 + Math.random() * 10}s`;
      span.style.animationDelay = `${Math.random() * 10}s`;
      container.appendChild(span);
    }
  }

  return {
    addMessage, addMessageWithActions, botReply, showTyping, hideTyping, clearChat, renderSuggestedPrompts,
    setStatus, initProgress, stepThroughProgress,
    renderSummary, renderColumnTypes, renderResults, setFilter,
    renderPreviewTable, focusPreviewCell, showDownloadBar,
    renderDashboard, resetDashboard, renderHistory,
    confetti, initSplashParticles, initBgParticles,
    escapeHtml, hexFromArgb,
  };
})();
