export type MindMapAccent =
  | 'duck'
  | 'teal'
  | 'amber'
  | 'blue'
  | 'rose'
  | 'purple'
  | 'emerald'
  | 'ink';

export interface MindMapNode {
  id: string;
  label: string;
  badge?: string;
  accent?: MindMapAccent;
  syntax?: string;
  summary?: string;
  exampleSql?: string;
  cheatSheetId?: string;
  children?: MindMapNode[];
}

export const SQL_MIND_MAP_ROOT: MindMapNode = {
  id: 'root',
  label: 'DuckDB & SQL',
  badge: 'MAP',
  accent: 'ink',
  summary: 'Complete interactive map of SQL sublanguages (DQL, DDL, DML, TCL) and DuckDB analytical methods.',
  children: [
    {
      id: 'dql',
      label: 'DQL · Querying',
      badge: 'SELECT',
      accent: 'duck',
      summary: 'Data Query Language clauses for filtering, joining, grouping, reshaping, and ordering result sets.',
      children: [
        {
          id: 'dql-pipeline',
          label: 'Core Clauses',
          summary: 'Standard logical execution order: FROM -> WHERE -> GROUP BY -> HAVING -> SELECT -> DISTINCT -> ORDER BY -> LIMIT.',
          children: [
            {
              id: 'dql-select',
              label: 'SELECT / DISTINCT',
              syntax: 'SELECT DISTINCT col1, expr AS alias FROM tbl;',
              summary: 'Projects expressions and optionally removes duplicate output rows.',
              exampleSql: "SELECT DISTINCT city FROM (VALUES ('London'), ('Leeds'), ('London')) t(city);",
            },
            {
              id: 'dql-from-first',
              label: 'FROM-First Syntax',
              badge: 'DuckDB',
              syntax: 'FROM orders WHERE status = \'delivered\' LIMIT 5;',
              summary: 'DuckDB allows starting queries with FROM and omitting SELECT * when exploring.',
              exampleSql: 'FROM products LIMIT 5;',
              cheatSheetId: 'clause-from-first',
            },
            {
              id: 'dql-where',
              label: 'WHERE & Filters',
              syntax: 'WHERE price >= 50 AND category IN (\'Electronics\', \'Home\')',
              summary: 'Filters source rows before grouping or projection.',
              exampleSql: "SELECT name, price FROM products WHERE price >= 50 ORDER BY price DESC;",
            },
            {
              id: 'dql-group-by-all',
              label: 'GROUP BY / ALL',
              badge: 'DuckDB',
              syntax: 'SELECT category, COUNT(*), AVG(price) FROM products GROUP BY ALL;',
              summary: 'Groups rows by keys; GROUP BY ALL automatically infers every non-aggregated SELECT column.',
              exampleSql: 'SELECT category, COUNT(*) AS items, ROUND(AVG(price), 2) AS avg_price FROM products GROUP BY ALL;',
              cheatSheetId: 'clause-group-by-all',
            },
            {
              id: 'dql-having',
              label: 'HAVING',
              syntax: 'GROUP BY category HAVING COUNT(*) > 2',
              summary: 'Filters aggregated buckets after GROUP BY has computed group metrics.',
              exampleSql: 'SELECT category, COUNT(*) AS cnt FROM products GROUP BY category HAVING COUNT(*) >= 3;',
            },
            {
              id: 'dql-order-by-all',
              label: 'ORDER BY / ALL',
              badge: 'DuckDB',
              syntax: 'ORDER BY ALL DESC NULLS LAST',
              summary: 'Sorts output rows; ORDER BY ALL sorts left-to-right across all projected columns.',
              exampleSql: 'SELECT category, name, price FROM products ORDER BY ALL;',
              cheatSheetId: 'clause-order-by-all',
            },
            {
              id: 'dql-limit',
              label: 'LIMIT / OFFSET',
              syntax: 'LIMIT 10 OFFSET 5',
              summary: 'Caps the number of returned rows and optionally skips leading rows.',
              exampleSql: 'SELECT name, price FROM products ORDER BY price DESC LIMIT 5;',
            },
          ],
        },
        {
          id: 'dql-joins',
          label: 'Joins & Set Ops',
          summary: 'Combine multiple tables horizontally with joins or vertically with set operations.',
          children: [
            {
              id: 'dql-std-joins',
              label: 'INNER / LEFT / RIGHT / FULL',
              syntax: 'FROM a LEFT JOIN b ON a.id = b.a_id',
              summary: 'Matches rows across tables, keeping matched or unmatched rows depending on join direction.',
              exampleSql: 'SELECT c.name, o.id AS order_id, o.status FROM customers c LEFT JOIN orders o ON c.id = o.customer_id LIMIT 10;',
            },
            {
              id: 'dql-semi-anti',
              label: 'SEMI / ANTI / CROSS',
              syntax: 'FROM customers c ANTI JOIN orders o ON c.id = o.customer_id',
              summary: 'SEMI keeps rows with a match without duplicating; ANTI keeps rows with no match.',
              exampleSql: 'SELECT c.name FROM customers c ANTI JOIN orders o ON c.id = o.customer_id;',
            },
            {
              id: 'dql-asof',
              label: 'ASOF JOIN',
              badge: 'DuckDB',
              syntax: 'FROM quotes q ASOF JOIN trades t ON q.sym = t.sym AND q.ts >= t.ts',
              summary: 'Matches each row to the closest preceding or following timestamp for time-series alignment.',
              cheatSheetId: 'clause-asof-join',
            },
            {
              id: 'dql-lateral',
              label: 'LATERAL JOIN',
              syntax: 'FROM dept d, LATERAL (SELECT * FROM emp e WHERE e.dept_id = d.id LIMIT 2)',
              summary: 'Allows a subquery in FROM to reference columns from preceding tables.',
              cheatSheetId: 'superpower-lateral-join',
            },
            {
              id: 'dql-union-by-name',
              label: 'UNION / BY NAME',
              badge: 'DuckDB',
              syntax: 'SELECT * FROM t1 UNION ALL BY NAME SELECT * FROM t2;',
              summary: 'Stacks result sets vertically; BY NAME aligns columns by header name instead of position.',
              cheatSheetId: 'clause-union-by-name',
            },
            {
              id: 'dql-set-ops',
              label: 'INTERSECT / EXCEPT',
              syntax: 'SELECT city FROM a EXCEPT SELECT city FROM b;',
              summary: 'Finds common rows (INTERSECT) or difference rows (EXCEPT) between two queries.',
              cheatSheetId: 'func-set-operations',
            },
          ],
        },
        {
          id: 'dql-superpowers',
          label: 'Analytical Clauses',
          badge: 'DuckDB',
          summary: 'Modern DuckDB / Snowflake / BigQuery clauses that eliminate boilerplate subqueries.',
          children: [
            {
              id: 'dql-qualify',
              label: 'QUALIFY',
              badge: 'Snowflake 1:1',
              syntax: 'QUALIFY ROW_NUMBER() OVER (PARTITION BY category ORDER BY price DESC) = 1',
              summary: 'Filters rows based on window function outputs directly, without wrapping in a CTE.',
              exampleSql: 'SELECT name, category, price FROM products QUALIFY ROW_NUMBER() OVER (PARTITION BY category ORDER BY price DESC) = 1;',
              cheatSheetId: 'clause-qualify',
            },
            {
              id: 'dql-exclude-replace',
              label: 'EXCLUDE / REPLACE',
              badge: 'DuckDB',
              syntax: 'SELECT * EXCLUDE (email) REPLACE (UPPER(name) AS name) FROM customers;',
              summary: 'Drops or transforms specific columns on the fly while selecting all others.',
              exampleSql: 'SELECT * EXCLUDE (email) FROM customers LIMIT 5;',
              cheatSheetId: 'clause-select-exclude',
            },
            {
              id: 'dql-columns',
              label: "COLUMNS('regex')",
              badge: 'DuckDB',
              syntax: "SELECT MAX(COLUMNS('price|stock')) FROM products;",
              summary: 'Applies an expression dynamically across every column matching a regex or lambda.',
              cheatSheetId: 'superpower-columns-regex',
            },
            {
              id: 'dql-pivot',
              label: 'PIVOT / UNPIVOT',
              badge: 'DuckDB',
              syntax: 'PIVOT orders ON status USING COUNT(*);',
              summary: 'Rotates row values into columns (PIVOT) or melts wide columns back into rows (UNPIVOT).',
              cheatSheetId: 'clause-pivot',
            },
            {
              id: 'dql-sample',
              label: 'USING SAMPLE',
              syntax: 'SELECT * FROM products USING SAMPLE 5 ROWS;',
              summary: 'Randomly samples a fixed row count or percentage via reservoir or Bernoulli sampling.',
              cheatSheetId: 'clause-sample',
            },
          ],
        },
      ],
    },
    {
      id: 'ddl',
      label: 'DDL · Definition',
      badge: 'SCHEMA',
      accent: 'teal',
      summary: 'Data Definition Language commands for creating, altering, inspecting, and dropping schema objects.',
      children: [
        {
          id: 'ddl-objects',
          label: 'Tables, Views & Macros',
          summary: 'Create, evolve, and drop persistent or temporary database objects.',
          children: [
            {
              id: 'ddl-create-table',
              label: 'CREATE TABLE / CTAS',
              syntax: 'CREATE TABLE t AS SELECT * FROM products WHERE price > 50;',
              summary: 'Defines a new table schema explicitly or materializes one from a SELECT query.',
              exampleSql: 'CREATE TEMP TABLE expensive_items AS SELECT name, price FROM products WHERE price > 100;\nSELECT * FROM expensive_items;',
            },
            {
              id: 'ddl-create-view',
              label: 'CREATE VIEW / MACRO',
              syntax: 'CREATE MACRO add_tax(p) AS ROUND(p * 1.2, 2);',
              summary: 'Stores reusable query views or parameterized SQL scalar/table macros.',
              exampleSql: 'CREATE TEMP MACRO with_vat(p) AS ROUND(p * 1.2, 2);\nSELECT name, price, with_vat(price) AS price_vat FROM products LIMIT 5;',
            },
            {
              id: 'ddl-alter-drop',
              label: 'ALTER / DROP TABLE',
              syntax: 'ALTER TABLE t ADD COLUMN tag VARCHAR; DROP TABLE IF EXISTS t;',
              summary: 'Modifies columns/types on an existing table or removes tables and views cleanly.',
            },
          ],
        },
        {
          id: 'ddl-inspect',
          label: 'Inspect & Cast',
          summary: 'Profile schemas, inspect query plans, attach databases, and cast types safely.',
          children: [
            {
              id: 'ddl-describe',
              label: 'DESCRIBE / SHOW TABLES',
              syntax: 'DESCRIBE products; SHOW ALL TABLES;',
              summary: 'Lists column names, DuckDB types, nullability, and keys for any table or query.',
              exampleSql: 'DESCRIBE products;',
              cheatSheetId: 'func-pragma-meta',
            },
            {
              id: 'ddl-summarize',
              label: 'SUMMARIZE',
              badge: 'DuckDB',
              syntax: 'SUMMARIZE products;',
              summary: 'Computes min, max, approx_unique, avg, std, quartiles, and null % for every column in one command.',
              exampleSql: 'SUMMARIZE products;',
              cheatSheetId: 'func-summarize',
            },
            {
              id: 'ddl-explain',
              label: 'EXPLAIN / ANALYZE',
              syntax: 'EXPLAIN ANALYZE SELECT * FROM products WHERE price > 50;',
              summary: 'Displays the logical/physical operator pipeline and per-operator execution timings.',
              cheatSheetId: 'func-explain-analyze',
            },
            {
              id: 'ddl-attach',
              label: 'ATTACH / DETACH',
              syntax: "ATTACH 'analytics.duckdb' AS db2 (READ_ONLY);",
              summary: 'Mounts external DuckDB, SQLite, or PostgreSQL databases for cross-database joins.',
              cheatSheetId: 'func-attach-db',
            },
            {
              id: 'ddl-try-cast',
              label: 'TRY_CAST & ::TYPE',
              syntax: "SELECT TRY_CAST('abc' AS INTEGER), '42'::INTEGER;",
              summary: 'Converts values between types; TRY_CAST returns NULL instead of throwing on malformed input.',
              exampleSql: "SELECT TRY_CAST('42' AS INTEGER) AS ok, TRY_CAST('oops' AS INTEGER) AS safe_null;",
              cheatSheetId: 'func-try-cast',
            },
          ],
        },
      ],
    },
    {
      id: 'dml',
      label: 'DML & I/O',
      badge: 'WRITE',
      accent: 'amber',
      summary: 'Data Manipulation Language mutations, transaction controls, and direct Parquet/CSV/JSON file I/O.',
      children: [
        {
          id: 'dml-mutations',
          label: 'Row Mutations',
          summary: 'Insert, update, delete, or upsert rows inside tables.',
          children: [
            {
              id: 'dml-insert',
              label: 'INSERT INTO',
              syntax: "INSERT INTO t (id, name) VALUES (1, 'Duck') RETURNING *;",
              summary: 'Appends explicit rows or query results into a table with optional RETURNING output.',
            },
            {
              id: 'dml-update',
              label: 'UPDATE ... SET',
              syntax: "UPDATE products SET price = price * 0.9 WHERE category = 'Home';",
              summary: 'Updates matching rows in place using expressions or FROM joins.',
            },
            {
              id: 'dml-delete',
              label: 'DELETE FROM',
              syntax: "DELETE FROM orders WHERE status = 'cancelled';",
              summary: 'Removes rows matching the WHERE predicate.',
            },
            {
              id: 'dml-merge',
              label: 'MERGE INTO (UPSERT)',
              badge: 'v1.0+',
              syntax: 'MERGE INTO target USING src ON target.id = src.id WHEN MATCHED THEN UPDATE ...',
              summary: 'Atomically updates matched rows and inserts new rows in a single declarative statement.',
              cheatSheetId: 'superpower-merge-into',
            },
          ],
        },
        {
          id: 'dml-io',
          label: 'Files & Export',
          badge: 'I/O',
          summary: 'Query Parquet, CSV, and JSON directly without pre-loading into tables.',
          children: [
            {
              id: 'dml-read-parquet',
              label: 'read_parquet()',
              syntax: "SELECT * FROM read_parquet('sales_*.parquet');",
              summary: 'Scans local or remote Parquet files with automatic column pruning and predicate pushdown.',
              cheatSheetId: 'func-read-parquet',
            },
            {
              id: 'dml-read-csv',
              label: 'read_csv_auto()',
              syntax: "SELECT * FROM read_csv_auto('data.csv', header=true);",
              summary: 'Automatically sniffs delimiter, quotes, headers, and column types from CSV files.',
              cheatSheetId: 'func-read-csv-auto',
            },
            {
              id: 'dml-copy-to',
              label: 'COPY ... TO',
              syntax: "COPY (SELECT * FROM products) TO 'out.parquet' (FORMAT PARQUET, COMPRESSION ZSTD);",
              summary: 'Exports query results directly to compressed Parquet, CSV, or JSON files.',
              cheatSheetId: 'func-copy-export',
            },
            {
              id: 'dml-tcl',
              label: 'BEGIN / COMMIT / ROLLBACK',
              badge: 'TCL',
              syntax: 'BEGIN TRANSACTION; ...; ROLLBACK;',
              summary: 'Groups multiple statements into atomic ACID transactions with clean rollback support.',
            },
          ],
        },
      ],
    },
    {
      id: 'strings',
      label: 'Strings & Regex',
      badge: 'TEXT',
      accent: 'blue',
      summary: 'Regular expression extraction/replacement, C-style printf formatting, splitting, and hashing.',
      children: [
        {
          id: 'strings-regex',
          label: 'Regex & Pattern Match',
          summary: 'RE2 regular expression methods and multi-pattern ILIKE matching.',
          children: [
            {
              id: 'str-regexp-extract',
              label: 'regexp_extract()',
              syntax: "regexp_extract('Order-948', '\\d+') -> '948'",
              summary: 'Extracts the first substring or specific capture group matching a regex pattern.',
              exampleSql: "SELECT regexp_extract('SKU-2026-PRO', 'SKU-(\\d+)-(\\w+)', 1) AS year_part;",
              cheatSheetId: 'func-regexp-extract',
            },
            {
              id: 'str-regexp-replace',
              label: 'regexp_replace()',
              syntax: "regexp_replace('$99.50', '[^0-9.]', '', 'g') -> '99.50'",
              summary: 'Replaces regex matches globally (with flag g) or on first occurrence.',
              exampleSql: "SELECT regexp_replace('Price: $1,249.50 USD', '[^0-9.]', '', 'g') AS clean_num;",
              cheatSheetId: 'func-regexp-replace',
            },
            {
              id: 'str-regexp-matches',
              label: 'regexp_matches() / ILIKE ANY',
              syntax: "WHERE email ILIKE ANY (['%@gmail.com', '%@yahoo.com'])",
              summary: 'Tests whether text matches a regex pattern or any entry in a list of LIKE patterns.',
              cheatSheetId: 'func-ilike-any',
            },
          ],
        },
        {
          id: 'strings-format',
          label: 'Format, Split & Hash',
          summary: 'String formatting, delimiters, padding, trimming, and cryptographic hashing.',
          children: [
            {
              id: 'str-printf',
              label: 'printf() / format()',
              syntax: "printf('SKU-%04d: $%.2f', 7, 19.5) -> 'SKU-0007: $19.50'",
              summary: 'Builds clean formatted text with C-style (%s, %d, %.2f) or Python-style ({}) placeholders.',
              exampleSql: "SELECT printf('%-12s | $%6.2f', name, price) AS line FROM products LIMIT 5;",
              cheatSheetId: 'func-printf',
            },
            {
              id: 'str-split',
              label: 'string_split() / SPLIT_PART()',
              syntax: "SPLIT_PART('a/b/c', '/', 2) -> 'b'",
              summary: 'Splits a string into a LIST of parts or extracts a 1-indexed token directly.',
              cheatSheetId: 'func-string-split',
            },
            {
              id: 'str-concat-trim',
              label: 'concat_ws() / trim() / casing',
              syntax: "concat_ws(' - ', upper(city), trim(name))",
              summary: 'Joins non-null strings with a separator, strips whitespace, and normalizes case.',
              cheatSheetId: 'func-concat-ws',
            },
            {
              id: 'str-pad-rev',
              label: 'LPAD() / RPAD() / REVERSE()',
              syntax: "LPAD('42', 5, '0') -> '00042'",
              summary: 'Pads strings to fixed widths, repeats patterns, or reverses character order.',
              cheatSheetId: 'func-lpad-rpad',
            },
            {
              id: 'str-hash',
              label: 'md5() / sha256() / hash()',
              syntax: "sha256('duckdb') / hash(col1, col2)",
              summary: 'Generates deterministic fingerprints or surrogate keys from strings and rows.',
              cheatSheetId: 'func-hashing',
            },
          ],
        },
      ],
    },
    {
      id: 'dates',
      label: 'Dates & Time',
      badge: 'TIME',
      accent: 'rose',
      summary: 'Formatting, parsing, bucketing, interval math, and synthetic date-spine generation.',
      children: [
        {
          id: 'dates-parse',
          label: 'Format & Parse',
          summary: 'Convert between DATE/TIMESTAMP values and formatted strings.',
          children: [
            {
              id: 'date-strftime',
              label: 'strftime()',
              syntax: "strftime(DATE '2026-05-14', '%Y-%b (%A)')",
              summary: 'Formats dates and timestamps into custom strings using %Y, %m, %d, %B, %H specifiers.',
              exampleSql: "SELECT strftime(DATE '2026-05-14', '%A, %d %B %Y') AS formatted;",
              cheatSheetId: 'func-strftime',
            },
            {
              id: 'date-strptime',
              label: 'strptime()',
              syntax: "strptime('14/05/2026', '%d/%m/%Y')",
              summary: 'Parses non-ISO date strings into typed TIMESTAMP values using format codes.',
              cheatSheetId: 'func-strptime',
            },
            {
              id: 'date-make',
              label: 'MAKE_DATE() / MAKE_TIMESTAMP()',
              syntax: 'MAKE_DATE(2026, 5, 14)',
              summary: 'Constructs typed DATE or TIMESTAMP values directly from integer year/month/day fields.',
              cheatSheetId: 'func-make-date',
            },
          ],
        },
        {
          id: 'dates-math',
          label: 'Truncate, Diff & Spines',
          summary: 'Bucket timestamps, compute intervals, and generate calendar series.',
          children: [
            {
              id: 'date-trunc',
              label: 'date_trunc()',
              syntax: "date_trunc('month', order_date)",
              summary: 'Rounds a date/timestamp down to the start of its year, quarter, month, week, day, or hour.',
              cheatSheetId: 'func-date-trunc',
            },
            {
              id: 'date-diff-age',
              label: 'date_diff() / AGE()',
              syntax: "date_diff('day', start_dt, end_dt)",
              summary: 'Calculates elapsed units between two dates or human-readable INTERVAL durations.',
              cheatSheetId: 'func-date-diff',
            },
            {
              id: 'date-interval',
              label: 'INTERVAL & date_add()',
              syntax: "CURRENT_DATE - INTERVAL 30 DAYS",
              summary: 'Adds or subtracts calendar intervals (days, months, years, hours) cleanly.',
              cheatSheetId: 'func-date-add-sub',
            },
            {
              id: 'date-series',
              label: 'generate_series() / range()',
              syntax: "SELECT * FROM generate_series(DATE '2026-01-01', DATE '2026-01-07', INTERVAL 1 DAY);",
              summary: 'Creates gap-free date spines or numeric sequences for time-series joins.',
              exampleSql: "SELECT gs::DATE AS day FROM generate_series(DATE '2026-01-01', DATE '2026-01-05', INTERVAL 1 DAY) t(gs);",
              cheatSheetId: 'func-range-generate-series',
            },
          ],
        },
      ],
    },
    {
      id: 'window-agg',
      label: 'Window & Stats',
      badge: 'OLAP',
      accent: 'purple',
      summary: 'Analytical window rankings, moving frames, statistical aggregates, and conditional expressions.',
      children: [
        {
          id: 'win-funcs',
          label: 'Window Functions',
          summary: 'Compute rankings, peer comparisons, and rolling totals without collapsing rows.',
          children: [
            {
              id: 'win-rank',
              label: 'ROW_NUMBER / RANK / DENSE_RANK',
              syntax: 'DENSE_RANK() OVER (PARTITION BY category ORDER BY price DESC)',
              summary: 'Assigns sequential or tie-aware rankings within each partition.',
              cheatSheetId: 'func-dense-rank-row-number',
            },
            {
              id: 'win-lag-lead',
              label: 'LAG() & LEAD()',
              syntax: 'LAG(revenue, 1) OVER (ORDER BY month)',
              summary: 'Reads previous or subsequent row values for MoM/YoY deltas and sessionization.',
              cheatSheetId: 'func-lag-lead',
            },
            {
              id: 'win-first-last',
              label: 'FIRST_VALUE / LAST_VALUE / NTILE',
              syntax: 'NTILE(4) OVER (ORDER BY price)',
              summary: 'Fetches boundary values in a frame or splits ordered rows into N equal buckets.',
              cheatSheetId: 'func-first-last-value',
            },
            {
              id: 'win-frames',
              label: 'ROWS / RANGE Frames',
              syntax: 'SUM(val) OVER (ORDER BY dt ROWS BETWEEN 6 PRECEDING AND CURRENT ROW)',
              summary: 'Controls the exact sliding window of rows included in running or moving calculations.',
              cheatSheetId: 'func-window-frame',
            },
          ],
        },
        {
          id: 'agg-stats',
          label: 'Aggregates & Math',
          summary: 'Statistical summaries, positional aggregates, approximate counts, and null-safe helpers.',
          children: [
            {
              id: 'agg-quantiles',
              label: 'MEDIAN() / QUANTILE_CONT()',
              syntax: 'QUANTILE_CONT(price, [0.5, 0.95])',
              summary: 'Computes exact medians and arbitrary continuous percentiles in a single pass.',
              cheatSheetId: 'func-median-quantiles',
            },
            {
              id: 'agg-arg-minmax',
              label: 'ARG_MIN() / ARG_MAX()',
              badge: 'DuckDB',
              syntax: 'ARG_MAX(name, price) AS priciest_item',
              summary: 'Returns the value of one column at the row that minimizes or maximizes another column.',
              exampleSql: 'SELECT category, ARG_MAX(name, price) AS top_product, MAX(price) AS max_price FROM products GROUP BY category;',
              cheatSheetId: 'func-arg-min-max',
            },
            {
              id: 'agg-stddev',
              label: 'STDDEV() / CORR() / APPROX_COUNT',
              syntax: 'APPROX_COUNT_DISTINCT(customer_id)',
              summary: 'Statistical dispersion, Pearson correlation, and fast HyperLogLog distinct counts.',
              cheatSheetId: 'func-stddev-corr',
            },
            {
              id: 'agg-math-null',
              label: 'COALESCE / NULLIF / CASE / Math',
              syntax: 'COALESCE(val, 0), ROUND(x, 2), GREATEST(a, b)',
              summary: 'Null fallbacks, divide-by-zero guards, conditional branching, and numeric rounding.',
              cheatSheetId: 'func-coalesce-nullif',
            },
          ],
        },
      ],
    },
    {
      id: 'nested',
      label: 'Nested & Lambdas',
      badge: 'TYPES',
      accent: 'emerald',
      summary: 'First-class LIST lambdas, Pythonic comprehensions, STRUCT records, MAPs, and JSON operators.',
      children: [
        {
          id: 'nested-lists',
          label: 'Lists & Lambdas',
          summary: 'Functional array pipelines directly inside SQL without flattening.',
          children: [
            {
              id: 'nest-lambdas',
              label: 'list_transform() / list_filter()',
              badge: 'DuckDB',
              syntax: 'list_transform([1, 2, 3], x -> x * 10)',
              summary: 'Maps or filters list elements inline using concise lambda arrow expressions.',
              exampleSql: 'SELECT list_transform([10, 20, 30], x -> x * 2) AS doubled, list_filter([5, 12, 3, 18], x -> x > 10) AS big;',
              cheatSheetId: 'func-list-lambdas',
            },
            {
              id: 'nest-comprehension',
              label: 'List Comprehension',
              badge: 'Pythonic',
              syntax: '[x * x FOR x IN [1, 2, 3, 4] IF x % 2 = 0]',
              summary: 'Python-style inline list comprehension syntax native to DuckDB SQL.',
              exampleSql: 'SELECT [x * x FOR x IN [1, 2, 3, 4, 5] IF x % 2 = 1] AS odd_squares;',
              cheatSheetId: 'superpower-list-comprehension',
            },
            {
              id: 'nest-unnest',
              label: 'UNNEST() & List Ops',
              syntax: 'SELECT UNNEST([10, 20, 30]) AS n;',
              summary: 'Expands lists into rows or unpacks struct fields into separate columns.',
              cheatSheetId: 'func-unnest',
            },
          ],
        },
        {
          id: 'nested-structs-json',
          label: 'Structs, Maps & JSON',
          summary: 'Semi-structured nested records, key-value dictionaries, and ASCII bars.',
          children: [
            {
              id: 'nest-structs',
              label: 'STRUCT & Dot Access',
              syntax: "{'name': 'Duck', 'ver': 2}.name",
              summary: 'Packs typed fields into nested objects and accesses properties with dot notation.',
              cheatSheetId: 'func-structs',
            },
            {
              id: 'nest-maps',
              label: 'MAP & MAP_EXTRACT()',
              syntax: "MAP(['a', 'b'], [1, 2])['a']",
              summary: 'Dynamic key-value dictionaries with O(1)-style key extraction.',
              cheatSheetId: 'func-map-ops',
            },
            {
              id: 'nest-json',
              label: 'JSON (-> and ->>)',
              syntax: "payload->>'$.user.name'",
              summary: 'Extracts nested JSON values as JSON (->) or unquoted VARCHAR text (->>).',
              cheatSheetId: 'func-json-extract',
            },
            {
              id: 'nest-bar',
              label: 'bar() Visual Charts',
              badge: 'DuckDB',
              syntax: 'bar(price, 0, 1000, 20)',
              summary: 'Draws inline Unicode horizontal bar charts directly inside SQL result tables.',
              exampleSql: 'SELECT name, price, bar(price, 0, 1000, 18) AS chart FROM products ORDER BY price DESC LIMIT 6;',
              cheatSheetId: 'superpower-bar-chart',
            },
          ],
        },
      ],
    },
  ],
};

export function collectAllBranchIds(node: MindMapNode, out: Set<string> = new Set()): Set<string> {
  if (node.children && node.children.length > 0) {
    out.add(node.id);
    for (const child of node.children) {
      collectAllBranchIds(child, out);
    }
  }
  return out;
}

export function collectIdsAtDepth(
  node: MindMapNode,
  targetMinDepth: number,
  depth = 0,
  out: Set<string> = new Set()
): Set<string> {
  if (node.children && node.children.length > 0) {
    if (depth >= targetMinDepth) {
      out.add(node.id);
    }
    for (const child of node.children) {
      collectIdsAtDepth(child, targetMinDepth, depth + 1, out);
    }
  }
  return out;
}

export function countDescendants(node: MindMapNode): number {
  if (!node.children || node.children.length === 0) return 0;
  let total = 0;
  for (const child of node.children) {
    total += 1 + countDescendants(child);
  }
  return total;
}
