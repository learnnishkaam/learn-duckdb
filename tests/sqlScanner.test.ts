import { describe, expect, it } from 'vitest';
import {
  extractAllStatements,
  matchBucketForRow,
  parseWithCtes,
  safeCellEquals,
  splitSelectClauses,
  splitTopLevelCommas,
  tokenizeSql,
  type GroupBucket,
} from '../src/components/visualizer/tracer';

describe('canonical SQL scanner & parser', () => {
  it('tokenizes strings with escaped quotes, quoted idents, comments, and paren depth', () => {
    const sql = `
      -- leading comment
      SELECT 'it''s; (not a paren)' AS "my ""col""", /* block ; comment */ COUNT(id)
      FROM orders;
    `;
    const tokens = tokenizeSql(sql);
    const words = tokens.filter(t => t.kind === 'word').map(t => `${t.upper}@${t.depth}`);
    expect(words).toEqual(['SELECT@0', 'AS@0', 'COUNT@0', 'ID@1', 'FROM@0', 'ORDERS@0']);
    expect(tokens.some(t => t.kind === 'string' && t.text === "'it''s; (not a paren)'")).toBe(true);
    expect(tokens.some(t => t.kind === 'quoted' && t.text === '"my ""col"""')).toBe(true);
  });

  it('extracts multiple statements without splitting on semicolons inside strings or comments', () => {
    const sql = `
      CREATE TEMP VIEW v AS SELECT 'a;b' AS s; -- trailing ;
      /* semi;colon */
      SELECT * FROM v;
    `;
    const stmts = extractAllStatements(sql);
    expect(stmts).toHaveLength(2);
    expect(stmts[0]).toContain("SELECT 'a;b' AS s");
    expect(stmts[1]).toContain('SELECT * FROM v');
  });

  it('parses chained and recursive CTEs with nested subqueries cleanly', () => {
    const sql = `
      WITH RECURSIVE
        a(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM a WHERE x < 3),
        b AS MATERIALIZED (SELECT * FROM (SELECT x FROM a) sub)
      SELECT * FROM b ORDER BY x;
    `;
    const parsed = parseWithCtes(sql);
    expect(parsed).not.toBeNull();
    expect(parsed!.isRecursive).toBe(true);
    expect(parsed!.ctes.map(c => c.name)).toEqual(['a', 'b']);
    expect(parsed!.ctes[1].bodySql).toBe('SELECT * FROM (SELECT x FROM a) sub');
    expect(parsed!.mainSql).toBe('SELECT * FROM b ORDER BY x');
  });

  it('splits top-level SELECT clauses without confusing subqueries or string keywords', () => {
    const sql = `
      SELECT DISTINCT category, (SELECT MAX(price) FROM products WHERE category = 'FROM') AS top_p
      FROM products
      WHERE price > 10
      GROUP BY category
      HAVING COUNT(*) > 1
      ORDER BY top_p DESC
      LIMIT 5;
    `;
    const clauses = splitSelectClauses(sql);
    expect(clauses).not.toBeNull();
    expect(clauses!.isDistinct).toBe(true);
    expect(clauses!.from).toBe('products');
    expect(clauses!.where).toBe('price > 10');
    expect(clauses!.groupBy).toBe('category');
    expect(clauses!.having).toBe('COUNT(*) > 1');
    expect(clauses!.orderBy).toBe('top_p DESC');
    expect(clauses!.limit).toBe('5');
    expect(splitTopLevelCommas(clauses!.select)).toHaveLength(2);
  });

  it('matches GROUP BY buckets even when SELECT aliases the grouped column and compares BigInts safely', () => {
    const buckets: GroupBucket[] = [
      { groupKey: 'Electronics', groupValues: { category: 'Electronics' }, memberRids: ['0', '1'], passedHaving: true },
      { groupKey: 'Home', groupValues: { category: 'Home' }, memberRids: ['2'], passedHaving: true },
    ];
    // Aliased column `dept` instead of `category`
    const matched = matchBucketForRow(buckets, { dept: 'Home', total: 42n });
    expect(matched?.groupKey).toBe('Home');
    expect(safeCellEquals(100n, 100n)).toBe(true);
    expect(safeCellEquals(100n, 200n)).toBe(false);
  });
});
