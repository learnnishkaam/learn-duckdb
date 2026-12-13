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

    // Stage 2 (ranked_spend uses Window OVER) materializes cleanly with upstream CTE + customers
    const rankedSteps = chained.steps.filter(s => s.stageLabel === 'CTE: ranked_spend');
    expect(rankedSteps.length).toBe(1);
    expect(rankedSteps[0].sourceTables.map(t => t.label)).toEqual(['customer_spend (CTE)', 'customers']);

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
    expect(gba.kind).not.toBe('error');
    expect(gba.steps[0].resultTable?.rows.length).toBe(2);

    const qual = await traceQuery(
      conn,
      'SELECT name, category, price FROM products QUALIFY ROW_NUMBER() OVER (PARTITION BY category ORDER BY price DESC) = 1;'
    );
    expect(qual.kind).not.toBe('error');
    expect(qual.steps[0].resultTable?.rows.length).toBe(2);

    const unionQ = await traceQuery(
      conn,
      "SELECT name FROM customers WHERE city = 'London' UNION ALL SELECT name FROM products WHERE price > 500;"
    );
    expect(unionQ.kind).not.toBe('error');
    expect(unionQ.steps[0].resultTable?.rows.length).toBe(3);

    const win = await traceQuery(
      conn,
      'SELECT id, total, SUM(total) OVER (PARTITION BY customer_id ORDER BY id) AS running_total FROM orders;'
    );
    expect(win.kind).toBe('explain-fallback');
    expect(win.steps[0].resultTable?.rows.length).toBe(3);
    const winScene = compileStepToScene(win.steps[0]);
    expect(winScene.nodes.some(n => n.kind === 'op' && n.opName?.includes('WINDOW'))).toBe(true);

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
});
