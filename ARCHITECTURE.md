# Architecture & Repository Structure

Learn DuckDB v3.2.1 is a client-only Svelte 5 + TypeScript web application packaged for GitHub Pages, Linux Desktop (Tauri v2 + signed Flatpak), and Android (Capacitor 8). Every SQL query runs locally inside a browser Web Worker using `@duckdb/duckdb-wasm` and returns typed Apache Arrow batches.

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
│   ├── ISSUE_TEMPLATE/         # GitHub issue forms (bug_report.yml, feature_request.yml, lesson_request.yml, config.yml)
│   └── workflows/
│       ├── ci.yml              # Node 20/22 tests, Android APK build, and tag-triggered GitHub Release
│       ├── deploy-pages.yml    # GitHub Pages production deployment on pushes to main
│       └── flatpak-build.yml   # Tauri v2 + GPG-signed Flatpak bundle build and release attachment
├── android/                    # Capacitor 8 Android project (applicationId: app.learnduckdb)
│   └── app/
│       ├── build.gradle        # versionCode 20, versionName "3.2.1", F-Droid dependenciesInfo disabled
│       └── src/main/
│           ├── AndroidManifest.xml
│           ├── java/app/learnduckdb/MainActivity.java   # Edge-to-edge + WebView swipe-back handler
│           └── res/
│               ├── drawable/          # splash_screen.xml, splash_icon.png, legacy splash.png
│               ├── drawable-{port,land}-*/splash.png
│               ├── mipmap-*/          # Rounded app launcher icons (ic_launcher*, adaptive foreground)
│               └── values/            # strings.xml, styles.xml (Android 12+ SplashScreen), colors
├── branding/
│   ├── logo-master.svg         # Source Neo-Brutalist badge master SVG
│   └── export/                 # Color, monochrome, rounded app-icon, favicon, and PWA exports
├── fastlane/
│   └── metadata/android/en-US/ # F-Droid store listing: title, descriptions, icon, screenshots, changelogs
├── fdroid/
│   └── app.learnduckdb.yml     # F-Droid build recipe pinned to release commit SHA
├── flatpak/                    # Signed Linux Flatpak packaging (io.github.learnnishkaam.LearnDuckDB)
│   ├── io.github.learnnishkaam.LearnDuckDB.{yml,desktop,metainfo.xml}
│   ├── build-flatpak.sh        # Ephemeral flatpak-builder build + GPG-signed .flatpak & .asc output
│   └── test-local.sh           # Launches local .flatpak inside a disposable temp FLATPAK_USER_DIR
├── public/                     # Static web assets copied to dist/ (logo.svg, favicons, icons, og-image, sounds/*.ogg)
├── src/                        # Svelte 5 + TypeScript application source
├── src-tauri/                  # Tauri v2 Linux desktop shell (frameless window, zoom guard, sound, Flatpak updater)
├── tests/                      # Vitest test suites (20 files, 156 tests)
├── capacitor.config.ts         # Capacitor config (appId: app.learnduckdb, webDir: dist)
├── index.html                  # App shell, meta tags, and initial #FFF000 loading splash card
├── install.sh                  # Interactive Linux Flatpak installer (--user or --system scope)
├── package.json                # Scripts, dependencies, Svelte 5 / Vite 6 / Capacitor 8 configuration
├── svelte.config.js            # Svelte compiler preprocessor configuration
├── tailwind.config.js          # Neo-Brutalist design tokens (duck, ink, canvas, shadow-brutal, xs screen)
├── tsconfig.json               # TypeScript compiler config (src/**/*.ts and src/**/*.svelte)
└── vite.config.ts              # Relative base './', Svelte plugin, COOP/COEP headers, chunk splitting
```

## Source Code Breakdown (`src/`)

### Entry & Routing
- `src/main.ts` — Mounts `App.svelte` into `#root`, installs Tauri desktop handlers (external URL routing and WebView zoom lock), and imports self-hosted `@fontsource` fonts (`Space Grotesk`, `Darker Grotesque`, `JetBrains Mono`) and `src/index.css`.
- `src/App.svelte` — Top-level hash router switching cleanly between `landing`, `studio`, `playground`, and `cheatsheet`, and owner of shared Settings modal, sound listener, and stable-only update notification/progress state. Keeps the Cheat Sheet mounted once visited (`hasVisitedCheatSheet`) so scroll position and expanded drawers persist when hopping to Playground and back.

### Engine Layer (`src/engine/`)
- `src/engine/duckdb.ts` — Initializes the main DuckDB-Wasm worker, loads the `store`, `company`, and `school` SQL seed databases, and normalizes Apache Arrow vectors (`BigInt`, `Uint8Array`, `Struct`, `List`, dates/timestamps) into UI-safe cell objects with column type metadata.
- `src/engine/playgroundDuckdb.ts` — Dedicated isolated DuckDB instance for the SQL Playground so user DDL/DML and file uploads never corrupt exercise grading state. Registers uploaded CSV, TSV, JSON, and Parquet buffers in DuckDB's virtual filesystem.
- `src/engine/validator.ts` — Evaluates learner queries by comparing executed Arrow results against canonical exercise solutions (column count/names, row matching, floating-point epsilon tolerance, and optional order sensitivity) plus `requires` SQL pattern rules.

### Feature Components (`src/components/`)
- **`landing/`**
  - `LandingPage.svelte` — Hero, live in-browser SQL sandbox preview, warehouse parity highlights, and 19-module syllabus browser.
- **`studio/`**
  - `StudioLayout.svelte` — Main guided practice workspace with exercise state, `localStorage` persistence (completed IDs, version tracking, hints, drafts), keyboard shortcuts, and Results / Visualize tabs.
  - `CurriculumSidebar.svelte` — Searchable 19-module syllabus drawer with progress counters and smooth module scroll handling.
  - `SqlEditor.svelte` — Studio editor wrapper around CodeMirror 6 with Run, Check Answer, Format, Hint, and Reset controls.
  - `ResultsTable.svelte` — Typed Arrow result grid with column type badges (`BIGINT`, `STRUCT`, `LIST`, etc.), row counter, and JSON/nested-object modal inspector with clipboard copy.
  - `SchemaExplorer.svelte` — Expandable table/column/PK tree with one-click row previews.
  - `DialectCompatibility.svelte` — Side-by-side DuckDB, PostgreSQL, MySQL, and SQLite portability badges per exercise.
  - `KeyboardShortcutsModal.svelte` — Keyboard shortcut reference dialog.
- **`visualizer/`** (co-located SQL tracing, layout compiler, animator, and canvas views)
  - `QueryVisualizer.svelte` — Orchestrates debounced SQL tracing via an injected `getRunner`, step playback (`Start`, `Play/Pause`/`Rewind`, step back/forward, `End`), and `FullscreenFrame` (`Escape` exit + mobile `100dvh`).
  - `PipelineBar.svelte` — Two-row CTE pipeline + clause execution order strip (`FROM -> JOIN -> WHERE -> GROUP BY -> SELECT -> LIMIT`).
  - `SceneCanvas.svelte`, `SceneNodeItem.svelte`, `SceneLinksLayer.svelte`, `sceneCanvas.css` — Interactive HTML + SVG canvas rendering source slabs, joined rows, grouped buckets, DuckDB plan operators, and Bezier lineage cords on top of the shared camera primitives.
  - `tracer/` — Co-located SQL trace engine: `types.ts`, `sqlScanner.ts` (single canonical SQL tokenizer), `sqlParser.ts`, `dbHelpers.ts`, `traceSelect.ts`, `traceCte.ts`, `traceDml.ts`, `tracePivot.ts`, `traceSetOps.ts`, `traceScalarAndMeta.ts`, `traceFallback.ts`, `index.ts`.
  - `scene/` — Pure layout compiler and tween engine: `types.ts` (discriminated `SceneNode` union), `measure.ts`, `compileScene.ts`, `animator.ts` (`SceneAnimator`), `index.ts`.
- **`mindmap/`** (co-located SQL & DuckDB Mind Map)
  - `SqlMindMap.svelte` — Thin state coordinator wrapped in `FullscreenFrame`.
  - `MindMapToolbar.svelte`, `MindMapCanvas.svelte`, `MindMapInspector.svelte` — Search bar, preset depth controls, pan/zoom/pinch SVG tree canvas, and syntax/playground/cheat-sheet inspector bar.
  - `types.ts`, `mindMapData.ts`, `mindMapLayout.ts` — Curated SQL/DuckDB taxonomy, accent palette tokens, and tree layout calculator with O(1) descendant lineage lookup.
- **`playground/`**
  - `PlaygroundLayout.svelte` — Freeform SQL editor, Results / Visualize tabs, CSV export, and sample dataset bootstrap (`ecommerce_sales.csv`).
  - `PlaygroundFileUploader.svelte` — Local file picker and drag-and-drop uploader registering CSV, TSV, JSON, and Parquet files as queryable DuckDB tables.
  - `PlaygroundSchemaExplorer.svelte` — Live catalog explorer for both built-in schemas and uploaded user tables.
- **`cheatsheet/`**
  - `CheatSheetPage.svelte` & `ReferenceDrawer.svelte` — Searchable 66+ item DuckDB reference with ecosystem filter chips, data-driven specifier/catalog drawer (`strftime`, `printf`, regex, data types, CLI, extensions), inline live SQL execution, and switcher to `SqlMindMap`.
- **`common/`**
  - `canvas/` — Shared 2D viewport primitives used by both `SceneCanvas` and `MindMapCanvas`: `camera.svelte.ts` (pan, wheel zoom, two-finger pinch, fit math), `ZoomHud.svelte`, and `FullscreenFrame.svelte`.
  - `CodeMirrorSql.svelte` — CodeMirror 6 wrapper with SQL dialect autocompletion and One Dark theme.
  - `ModeSwitcher.svelte` — Instant navigation bar across Exercises, Cheat Sheet, and Playground.
  - `SqlCodeBlock.svelte` & `sqlTokenizer.ts` — Lightweight SQL syntax highlighter with copy button.
  - `BrandIcon.svelte`, `brandHelpers.ts`, `ParityBadge.svelte` — Vector ecosystem badges (DuckDB, Snowflake, Postgres, BigQuery, Python/Arrow).
  - `ConfirmModal.svelte` — Neo-Brutalist confirmation dialog.
  - `WindowControls.svelte` — Shared header Settings button (with update badge dot) plus custom frameless Tauri window controls (`Minimize`, `Maximize/Restore`, `Close`).
  - `SettingsModal.svelte` — Sound toggle + 0–100% intensity slider and stable-only update checker with live download/install progress bar.
  - `UpdateToast.svelte` — Bottom-right notification toast for strictly stable GitHub releases with inline Flatpak update progress bar.

### Data & Utilities (`src/data/`, `src/types/`, `src/utils/`)
- `src/data/modules.ts` & `src/data/exercises/*.ts` — 19 module definitions and 167 exercises split by topic.
- `src/data/databases.ts` — In-memory SQL seed schemas (`store`, `company`, `school`).
- `src/data/defaultPlaygroundDataset.ts` — Embedded `ecommerce_sales.csv` starter dataset.
- `src/data/duckdbCheatSheetData.ts` — 66+ cheat sheet entries and 6 format/type/CLI/extension catalogs.
- `src/utils/sqlFormatter.ts` — Lightweight deterministic SQL formatter (`Alt+F`).
- `src/utils/sound.ts` — Persistent sound enable/volume controls, global button click sound listener, Web Audio playback, and native Linux `play_ui_sound` bridge (`paplay`/`pw-play`) for sandboxed Flatpak builds.
- `src/utils/tauriDesktop.ts` — Tauri v2 runtime detection, capture-phase external link interceptor (`open_external_url`), and `native-zoom` event bridge for interactive canvases.
- `src/utils/updater.ts` — Stable-only GitHub release semver checker (ignores drafts/prereleases/betas), `.flatpak` asset matcher, byte-level `update-progress` listener, and `install_flatpak_update` trigger.

### Linux Desktop Shell (`src-tauri/`, `flatpak/`)
- `src-tauri/src/main.rs` — Sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` on Wayland/Linux before launching WebKitGTK to prevent blank windows.
- `src-tauri/src/lib.rs` — Disables OS window decorations in favor of the custom title bar, locks WebKitGTK page zoom while emitting `native-zoom` events to canvases, and exposes `open_external_url`, `play_ui_sound`, `get_app_version`, `is_flatpak_env`, and `install_flatpak_update` (streaming `curl` byte progress and installing via `flatpak-spawn --host`).
- `flatpak/build-flatpak.sh` & `flatpak/test-local.sh` — Builds GPG-signed `.flatpak` bundles (`io.github.learnnishkaam.LearnDuckDB`) inside ephemeral temp directories and tests them in isolated throwaway Flatpak sandboxes.

## Testing & CI Pipeline (`tests/`, `.github/workflows/`)

`npm test` runs **20 Vitest suites (156 tests)**:
- **Live DuckDB verification:** `verify_all_exercises.test.ts` runs all 167 canonical exercise solutions against real DuckDB; `verify_cheatsheet_examples.test.ts` runs every cheat sheet example; `jsonBigint.test.ts`, `playgroundIsolation.test.ts`, `queryTracer.test.ts`, and `validator.test.ts` verify Arrow types, isolation, tracing, and grading.
- **Unit & layout tests:** `canvasCamera.test.ts`, `sqlScanner.test.ts`, `sceneAnimator.test.ts`, `sqlMindMap.test.ts`, `sqlFormatter.test.ts`, `sqlCodeBlock.test.ts`, `brandIcons.test.ts`, `cheatsheet.test.ts`, `curriculum.test.ts`, `database.test.ts`, `storage.test.ts`, `updater.test.ts`.
- **Packaging & hygiene checks:** `appSanity.test.ts` verifies Capacitor config, Android manifest/icons/splash screens, version badges, logo asset bundling, and routing invariants; `antiSlop.test.ts` enforces repository code quality rules.

### Build & Release Automation
1. **`npm run build`**: Runs `svelte-check --tsconfig ./tsconfig.json` followed by `vite build` (chunked into `index`, `vendor-duckdb`, and `vendor-codemirror` with `base: './'` for GitHub Pages subpaths, Tauri desktop, and Capacitor WebViews).
2. **`deploy-pages.yml`**: Runs on pushes to `main`, builds `dist/`, copies `index.html` to `404.html`, and deploys to GitHub Pages.
3. **`ci.yml`**: Runs `npm run build` and `npm test` on Node 20 and 22, builds the Capacitor Android release APK (`npm run cap:sync` + `./gradlew assembleRelease`), validates archive integrity, uploads the APK artifact, and publishes a GitHub Release whenever a `v*` tag is pushed.
4. **`flatpak-build.yml`**: Compiles the Tauri v2 Linux binary, builds and GPG-signs `learn-duckdb-v<VERSION>-x86_64.flatpak` + `.asc` on GNOME 51 runtime, and attaches both assets to tag-triggered GitHub Releases.
