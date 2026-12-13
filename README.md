<p align="center">
  <img src="public/logo.svg" alt="Learn DuckDB logo" width="120" height="120" />
</p>

<h1 align="center">Learn Duckdb</h1>

<p align="center">
  An interactive, browser-based SQL studio, query visualizer, and DuckDB reference powered by Svelte 5 and DuckDB-Wasm.
</p>

<p align="center">
  <a href="https://github.com/learnnishkaam/learn-duckdb/releases/latest"><img src="https://img.shields.io/badge/version-3.2.0-FFF000.svg?style=flat-square&labelColor=18181B&color=FFF000" alt="Version 3.2.0" /></a>
  <a href="https://svelte.dev"><img src="https://img.shields.io/badge/Svelte-5-FF3E00.svg?style=flat-square&labelColor=18181B" alt="Svelte 5" /></a>
  <a href="https://duckdb.org"><img src="https://img.shields.io/badge/engine-DuckDB--Wasm-FFF000.svg?style=flat-square&labelColor=18181B&color=FFF000" alt="DuckDB-Wasm" /></a>
  <a href="https://www.typescriptlang.org"><img src="https://img.shields.io/badge/TypeScript-5-3178C6.svg?style=flat-square&labelColor=18181B" alt="TypeScript 5" /></a>
  <a href="https://vitest.dev"><img src="https://img.shields.io/badge/tests-156%20passed-16A34A.svg?style=flat-square&labelColor=18181B" alt="156 Tests Passed" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPLv3+-blue.svg?style=flat-square&labelColor=18181B" alt="License: GPLv3+" /></a>
</p>

<p align="center">
  <a href="https://learnnishkaam.github.io/learn-duckdb/">Live Web App</a> &bull;
  <a href="#overview">Overview</a> &bull;
  <a href="#features">Features</a> &bull;
  <a href="#architecture">Architecture</a> &bull;
  <a href="#duckdb-analytical-syntax">Analytical syntax</a> &bull;
  <a href="#curriculum">Curriculum</a> &bull;
  <a href="#keyboard-shortcuts">Shortcuts</a> &bull;
  <a href="#local-development">Development</a> &bull;
  <a href="#license-and-trademark">License</a>
</p>

---

## Overview

Learn Duckdb runs 167 analytical SQL exercises, a live query visualizer, a file-backed SQL playground, and an interactive DuckDB reference directly inside your browser, Linux desktop (Flatpak), or Android device. DuckDB executes as WebAssembly inside a dedicated Web Worker with no backend server, no account wall, and no telemetry. Your queries and local files stay on your machine.

- **Web App:** [learnnishkaam.github.io/learn-duckdb](https://learnnishkaam.github.io/learn-duckdb/)
- **Linux Desktop (Flatpak):** Signed `.flatpak` bundle (`io.github.learnnishkaam.LearnDuckDB`) on [GitHub Releases](https://github.com/learnnishkaam/learn-duckdb/releases/latest) with in-app stable updates:
  ```bash
  curl -fsSL https://raw.githubusercontent.com/learnnishkaam/learn-duckdb/main/install.sh | bash
  ```
- **Android APK:** Available on [GitHub Releases](https://github.com/learnnishkaam/learn-duckdb/releases/latest) (packaged via Capacitor)

---

## Features

- **167 exercises across 19 modules:** Progress from basic `SELECT` projections through multi-table joins, aggregations, subqueries, window functions, DDL/DML, recursive CTEs, and DuckDB analytical superpowers.
- **Interactive SQL Query Visualizer:** Watch rows move across tables step by step through `FROM`, `JOIN`, `WHERE`, `GROUP BY`, `HAVING`, `ORDER BY`, `SELECT`, `LIMIT`, and chained CTE pipelines. Includes playback controls (`Start`, `Rewind`, step arrows, `End`), row-lineage tracing on hover or tap, fullscreen mode, and pinch-to-zoom on mobile and desktop.
- **Interactive DuckDB Cheat Sheet & SQL Mind Map:** Search 66+ analytical functions, DuckDB superpowers (`COLUMNS()`, `LATERAL`, `bar()`, list comprehensions, `MERGE INTO`, `ASOF JOIN`), format specifiers, data types, CLI commands, and extensions—or switch to the interactive SQL Mind Map to browse DQL, DDL, DML, Regex, Dates, Window, and Nested clauses visually.
- **SQL Playground with local file uploads:** Query preloaded schemas or drop in local CSV, TSV, JSON, and Parquet files. The Result Explorer handles 64-bit `BIGINT` values, displays column type badges (`BIGINT`, `STRUCT`, `LIST`), and opens nested JSON values in a copyable modal inspector.
- **Modern analytical SQL:** Practice clauses native to DuckDB and cloud warehouses, including `GROUP BY ALL`, `SELECT * EXCLUDE`, `SELECT * REPLACE`, and `QUALIFY`.
- **Fast local validation:** Checks query output against reference tables with typed comparisons, floating-point tolerance, and deterministic row matching.
- **Cross-platform offline apps (Web, Linux Flatpak, Android):** Built on Svelte 5 with self-hosted fonts, local storage persistence, Capacitor Android packaging with native back-gesture support, and a Tauri v2 Linux Flatpak desktop shell featuring a custom frameless title bar, UI sound effects with 0–100% intensity controls in Settings, and a stable-only in-app updater with live download progress.
- **Keyboard-driven CodeMirror 6 editor:** Schema-aware SQL highlighting, formatting, and quick-run shortcuts.

---

## Architecture

Everything runs on client hardware. The Svelte 5 UI talks to `@duckdb/duckdb-wasm` over an asynchronous Web Worker bridge and reads query output as Apache Arrow record batches.

```text
+-----------------------------------------------------------------------+
|                 Browser / Tauri Flatpak / Capacitor WebView             |
|                                                                       |
|   +--------------------------+         +--------------------------+   |
|   |   Studio & Playground    |         |  Cheat Sheet & Mind Map  |   |
|   |  - CodeMirror 6 editor   |         |  - 66+ live SQL cards    |   |
|   |  - Live Query Visualizer |<------->|  - Interactive SVG tree  |   |
|   |  - Arrow results grid    |         |  - Format & type drawers |   |
|   |  - CSV/JSON/Parquet VFS  |         |  - One-click live test   |   |
|   +------------+-------------+         +------------+-------------+   |
|                |                                    |                 |
|                +-----------------+------------------+                 |
|                                  |                                    |
|                                  v                                    |
|                +------------------------------------+                 |
|                |      Dedicated Web Worker          |                 |
|                |  +------------------------------+  |                 |
|                |  |      @duckdb/duckdb-wasm     |  |                 |
|                |  |  (Vectorized columnar OLAP)  |  |                 |
|                |  +--------------+---------------+  |                 |
|                |                 |                  |                 |
|                |                 v                  |                 |
|                |      In-memory seed catalogs       |                 |
|                |     (store, company, school)       |                 |
|                +-----------------+------------------+                 |
|                                  |                                    |
|                                  v                                    |
|                +------------------------------------+                 |
|                |     Apache Arrow RecordBatches     |                 |
|                |    (Typed client-side results)     |                 |
|                +------------------------------------+                 |
+-----------------------------------------------------------------------+
```

---

## Engine comparison

| Property | SQLite (in-browser) | PostgreSQL (hosted container) | Learn Duckdb (DuckDB-Wasm) |
|---|---|---|---|
| Execution site | Browser (sql.js) | Remote cloud server | Browser / Linux Flatpak / Android WebView (Web Worker) |
| Typical query latency | 5 to 15 ms | 150 to 800 ms (network roundtrip) | Under 2 ms |
| Processing model | Row-oriented | Row and columnar via extensions | Vectorized columnar OLAP |
| `GROUP BY ALL` | No | No | Supported |
| `SELECT * EXCLUDE / REPLACE` | No | No | Supported |
| `QUALIFY` clause | No | No (requires CTE or subquery) | Supported |
| Operating cost | Client compute | Server hosting per user | Client compute (zero server cost) |

---

## DuckDB analytical syntax

DuckDB adds concise analytical syntax that removes repetitive boilerplate from SQL queries.

### 1. Group by all

`GROUP BY ALL` infers every non-aggregate column in your `SELECT` list so you do not have to repeat column names:

```sql
SELECT
  category,
  city,
  COUNT(*) AS total_orders,
  ROUND(AVG(price), 2) AS average_price
FROM products
JOIN customers ON products.supplier_id = customers.customer_id
GROUP BY ALL;
```

### 2. Exclude specific columns

`SELECT * EXCLUDE` returns every column except the ones you list:

```sql
SELECT * EXCLUDE (email, password_hash)
FROM customers;
```

### 3. Replace columns inline

`SELECT * REPLACE` transforms specific columns inline without rewriting the rest of the column list:

```sql
SELECT * REPLACE (price * 1.20 AS price)
FROM products;
```

### 4. Filter window calculations with QUALIFY

`QUALIFY` filters window function results directly inside the main query block instead of wrapping the query in a CTE or subquery:

```sql
SELECT name, category, price
FROM products
QUALIFY ROW_NUMBER() OVER (PARTITION BY category ORDER BY price DESC) = 1;
```

---

## Curriculum

The curriculum spans 19 progressive modules with 167 exercises.

<details open>
<summary><b>View complete syllabus breakdown</b></summary>
<br />

| Module | Title | Core topics | Exercises |
|:---:|---|---|:---:|
| 01 | Basic SELECT | Projections, mathematical expressions, DISTINCT, DISTINCT ON, EXCLUDE, REPLACE | 8 |
| 02 | Filtering with WHERE | Comparison operators, AND/OR logic, BETWEEN, IN, LIKE, NULL checks | 12 |
| 03 | Sorting and Limiting | ORDER BY, ASC/DESC, multi-column sorts, LIMIT, OFFSET, ORDER BY ALL | 7 |
| 04 | Aggregate Functions | COUNT, SUM, AVG, MIN, MAX, filtered aggregates | 6 |
| 05 | Grouping with GROUP BY | Group metrics, multi-column grouping, HAVING vs WHERE, GROUP BY ALL | 9 |
| 06 | Joining Tables (JOIN) | INNER JOIN, multi-table joins, LEFT JOIN, USING, SEMI JOIN, ANTI JOIN | 16 |
| 07 | Subqueries and CTEs | WHERE subqueries, IN subqueries, LATERAL joins, WITH common table expressions | 11 |
| 08 | Text, Dates, and CASE | String manipulation, COALESCE, conditional CASE statements, date math | 11 |
| 09 | Changing Data (DML) | Single and batch INSERT, targeted UPDATE, safe DELETE operations | 6 |
| 10 | Advanced Aggregation | Conditional sums, FILTER (WHERE ...), ROLLUP, COUNT DISTINCT, ratios | 7 |
| 11 | Set Operations | Cross joins, UNION, UNION ALL, UNION BY NAME, INTERSECT, EXCEPT, NOT EXISTS | 5 |
| 12 | Date and Time Parsing | Date intervals, strftime formatting, timestamp parsing, string trimming | 6 |
| 13 | Window Functions | OVER, PARTITION BY, ROW_NUMBER, RANK, DENSE_RANK, LAG, LEAD, QUALIFY | 14 |
| 14 | Recursive Queries | WITH RECURSIVE hierarchies, tree traversals, sequence generators | 3 |
| 15 | Schema Definition (DDL) | CREATE TABLE, ON CONFLICT upsert, CREATE VIEW, secondary indexes | 9 |
| 16 | Case Study: School | Student GPAs, passing rates, course performance comparisons | 10 |
| 17 | Practical Reporting | Business metrics, sales reporting, and analytical aggregations | 4 |
| 18 | Interview Problems | Retention cohorts, top department earners, month-over-month growth rates | 14 |
| 19 | DuckDB Superpowers | FROM-first, SUMMARIZE, DESCRIBE, PIVOT, UNPIVOT, COLUMNS(), RENAME, USING SAMPLE, ASOF JOIN | 9 |
| **Total** | | | **167** |

</details>

---

## Keyboard shortcuts

| Key combination | Action | Scope |
|---|---|---|
| `Shift + Enter` | Run query | SQL editor |
| `Ctrl + Enter` or `Cmd + Enter` | Check exercise answer | SQL editor |
| `Alt + F` | Format SQL | SQL editor |
| `Alt + N` or `Alt + Right` | Advance to next exercise | Studio |
| `Alt + P` or `Alt + Left` | Return to previous exercise | Studio |
| `/` | Focus Cheat Sheet search | Cheat Sheet |

---

## Local development

The project uses Node.js 22 and npm with [fnm](https://github.com/Schniz/fnm) via `.node-version` for pinned toolchain versions.

```bash
# 1. Clone the repository
git clone https://github.com/learnnishkaam/learn-duckdb.git
cd learn-duckdb

# 2. Install dependencies
npm install

# 3. Start local development server
npm run dev

# 4. Run the test suite (147 tests across 20 files)
npm test

# 5. Type-check and build for production
npm run build

# 6. Build and sync the Capacitor Android project
npm run cap:sync

# 7. Build the Tauri Linux binary and signed Flatpak bundle
npm run tauri:build
npm run flatpak:build

# 8. Test the local Flatpak bundle in an isolated temporary sandbox
npm run flatpak:test
```

---

## License and trademark

- **Code License:** The source code is licensed under the [GNU General Public License v3.0 or later (GPLv3+)](LICENSE). Any derivative works or modifications must remain open source under the terms of GPLv3.
- **Trademark and Brand Protection:** Under Section 7(e) of the GNU General Public License v3.0, the name "Learn DuckDB", the application logo, and custom brand assets are the exclusive intellectual property and trademarks of Haider Ali Tariq. They may not be used in derivative works, forks, or commercial distributions without prior written permission.
- **Third-Party Trademarks:** DuckDB is a registered trademark of the DuckDB Foundation. Learn Duckdb is an independent open-source educational project and is not affiliated with, sponsored by, or endorsed by the DuckDB Foundation.
