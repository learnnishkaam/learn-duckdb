import { describe, it, expect, beforeAll } from 'vitest';
import * as duckdb from '@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs';
import * as path from 'path';
import { traceQuery } from '../src/engine/queryTracer';
import { compileStepToScene } from '../src/components/visualizer/sceneLayout';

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

  it('compiles CTEs and Window Functions into visual DuckDB operator plan nodes', async () => {
    const cte = await traceQuery(
      conn,
      "WITH london AS (SELECT * FROM customers WHERE city = 'London') SELECT name FROM london;"
    );
    expect(cte.kind).toBe('explain-fallback');
    expect(cte.steps[0].explainOps?.length).toBeGreaterThan(0);
    const cteScene = compileStepToScene(cte.steps[0]);
    expect(cteScene.nodes.some(n => n.key === 'zone:plan')).toBe(true);
    expect(cteScene.nodes.some(n => n.kind === 'op')).toBe(true);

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
});
