import {
  MAX_VIZ_ROWS,
  elapsedMs,
  makeErrorResult,
  makeResultTable,
  runArrowQuery,
  safeCellEquals,
  snapshotTable,
  withDryRunTransaction,
} from './dbHelpers';
import { stripTrailingSemicolons } from './sqlScanner';
import type {
  ExplainOpInfo,
  QueryRunner,
  QueryTraceResult,
  TableRef,
  VizRow,
  VizTable,
} from './types';

interface DuckDbExplainNode {
  name?: unknown;
  extra_info?: unknown;
  children?: unknown;
}

function formatExtraInfo(extra: unknown): string | undefined {
  if (!extra) return undefined;
  if (typeof extra === 'string') return extra.trim() || undefined;
  if (typeof extra === 'object') {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(extra as Record<string, unknown>)) {
      if (k === 'Estimated Cardinality' || v === null || v === undefined) continue;
      const valStr = Array.isArray(v)
        ? v.join(', ')
        : typeof v === 'object'
        ? JSON.stringify(v)
        : String(v);
      if (valStr.trim()) parts.push(`${k}: ${valStr.trim()}`);
    }
    return parts.length > 0 ? parts.join(' · ') : undefined;
  }
  return undefined;
}

export async function traceExplainFallback(
  runner: QueryRunner,
  sql: string,
  startTime: number
): Promise<QueryTraceResult> {
  try {
    const clean = stripTrailingSemicolons(sql);
    let planOps: string[] = [];
    let planDetails: ExplainOpInfo[] = [];

    try {
      const explainRes = await runArrowQuery(runner, `EXPLAIN (FORMAT JSON) ${clean}`);
      const planText = String(explainRes.rows[0]?.[1] ?? explainRes.rows[0]?.[0] ?? '[]');
      const planTree: unknown = JSON.parse(planText);

      const walk = (node: unknown) => {
        if (!node) return;
        if (Array.isArray(node)) {
          node.forEach(walk);
          return;
        }
        if (typeof node !== 'object') return;
        const n = node as DuckDbExplainNode;
        if (n.name) {
          const op = String(n.name);
          const detail = formatExtraInfo(n.extra_info);
          const prev = planDetails[planDetails.length - 1];
          if (!prev || prev.name !== op || prev.detail !== detail) {
            planOps.push(op);
            planDetails.push({ name: op, detail });
          }
        }
        if (Array.isArray(n.children)) n.children.forEach(walk);
      };
      walk(planTree);
    } catch {
      planOps = [];
      planDetails = [];
    }

    const finalRes = await runArrowQuery(runner, clean);
    const resultTable = makeResultTable('result', 'result', finalRes);

    return {
      kind: 'explain-fallback',
      sql,
      executionOrder: ['EXPLAIN'],
      steps: [
        {
          id: 'EXPLAIN',
          resultKind: 'result',
          title: 'DuckDB Operator Pipeline & Result',
          badge: 'PLAN',
          explanation:
            planOps.length > 0
              ? `Executed through ${planOps.length} DuckDB physical operators. Click any operator on the left to inspect its details.`
              : 'Executed query directly in DuckDB-Wasm.',
          activeSqlClause: clean,
          sourceTables: [],
          explainOps: planOps.slice().reverse(),
          explainOpDetails: planDetails.slice().reverse(),
          resultTable,
        },
      ],
      executionTimeMs: elapsedMs(startTime),
    };
  } catch (err) {
    return makeErrorResult(sql, err, startTime);
  }
}

export async function traceDmlQuery(
  runner: QueryRunner,
  sql: string,
  dmlKind: 'INSERT' | 'UPDATE' | 'DELETE',
  startTime: number,
  inTransaction = false
): Promise<QueryTraceResult> {
  const tableMatch =
    dmlKind === 'INSERT'
      ? sql.match(/INSERT\s+INTO\s+([a-zA-Z0-9_."]+)/i)
      : dmlKind === 'UPDATE'
      ? sql.match(/UPDATE\s+([a-zA-Z0-9_."]+)/i)
      : sql.match(/DELETE\s+FROM\s+([a-zA-Z0-9_."]+)/i);

  const tableName = tableMatch?.[1]?.replace(/"/g, '');
  if (!tableName) {
    return traceExplainFallback(runner, sql, startTime);
  }

  const ref: TableRef = { tableName, alias: tableName, id: tableName };
  const beforeSnap = await snapshotTable(runner, ref, 'primary');

  let afterSnap: VizTable;
  try {
    afterSnap = await withDryRunTransaction(runner, inTransaction, async () => {
      await runner.query(sql);
      return snapshotTable(runner, ref, 'result');
    });
  } catch (err) {
    return makeErrorResult(sql, err, startTime, [dmlKind]);
  }

  const beforeMap = new Map(beforeSnap.rows.map(r => [r.rid, r]));
  const afterMap = new Map(afterSnap.rows.map(r => [r.rid, r]));

  const diffRows: VizRow[] = [];
  let changedCount = 0;

  for (const bRow of beforeSnap.rows) {
    const aRow = afterMap.get(bRow.rid);
    if (!aRow) {
      changedCount++;
      diffRows.push({ ...bRow, status: 'deleted' });
    } else {
      const updatedCols = beforeSnap.columns.filter(
        col => !safeCellEquals(bRow.values[col], aRow.values[col])
      );
      if (updatedCols.length > 0) {
        changedCount++;
        diffRows.push({
          ...aRow,
          status: 'updated',
          updatedCols,
          oldValues: bRow.values,
        });
      } else {
        diffRows.push({ ...aRow, status: 'normal' });
      }
    }
  }

  for (const aRow of afterSnap.rows) {
    if (!beforeMap.has(aRow.rid)) {
      changedCount++;
      diffRows.push({ ...aRow, status: 'inserted' });
    }
  }

  const diffTable: VizTable = {
    ...afterSnap,
    label: `${tableName} (after ${dmlKind})`,
    rows: diffRows.slice(0, MAX_VIZ_ROWS),
  };

  return {
    kind: 'dml-diff',
    sql,
    executionOrder: [dmlKind],
    steps: [
      {
        id: dmlKind,
        resultKind: 'dml',
        title: `${dmlKind} preview (${changedCount} row${changedCount === 1 ? '' : 's'} affected)`,
        badge: 'DML',
        explanation: `Dry-run preview inside a rolled-back transaction showing how ${tableName} changes without modifying saved data yet.`,
        activeSqlClause: stripTrailingSemicolons(sql),
        sourceTables: [beforeSnap],
        resultTable: diffTable,
      },
    ],
    executionTimeMs: elapsedMs(startTime),
  };
}
