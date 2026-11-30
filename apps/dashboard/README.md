# dashboard (React, TypeScript, Vite) · port 5173

The screen an operator watches: every incident on a map, the likely cause with a confidence
score, the evidence behind it, and the money saved. Design: Figma file "4 Pillars Dashboard",
page "Final design" (01 Overview, 02 Incident detail). Branding: Telstra palette and Telstra
Display font.

    npm install
    npm run dev -w @4p/dashboard      # http://localhost:5173
    npm run build -w @4p/dashboard

## Where things are

| File | What it does |
|---|---|
| `src/App.tsx` | Holds the shared state (screen, selected incident, search) and picks the screen |
| `src/pages/OverviewPage.tsx` | Screen 01: numbers, map, verdict card, other incidents |
| `src/pages/IncidentPage.tsx` | Screen 02: incident queue, likely cause, action, evidence |
| `src/components/MeterMap.tsx` | Leaflet map of all meters, with a circle per incident |
| `src/components/*` | Smaller pieces: nav, KPI row, verdict card, bars, donut, evidence |
| `src/data/mockData.ts` | Mock meters and incidents, laid out like the twin (same box, suburbs, seed) |
| `src/utils/costs.ts` | The engine's cost model, used for "expected cost" and "saved" |
| `src/utils/causes.ts` | Labels and colours per cause and action |
| `src/index.css` | Design tokens: Telstra colours, font, radii |
| `src/app.css` | Layout and component styles |

Types (`Verdict`, `Cause`, `Action`) come from `@4p/contracts`, so the dashboard and the
engine always agree on the shape of a verdict.

## Switching to live data

Everything reads from `data` at the top of `App.tsx`. When ingest-api serves
`GET /incidents` and live updates, replace `createMockData()` with a fetch from
`VITE_INGEST_URL`. Each incident needs the `Verdict` fields plus `suburb`, `postcode`,
`transformerIds`, `meterIds` and `openedAt` (see `Incident` in `src/types.ts`).

## Evaluation tab (task 10)

`src/data/evalResults.ts` reads the eval's CSV files from `eval/results` at build time, so the
tab always shows the committed results. The charts are plain SVG in `src/charts`. Each one has
Download SVG / PNG buttons, and `npm run export-charts -w @4p/dashboard` saves them to
`docs/submission/charts`.

## Deploying to Firebase Hosting (task 9)

`firebase.json` and `.firebaserc` (project `pillars-514405`) are at the repo root. From the repo
root:

```bash
npx firebase-tools login
npx firebase-tools deploy --only hosting
```

The deploy first runs the root `npm run build:firebase` (no `/` in the command, because the
Firebase CLI on Windows turns it into `\`), which builds the dashboard with
`.env.firebase`: live data from ingest-api on Cloud Run. The "Run a scenario" menu needs no key:
it uses ingest-api's `/demo` routes (the twin's own scenario files, seed 1, a fresh run is left
alone for a minute). Fault injection on the classic Scenarios page still asks for the demo key
(ingest-api's admin key).
