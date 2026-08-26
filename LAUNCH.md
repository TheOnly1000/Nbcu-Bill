# NBCU Billing — Duration Reconciler
## Team Launch Document

| | |
|---|---|
| **Product** | Duration Reconciler |
| **Version** | 2.8 (static build) |
| **Repository** | https://github.com/TheOnly1000/Nbcu-Bill |
| **Audience** | Billing analysts, media operations, finance reviewers |
| **Status** | Launched — production-ready static release |

---

## 1. Product Specification

### 1.1 Problem statement

Monthly billing requires comparing every broadcast event's scheduled duration against the actual duration of its ingested S3 asset, and billing whichever value is larger. Doing this by hand across hundreds of events is slow and error-prone: IDs differ from schedule logs to media exports, assets are split into letter-suffixed segments, some log rows arrive with shifted columns, and timecodes need frame-accurate conversion. The Duration Reconciler automates the entire chain and produces an auditable report.

### 1.2 What it does

- Loads two operator-provided CSV exports (media master, past-event broadcast log).
- Matches each scheduled event to its S3 asset by ID, including **parent-to-segment resolution** (an event on `TDAEPA000195` bills the sum of `…A + …B + …C …`).
- Computes `Taken = max(Asset Duration (S3), Scheduled Duration)` per event line.
- Lists every event for the chosen month — billed lines and skipped lines with explicit reasons.
- Exports an auditable CSV and offers one-click clipboard copy.

### 1.3 What it does not do

- It does not modify source systems (NBCU UI, Fast TDA) — it only reads exported CSVs.
- It does not transmit data anywhere: all parsing and math run inside your browser.
- It does not store anything between sessions; reloading the page clears loaded files.

### 1.4 Input specifications

**media.csv** (from NBCU UI → Media Library → Export → *Complete CSV*)

| Required column | Format | Notes |
|---|---|---|
| `Asset ID` | e.g. `TDAEPA000195B` | Duplicates are ignored (first wins); matching is case/space-insensitive |
| `Title` | free text | Shown as Asset Name |
| `Duration` | SMPTE `HH:MM:SS:FF` | Frames convert at the selected FPS. Plain seconds, `MM:SS`, and ISO-8601 durations are also accepted |

Extra columns are ignored. Segment cuts (`…A1, A2, B, C…`) are grouped under their shared base ID automatically.

**Past Events.csv** (from Fast TDA → Past Events → select year → download CSV)

| Field | Format | Notes |
|---|---|---|
| `REC. DATE` | `M/D` (e.g. `3/14`) | No year in the export — the selected year is applied |
| `START`, `END` | `H:MM AM/PM` | Midnight rollover adds 24 h; messy variants like `10:00 a.m.` parse fine |
| `ASSET ID` | e.g. `TDAFMF000027` | Located by pattern, even when the row's columns are shifted |

Roughly half of real log rows carry an extra episode-TMS column that shifts later fields; the engine detects and recovers these automatically by inspecting cell shapes rather than trusting headers.

### 1.5 Calculation rules

1. **Exact match first**: an event referencing `TDAEPA000195C` bills that exact asset's duration.
2. **Parent fallback**: otherwise all segment cuts sharing the event's base ID are summed (`SEG-N`).
3. **Taken duration**: `max(Asset Σ, Scheduled)`; ties are labelled `EQUAL`.
4. **Skip policy (both directions)**:
   - Event has no S3 match → line is marked `SKIPPED · NOT FOUND IN S3` and excluded from totals.
   - Event has unreadable start/end times → `SKIPPED · BAD SCHEDULE TIMES`.
   - Skipped lines remain visible in the report and CSV for audit.
5. **Frame accuracy**: `HH:MM:SS:FF` converts using the selected FPS (default 29.97 NTSC).
6. **Totals** cover billed lines only; skipped lines never contribute seconds.

### 1.6 Output specification

CSV export columns (identical to the on-screen report):

```
Date, Asset ID, Asset Name, Asset Duration (S3), Scheduled Duration,
Taken Duration, Taken From, S3 Match Detail
```

- Durations are formatted `HH:MM:SS`.
- Skipped rows show `—` for unavailable values and `SKIPPED` plus the reason.
- A final `TOTAL (Month Year)` row sums the billed lines.
- File name: `billing-taken-durations-YYYY-MM.csv`.

### 1.7 Non-functional properties

| Property | Value |
|---|---|
| Privacy | 100% local — files never leave the workstation |
| Runtime | Any modern browser; works offline from `file://` |
| Hosting | Any plain static host (no Node/Python/server code needed) |
| Dependencies | Zero external libraries |
| Capacity | Tested with 7,777 media assets × 972 events |
| Accessibility | Keyboard-operable dropzones, focus rings, reduced-motion support |

---

## 2. Features

### 2.1 Data intake
- Drag-and-drop or click-to-browse loading zones with hover-expand step guides showing exactly where each export comes from.
- Real upload-progress overlay (percentage ring, byte counter, parsing stage) that blocks input until the file is safely loaded.
- Automatic validation with clear rejection messages for wrong file types or unrecognized content.
- Coverage diagnostics immediately after both files load: exact matches, SEG-sum matches, uncovered IDs.

### 2.2 Reconciliation engine
- All calculation rules from §1.5, implemented in a dependency-free core (`app-core.js`) that is also runnable under Node.js for scripted verification.
- Natural sorting of segment labels (`A, A1, A2, B, C…`) everywhere — feed, report, and CSV.
- Junk-token guard prevents non-asset codes (`PCR2B`, `SH…` TMS ids, test rows) from being mistaken for asset IDs.

### 2.3 Live processing feed
- Terminal-style feed narrating every ID: asset duration found (with SEG composition), scheduled window, taken decision, next.
- Speed control: `0.5× / 1× / Turbo`; Skip button jumps straight to the finished report.
- The report populates **row-by-row, in sync with the feed**, so every number is traceable to its narration.

### 2.4 Report
- KPI strip: billed lines, above-schedule count, at-schedule count, skipped-no-S3, skipped-bad-times, Taken Σ.
- Sortable-by-date listing with status badges (`S3 ASSET`, `SCHEDULED`, `EQ`, `SKIPPED`).
- Click any billed row to expand its full segment breakdown (each cut, duration, title).
- Sticky header and sticky TOTAL row inside the scroll area.

### 2.5 Extras inspector
- `Extra S3 · N` button lists every S3 asset that had no scheduled event in the period — useful for spotting cancelled shows or orphaned ingests. Copyable as CSV.

### 2.6 Export & sharing
- Download CSV (UTF-8 BOM, Excel-friendly) and Copy-to-clipboard with identical content.

### 2.7 Interface
- Dark and light themes with high-contrast palettes; choice persists via browser storage.
- Upload loader blocks input during file reads; toasts surface every warning.

---

## 3. Process — the monthly billing run

| Step | Actor | Action |
|---|---|---|
| 1 | Media Ops | In NBCU UI open **Media Library**, click the **Export** icon, choose **Complete CSV** → delivers `media.csv` |
| 2 | Broadcast Ops | In **Fast TDA** open **Past Events**, select the target year, download the page as CSV → delivers `Past Events.csv` |
| 3 | Billing analyst | Open the app (see §5.1), drop both files in — watch the green loaded badges and the Coverage line |
| 4 | Billing analyst | Confirm the **Coverage** readout: exact / SEG-sum / uncovered counts must look plausible for the period |
| 5 | Billing analyst | Select **Month**, **Year**, and **FPS** (leave 29.97 unless engineering says the feed is PAL/25) |
| 6 | Billing analyst | Press **Reconcile**. Watch the live feed; the report fills alongside. Use Turbo or Skip for large months |
| 7 | Billing analyst | Review: KPI strip, every `SKIPPED` row and its reason, spot-check random rows via the expandable segment view, open **Extra S3** to see unscheduled inventory |
| 8 | Billing analyst | **Download CSV** (and/or Copy) → file lands as `billing-taken-durations-YYYY-MM.csv` |
| 9 | Finance | Consumes the CSV; the `TOTAL` row is the billable figure; `S3 Match Detail` justifies every line |
| 10 | Billing analyst | Archive the CSV with the month's close documents |

**Exception handling**

- Many `NOT FOUND IN S3` rows → request a fresh/complete media export covering those episodes, then re-run.
- An asset expected but missing from **Extra S3** means it was consumed by a scheduled event — normal.
- Suspect a duration? Expand the row: every contributing segment and its raw timecode is shown.

---

## 4. Follow-ups

### 4.1 Immediate actions after launch
1. Run one historical month in parallel with the legacy manual sheet and reconcile differences.
2. Confirm the official frame rate for each feed family (29.97 vs 25) with engineering.
3. Decide where monthly CSVs are archived (network share / SharePoint) and note it here.

### 4.2 Backlog (proposed, not committed)
| Idea | Value | Class |
|---|---|---|
| Multi-month range mode | Quarter-end runs in one pass | enhancement |
| XLSX export with formatting | Finance convenience | enhancement |
| Saved presets (default month, FPS) | Fewer clicks | enhancement |
| CI test workflow on GitHub Actions | Regression safety | engineering |
| Hosted multi-user deployment with auth | Access from any workstation | infrastructure |
| Optional server-side batch mode | Very large archives | infrastructure |

### 4.3 Known limitations
- The event export carries no year — one calendar year per run.
- Nothing persists between sessions by design (privacy); reload = clean slate.
- Browser-only: there is no API or scheduler; a human triggers each run.
- Duplicate `Asset ID`s inside media.csv: first occurrence wins.

---

## 5. Instructions

### 5.1 Opening the app
- **Locally**: double-click `index.html` (or `START APP HERE.bat`). Everything works offline.
- **Team hosting**: upload these four items to any static host (Netlify Drop, GitHub Pages, IIS, nginx):
  `index.html`, `app-core.js`, `assets/styles.css`, `assets/app.js` (+ `assets/favicon.svg`).
- **React workspace (developers)**: `cd billing-app && npm install && npm run dev` (UI on :5173) or `npm run verify` for the headless CLI check against the CSVs.

### 5.2 Controls reference

| Control | Purpose |
|---|---|
| Month / Year selects | Billing period; defaults to today |
| FPS select | Timecode frame rate for converting frames to seconds |
| Speed 0.5× / 1× / Turbo | Live-feed pacing (Turbo ≈ instant) |
| Reconcile | Runs the calculation with the animated walkthrough |
| Skip animation | Jumps to the completed report |
| Copy | Puts the whole report CSV on the clipboard |
| CSV | Downloads `billing-taken-durations-YYYY-MM.csv` |
| Theme toggle | Dark ↔ light, remembered |
| Extra S3 · N | Modal: S3 assets with no scheduled event this period |

### 5.3 Reading the report

| Column | Meaning |
|---|---|
| Date | Event date in `YYYY-MM-DD` (year you selected) |
| Asset ID | Event's asset; struck-through when skipped |
| Asset Name | From media `Title`, else the event title |
| Asset (S3) | Exact duration, or `SEG-N` chip summing segments (hover for breakdown) |
| Scheduled | `END − START`, midnight-safe |
| Taken | The billed value: larger of the two |
| Status | `S3 ASSET`, `SCHEDULED`, `EQ`, or `SKIPPED` |
| Reason / Match | `EXACT`, `SEG-N`, `SINGLE SEGMENT`, `NOT FOUND IN S3`, `BAD SCHEDULE TIMES` |

Click a billed row → segment breakdown panel with every cut and its duration.

### 5.4 Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Toast “No REC. DATE rows…” | Wrong file dropped into the events slot | Export from Fast TDA Past Events |
| Everything `SKIPPED · NOT FOUND IN S3` | media.csv doesn't cover those episodes | Request a Complete CSV export for the period |
| Durations off by < 1 s | Wrong FPS assumption | Change FPS select, re-run |
| Times look shifted on some rows | Known log quirk | Already auto-recovered; only rows with truly missing times are flagged |
| Year jumps to a future year | Older cached page | Hard-refresh (`Ctrl+Shift+R`); fixed since v2.6 |
| Copy button fails | Browser blocked clipboard | Use CSV download instead |

### 5.5 Updating the app
The app is plain files: replace them (or `git pull`), then refresh the browser with `Ctrl+Shift+R`. No cache-busting or rebuild is ever required for the static build.

---

## 6. Support

- Repository issues: https://github.com/TheOnly1000/Nbcu-Bill/issues
- Engineering changelog: `agent-context/CHANGELOG.md` (local)
- Engine verification without a browser: `cd billing-app && npm run verify`
