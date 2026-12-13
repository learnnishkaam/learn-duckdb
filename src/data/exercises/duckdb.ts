import { ExerciseDef } from "../../types/curriculum";

export const duckdb_exercises: ExerciseDef[] = [
  {
    "id": "duckdb-from-first",
    "module": "duckdb",
    "db": "store",
    "title": "FROM-first queries",
    "concept": "SQL executes FROM before SELECT, yet standard syntax forces you to write SELECT first. DuckDB lets you start directly with FROM table, optionally followed by SELECT, WHERE, and ORDER BY in execution order.",
    "example": "FROM customers SELECT name, city WHERE city = 'London';",
    "compatibility": {
      "postgres": "unsupported (must start with SELECT ... FROM)",
      "mysql": "unsupported (must start with SELECT ... FROM)",
      "sqlite": "unsupported (must start with SELECT ... FROM)",
      "notes": "DuckDB's FROM-first syntax lets you write queries in the same order the engine evaluates them. You can even write bare FROM products; as shorthand for SELECT * FROM products."
    },
    "steps": [
      {
        "task": "Write a FROM-first query on products that selects name and price for Electronics items, ordered by price descending.",
        "solution": "FROM products SELECT name, price WHERE category = 'Electronics' ORDER BY price DESC",
        "hints": [
          "Start the statement with FROM products instead of SELECT.",
          "FROM products SELECT name, price WHERE category = 'Electronics' ORDER BY price DESC"
        ],
        "requires": [
          "FROM",
          "SELECT"
        ]
      }
    ],
    "isDuckDbFeature": true
  },
  {
    "id": "duckdb-summarize",
    "module": "duckdb",
    "db": "store",
    "title": "Instant data profiling with SUMMARIZE",
    "concept": "SUMMARIZE profiles every column of a table or subquery in one command, returning min, max, approx_unique, avg, std, quartiles, count, and null percentage without writing a single aggregate by hand.",
    "example": "SUMMARIZE customers;",
    "compatibility": {
      "postgres": "unsupported (must write manual MIN/MAX/AVG/COUNT queries per column)",
      "mysql": "unsupported (must write manual aggregate queries per column)",
      "sqlite": "unsupported (must write manual aggregate queries per column)",
      "notes": "SUMMARIZE works on any table, view, Parquet file, or parenthesized SELECT subquery, similar to pandas DataFrame.describe()."
    },
    "steps": [
      {
        "task": "Profile every column in the products table using SUMMARIZE.",
        "solution": "SUMMARIZE products",
        "hints": [
          "Write SUMMARIZE followed by the table name.",
          "SUMMARIZE products"
        ],
        "requires": [
          "SUMMARIZE"
        ]
      }
    ],
    "isDuckDbFeature": true
  },
  {
    "id": "duckdb-describe-show",
    "module": "duckdb",
    "db": "store",
    "title": "Schema inspection with SHOW TABLES and DESCRIBE",
    "concept": "Before writing analytical queries on an unfamiliar database, SHOW TABLES lists every table in the current schema and DESCRIBE table prints each column's name, data type, nullability, and key constraints.",
    "example": "DESCRIBE products;",
    "compatibility": {
      "postgres": "unsupported (use \\dt / \\d in psql or query information_schema)",
      "mysql": "native (supports SHOW TABLES and DESCRIBE table)",
      "sqlite": "unsupported (use PRAGMA table_info(...) and sqlite_master)",
      "notes": "DuckDB supports MySQL-style SHOW TABLES and DESCRIBE alongside SQLite-style PRAGMA table_info('table')."
    },
    "steps": [
      {
        "task": "List all tables in the current database using SHOW TABLES.",
        "solution": "SHOW TABLES",
        "hints": [
          "Run SHOW TABLES directly."
        ],
        "requires": [
          "SHOW TABLES"
        ]
      },
      {
        "task": "Now inspect the column names and data types of the orders table using DESCRIBE.",
        "solution": "DESCRIBE orders",
        "hints": [
          "Write DESCRIBE followed by the table name: DESCRIBE orders."
        ],
        "requires": [
          "DESCRIBE"
        ]
      }
    ]
  },
  {
    "id": "duckdb-pivot",
    "module": "duckdb",
    "db": "store",
    "title": "Reshaping rows into columns with PIVOT",
    "concept": "Turning distinct row values into columns usually means writing repetitive SUM(CASE WHEN ...) expressions. DuckDB's native PIVOT statement discovers distinct values in the ON column automatically and aggregates each cell with USING.",
    "example": "PIVOT products ON category USING AVG(price);",
    "compatibility": {
      "postgres": "unsupported (use SUM(CASE WHEN ...) or tablefunc crosstab)",
      "mysql": "unsupported (use SUM(CASE WHEN ...) conditional aggregation)",
      "sqlite": "unsupported (use SUM(CASE WHEN ...) conditional aggregation)",
      "notes": "DuckDB's native PIVOT infers output column headers dynamically from the data, without requiring you to hardcode every category value."
    },
    "steps": [
      {
        "task": "Pivot the orders table so each distinct status becomes a column counting matching orders per customer_id, ordered by customer_id.",
        "solution": "PIVOT orders ON status USING COUNT(*) GROUP BY customer_id ORDER BY customer_id",
        "hints": [
          "Use PIVOT orders ON status USING COUNT(*).",
          "Add GROUP BY customer_id ORDER BY customer_id to get one row per customer."
        ],
        "requires": [
          "PIVOT",
          "ON",
          "USING"
        ]
      }
    ],
    "isDuckDbFeature": true
  },
  {
    "id": "duckdb-unpivot",
    "module": "duckdb",
    "db": "store",
    "title": "Melting columns into rows with UNPIVOT",
    "concept": "UNPIVOT is the reverse of PIVOT: it rotates wide columns into tall key-value rows. You list the columns to melt after ON and name the output label and value columns after INTO NAME ... VALUE ...",
    "example": "UNPIVOT (SELECT name, price, stock FROM products WHERE id <= 2) ON price, stock INTO NAME field VALUE val;",
    "compatibility": {
      "postgres": "unsupported (use LATERAL VALUES or UNION ALL per column)",
      "mysql": "unsupported (use UNION ALL per column)",
      "sqlite": "unsupported (use UNION ALL per column)",
      "notes": "Native UNPIVOT avoids writing one UNION ALL branch per column when normalizing wide tables."
    },
    "steps": [
      {
        "task": "Unpivot price and stock for Stationery products (selecting name, price, stock in a subquery) into columns named metric and amount.",
        "solution": "UNPIVOT (SELECT name, price, stock FROM products WHERE category = 'Stationery') ON price, stock INTO NAME metric VALUE amount",
        "hints": [
          "Wrap the filtered input as UNPIVOT (SELECT name, price, stock FROM products WHERE category = 'Stationery').",
          "Follow with ON price, stock INTO NAME metric VALUE amount."
        ],
        "requires": [
          "UNPIVOT",
          "INTO"
        ]
      }
    ],
    "isDuckDbFeature": true
  },
  {
    "id": "duckdb-columns-regex",
    "module": "duckdb",
    "db": "store",
    "title": "Dynamic column selection with COLUMNS()",
    "concept": "COLUMNS('regex') selects every column whose name matches a regular expression—or expands a star expression across aggregates like MIN(COLUMNS(*)). It saves listing dozens of columns by hand on wide tables.",
    "example": "SELECT COLUMNS('^p') FROM products;",
    "compatibility": {
      "postgres": "unsupported (must list each column explicitly)",
      "mysql": "unsupported (must list each column explicitly)",
      "sqlite": "unsupported (must list each column explicitly)",
      "notes": "DuckDB evaluates the regex against table metadata at bind time and expands COLUMNS() into the matching columns."
    },
    "steps": [
      {
        "task": "Select only the name and price columns from products using COLUMNS('name|price'), ordered by id.",
        "solution": "SELECT COLUMNS('name|price') FROM products ORDER BY id",
        "hints": [
          "Pass the regex pattern 'name|price' to COLUMNS(...).",
          "SELECT COLUMNS('name|price') FROM products ORDER BY id"
        ],
        "requires": [
          "COLUMNS"
        ]
      }
    ],
    "isDuckDbFeature": true
  },
  {
    "id": "duckdb-select-rename",
    "module": "duckdb",
    "db": "store",
    "title": "Inline column renaming with SELECT * RENAME",
    "concept": "Alongside EXCLUDE and REPLACE, DuckDB offers SELECT * RENAME (old_col AS new_col). It returns every column in its original order while changing only the headers you specify.",
    "example": "SELECT * RENAME (signup_date AS joined_on) FROM customers;",
    "compatibility": {
      "postgres": "unsupported (must list every column explicitly with AS)",
      "mysql": "unsupported (must list every column explicitly with AS)",
      "sqlite": "unsupported (must list every column explicitly with AS)",
      "notes": "SELECT * RENAME pairs cleanly with EXCLUDE and REPLACE when shaping wide tables for exports or downstream views."
    },
    "steps": [
      {
        "task": "Select all columns from products while renaming price to unit_price using SELECT * RENAME.",
        "solution": "SELECT * RENAME (price AS unit_price) FROM products",
        "hints": [
          "Write SELECT * RENAME (price AS unit_price) FROM products."
        ],
        "requires": [
          "RENAME"
        ]
      }
    ],
    "isDuckDbFeature": true
  },
  {
    "id": "duckdb-using-sample",
    "module": "duckdb",
    "db": "store",
    "title": "Reproducible sampling with USING SAMPLE",
    "concept": "When inspecting large tables, ORDER BY RANDOM() LIMIT N sorts the entire dataset. DuckDB's USING SAMPLE draws an exact row count (reservoir) or percentage (bernoulli) directly, and accepts a numeric seed so the sample is reproducible.",
    "example": "SELECT id, name FROM customers USING SAMPLE 3 ROWS (reservoir, 10);",
    "compatibility": {
      "postgres": "TABLESAMPLE SYSTEM/BERNOULLI (percentage only, no row-count reservoir)",
      "mysql": "unsupported (use ORDER BY RAND() LIMIT N)",
      "sqlite": "unsupported (use ORDER BY RANDOM() LIMIT N)",
      "notes": "Passing a fixed seed like (reservoir, 42) guarantees identical sampled rows across repeated runs."
    },
    "steps": [
      {
        "task": "Draw a reproducible sample of 4 rows (id, name, category) from products using USING SAMPLE 4 ROWS (reservoir, 42).",
        "solution": "SELECT id, name, category FROM products USING SAMPLE 4 ROWS (reservoir, 42)",
        "hints": [
          "Select id, name, category from products.",
          "Append USING SAMPLE 4 ROWS (reservoir, 42) at the end."
        ],
        "requires": [
          "USING SAMPLE"
        ]
      }
    ],
    "isDuckDbFeature": true
  },
  {
    "id": "duckdb-asof-join",
    "module": "duckdb",
    "db": "store",
    "title": "Point-in-time matching with ASOF JOIN",
    "concept": "An ASOF JOIN matches each left row with the single closest right row that satisfies an inequality condition such as left.date >= right.date. It solves point-in-time lookups (latest price, latest signup, sensor reading) in one pass.",
    "example": "SELECT o.id, o.order_date, c.signup_date FROM orders o ASOF JOIN customers c ON o.order_date >= c.signup_date;",
    "compatibility": {
      "postgres": "unsupported (use LATERAL JOIN with ORDER BY ... DESC LIMIT 1)",
      "mysql": "unsupported (use correlated subquery or LATERAL JOIN)",
      "sqlite": "unsupported (use correlated subquery with MAX(date))",
      "notes": "ASOF JOIN is built into DuckDB for fast time-series alignment without slow non-equi joins or correlated subqueries."
    },
    "steps": [
      {
        "task": "For each order, find the most recent subscriber who signed up on or before the order_date using ASOF JOIN. Show order id (as order_id), order_date, subscriber email (as latest_subscriber), and subscribed_at, ordered by order id.",
        "solution": "SELECT o.id AS order_id, o.order_date, s.email AS latest_subscriber, s.subscribed_at FROM orders o ASOF JOIN subscribers s ON o.order_date >= s.subscribed_at ORDER BY o.id",
        "hints": [
          "Join orders o ASOF JOIN subscribers s ON o.order_date >= s.subscribed_at.",
          "Select o.id AS order_id, o.order_date, s.email AS latest_subscriber, s.subscribed_at and ORDER BY o.id."
        ],
        "requires": [
          "ASOF JOIN"
        ]
      }
    ],
    "isDuckDbFeature": true
  }
];
