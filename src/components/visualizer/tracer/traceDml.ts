import {
  MAX_VIZ_ROWS,
  elapsedMs,
  makeErrorResult,
  safeCellEquals,
  snapshotTable,
  withDryRunTransaction,
} from './dbHelpers';
import { stripTrailingSemicolons } from './sqlScanner';
import { traceExplainFallback } from './traceFallback';
import type {
  QueryRunner,
  QueryTraceResult,
  TableRef,
  VizRow,
  VizTable,
} from './types';

export async function traceDmlQuery(
  runner: QueryRunner,
  sql: string,
  dmlKind: 'INSERT' | 'UPDATE' | 'DELETE',
  startTime: number,
  inTransaction = false
): Promise<QueryTraceResult> {
  const tableMatch =
    dmlKind === 'INSERT'
      ? sql.match(/INSERT\s+(?:OR\s+(?:REPLACE|IGNORE)\s+)?INTO\s+([a-zA-Z0-9_."]+)/i)
      : dmlKind === 'UPDATE'
      ? sql.match(/UPDATE\s+([a-zA-Z0-9_."]+)/i)
      : sql.match(/DELETE\s+FROM\s+([a-zA-Z0-9_."]+)/i);

  const tableName = tableMatch?.[1]?.replace(/"/g, '');
  if (!tableName) {
    return traceExplainFallback(runner, sql, startTime);
  }

  const ref: TableRef = { tableName, alias: tableName, id: tableName };
  let beforeSnap: VizTable;
  try {
    beforeSnap = await snapshotTable(runner, ref, 'primary');
  } catch (err) {
    return makeErrorResult(sql, err, startTime, [dmlKind]);
  }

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
