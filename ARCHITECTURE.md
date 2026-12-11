# Architecture & Repository Structure

Learn DuckDB v3.0.0 is a client-only Svelte 5 + TypeScript web application packaged for both GitHub Pages and Android (Capacitor 8). Every SQL query runs locally inside a browser Web Worker using `@duckdb/duckdb-wasm` and returns typed Apache Arrow batches.

## High-Level System Flow

```text
+-------------------------------------------------------------------------+
|                    Svelte 5 Application (src/App.svelte)                |
|                                                                         |
|  Hash Router:  # (Landing) | #studio | #playground | #cheatsheet        |
|                                                                         |
|  +-----------------------+  +-----------------------+  +--------------+ |
|  | Practice Studio       |  | SQL Playground        |  | Cheat Sheet  | |
|  | - CurriculumSidebar   |  | - PlaygroundLayout    |  | - 66+ Cards  | |
|  | - SqlEditor (CM6)     |  | - FileUploader (VFS)  |  | - 6 Drawers  | |
|  | - ResultsTable        |  | - SchemaExplorer      |  | - SqlMindMap | |
|  | - QueryVisualizer     |  | - QueryVisualizer     |  |   (SVG Tree) | |
|  +-----------+-----------+  +-----------+-----------+  +------+-------+ |
|              |                          |                     |         |
+--------------|--------------------------|---------------------|---------+
               v                          v                     v
+-------------------------------------------------------------------------+
|                     SQL Engine & Validation Layer                       |
|                                                                         |
|  src/engine/duckdb.ts           -> Primary DuckDB-Wasm Worker (Studio   |
|                                    & Cheat Sheet live runs)             |
|  src/engine/playgroundDuckdb.ts -> Isolated Worker + Virtual FileSystem |
|                                    for CSV / TSV / JSON / Parquet files |
|  src/engine/validator.ts        -> Typed result-set comparison engine   |
|  src/engine/queryTracer.ts      -> Step-by-step SQL clause trace engine |
|                                    feeding QueryVisualizer              |
+-------------------------------------------------------------------------+
               |
               v
+-------------------------------------------------------------------------+
|              @duckdb/duckdb-wasm + Apache Arrow (Client Worker)         |
|  In-memory relational catalogs: store, company, school + user uploads   |
+-------------------------------------------------------------------------+
```

## Repository Directory Layout

```text
learn-duckdb/
├── .github/
│   ├── ISSUE_TEMPLATE/         # GitHub issue forms (bug_report.yml, feature_request.yml, config.yml)
│   └── workflows/
│       ├── ci.yml              # Node 20/22 tests, Android APK build, and tag-triggered GitHub Release
│       └── deploy-pages.yml    # GitHub Pages production deployment on pushes to main
├── android/                    # Capacitor 8 Android project (applicationId: app.learnduckdb)
│   └── app/
│       ├── build.gradle        # versionCode 17, versionName "3.0.0", F-Droid dependenciesInfo disabled
│       └── src/main/
│           ├── AndroidManifest.xml
│           ├── java/app/learnduckdb/MainActivity.java   # Edge-to-edge + WebView swipe-back handler
│           └── res/
│               ├── drawable/          # splash_screen.xml, splash_icon.png, legacy splash.png
│               ├── drawable-{port,land}-*/splash.png
│               ├── mipmap-*/          # Borderless launcher icons (ic_launcher*, adaptive foreground)
│               └── values/            # strings.xml, styles.xml (Android 12+ SplashScreen), colors
├── branding/
│   ├── logo-master.svg         # Source Neo-Brutalist badge master SVG
│   └── export/                 # Color, monochrome, borderless app-icon, favicon, and PWA exports
├── fastlane/
│   └── metadata/android/en-US/ # F-Droid store listing: title, descriptions, icon, screenshots, changelogs
├── fdroid/
│   └── app.learnduckdb.yml     # F-Droid build recipe pinned to release commit SHA
├── public/                     # Static web assets copied to dist/ (logo.svg, favicons, icons, og-image)
├── src/                        # Svelte 5 + TypeScript application source
├── tests/                      # Vitest test suites (16 files, 127 tests)
├── capacitor.config.ts         # Capacitor config (appId: app.learnduckdb, webDir: dist)
├── index.html                  # App shell, meta tags, and initial #FFF000 loading splash card
├── package.json                # Scripts, dependencies, Svelte 5 / Vite 6 / Capacitor 8 configuration
├── svelte.config.js            # Svelte compiler preprocessor configuration
├── tailwind.config.js          # Neo-Brutalist design tokens (duck, ink, canvas, shadow-brutal, xs screen)
├── tsconfig.json               # TypeScript compiler config (src/**/*.ts and src/**/*.svelte)
└── vite.config.ts              # Relative base './', Svelte plugin, COOP/COEP headers, chunk splitting
```

## Source Code Breakdown (`src/`)

### Entry & Routing
- `src/main.ts` — Mounts `App.svelte` into `#root`, imports self-hosted `@fontsource` fonts (`Space Grotesk`, `Darker Grotesque`, `JetBrains Mono`) and `src/index.css`.
- `src/App.svelte` — Top-level hash router switching cleanly between `landing`, `studio`, `playground`, and `cheatsheet`. Keeps the Cheat Sheet mounted once visited (`hasVisitedCheatSheet`) so scroll position and expanded drawers persist when hopping to Playground and back.

### Engine Layer (`src/engine/`)
- `src/engine/duckdb.ts` — Initializes the main DuckDB-Wasm worker, loads the `store`, `company`, and `school` SQL seed databases, and normalizes Apache Arrow vectors (`BigInt`, `Uint8Array`, `Struct`, `List`, dates/timestamps) into UI-safe cell objects with column type metadata.
- `src/engine/playgroundDuckdb.ts` — Dedicated isolated DuckDB instance for the SQL Playground so user DDL/DML and file uploads never corrupt exercise grading state. Registers uploaded CSV, TSV, JSON, and Parquet buffers in DuckDB's virtual filesystem.
- `src/engine/validator.ts` — Evaluates learner queries by comparing executed Arrow results against canonical exercise solutions (column count/names, row matching, floating-point epsilon tolerance, and optional order sensitivity) plus `requires` SQL pattern rules.
- `src/engine/queryTracer.ts` — Parses and executes intermediate query stages (`FROM`, `JOIN`, `WHERE`, `GROUP BY`, `HAVING`, `ORDER BY`, `SELECT`, `LIMIT`) against DuckDB so the visualizer can show exact row counts, matched join keys, dropped rows, and output projections.

### Feature Components (`src/components/`)
- **`landing/`**
  - `LandingPage.svelte` — Hero, live in-browser SQL sandbox preview, warehouse parity highlights, and 18-module syllabus browser.
- **`studio/`**
  - `StudioLayout.svelte` — Main guided practice workspace with exercise state, `localStorage` persistence (completed IDs, version tracking, hints, drafts), keyboard shortcuts, and Results / Visualize tabs.
  - `CurriculumSidebar.svelte` — Searchable 18-module syllabus drawer with progress counters and smooth module scroll handling.
  - `SqlEditor.svelte` — Studio editor wrapper around CodeMirror 6 with Run, Check Answer, Format, Hint, and Reset controls.
  - `ResultsTable.svelte` — Typed Arrow result grid with column type badges (`BIGINT`, `STRUCT`, `LIST`, etc.), row counter, and JSON/nested-object modal inspector with clipboard copy.
  - `SchemaExplorer.svelte` — Expandable table/column/PK tree with one-click row previews.
  - `DialectCompatibility.svelte` — Side-by-side DuckDB, PostgreSQL, MySQL, and SQLite portability badges per exercise.
  - `KeyboardShortcutsModal.svelte` — Keyboard shortcut reference dialog.
- **`visualizer/`**
  - `QueryVisualizer.svelte` — Orchestrates debounced SQL tracing, step playback timer (`Start`, `Rewind`, step back/forward, `Play/Pause`, `End`), fullscreen modal container (`100dvh`), and mobile controls.
  - `PipelineBar.svelte` — Clause execution pipeline indicator (`FROM -> JOIN -> WHERE -> GROUP BY -> SELECT`) showing completed and active stages.
  - `SceneCanvas.svelte` — Interactive SVG + HTML canvas rendering source tables, joined tables, grouped buckets, and result tables connected by Bezier row-lineage threads, with drag-to-pan, mouse wheel zoom, two-finger pinch-to-zoom, and hover/tap row tracing.
  - `sceneLayout.ts` — Pure layout calculator computing table card positions, row anchor points, join/projection edge curves, and bounding boxes.
- **`playground/`**
  - `PlaygroundLayout.svelte` — Freeform SQL editor, Results / Visualize tabs, CSV export, and sample dataset bootstrap (`ecommerce_sales.csv`).
  - `PlaygroundFileUploader.svelte` — Local file picker and drag-and-drop uploader registering CSV, TSV, JSON, and Parquet files as queryable DuckDB tables.
  - `PlaygroundSchemaExplorer.svelte` — Live catalog explorer for both built-in schemas and uploaded user tables.
- **`cheatsheet/`**
  - `CheatSheetPage.svelte` — Searchable 66+ item DuckDB reference with ecosystem filter chips, 6 expandable specifier/catalog drawers, inline live SQL execution, and a switcher between Reference Cards and the SQL Mind Map.
  - `SqlMindMap.svelte` — Zero-dependency interactive SVG mind map with search filtering, preset views (`Topics`, `Overview`, `Expand All`), branch expand/collapse, node syntax inspector panel, copyable SQL, fullscreen mode, and mobile pinch-to-zoom.
  - `mindMapLayout.ts` — Pure tree layout engine computing node coordinates, collapsed child counts (`+N`), and smooth cubic Bezier branch connectors.
- **`common/`**
  - `CodeMirrorSql.svelte` — CodeMirror 6 wrapper with SQL dialect autocompletion and One Dark theme.
  - `ModeSwitcher.svelte` — Instant navigation bar across Exercises, Cheat Sheet, and Playground.
  - `SqlCodeBlock.svelte` & `sqlTokenizer.ts` — Lightweight SQL syntax highlighter with copy button.
  - `BrandIcon.svelte`, `brandHelpers.ts`, `ParityBadge.svelte` — Vector ecosystem badges (DuckDB, Snowflake, Postgres, BigQuery, Python/Arrow).
  - `ConfirmModal.svelte` — Neo-Brutalist confirmation dialog.

### Data & Utilities (`src/data/`, `src/types/`, `src/utils/`)
- `src/data/modules.ts` & `src/data/exercises/*.ts` — 18 module definitions and 151 exercises split by topic.
- `src/data/databases.ts` — In-memory SQL seed schemas (`store`, `company`, `school`).
- `src/data/defaultPlaygroundDataset.ts` — Embedded `ecommerce_sales.csv` starter dataset.
- `src/data/duckdbCheatSheetData.ts` — 66+ cheat sheet entries and 6 format/type/CLI/extension catalogs.
- `src/data/sqlMindMapData.ts` — Hierarchical SQL & DuckDB mind map taxonomy linked back to cheat sheet cards.
- `src/utils/sqlFormatter.ts` — Lightweight deterministic SQL formatter (`Alt+F`).

## Testing & CI Pipeline (`tests/`, `.github/workflows/`)

`npm test` runs **16 Vitest suites (127 tests)**:
- **Live DuckDB verification:** `verify_all_exercises.test.ts` runs all 151 canonical exercise solutions against real DuckDB; `verify_cheatsheet_examples.test.ts` runs every cheat sheet example; `jsonBigint.test.ts`, `playgroundIsolation.test.ts`, `queryTracer.test.ts`, and `validator.test.ts` verify Arrow types, isolation, tracing, and grading.
- **Unit & layout tests:** `sqlMindMap.test.ts`, `sqlFormatter.test.ts`, `sqlCodeBlock.test.ts`, `brandIcons.test.ts`, `cheatsheet.test.ts`, `curriculum.test.ts`, `database.test.ts`, `storage.test.ts`.
- **Packaging & hygiene checks:** `appSanity.test.ts` verifies Capacitor config, Android manifest/icons/splash screens, version badges, logo asset bundling, and routing invariants; `antiSlop.test.ts` enforces repository code quality rules.

### Build & Release Automation
1. **`npm run build`**: Runs `svelte-check --tsconfig ./tsconfig.json` followed by `vite build` (chunked into `index`, `vendor-duckdb`, and `vendor-codemirror` with `base: './'` for both GitHub Pages subpaths and Capacitor WebViews).
2. **`deploy-pages.yml`**: Runs on pushes to `main`, builds `dist/`, copies `index.html` to `404.html`, and deploys to GitHub Pages.
3. **`ci.yml`**: Runs `npm run build` and `npm test` on Node 20 and 22, builds the Capacitor Android release APK (`npm run cap:sync` + `./gradlew assembleRelease`), validates archive integrity, uploads the APK artifact, and publishes a GitHub Release whenever a `v*` tag is pushed.
