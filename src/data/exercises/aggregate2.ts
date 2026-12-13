import { ExerciseDef } from "../../types/curriculum";

export const aggregate2_exercises: ExerciseDef[] = [
  {
    "id": "count-distinct",
    "module": "aggregate2",
    "db": "store",
    "title": "Counting distinct values: COUNT(DISTINCT)",
    "concept": "COUNT(DISTINCT column) counts how many different values there are. COUNT(customer_id) would count a customer once per order.",
    "example": "SELECT COUNT(DISTINCT city) FROM customers;",
    "steps": [
      {
        "task": "Count how many different customers have placed at least one order.",
        "solution": "SELECT COUNT(DISTINCT customer_id) FROM orders",
        "hints": [
          "COUNT(DISTINCT customer_id) on the orders table."
        ],
        "requires": [
          "COUNT(DISTINCT"
        ]
      }
    ]
  },
  {
    "id": "group-two",
    "module": "aggregate2",
    "db": "company",
    "title": "Grouping by two columns",
    "concept": "With GROUP BY a, b each group is a distinct combination of a and b. Use it to cross two categories, like department and job title.",
    "example": "SELECT role, strftime('%Y', hire_date) AS hire_year, COUNT(*) FROM employees GROUP BY role, hire_year;",
    "steps": [
      {
        "task": "Show how many employees hold each job title within each department (department_id, role and the count).",
        "solution": "SELECT department_id, role, COUNT(*) FROM employees GROUP BY department_id, role",
        "hints": [
          "GROUP BY department_id, role"
        ],
        "requires": [
          "GROUP BY"
        ]
      }
    ]
  },
  {
    "id": "conditional-sum",
    "module": "aggregate2",
    "db": "store",
    "title": "Counting with CASE inside SUM",
    "concept": "SUM(CASE WHEN condition THEN 1 ELSE 0 END) counts only the rows that meet the condition. Several of these columns make a pivot table: one column per value.",
    "example": "SELECT category, SUM(CASE WHEN stock = 0 THEN 1 ELSE 0 END) FROM products GROUP BY category;",
    "steps": [
      {
        "task": "For each customer_id, show in two columns how many orders were delivered (as delivered) and how many were cancelled (as cancelled).",
        "solution": "SELECT customer_id, SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) AS delivered, SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled FROM orders GROUP BY customer_id",
        "hints": [
          "SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) AS delivered",
          "Do the same for cancelled and group by customer_id."
        ],
        "requires": [
          "CASE",
          "GROUP BY"
        ]
      }
    ]
  },
  {
    "id": "integer-division",
    "module": "aggregate2",
    "db": "store",
    "title": "Percentages and division",
    "concept": "In standard SQL, dividing integers can truncate decimals depending on the database engine. In DuckDB, / produces floating-point decimals, while // performs integer division. Multiplying by 100.0 or using CAST(x AS DOUBLE) guarantees exact decimal division across all engines.",
    "example": "SELECT 8 / 14, 8 * 100.0 / 14;",
    "steps": [
      {
        "task": "Work out the percentage of delivered orders, rounded to 1 decimal.",
        "solution": "SELECT ROUND(SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) * 100.0 / COUNT(*), 1) FROM orders",
        "hints": [
          "Delivered / total * 100. Count the delivered ones with SUM(CASE …).",
          "Use 100.0, not 100, so the division keeps decimals."
        ],
        "requires": [
          "ROUND"
        ]
      }
    ]
  },
  {
    "id": "offset",
    "module": "aggregate2",
    "db": "store",
    "title": "Paging with OFFSET",
    "concept": "LIMIT n OFFSET m skips the first m rows and returns the next n. That is how result pages work: page 2 with 5 per page is LIMIT 5 OFFSET 5. Always with ORDER BY, or each page could change.",
    "example": "SELECT name FROM customers ORDER BY name LIMIT 3 OFFSET 3;",
    "steps": [
      {
        "task": "Sort the products by name (A-Z) and show the second page of 5 products: name and price.",
        "solution": "SELECT name, price FROM products ORDER BY name LIMIT 5 OFFSET 5",
        "hints": [
          "ORDER BY name LIMIT 5 OFFSET 5"
        ],
        "requires": [
          "OFFSET"
        ]
      }
    ]
  },
  {
    "id": "aggregate-filter-clause",
    "module": "aggregate2",
    "db": "store",
    "title": "Conditional aggregates with FILTER (WHERE ...)",
    "concept": "Instead of wrapping conditions in SUM(CASE WHEN ... THEN 1 ELSE 0 END), the SQL standard FILTER (WHERE ...) clause attaches a condition directly to any aggregate function like COUNT, SUM, or AVG.",
    "example": "SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE stock = 0) AS out_of_stock FROM products;",
    "compatibility": {
      "postgres": "native",
      "mysql": "unsupported (use SUM(CASE WHEN ... THEN 1 ELSE 0 END))",
      "sqlite": "native (SQLite 3.30+)",
      "notes": "FILTER (WHERE ...) is SQL:2003 standard syntax supported natively in DuckDB, PostgreSQL, and SQLite 3.30+. MySQL requires CASE WHEN inside SUM or COUNT."
    },
    "steps": [
      {
        "task": "From orders, count all orders (as total_orders), delivered orders (as delivered_orders), and cancelled orders (as cancelled_orders) in one query using FILTER (WHERE ...).",
        "solution": "SELECT COUNT(*) AS total_orders, COUNT(*) FILTER (WHERE status = 'delivered') AS delivered_orders, COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled_orders FROM orders",
        "hints": [
          "Attach FILTER (WHERE status = 'delivered') right after COUNT(*).",
          "Repeat with FILTER (WHERE status = 'cancelled') AS cancelled_orders."
        ],
        "requires": [
          "FILTER"
        ]
      }
    ]
  },
  {
    "id": "group-rollup",
    "module": "aggregate2",
    "db": "store",
    "title": "Subtotals and grand totals with ROLLUP",
    "concept": "GROUP BY ROLLUP (column) computes normal grouped rows plus a grand-total summary row whose grouping column is NULL. It replaces running a second query and stitching it on with UNION ALL.",
    "example": "SELECT status, COUNT(*) AS orders FROM orders GROUP BY ROLLUP (status);",
    "compatibility": {
      "postgres": "native",
      "mysql": "native (uses GROUP BY col WITH ROLLUP syntax)",
      "sqlite": "unsupported (simulate with UNION ALL of grouped and ungrouped queries)",
      "notes": "DuckDB and PostgreSQL use GROUP BY ROLLUP (...). MySQL uses GROUP BY ... WITH ROLLUP, and SQLite requires UNION ALL."
    },
    "steps": [
      {
        "task": "Show each product category, its product count (as product_count), and total stock (as total_stock), plus a grand-total row using GROUP BY ROLLUP (category).",
        "solution": "SELECT category, COUNT(*) AS product_count, SUM(stock) AS total_stock FROM products GROUP BY ROLLUP (category)",
        "hints": [
          "Select category, COUNT(*) AS product_count, SUM(stock) AS total_stock from products.",
          "End with GROUP BY ROLLUP (category)."
        ],
        "requires": [
          "ROLLUP"
        ]
      }
    ]
  }
];
