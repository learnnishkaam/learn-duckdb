import { describe, it, expect, beforeAll } from 'vitest';
import * as duckdb from '@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs';
import * as path from 'path';
import { traceQuery } from '../src/components/visualizer/tracer';
import { compileStepToScene } from '../src/components/visualizer/scene';

describe('Interactive Query Tracer & Scene Layout Engine', () => {
  let conn: any;

  beforeAll(async () => {
    const bundles = {
      mvp: {
        mainModule: path.resolve('node_modules/@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm'),
        mainWorker: path.resolve('node_modules/@duckdb/duckdb-wasm/dist/duckdb-node-mvp.worker.cjs'),
      },
      eh: {
        mainModule: path.resolve('node_modules/@duckdb/duckdb-wasm/dist/duckdb-eh.wasm'),
        mainWorker: path.resolve('node_modules/@duckdb/duckdb-wasm/dist/duckdb-node-eh.worker.cjs'),
      },
    };
    const db = await duckdb.createDuckDB(bundles, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
    await db.instantiate();
    conn = await db.connect();

    await conn.query(`
      CREATE TABLE customers (id INTEGER, name VARCHAR, city VARCHAR);
      INSERT INTO customers VALUES
        (1, 'Bilal', 'London'),
        (2, 'Emma', 'Birmingham'),
        (3, 'Tariq', 'London'),
        (4, 'Fatima', 'Leeds');

      CREATE TABLE orders (id INTEGER, customer_id INTEGER, total DOUBLE, status VARCHAR);
      INSERT INTO orders VALUES
        (10, 1, 120.0, 'delivered'),
        (11, 1, 45.0, 'shipped'),
        (12, 2, 80.0, 'delivered');

      CREATE TABLE products (id INTEGER, name VARCHAR, category VARCHAR, price DOUBLE);
      INSERT INTO products VALUES
        (1, 'Laptop Pro', 'Electronics', 1299.99),
        (2, 'Wireless Mouse', 'Electronics', 29.99),
        (3, 'Headphones', 'Electronics', 199.50),
        (4, 'Mechanical Keyboard', 'Electronics', 149.99),
        (5, 'Desk Lamp', 'Home', 45.00);
    `);
  });

  it('traces SELECT with WHERE, ORDER BY, and LIMIT stages and preserves lineage', async () => {
    const res = await traceQuery(
      conn,
      "SELECT name, city FROM customers WHERE city = 'London' ORDER BY name DESC LIMIT 1;"
    );

    expect(res.kind).toBe('select-staged');
    expect(res.executionOrder).toEqual(['FROM', 'WHERE', 'SELECT', 'ORDER BY', 'LIMIT']);

    const whereStep = res.steps.find(s => s.id === 'WHERE')!;
    expect(whereStep.sourceTables[0].rows.filter(r => r.status === 'pass').length).toBe(2);
    expect(whereStep.sourceTables[0].rows.filter(r => r.status === 'fail').length).toBe(2);

    const limitStep = res.steps.find(s => s.id === 'LIMIT')!;
    expect(limitStep.resultTable?.rows.length).toBe(1);
    expect(limitStep.resultTable?.rows[0].values.name).toBe('Tariq');
    expect(limitStep.resultTable?.rows[0].sourceRids.customers?.length).toBe(1);
  });

  it('traces INNER JOIN and LEFT JOIN with alias-accurate highlighting and non-crossing ambient cords', async () => {
    const inner = await traceQuery(
      conn,
      'SELECT c.name, o.id AS order_id, o.total FROM customers c INNER JOIN orders o ON c.id = o.customer_id;'
    );

    expect(inner.kind).toBe('select-staged');
    expect(inner.executionOrder).toEqual(['FROM', 'JOIN', 'SELECT']);

    const selectStep = inner.steps.find(s => s.id === 'SELECT')!;
    // c.name must highlight ONLY 'name' on customers (NOT 'id'!)
    expect(selectStep.sourceTables[0].highlightedColumns).toEqual(['name']);
    expect(selectStep.sourceTables[1].highlightedColumns).toEqual(['id', 'total']);
    expect(selectStep.resultColTones).toEqual(['a', 'b', 'b']);

    // Verify Table A -> result cords are hoverOnly so they never cross over Table B text,
    // while ALL Table B (rightmost) -> result cords are visible by default (no 8-row cutoff)
    const selectScene = compileStepToScene(selectStep);
    const tableATraceLinks = selectScene.links.filter(
      l => l.kind === 'trace' && l.fromKey.startsWith('row:c:')
    );
    const tableBTraceLinks = selectScene.links.filter(
      l => l.kind === 'trace' && l.fromKey.startsWith('row:o:')
    );
    expect(tableATraceLinks.length).toBeGreaterThan(0);
    expect(tableATraceLinks.every(l => l.hoverOnly)).toBe(true);
    expect(tableBTraceLinks.length).toBeGreaterThan(0);
    expect(tableBTraceLinks.every(l => !l.hoverOnly)).toBe(true);

    const left = await traceQuery(
      conn,
      'SELECT c.name, o.total FROM customers c LEFT JOIN orders o ON c.id = o.customer_id;'
    );
    const leftJoinStep = left.steps.find(s => s.id === 'JOIN')!;
    // Fatima + Tariq kept with NULL right halves
    expect(leftJoinStep.resultTable?.rows.length).toBe(5);
    const leftScene = compileStepToScene(leftJoinStep);
    expect(leftScene.nodes.some(n => n.kind === 'seg' && n.isNullSeg)).toBe(true);
  });

  it('traces SELECT DISTINCT into dedicated deduplication step', async () => {
    const res = await traceQuery(conn, 'SELECT DISTINCT city FROM customers;');
    expect(res.kind).toBe('select-staged');
    expect(res.executionOrder).toEqual(['FROM', 'SELECT', 'DISTINCT']);

    const selectStep = res.steps.find(s => s.id === 'SELECT')!;
    const distinctStep = res.steps.find(s => s.id === 'DISTINCT')!;
    expect(selectStep.resultTable?.rows.length).toBe(4);
    expect(distinctStep.resultTable?.rows.length).toBe(3);
  });

  it('traces DuckDB SELECT * EXCLUDE (...) and calculated expressions', async () => {
    const exc = await traceQuery(conn, 'SELECT * EXCLUDE (city) FROM customers;');
    expect(exc.kind).toBe('select-staged');
    const sel = exc.steps.find(s => s.id === 'SELECT')!;
    expect(sel.resultTable?.columns).toEqual(['id', 'name']);
    expect(sel.sourceTables[0].highlightedColumns).toEqual(['id', 'name']);

    const calc = await traceQuery(
      conn,
      'SELECT id, ROUND(total * 0.9, 2) AS discounted FROM orders;'
    );
    expect(calc.kind).toBe('select-staged');
    const calcSel = calc.steps.find(s => s.id === 'SELECT')!;
    expect(calcSel.resultColTones).toEqual(['a', 'c']);
  });

  it('traces GROUP BY + HAVING and global aggregates into bucket cards', async () => {
    const res = await traceQuery(
      conn,
      'SELECT city, COUNT(*) AS cnt FROM customers GROUP BY city HAVING COUNT(*) > 1;'
    );
    expect(res.executionOrder).toEqual(['FROM', 'GROUP BY', 'HAVING', 'SELECT']);
    const havingStep = res.steps.find(s => s.id === 'HAVING')!;
    expect(havingStep.buckets?.length).toBe(3);
    expect(havingStep.buckets?.find(b => b.groupValues.city === 'London')?.passedHaving).toBe(true);
    expect(havingStep.buckets?.find(b => b.groupValues.city === 'Leeds')?.passedHaving).toBe(false);

    // Global aggregate without GROUP BY -> single 'all rows' bucket
    const globalAgg = await traceQuery(
      conn,
      'SELECT COUNT(*) AS total_orders, SUM(total) AS revenue FROM orders;'
    );
    expect(globalAgg.kind).toBe('select-staged');
    expect(globalAgg.executionOrder).toEqual(['FROM', 'GROUP BY', 'SELECT']);
    const aggStep = globalAgg.steps.find(s => s.id === 'GROUP BY')!;
    expect(aggStep.buckets?.length).toBe(1);
    expect(aggStep.buckets?.[0].groupKey).toBe('all rows');
    expect(aggStep.buckets?.[0].memberRids.length).toBe(3);
  });

  it('runs UPDATE, INSERT, and DELETE as rolled-back dry-run diffs without mutating DB', async () => {
    const upd = await traceQuery(conn, "UPDATE customers SET city = 'Manchester' WHERE id = 2;");
    expect(upd.kind).toBe('dml-diff');
    const updatedRow = upd.steps[0].resultTable?.rows.find(r => r.values.id === 2);
    expect(updatedRow?.status).toBe('updated');
    expect(updatedRow?.updatedCols).toContain('city');
    expect(updatedRow?.oldValues?.city).toBe('Birmingham');

    // Confirm original DB row was NOT mutated
    const check = await conn.query('SELECT city FROM customers WHERE id = 2;');
    expect(check.getChildAt(0).get(0)).toBe('Birmingham');

    const del = await traceQuery(conn, 'DELETE FROM customers WHERE id = 4;');
    expect(del.steps[0].resultTable?.rows.find(r => r.values.id === 4)?.status).toBe('deleted');

    const ins = await traceQuery(conn, "INSERT INTO customers VALUES (5, 'Aman', 'Bristol');");
    expect(ins.steps[0].resultTable?.rows.find(r => r.values.id === 5)?.status).toBe('inserted');
  });

  it('traces single, chained, and recursive CTEs with full clause-by-clause steps inside each CTE and outer query', async () => {
    // 1. Single CTE: expands BOTH the CTE body (FROM -> WHERE -> SELECT) AND the outer query (FROM -> SELECT)!
    const cte = await traceQuery(
      conn,
      "WITH london AS (SELECT * FROM customers WHERE city = 'London') SELECT name FROM london;"
    );
    expect(cte.kind).toBe('select-staged');
    const cteStages = Array.from(new Set(cte.steps.map(s => s.stageLabel)));
    expect(cteStages).toEqual(['CTE: london', 'Final Query']);

    const londonSteps = cte.steps.filter(s => s.stageLabel === 'CTE: london');
    expect(londonSteps.map(s => s.id)).toEqual(['FROM', 'WHERE', 'SELECT']);
    expect(londonSteps[2].resultTable?.label).toBe('london (CTE)');
    expect(londonSteps[2].resultTable?.rows.length).toBe(2);

    const outerSteps = cte.steps.filter(s => s.stageLabel === 'Final Query');
    expect(outerSteps.map(s => s.id)).toEqual(['FROM', 'SELECT']);
    expect(outerSteps[1].resultTable?.rows.length).toBe(2);
    // Row-to-row trace links from london rows -> result rows!
    const outerScene = compileStepToScene(outerSteps[1]);
    expect(outerScene.links.some(l => l.kind === 'trace' && l.fromKey.startsWith('row:london:'))).toBe(true);

    // Verify temp CTE table was cleaned up cleanly
    await expect(async () => await conn.query('SELECT * FROM london;')).rejects.toThrow();

    // 2. Complex chained multi-CTE with aggregation, JOIN, Window function, and outer WHERE + ORDER BY
    const chained = await traceQuery(
      conn,
      `WITH
        customer_spend AS (
          SELECT customer_id, SUM(total) AS total_spent, COUNT(*) AS order_cnt
          FROM orders
          WHERE status = 'delivered'
          GROUP BY customer_id
        ),
        ranked_spend AS (
          SELECT c.name, c.city, s.total_spent, s.order_cnt,
                 RANK() OVER (PARTITION BY c.city ORDER BY s.total_spent DESC) AS rnk
          FROM customers c
          INNER JOIN customer_spend s ON c.id = s.customer_id
        )
      SELECT name, city, total_spent, rnk
      FROM ranked_spend
      WHERE rnk = 1
      ORDER BY total_spent DESC;`
    );
    expect(chained.kind).toBe('select-staged');
    expect(Array.from(new Set(chained.steps.map(s => s.stageLabel)))).toEqual([
      'CTE: customer_spend',
      'CTE: ranked_spend',
      'Final Query',
    ]);
    // Stage 1 (customer_spend) gets full FROM -> WHERE -> GROUP BY -> SELECT!
    const spendSteps = chained.steps.filter(s => s.stageLabel === 'CTE: customer_spend');
    expect(spendSteps.map(s => s.id)).toEqual(['FROM', 'WHERE', 'GROUP BY', 'SELECT']);
    expect(spendSteps[3].resultTable?.label).toBe('customer_spend (CTE)');

    // Stage 2 (ranked_spend uses Window OVER) now expands clause-by-clause with FROM -> JOIN -> WINDOW -> SELECT!
    const rankedSteps = chained.steps.filter(s => s.stageLabel === 'CTE: ranked_spend');
    expect(rankedSteps.map(s => s.id)).toEqual(['FROM', 'JOIN', 'WINDOW', 'SELECT']);
    expect(rankedSteps[0].sourceTables.map(t => t.label)).toEqual([
      'customers (c)',
      'customer_spend (s)',
    ]);

    // Stage 3 (Final Query) gets full FROM -> WHERE -> SELECT -> ORDER BY with row-to-row trace links!
    const finalSteps = chained.steps.filter(s => s.stageLabel === 'Final Query');
    expect(finalSteps.map(s => s.id)).toEqual(['FROM', 'WHERE', 'SELECT', 'ORDER BY']);
    const finalStep = finalSteps[finalSteps.length - 1];
    expect(finalStep.resultTable?.rows.length).toBe(2);
    expect(finalStep.resultTable?.rows[0].values.name).toBe('Bilal');

    // Verify no temp tables leaked
    await expect(async () => await conn.query('SELECT * FROM customer_spend;')).rejects.toThrow();
    await expect(async () => await conn.query('SELECT * FROM ranked_spend;')).rejects.toThrow();

    // 3. Recursive CTE (WITH RECURSIVE + column list) + clause-by-clause outer SELECT
    const rec = await traceQuery(
      conn,
      `WITH RECURSIVE seq(n) AS (
        SELECT 1 AS n
        UNION ALL
        SELECT n + 1 FROM seq WHERE n < 5
      )
      SELECT n, n * n AS sq FROM seq;`
    );
    expect(rec.kind).toBe('select-staged');
    expect(Array.from(new Set(rec.steps.map(s => s.stageLabel)))).toEqual(['CTE: seq', 'Final Query']);
    expect(rec.steps[0].badge).toBe('RECURSIVE');
    expect(rec.steps[0].resultTable?.rows.length).toBe(5);
    const recFinal = rec.steps[rec.steps.length - 1];
    expect(recFinal.id).toBe('SELECT');
    expect(recFinal.resultTable?.rows.map(r => r.values.sq)).toEqual([1, 4, 9, 16, 25]);
  });

  it('visualizes standalone CREATE VIEW, multi-statement VIEW + JOIN queries (no rowid), and complex DuckDB clauses without error', async () => {
    // 1. Standalone CREATE VIEW traces inner query without mutating DB
    const createView = await traceQuery(
      conn,
      'CREATE OR REPLACE VIEW pricey_products AS SELECT id, name, price FROM products WHERE price > 100;'
    );
    expect(createView.kind).toBe('select-staged');
    const lastViewStep = createView.steps[createView.steps.length - 1];
    expect(lastViewStep.badge).toBe('VIEW');
    expect(lastViewStep.resultTable?.label).toBe('VIEW: pricey_products');
    expect(lastViewStep.resultTable?.rows.length).toBe(3);

    // 2. Multi-statement CREATE VIEW + JOIN against the view (views have NO rowid in DuckDB!)
    const multiView = await traceQuery(
      conn,
      `CREATE OR REPLACE VIEW london_vip AS
       SELECT id, name, city FROM customers WHERE city = 'London';

       SELECT v.name, o.total, o.status
       FROM london_vip v
       INNER JOIN orders o ON v.id = o.customer_id
       WHERE o.total >= 50;`
    );
    expect(multiView.kind).toBe('select-staged');
    expect(multiView.executionOrder).toEqual(['FROM', 'JOIN', 'WHERE', 'SELECT']);
    const finalMultiStep = multiView.steps[multiView.steps.length - 1];
    expect(finalMultiStep.resultTable?.rows.length).toBe(1);
    expect(finalMultiStep.resultTable?.rows[0].values.name).toBe('Bilal');

    // Verify dry-run transaction rolled back cleanly (london_vip was NOT persisted!)
    await expect(async () => await conn.query('SELECT * FROM london_vip;')).rejects.toThrow();

    // 3. Complex DuckDB clauses: GROUP BY ALL, QUALIFY, UNION ALL, Window Functions
    const gba = await traceQuery(
      conn,
      'SELECT category, COUNT(*) AS cnt, ROUND(AVG(price), 2) AS avg_price FROM products GROUP BY ALL;'
    );
    expect(gba.kind).toBe('select-staged');
    expect(gba.executionOrder).toEqual(['FROM', 'GROUP BY', 'SELECT']);
    expect(gba.steps[gba.steps.length - 1].resultTable?.rows.length).toBe(2);

    const qual = await traceQuery(
      conn,
      'SELECT name, category, price FROM products QUALIFY ROW_NUMBER() OVER (PARTITION BY category ORDER BY price DESC) = 1;'
    );
    expect(qual.kind).toBe('select-staged');
    expect(qual.executionOrder).toEqual(['FROM', 'WINDOW', 'QUALIFY', 'SELECT']);
    expect(qual.steps[qual.steps.length - 1].resultTable?.rows.length).toBe(2);

    const unionQ = await traceQuery(
      conn,
      "SELECT name FROM customers WHERE city = 'London' UNION ALL SELECT name FROM products WHERE price > 500;"
    );
    expect(unionQ.kind).toBe('select-staged');
    expect(unionQ.steps[unionQ.steps.length - 1].resultTable?.rows.length).toBe(3);

    const win = await traceQuery(
      conn,
      'SELECT id, total, SUM(total) OVER (PARTITION BY customer_id ORDER BY id) AS running_total FROM orders;'
    );
    expect(win.kind).toBe('select-staged');
    expect(win.executionOrder).toEqual(['FROM', 'WINDOW', 'SELECT']);
    expect(win.steps[win.steps.length - 1].resultTable?.rows.length).toBe(3);

    // Last-resort EXPLAIN fallback remains available for statements that cannot be table-animated
    const explainOnly = await traceQuery(conn, 'EXPLAIN SELECT * FROM customers;');
    expect(explainOnly.kind).toBe('explain-fallback');
    expect(explainOnly.steps[0].resultTable?.rows.length).toBeGreaterThan(0);

    const bad = await traceQuery(conn, 'SELECT FROM WHERE;');
    expect(bad.kind).toBe('error');
    expect(bad.errorMessage).toBeTruthy();
  });

  it('preserves full formatted strings and column widths for printf and long product names without premature truncation', async () => {
    const res = await traceQuery(
      conn,
      "SELECT name, printf('SKU-%04d: %s ($%.2f)', id, name, price) AS label FROM products LIMIT 5;"
    );

    expect(res.kind).toBe('select-staged');
    const limitStep = res.steps.find(s => s.id === 'LIMIT')!;
    const scene = compileStepToScene(limitStep);

    const resRows = scene.nodes.filter(n => n.key.startsWith('res:'));
    expect(resRows.length).toBe(5);

    const mechRow = resRows.find(r => r.cells?.[0].text === 'Mechanical Keyboard');
    expect(mechRow).toBeDefined();
    expect(mechRow!.cells![0].text).toBe('Mechanical Keyboard');
    expect(mechRow!.cells![1].text).toBe('SKU-0004: Mechanical Keyboard ($149.99)');
    expect(mechRow!.cells![1].fullText).toBe('SKU-0004: Mechanical Keyboard ($149.99)');

    // Column widths must comfortably fit full monospace values without CSS ellipsis clipping
    expect(mechRow!.cells![0].width).toBeGreaterThanOrEqual('Mechanical Keyboard'.length * 8);
    expect(mechRow!.cells![1].width).toBeGreaterThanOrEqual(
      'SKU-0004: Mechanical Keyboard ($149.99)'.length * 8
    );

    // Source table product name should also not truncate "Mechanical Keyboard"
    const srcMechRow = scene.nodes.find(
      n => n.key.startsWith('row:products:') && n.cells?.some(c => c.text === 'Mechanical Keyboard')
    );
    expect(srcMechRow).toBeDefined();
  });

  it('handles edge cases: unaliased decimal expressions, empty results, BigInt/STRUCT/long blobs, and wide tables', async () => {
    // 1. Unaliased expression containing dots (%.2f, 1.2) must NOT corrupt column header via .split('.')
    const unaliased = await traceQuery(
      conn,
      "SELECT printf('SKU-%04d ($%.2f)', id, price), price * 1.2 FROM products LIMIT 2;"
    );
    const unaliasedScene = compileStepToScene(unaliased.steps[unaliased.steps.length - 1]);
    const unaliasedSlab = unaliasedScene.nodes.find(n => n.key === 'slab:result')!;
    expect(unaliasedSlab.columns![0].name).toContain('printf');
    expect(unaliasedSlab.columns![0].name).toContain('%.2f');
    expect(unaliasedSlab.columns![1].name).toContain('1.2');

    // 2. Empty result set shows explicit emptyMessage
    const empty = await traceQuery(conn, 'SELECT id, name FROM products WHERE price > 99999;');
    const emptyScene = compileStepToScene(empty.steps[empty.steps.length - 1]);
    const emptySlab = emptyScene.nodes.find(n => n.key === 'slab:result')!;
    expect(emptySlab.emptyMessage).toBe('No rows matched');
    expect(emptySlab.sublabel).toBe('0 rows');

    // 3. Long >64 char strings, BigInt, and nested STRUCT/LIST serialize safely and preserve fullText
    const complex = await traceQuery(
      conn,
      `SELECT
        CAST(9007199254740993 AS BIGINT) AS big_id,
        repeat('DuckDB-', 14) AS very_long_text,
        {'sku': id, 'tags': ['sql', 'olap']} AS meta
      FROM products LIMIT 1;`
    );
    const complexScene = compileStepToScene(complex.steps[complex.steps.length - 1]);
    const complexRow = complexScene.nodes.find(n => n.key.startsWith('res:'))!;
    expect(complexRow.cells![0].text).toBe('9007199254740993');
    expect(complexRow.cells![1].text.endsWith('…')).toBe(true);
    expect(complexRow.cells![1].text.length).toBe(64);
    expect(complexRow.cells![1].fullText).toBe('DuckDB-'.repeat(14));
    expect(complexRow.cells![2].text).toContain('sql');

    // 4. Wide table (>8 columns) displays 8 columns and reports remaining +N cols in sublabel
    const wide = await traceQuery(
      conn,
      'SELECT id AS c1, name AS c2, category AS c3, price AS c4, id+1 AS c5, id+2 AS c6, id+3 AS c7, id+4 AS c8, id+5 AS c9, id+6 AS c10 FROM products LIMIT 1;'
    );
    const wideScene = compileStepToScene(wide.steps[wide.steps.length - 1]);
    const wideSlab = wideScene.nodes.find(n => n.key === 'slab:result')!;
    expect(wideSlab.columns!.length).toBe(8);
    expect(wideSlab.sublabel).toContain('+2 cols');
  });

  it('serializes overlapping CTE traces on the same connection without falling back to EXPLAIN', async () => {
    const chainedCteSql = `
      WITH
        delivered_orders AS (
          SELECT customer_id, COUNT(*) AS order_cnt, SUM(total) AS total_spent
          FROM orders
          WHERE status = 'delivered'
          GROUP BY customer_id
        ),
        city_leaders AS (
          SELECT c.name, c.city, d.order_cnt, d.total_spent,
                 RANK() OVER (PARTITION BY c.city ORDER BY d.total_spent DESC) AS city_rank
          FROM customers c
          INNER JOIN delivered_orders d ON c.id = d.customer_id
        )
      SELECT city, printf('#%d %s ($%.2f)', city_rank, name, total_spent) AS top_buyer, order_cnt
      FROM city_leaders
      WHERE city_rank = 1
      ORDER BY total_spent DESC;
    `;

    // Fire two CTE traces concurrently on the exact same DuckDB connection
    // (regression test for tab-switch remount after Run Query causing nested BEGIN failure -> EXPLAIN fallback)
    const [first, second] = await Promise.all([
      traceQuery(conn, chainedCteSql),
      traceQuery(conn, chainedCteSql),
    ]);

    for (const res of [first, second]) {
      expect(res.kind).toBe('select-staged');
      expect(res.executionOrder).not.toEqual(['EXPLAIN']);
      expect(Array.from(new Set(res.steps.map(s => s.stageLabel)))).toEqual([
        'CTE: delivered_orders',
        'CTE: city_leaders',
        'Final Query',
      ]);
      const finalSteps = res.steps.filter(s => s.stageLabel === 'Final Query');
      expect(finalSteps.map(s => s.id)).toEqual(['FROM', 'WHERE', 'SELECT', 'ORDER BY']);
    }
  });

  it('animates scalar SELECT queries without FROM by linking expression inputs to result rows', async () => {
    const scalar = await traceQuery(
      conn,
      "SELECT 1 + 1 AS sum_val, UPPER('duckdb') AS engine;"
    );

    expect(scalar.kind).toBe('select-staged');
    expect(scalar.executionOrder).toEqual(['SELECT']);
    expect(scalar.steps[0].sourceTables.length).toBe(1);
    expect(scalar.steps[0].sourceTables[0].sourceKind).toBe('expression');
    expect(scalar.steps[0].sourceTables[0].rows.length).toBe(2);
    expect(scalar.steps[0].resultTable?.rows.length).toBe(1);
    expect(scalar.steps[0].resultTable?.rows[0].values.sum_val).toBe(2);
    expect(scalar.steps[0].resultTable?.rows[0].values.engine).toBe('DUCKDB');

    const scene = compileStepToScene(scalar.steps[0]);
    expect(scene.nodes.some(n => n.kind === 'zone' && n.label === 'EXPRESSIONS')).toBe(true);
    expect(scene.links.filter(l => l.kind === 'trace').length).toBeGreaterThanOrEqual(2);
  });

  it('animates SUMMARIZE, DESCRIBE, PRAGMA, and SHOW TABLES instead of falling back to EXPLAIN', async () => {
    // 1. SUMMARIZE table
    const sumTbl = await traceQuery(conn, 'SUMMARIZE products;');
    expect(sumTbl.kind).toBe('select-staged');
    expect(sumTbl.executionOrder).toEqual(['FROM', 'SUMMARIZE']);
    const sumStep = sumTbl.steps[1];
    expect(sumStep.sourceTables[0].label).toBe('products');
    expect(sumStep.resultTable?.rows.length).toBe(4);
    const sumScene = compileStepToScene(sumStep);
    expect(sumScene.links.some(l => l.kind === 'trace')).toBe(true);

    // 2. SUMMARIZE (SELECT ...)
    const sumSub = await traceQuery(
      conn,
      "SUMMARIZE (SELECT name, price FROM products WHERE category = 'Electronics');"
    );
    expect(sumSub.kind).toBe('select-staged');
    expect(sumSub.executionOrder).toEqual(['FROM', 'SUMMARIZE']);
    expect(sumSub.steps[1].sourceTables[0].rows.length).toBe(4);
    expect(sumSub.steps[1].resultTable?.rows.length).toBe(2);

    // 3. DESCRIBE table
    const desc = await traceQuery(conn, 'DESCRIBE customers;');
    expect(desc.kind).toBe('select-staged');
    expect(desc.executionOrder).toEqual(['FROM', 'DESCRIBE']);
    expect(desc.steps[1].sourceTables[0].label).toBe('customers');
    expect(desc.steps[1].resultTable?.rows.length).toBe(3);

    // 4. PRAGMA table_info('orders')
    const pragmaTbl = await traceQuery(conn, "PRAGMA table_info('orders');");
    expect(pragmaTbl.kind).toBe('select-staged');
    expect(pragmaTbl.executionOrder).toEqual(['FROM', 'PRAGMA']);
    expect(pragmaTbl.steps[1].sourceTables[0].label).toBe('orders');
    expect(pragmaTbl.steps[1].resultTable?.rows.length).toBe(4);

    // 5. Catalog-wide SHOW TABLES and PRAGMA version
    const showTables = await traceQuery(conn, 'SHOW TABLES;');
    expect(showTables.kind).toBe('select-staged');
    expect(showTables.executionOrder).toEqual(['SHOW']);
    expect(showTables.steps[0].sourceTables[0].sourceKind).toBe('catalog');
    expect(showTables.steps[0].resultTable?.rows.length).toBeGreaterThanOrEqual(3);
    const showScene = compileStepToScene(showTables.steps[0]);
    expect(showScene.nodes.some(n => n.kind === 'zone' && n.label === 'DUCKDB CATALOG')).toBe(true);
    expect(showScene.links.some(l => l.kind === 'trace')).toBe(true);

    const pragmaVer = await traceQuery(conn, 'PRAGMA version;');
    expect(pragmaVer.kind).toBe('select-staged');
    expect(pragmaVer.executionOrder).toEqual(['PRAGMA']);
    expect(pragmaVer.steps[0].sourceTables[0].sourceKind).toBe('catalog');
    expect(pragmaVer.steps[0].resultTable?.rows.length).toBe(1);
  });

  it('animates UNION, UNION ALL, INTERSECT, EXCEPT, trailing ORDER BY/LIMIT, and 3-way unions', async () => {
    // 1. UNION deduplicates overlapping rows ('London' appears in both branches)
    const unionDedup = await traceQuery(
      conn,
      "SELECT city FROM customers WHERE id <= 2 UNION SELECT city FROM customers WHERE id >= 3;"
    );
    expect(unionDedup.kind).toBe('select-staged');
    expect(unionDedup.executionOrder).toEqual(['FROM', 'UNION']);
    const unionStep = unionDedup.steps[1];
    expect(unionStep.sourceTables.length).toBe(2);
    expect(unionStep.sourceTables[0].sourceKind).toBe('branch');
    expect(unionStep.sourceTables[1].sourceKind).toBe('branch');
    // Branch 2's duplicate 'London' row must be marked fail, 'Leeds' marked pass
    expect(unionStep.sourceTables[1].rows.some(r => r.values.city === 'London' && r.status === 'fail')).toBe(true);
    expect(unionStep.sourceTables[1].rows.some(r => r.values.city === 'Leeds' && r.status === 'pass')).toBe(true);
    expect(unionStep.resultTable?.rows.length).toBe(3);

    const unionScene = compileStepToScene(unionStep);
    expect(unionScene.nodes.some(n => n.kind === 'zone' && n.label === 'SET BRANCHES')).toBe(true);
    // Stacked branches produce visible non-hoverOnly trace links from BOTH branches
    const visibleTraceLinks = unionScene.links.filter(l => l.kind === 'trace' && !l.hoverOnly);
    expect(visibleTraceLinks.some(l => l.fromKey.startsWith('row:branch_1:'))).toBe(true);
    expect(visibleTraceLinks.some(l => l.fromKey.startsWith('row:branch_2:'))).toBe(true);

    // 2. UNION ALL keeps duplicates and supports trailing ORDER BY + LIMIT
    const unionAll = await traceQuery(
      conn,
      "SELECT city FROM customers WHERE id <= 2 UNION ALL SELECT city FROM customers WHERE id >= 3 ORDER BY city DESC LIMIT 3;"
    );
    expect(unionAll.kind).toBe('select-staged');
    expect(unionAll.executionOrder).toEqual(['FROM', 'UNION ALL', 'ORDER BY', 'LIMIT']);
    const unionAllStep = unionAll.steps[1];
    expect(unionAllStep.resultTable?.rows.length).toBe(4);
    expect(unionAllStep.sourceTables[1].rows.every(r => r.status === 'pass')).toBe(true);
    const unionAllLimit = unionAll.steps[unionAll.steps.length - 1];
    expect(unionAllLimit.resultTable?.rows.length).toBe(3);
    expect(unionAllLimit.resultTable?.rows[0].values.city).toBe('London');

    // 3. INTERSECT keeps only rows present in both branches
    const inter = await traceQuery(
      conn,
      'SELECT city FROM customers WHERE id <= 2 INTERSECT SELECT city FROM customers WHERE id >= 3;'
    );
    expect(inter.kind).toBe('select-staged');
    expect(inter.executionOrder).toEqual(['FROM', 'INTERSECT']);
    const interStep = inter.steps[1];
    expect(interStep.resultTable?.rows.length).toBe(1);
    expect(interStep.resultTable?.rows[0].values.city).toBe('London');
    expect(interStep.sourceTables[0].rows.some(r => r.values.city === 'Birmingham' && r.status === 'fail')).toBe(true);

    // 4. EXCEPT subtracts right branch matches from left branch
    const exc = await traceQuery(
      conn,
      'SELECT city FROM customers WHERE id <= 2 EXCEPT SELECT city FROM customers WHERE id >= 3;'
    );
    expect(exc.kind).toBe('select-staged');
    expect(exc.executionOrder).toEqual(['FROM', 'EXCEPT']);
    const excStep = exc.steps[1];
    expect(excStep.resultTable?.rows.length).toBe(1);
    expect(excStep.resultTable?.rows[0].values.city).toBe('Birmingham');
    expect(excStep.sourceTables[0].rows.some(r => r.values.city === 'London' && r.status === 'fail')).toBe(true);

    // 5. 3-way UNION ALL stacks 3 branch slabs with distinct tones a, b, c
    const threeWay = await traceQuery(
      conn,
      "SELECT name FROM customers WHERE id = 1 UNION ALL SELECT name FROM customers WHERE id = 2 UNION ALL SELECT name FROM customers WHERE id = 3;"
    );
    expect(threeWay.kind).toBe('select-staged');
    expect(threeWay.steps[1].sourceTables.length).toBe(3);
    expect(threeWay.steps[1].resultTable?.rows.length).toBe(3);
    const threeScene = compileStepToScene(threeWay.steps[1]);
    expect(threeScene.nodes.some(n => n.key === 'slab:branch_3' && n.tone === 'c')).toBe(true);
  });

  it('animates PIVOT, UNPIVOT, subquery PIVOT, and CTE-wrapped UNPIVOT/UNION queries', async () => {
    // 1. Table PIVOT with GROUP BY -> many-to-one row lineage
    const piv = await traceQuery(
      conn,
      'PIVOT orders ON status USING SUM(total) GROUP BY customer_id;'
    );
    expect(piv.kind).toBe('select-staged');
    expect(piv.executionOrder).toEqual(['FROM', 'PIVOT']);
    const pivStep = piv.steps[1];
    expect(pivStep.sourceTables[0].label).toBe('orders');
    expect(pivStep.sourceTables[0].highlightedColumns).toContain('status');
    expect(pivStep.resultTable?.rows.length).toBe(2);
    // Customer 1 has 2 orders (id 10 & 11) -> both source rids should link to customer 1's pivoted row
    const cust1Row = pivStep.resultTable?.rows.find(r => r.values.customer_id === 1);
    expect(cust1Row?.sourceRids.orders?.length).toBe(2);
    const pivScene = compileStepToScene(pivStep);
    expect(pivScene.links.filter(l => l.kind === 'trace').length).toBeGreaterThanOrEqual(3);

    // 2. Subquery PIVOT (exact cheatsheet pattern)
    const pivSub = await traceQuery(
      conn,
      `PIVOT (
        SELECT category, city, price
        FROM products p
        JOIN customers c ON p.id = c.id
      )
      ON category
      USING SUM(price);`
    );
    expect(pivSub.kind).toBe('select-staged');
    expect(pivSub.executionOrder).toEqual(['FROM', 'PIVOT']);
    expect(pivSub.steps[1].resultTable?.rows.length).toBe(3);

    // 3. Subquery UNPIVOT -> 1-to-many fan-out arrows
    const unpiv = await traceQuery(
      conn,
      "UNPIVOT (SELECT '2026' AS year, 12000 AS jan, 14500 AS feb, 16000 AS mar) ON jan, feb, mar INTO NAME month VALUE revenue;"
    );
    expect(unpiv.kind).toBe('select-staged');
    expect(unpiv.executionOrder).toEqual(['FROM', 'UNPIVOT']);
    const unpivStep = unpiv.steps[1];
    expect(unpivStep.sourceTables[0].highlightedColumns).toEqual(
      expect.arrayContaining(['jan', 'feb', 'mar'])
    );
    expect(unpivStep.resultTable?.rows.length).toBe(3);
    expect(unpivStep.resultTable?.rows.every(r => Object.keys(r.sourceRids).length > 0)).toBe(true);
    const unpivScene = compileStepToScene(unpivStep);
    expect(unpivScene.links.filter(l => l.kind === 'trace').length).toBe(3);

    // 4. CTE + UNPIVOT (exact cheatsheet example)
    const cteUnpiv = await traceQuery(
      conn,
      `WITH monthly_revenue AS (
        SELECT '2026' AS year, 12000 AS jan, 14500 AS feb, 16000 AS mar, 15200 AS apr
      )
      UNPIVOT monthly_revenue
      ON jan, feb, mar, apr
      INTO
        NAME month
        VALUE revenue;`
    );
    expect(cteUnpiv.kind).toBe('select-staged');
    expect(Array.from(new Set(cteUnpiv.steps.map(s => s.stageLabel)))).toEqual([
      'CTE: monthly_revenue',
      'Final Query',
    ]);
    const finalUnpivSteps = cteUnpiv.steps.filter(s => s.stageLabel === 'Final Query');
    expect(finalUnpivSteps.map(s => s.id)).toEqual(['FROM', 'UNPIVOT']);
    expect(finalUnpivSteps[1].resultTable?.rows.length).toBe(4);

    // 5. CTE + UNION in main query
    const cteUnion = await traceQuery(
      conn,
      `WITH london AS (SELECT name FROM customers WHERE city = 'London')
      SELECT name FROM london
      UNION ALL
      SELECT name FROM products WHERE price > 500;`
    );
    expect(cteUnion.kind).toBe('select-staged');
    const cteUnionFinal = cteUnion.steps.filter(s => s.stageLabel === 'Final Query');
    expect(cteUnionFinal.map(s => s.id)).toEqual(['FROM', 'UNION ALL']);
    expect(cteUnionFinal[1].resultTable?.rows.length).toBe(3);
  });

  it('animates GROUP BY ALL, positional GROUP BY, WINDOW, QUALIFY, FROM-first syntax, and extended JOINs', async () => {
    // 1. Positional GROUP BY 1 + HAVING
    const posGb = await traceQuery(
      conn,
      'SELECT city, COUNT(*) AS cnt FROM customers GROUP BY 1 HAVING COUNT(*) > 1;'
    );
    expect(posGb.kind).toBe('select-staged');
    expect(posGb.executionOrder).toEqual(['FROM', 'GROUP BY', 'HAVING', 'SELECT']);
    const posHaving = posGb.steps.find(s => s.id === 'HAVING')!;
    expect(posHaving.buckets?.length).toBe(3);
    expect(posHaving.buckets?.find(b => b.groupValues.city === 'London')?.passedHaving).toBe(true);

    // 2. QUALIFY step marks passing vs dropped rows and renders callouts
    const qual = await traceQuery(
      conn,
      'SELECT name, category, price FROM products QUALIFY ROW_NUMBER() OVER (PARTITION BY category ORDER BY price DESC) = 1;'
    );
    expect(qual.kind).toBe('select-staged');
    const qualStep = qual.steps.find(s => s.id === 'QUALIFY')!;
    expect(qualStep.sourceTables[0].rows.filter(r => r.status === 'pass').length).toBe(2);
    expect(qualStep.sourceTables[0].rows.filter(r => r.status === 'fail').length).toBe(3);
    const qualScene = compileStepToScene(qualStep);
    expect(qualScene.callouts.some(c => c.text.includes('kept'))).toBe(true);
    expect(qualScene.callouts.some(c => c.text.includes('dropped'))).toBe(true);

    // 3. DuckDB FROM-first syntax (both bare FROM and FROM ... SELECT ...)
    const fromBare = await traceQuery(conn, 'FROM products WHERE price > 100;');
    expect(fromBare.kind).toBe('select-staged');
    expect(fromBare.executionOrder).toEqual(['FROM', 'WHERE', 'SELECT']);
    expect(fromBare.steps[2].resultTable?.rows.length).toBe(3);

    const fromSelect = await traceQuery(
      conn,
      'FROM products SELECT name, price ORDER BY price DESC LIMIT 2;'
    );
    expect(fromSelect.kind).toBe('select-staged');
    expect(fromSelect.executionOrder).toEqual(['FROM', 'SELECT', 'ORDER BY', 'LIMIT']);
    expect(fromSelect.steps[3].resultTable?.rows.length).toBe(2);

    // 4. JOIN ... USING (id)
    const usingJoin = await traceQuery(
      conn,
      'SELECT c.name, p.category FROM customers c INNER JOIN products p USING (id);'
    );
    expect(usingJoin.kind).toBe('select-staged');
    expect(usingJoin.executionOrder).toEqual(['FROM', 'JOIN', 'SELECT']);
    expect(usingJoin.steps[2].resultTable?.rows.length).toBe(4);

    // 5. SEMI JOIN and ANTI JOIN
    const semi = await traceQuery(
      conn,
      'SELECT c.name FROM customers c SEMI JOIN orders o ON c.id = o.customer_id;'
    );
    expect(semi.kind).toBe('select-staged');
    expect(semi.executionOrder).toEqual(['FROM', 'JOIN', 'SELECT']);
    expect(semi.steps[2].resultTable?.rows.length).toBe(2);

    const anti = await traceQuery(
      conn,
      'SELECT c.name FROM customers c ANTI JOIN orders o ON c.id = o.customer_id;'
    );
    expect(anti.kind).toBe('select-staged');
    expect(anti.executionOrder).toEqual(['FROM', 'JOIN', 'SELECT']);
    expect(anti.steps[2].resultTable?.rows.length).toBe(2);

    // 6. NATURAL JOIN
    const nat = await traceQuery(
      conn,
      'SELECT customers.name, products.category FROM customers NATURAL JOIN products;'
    );
    expect(nat.kind).toBe('select-staged');
    expect(nat.executionOrder).toEqual(['FROM', 'JOIN', 'SELECT']);
    expect(nat.steps[2].resultTable?.rows.length).toBe(0);

    // 7. ASOF JOIN
    const asof = await traceQuery(
      conn,
      'SELECT c.name, o.total FROM customers c ASOF JOIN orders o ON c.id >= o.customer_id;'
    );
    expect(asof.kind).toBe('select-staged');
    expect(asof.executionOrder).toEqual(['FROM', 'JOIN', 'SELECT']);
    expect(asof.steps[2].resultTable?.rows.length).toBeGreaterThan(0);

    // 8. 3-table JOIN chain
    const threeJoin = await traceQuery(
      conn,
      'SELECT c.name, o.total, p.category FROM customers c INNER JOIN orders o ON c.id = o.customer_id INNER JOIN products p ON p.id = c.id;'
    );
    expect(threeJoin.kind).toBe('select-staged');
    expect(threeJoin.executionOrder).toEqual(['FROM', 'JOIN', 'SELECT']);
    expect(threeJoin.steps[0].sourceTables.length).toBe(3);
    expect(threeJoin.steps[2].resultTable?.rows.length).toBe(3);
  });

  it('animates derived subqueries in FROM, table-valued functions, comma joins, and GROUP BY + WINDOW', async () => {
    // 1. Subquery in FROM (curriculum subqueries.ts pattern)
    const derived = await traceQuery(
      conn,
      'SELECT ROUND(AVG(total), 2) AS avg_orders FROM (SELECT customer_id, COUNT(*) AS total FROM orders GROUP BY customer_id);'
    );
    expect(derived.kind).toBe('select-staged');
    expect(derived.executionOrder).toEqual(['FROM', 'GROUP BY', 'SELECT']);
    expect(derived.steps[2].resultTable?.rows[0].values.avg_orders).toBe(1.5);

    // 2. Table-valued function in FROM (range / generate_series)
    const tvf = await traceQuery(
      conn,
      'SELECT n, n * 10 AS scaled FROM range(1, 5) t(n) WHERE n >= 2;'
    );
    expect(tvf.kind).toBe('select-staged');
    expect(tvf.executionOrder).toEqual(['FROM', 'WHERE', 'SELECT']);
    expect(tvf.steps[2].resultTable?.rows.length).toBe(3);

    // 3. Comma join (implicit CROSS JOIN + WHERE filter)
    const comma = await traceQuery(
      conn,
      'SELECT c.name, o.total FROM customers c, orders o WHERE c.id = o.customer_id;'
    );
    expect(comma.kind).toBe('select-staged');
    expect(comma.executionOrder).toEqual(['FROM', 'JOIN', 'WHERE', 'SELECT']);
    expect(comma.steps[3].resultTable?.rows.length).toBe(3);

    // 4. GROUP BY + WINDOW together
    const gbWin = await traceQuery(
      conn,
      'SELECT category, SUM(price) AS cat_total, RANK() OVER (ORDER BY SUM(price) DESC) AS rnk FROM products GROUP BY category;'
    );
    expect(gbWin.kind).toBe('select-staged');
    expect(gbWin.executionOrder).toEqual(['FROM', 'GROUP BY', 'WINDOW', 'SELECT']);
    expect(gbWin.steps[3].resultTable?.rows.length).toBe(2);
  });

  it('animates GROUP BY aliases, QUALIFY aliases, APPROX_COUNT_DISTINCT, derived JOINs, CTAS, DISTINCT ON, ROLLUP/CUBE/GROUPING SETS, named WINDOW, VALUES, and SELECT FILTER', async () => {
    // 1. GROUP BY referencing a SELECT alias
    const gbAlias = await traceQuery(
      conn,
      'SELECT UPPER(city) AS city_upper, COUNT(*) AS cnt FROM customers GROUP BY city_upper ORDER BY city_upper;'
    );
    expect(gbAlias.kind).toBe('select-staged');
    expect(gbAlias.executionOrder).toEqual(['FROM', 'GROUP BY', 'SELECT', 'ORDER BY']);
    expect(gbAlias.steps[gbAlias.steps.length - 1].resultTable?.rows.length).toBe(3);

    // 2. QUALIFY referencing a SELECT alias (exact cheatsheet clause-qualify pattern)
    const qualAlias = await traceQuery(
      conn,
      'SELECT category, name, price, DENSE_RANK() OVER (PARTITION BY category ORDER BY price DESC) AS rank FROM products QUALIFY rank <= 2;'
    );
    expect(qualAlias.kind).toBe('select-staged');
    expect(qualAlias.executionOrder).toEqual(['FROM', 'WINDOW', 'QUALIFY', 'SELECT']);
    const qualAliasStep = qualAlias.steps.find(s => s.id === 'QUALIFY')!;
    expect(qualAliasStep.sourceTables[0].rows.filter(r => r.status === 'pass').length).toBe(3);
    expect(qualAlias.steps[qualAlias.steps.length - 1].resultTable?.rows.length).toBe(3);

    // 3. APPROX_COUNT_DISTINCT with GROUP BY ALL (exact cheatsheet pattern)
    const approxGb = await traceQuery(
      conn,
      'SELECT category, APPROX_COUNT_DISTINCT(id) AS approx_unique, COUNT(DISTINCT id) AS exact_unique FROM products GROUP BY ALL;'
    );
    expect(approxGb.kind).toBe('select-staged');
    expect(approxGb.executionOrder).toEqual(['FROM', 'GROUP BY', 'SELECT']);
    expect(approxGb.steps[2].resultTable?.rows.length).toBe(2);

    // 4. Derived subquery on right side of a JOIN (exact curriculum cross-join pattern)
    const derivedJoin = await traceQuery(
      conn,
      'SELECT c.name, s.status FROM customers c CROSS JOIN (SELECT DISTINCT status FROM orders) s;'
    );
    expect(derivedJoin.kind).toBe('select-staged');
    expect(derivedJoin.executionOrder).toEqual(['FROM', 'JOIN', 'SELECT']);
    expect(derivedJoin.steps[2].resultTable?.rows.length).toBe(8);

    // 5. CREATE TABLE ... AS SELECT ... (dry-run, does not mutate DB)
    const ctas = await traceQuery(
      conn,
      'CREATE TABLE category_totals AS SELECT category, COUNT(*) AS cnt FROM products GROUP BY category;'
    );
    expect(ctas.kind).toBe('select-staged');
    const ctasLast = ctas.steps[ctas.steps.length - 1];
    expect(ctasLast.badge).toBe('TABLE');
    expect(ctasLast.resultTable?.label).toBe('TABLE: category_totals');
    expect(ctasLast.resultTable?.rows.length).toBe(2);
    await expect(async () => await conn.query('SELECT * FROM category_totals;')).rejects.toThrow();

    // 6. SELECT DISTINCT ON (col)
    const distinctOn = await traceQuery(
      conn,
      'SELECT DISTINCT ON (category) category, name, price FROM products ORDER BY category, price DESC;'
    );
    expect(distinctOn.kind).toBe('select-staged');
    expect(distinctOn.executionOrder).toEqual(['FROM', 'SELECT', 'DISTINCT', 'ORDER BY']);
    expect(distinctOn.steps[distinctOn.steps.length - 1].resultTable?.rows.length).toBe(2);

    // 7. GROUP BY ROLLUP / CUBE / GROUPING SETS
    const rollup = await traceQuery(
      conn,
      'SELECT category, SUM(price) AS total FROM products GROUP BY ROLLUP (category);'
    );
    expect(rollup.kind).toBe('select-staged');
    expect(rollup.executionOrder).toEqual(['FROM', 'GROUP BY', 'SELECT']);
    expect(rollup.steps[2].resultTable?.rows.length).toBe(3);

    const cube = await traceQuery(
      conn,
      'SELECT category, SUM(price) AS total FROM products GROUP BY CUBE (category);'
    );
    expect(cube.kind).toBe('select-staged');
    expect(cube.steps[2].resultTable?.rows.length).toBe(3);

    const gsets = await traceQuery(
      conn,
      'SELECT category, SUM(price) AS total FROM products GROUP BY GROUPING SETS ((category), ());'
    );
    expect(gsets.kind).toBe('select-staged');
    expect(gsets.steps[2].resultTable?.rows.length).toBe(3);

    // 8. Named WINDOW clause (OVER w ... WINDOW w AS (...))
    const namedWin = await traceQuery(
      conn,
      'SELECT id, name, SUM(price) OVER w AS cat_sum FROM products WINDOW w AS (PARTITION BY category);'
    );
    expect(namedWin.kind).toBe('select-staged');
    expect(namedWin.executionOrder).toEqual(['FROM', 'WINDOW', 'SELECT']);
    expect(namedWin.steps[2].resultTable?.rows.length).toBe(5);

    // 9. Standalone VALUES
    const vals = await traceQuery(conn, "VALUES (1, 'Alice'), (2, 'Bob');");
    expect(vals.kind).toBe('select-staged');
    expect(vals.executionOrder).toEqual(['SELECT']);
    expect(vals.steps[0].resultTable?.rows.length).toBe(2);

    // 10. SELECT aggregate FILTER (WHERE ...) (both global and grouped)
    const aggFilter = await traceQuery(
      conn,
      "SELECT COUNT(*) FILTER (WHERE status = 'delivered') AS del_cnt, SUM(total) FILTER (WHERE total > 50) AS big_sum FROM orders;"
    );
    expect(aggFilter.kind).toBe('select-staged');
    expect(aggFilter.executionOrder).toEqual(['FROM', 'GROUP BY', 'SELECT']);
    expect(aggFilter.steps[2].resultTable?.rows[0].values.del_cnt).toBe(2);
    expect(aggFilter.steps[2].explanation).toContain('FILTER');
  });

  it('animates runtime edge cases: LATERAL joins, SELECT aliases in WHERE/HAVING, aggregate-only GROUP BY ALL, 3-way comma/derived JOINs, parenthesized FROM, TABLE shorthand, CTE+DML, and clean DDL fallback', async () => {
    // 1. LATERAL join (exact cheatsheet superpower-lateral-join pattern) -> 1-to-many fan-out arrows
    const lateral = await traceQuery(
      conn,
      "SELECT u.name, item.tag FROM (VALUES (1, 'Alice'), (2, 'Bob')) u(id, name), LATERAL (SELECT u.name || ' # ' || n AS tag FROM range(1, 3) r(n)) item;"
    );
    expect(lateral.kind).toBe('select-staged');
    expect(lateral.executionOrder).toEqual(['FROM', 'JOIN', 'SELECT']);
    const latFinal = lateral.steps[lateral.steps.length - 1];
    expect(latFinal.resultTable?.rows.length).toBe(4);
    expect(latFinal.resultTable?.rows.every(r => Object.keys(r.sourceRids).length > 0)).toBe(true);
    const latScene = compileStepToScene(latFinal);
    expect(latScene.links.filter(l => l.kind === 'trace').length).toBe(4);

    // 2. DuckDB SELECT alias referenced in WHERE and HAVING
    const aliasWhere = await traceQuery(
      conn,
      'SELECT name, price * 1.2 AS taxed FROM products WHERE taxed > 200;'
    );
    expect(aliasWhere.kind).toBe('select-staged');
    expect(aliasWhere.executionOrder).toEqual(['FROM', 'WHERE', 'SELECT']);
    expect(aliasWhere.steps[2].resultTable?.rows.length).toBe(2);

    const aliasHaving = await traceQuery(
      conn,
      'SELECT city, COUNT(*) AS cnt FROM customers GROUP BY city HAVING cnt > 1;'
    );
    expect(aliasHaving.kind).toBe('select-staged');
    expect(aliasHaving.executionOrder).toEqual(['FROM', 'GROUP BY', 'HAVING', 'SELECT']);
    expect(aliasHaving.steps[3].resultTable?.rows.length).toBe(1);

    // 3. GROUP BY ALL with only aggregate columns -> single global aggregate bucket
    const gbAllAgg = await traceQuery(
      conn,
      'SELECT COUNT(*) AS cnt, SUM(price) AS total FROM products GROUP BY ALL;'
    );
    expect(gbAllAgg.kind).toBe('select-staged');
    expect(gbAllAgg.executionOrder).toEqual(['FROM', 'GROUP BY', 'SELECT']);
    expect(gbAllAgg.steps[2].resultTable?.rows[0].values.cnt).toBe(5);

    // 4. 3-table comma join
    const threeComma = await traceQuery(
      conn,
      'SELECT c.name, o.total, p.category FROM customers c, orders o, products p WHERE c.id = o.customer_id AND p.id = c.id;'
    );
    expect(threeComma.kind).toBe('select-staged');
    expect(threeComma.executionOrder).toEqual(['FROM', 'JOIN', 'WHERE', 'SELECT']);
    expect(threeComma.steps[0].sourceTables.length).toBe(3);
    expect(threeComma.steps[3].resultTable?.rows.length).toBe(3);

    // 5. 3-table JOIN containing a derived subquery
    const threeDerivedJoin = await traceQuery(
      conn,
      'SELECT c.name, o.total, cat.category FROM customers c INNER JOIN orders o ON c.id = o.customer_id CROSS JOIN (SELECT DISTINCT category FROM products ORDER BY category LIMIT 1) cat;'
    );
    expect(threeDerivedJoin.kind).toBe('select-staged');
    expect(threeDerivedJoin.executionOrder).toEqual(['FROM', 'JOIN', 'SELECT']);
    expect(threeDerivedJoin.steps[2].resultTable?.rows.length).toBe(3);

    // 6. Parenthesized FROM join
    const parenFrom = await traceQuery(
      conn,
      'SELECT c.name, o.total FROM (customers c INNER JOIN orders o ON c.id = o.customer_id);'
    );
    expect(parenFrom.kind).toBe('select-staged');
    expect(parenFrom.executionOrder).toEqual(['FROM', 'JOIN', 'SELECT']);
    expect(parenFrom.steps[2].resultTable?.rows.length).toBe(3);

    // 7. DuckDB TABLE shorthand
    const tableShort = await traceQuery(conn, 'TABLE customers;');
    expect(tableShort.kind).toBe('select-staged');
    expect(tableShort.executionOrder).toEqual(['FROM', 'SELECT']);
    expect(tableShort.steps[1].resultTable?.rows.length).toBe(4);

    // 8. DML with RETURNING * and CTE + DELETE dry-run (must NOT mutate DB)
    const insRet = await traceQuery(
      conn,
      "INSERT INTO customers VALUES (99, 'Zara', 'York') RETURNING *;"
    );
    expect(insRet.kind).toBe('dml-diff');
    expect(insRet.steps[0].resultTable?.rows.some(r => r.values.id === 99 && r.status === 'inserted')).toBe(true);

    const cteDml = await traceQuery(
      conn,
      "WITH target AS (SELECT id FROM customers WHERE city = 'Leeds') DELETE FROM customers WHERE id IN (SELECT id FROM target);"
    );
    expect(cteDml.kind).toBe('dml-diff');
    expect(cteDml.steps.some(s => s.badge === 'DML')).toBe(true);
    // Confirm DB was NOT mutated (Leeds customer still exists)
    const checkLeeds = await conn.query("SELECT COUNT(*) FROM customers WHERE city = 'Leeds';");
    expect(Number(checkLeeds.getChildAt(0).get(0))).toBe(1);

    // 9. Unified fallback classifies pure DDL cleanly without mutating or crashing
    const ddl = await traceQuery(conn, 'CREATE TEMP TABLE _viz_ddl_test (id INTEGER);');
    expect(ddl.kind).toBe('explain-fallback');
    expect(ddl.steps[0].badge).toBe('DDL');
    await conn.query('DROP TABLE IF EXISTS _viz_ddl_test;');
  });
});
