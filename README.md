# Ava — AI MMM Excel Validation Assistant

A lightweight, backend-free web app that validates Marketing Mix Modeling (MMM) Excel
workbooks. Meet **Ava**: a splash screen and name-based welcome flow lead into a full
enterprise-style app shell (sidebar navigation, dashboard, chat, workbook upload,
validation results, reports, history, and settings). Define validation rules through
chat, upload any `.xlsx`/`.xls` file, and get an AI-style validation report plus a
downloadable Excel file with every issue highlighted in place.

## What's new in this version

- **Splash screen** — animated logo, floating particles, gradient background, then
  a fade into the app.
- **Welcome flow** — Ava asks for your name once per browser and greets you by name
  from then on (stored locally, see `ava.js`).
- **Sidebar app shell** — Dashboard / Chat / Workbook / Validation / Reports /
  History / Settings, with light/dark theme toggle.
- **Ava avatar** — a small animated avatar with four visual states (ready /
  thinking / processing / error) that reacts while she "thinks" through a reply.
- **Dashboard** — animated KPI cards (quality score, sheets, rows, columns,
  critical/warning/suggestion counts, success rate), workbook overview,
  clickable error-category cards, and a recommended-next-steps list.
- **Richer chat UI** — timestamps, avatars, typing indicator, suggested prompts,
  copy-response button, clear-chat, and small-talk (hi/hello, "who are you",
  "what can you do", "explain quality score", etc. — see `insights.js`).
- **Reports view** — export the highlighted Excel, a printable PDF summary, a
  CSV of issues, or a JSON report.
- **History view** — every past validation (name, date, score, issue count) is
  saved locally and searchable; "Clear all data" wipes it from Settings.
- **Settings** — name, theme, default formula rule, notification toggle, and a
  one-click reset.

## Core validation features (unchanged)

- **Chat-driven rules** — type things like `Required columns: Date, Campaign, Spend`,
  `Date → DD-MM-YYYY`, `Campaign → Mandatory`, `Formulas not allowed`,
  `Campaign ID → Unique`, `Active → Boolean`, or `Enforce column order`, or use the
  quick-add chips.
- **Drag & drop upload** — supports multi-sheet workbooks and large files.
- **Automatic workbook analysis** — sheet count, hidden sheets, row/column counts.
- **Intelligent column mapping** — if an uploaded header is close to (but not
  exactly) a required column (e.g. `Dt` vs `Date`, `Cost` vs `Spend`), Ava suggests
  the match in chat with one-click Yes/No buttons instead of failing silently as a
  "Missing Column".
- **Automatic data-type detection** — every column is scanned and classified
  (Date, Number, Currency, Percentage, Boolean, ID, Text) with no rules required.
- **Auto rule generation** — if you upload a file with no rules defined yet, Ava
  offers to generate required-column, date, number, and boolean rules
  automatically from the detected types.
- **Column validation** — missing columns, extra columns, duplicate/blank headers,
  optional column-order check.
- **Data validation** — blank/empty cells & rows/columns, invalid/mixed/future/
  duplicate dates, formulas & external references, numeric issues (text-in-number,
  negative values, malformed decimals, currency-as-text), whitespace, uniqueness,
  boolean-value checks, duplicate rows, and formatting issues (hidden rows/columns,
  merged cells, inconsistent font/fill).
- **Data quality score** — a weighted 0–100 score with a plain-language label.
- **AI-style narrative summary** — a short paragraph summarizing the results,
  generated from the computed data (no LLM call).
- **Natural-language Q&A** — after validating, ask things like *"how many blank
  cells?"*, *"which sheet has the most errors?"*, *"show date errors"*, *"how many
  duplicates?"*, or *"can I use this for MMM?"* (see `insights.js`; pattern-based,
  not a real LLM call).
- **Data preview table** — a live, scrollable preview of your workbook with every
  problem cell color-coded in place; clicking a results row jumps to and flashes
  that exact cell.
- **Highlighted Excel download** — issues are color-coded directly in a copy of
  your workbook.

### Rule syntax quick reference

| You type | Rule created |
|---|---|
| `Required columns: Date, Campaign, Spend` | Required column list |
| `Campaign → Mandatory` | Blank-cell check on that column |
| `Date → DD-MM-YYYY` | Date format check on that column |
| `Spend → Number` | Numeric checks on that column |
| `Campaign ID → Unique` | Duplicate-value check on that column |
| `Active → Boolean` | Boolean-value check on that column |
| `Formulas not allowed` / `No formulas` | Flags formula & external-reference cells |
| `Enforce column order` | Checks required columns appear in the order you listed them |

## Getting started

No build step and no backend required. Just open `index.html` in a modern browser,
or serve the folder statically:

```bash
npx serve .
# or
python3 -m http.server 8080
```

Then visit the local URL in your browser.

## Project structure

```
mmm-validation-chatbot/
├── index.html
├── css/
│   └── style.css
├── js/
│   ├── app.js            # Splash/welcome, nav, chat, upload, validation, dashboard, reports, history, settings
│   ├── ava.js             # Persistent state: name, theme/prefs, history, avatar state machine
│   ├── chat.js             # Chat rule parsing + auto-rule generation
│   ├── excel.js             # Read/write Excel (SheetJS + ExcelJS)
│   ├── intelligence.js       # Column mapping, type detection, quality score, narrative summary
│   ├── insights.js            # Pattern-based natural-language Q&A + small talk
│   ├── validator.js            # All validation logic
│   └── ui.js                    # UI rendering (chat, dashboard, results, preview, history, flourishes)
└── README.md
```

## Notes

- Everything runs client-side — your Excel data never leaves the browser. Your
  name, theme, preferences, and validation history are stored in this browser's
  `localStorage` only (see `ava.js`); nothing is sent anywhere.
- SheetJS (`xlsx`) and ExcelJS are loaded from cdnjs in `index.html`, so no local
  `libs/` folder is needed — you do need an internet connection the first time each
  is cached by your browser. For a fully offline copy, download `xlsx.full.min.js`
  and `exceljs.min.js` into a `libs/` folder and swap the `<script src="https://cdnjs...">`
  tags in `index.html` for local paths.
- Fonts are loaded from Google Fonts (Source Sans Pro) and icons from Font Awesome
  (cdnjs) — both are optional; the app degrades gracefully to system fonts offline.
- Rule parsing and the Q&A layer are pattern-based (not a real LLM call). Swap
  `Chat.parseMessage` / `Insights.answer` / `Insights.smallTalk` for a call to the
  Anthropic API if you want true natural-language rule extraction and free-form
  conversation.
