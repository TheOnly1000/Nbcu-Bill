# NBCU Billing · Duration Reconciler

Reconciles broadcast schedule durations against S3 media asset durations and bills the larger of the two, per event line.

## How billing works

- **Asset (S3)** comes from `media.csv` (`Duration`, SMPTE timecode).
- **Scheduled** = `END − START` from `Past Events.csv` (midnight rollover handled).
- **Taken** = max(Asset, Scheduled).
- A parent ID (e.g. `TDAEPA000195`) resolves to the sum of all segment cuts (`…A/B/C…`) unless the exact ID exists.
- Events whose asset is not in S3 are listed as `SKIPPED · NOT FOUND IN S3`; unreadable schedule times are skipped separately.
- `Extra S3` lists assets present in media with no matching scheduled event.

## Run (no build, no server requirements)

Open `index.html` directly, or upload these files to any static host:

```
index.html
app-core.js
assets/styles.css
assets/app.js
```

Load both CSVs when prompted, pick month/year/FPS, hit **Reconcile**, then download or copy the report.

## Optional React/Vite workspace

`billing-app/` contains a React port of the same engine:

```bash
cd billing-app
npm install
npm run dev      # UI at http://localhost:5173
npm run verify   # Node CLI check against the CSVs
```

## Notes

- Dates in the event log carry no year; the selected year is applied.
- Timecode frames convert at the selected FPS (default 29.97 NTSC).
- Data files (`*.csv`) are gitignored on purpose.
