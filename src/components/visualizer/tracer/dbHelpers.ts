import { extractArrowTable } from '../../../engine/duckdb';
import { quoteIdent, quoteTableRef } from './sqlScanner';
import type {
  ClauseId,
  GroupBucket,
  QueryRunner,
  QueryTraceResult,
  TableRef,
  TableSourceKind,
  VizRow,
  VizTable,
} from './types';

export const MAX_VIZ_ROWS = 30;

export interface ArrowExtract {
  columns: string[];
  rows: unknown[][];
  columnTypes: string[];
}

export function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'object' && err !== null && 'message' in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

export function elapsedMs(startTime: number): number {
  return Math.round((performance.now() - startTime) * 100) / 100;
}

export function makeErrorResult(
  sql: string,
  err: unknown,
  startTime: number,
  executionOrder: ClauseId[] = []
): QueryTraceResult {
  return {
    kind: 'error',
    sql,
    executionOrder,
    steps: [],
    errorMessage: formatErrorMessage(err),
    executionTimeMs: elapsedMs(startTime),
  };
}

const runnerLocks = new WeakMap<object, Promise<void>>();

/**
 * Serializes trace executions on the same DuckDB connection so overlapping calls
 * never nest `BEGIN; ... ROLLBACK;` transactions or drop each other's temp tables.
 */
export async function withRunnerLock<T>(
  runner: QueryRunner,
  fn: () => Promise<T>
): Promise<T> {
  const prev = runnerLocks.get(runner) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  const tail = prev.then(() => gate);
  runnerLocks.set(runner, tail);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (runnerLocks.get(runner) === tail) {
      runnerLocks.delete(runner);
    }
  }
}

/**
 * Runs an async dry-run callback inside BEGIN / ROLLBACK unless already inside an outer transaction.
 * Keeps every query on the connection strictly sequential.
 */
export async function withDryRunTransaction<T>(
  runner: QueryRunner,
  inTransaction: boolean,
  fn: () => Promise<T>,
  cleanup?: () => Promise<void>
): Promise<T> {
  let startedTx = false;
  try {
    if (!inTransaction) {
      await runner.query('BEGIN;');
      startedTx = true;
    }
    return await fn();
  } finally {
    if (cleanup) {
      try {
        await cleanup();
      } catch {
        // Ignore cleanup errors
      }
    }
    if (startedTx) {
      try {
        await runner.query('ROLLBACK;');
      } catch {
        // Ensure no dangling transaction
      }
    }
  }
}

export async function runArrowQuery(runner: QueryRunner, sql: string): Promise<ArrowExtract> {
  const arrow = await runner.query(sql);
  return extractArrowTable(arrow) as ArrowExtract;
}

export function toVizRows(
  columns: string[],
  rows: unknown[][],
  tableId: string,
  ridIndex = -1
): VizRow[] {
  return rows.map((row, idx) => {
    const rid = ridIndex >= 0 ? String(row[ridIndex]) : String(idx);
    const values: Record<string, unknown> = {};
    columns.forEach((col, cIdx) => {
      if (cIdx !== ridIndex) {
        values[col] = row[cIdx];
      }
    });
    return {
      rid,
      sourceRids: { [tableId]: [rid] },
      values,
      status: 'normal',
    };
  });
}

export function makeResultTable(
  id: string,
  label: string,
  res: ArrowExtract,
  rows?: VizRow[],
  sourceKind?: TableSourceKind
): VizTable {
  const capped = rows ?? toVizRows(res.columns, res.rows.slice(0, MAX_VIZ_ROWS), id);
  return {
    id,
    label,
    role: 'result',
    sourceKind,
    columns: res.columns,
    columnTypes: res.columnTypes,
    rows: capped,
    totalRowCount: res.rows.length,
    truncated: res.rows.length > MAX_VIZ_ROWS,
  };
}

export function parseSourceRids(
  ridStr: string,
  primaryId: string,
  secondaryId?: string
): Record<string, string[]> {
  const sourceRids: Record<string, string[]> = {};
  if (secondaryId) {
    const [lRid, rRid] = ridStr.split('|');
    if (lRid && lRid !== 'null') sourceRids[primaryId] = [lRid];
    if (rRid && rRid !== 'null') sourceRids[secondaryId] = [rRid];
  } else if (ridStr && ridStr !== 'null') {
    sourceRids[primaryId] = [ridStr];
  }
  return sourceRids;
}

export function parseRidList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * BigInt-safe value serialization for equality comparisons (DML diff & GROUP BY matching).
 */
export function serializeCellValue(val: unknown): string {
  if (val === null) return 'null';
  if (val === undefined) return 'undefined';
  if (typeof val === 'bigint') return `bigint:${val.toString()}`;
  if (typeof val === 'object') {
    try {
      return JSON.stringify(val, (_, v) => (typeof v === 'bigint' ? v.toString() : v));
    } catch {
      return String(val);
    }
  }
  return `${typeof val}:${String(val)}`;
}

export function safeCellEquals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  return serializeCellValue(a) === serializeCellValue(b);
}

/**
 * Matches a projected result row back to its GROUP BY bucket, handling both exact
 * column names and aliased GROUP BY expressions (e.g. SELECT category AS cat ... GROUP BY category).
 */
export function matchBucketForRow(
  buckets: GroupBucket[],
  rowValues: Record<string, unknown>
): GroupBucket | undefined {
  if (buckets.length === 0) return undefined;
  if (buckets.length === 1 && Object.keys(buckets[0].groupValues).length === 0) {
    return buckets[0];
  }

  // 1. Exact column name match
  const exact = buckets.find(b => {
    const entries = Object.entries(b.groupValues);
    if (entries.length === 0) return false;
    return entries.every(([k, val]) => k in rowValues && safeCellEquals(rowValues[k], val));
  });
  if (exact) return exact;

  // 2. Positional fallback when GROUP BY column was aliased in SELECT
  const rowVals = Object.values(rowValues);
  return buckets.find(b => {
    const gVals = Object.values(b.groupValues);
    if (gVals.length === 0 || rowVals.length < gVals.length) return false;
    return gVals.every((val, i) => safeCellEquals(rowVals[i], val));
  });
}

export async function snapshotTable(
  runner: QueryRunner,
  ref: TableRef,
  role: 'primary' | 'secondary' | 'result',
  highlightedColumns?: string[],
  sourceKind: TableSourceKind = 'table'
): Promise<VizTable> {
  const quotedRef = quoteTableRef(ref.tableName);
  let totalRowCount = 0;
  try {
    const countRes = await runArrowQuery(runner, `SELECT COUNT(*) AS cnt FROM ${quotedRef}`);
    totalRowCount = Number(countRes.rows[0]?.[0] ?? 0);
  } catch {
    totalRowCount = 0;
  }

  let res: ArrowExtract;
  let hasRowId = true;
  try {
    res = await runArrowQuery(
      runner,
      `SELECT rowid AS _viz_rid, * FROM ${quotedRef} ORDER BY _viz_rid LIMIT ${MAX_VIZ_ROWS}`
    );
  } catch (err) {
    // Only fall back for views/virtual tables that lack rowid; fail fast on missing table errors
    const msg = formatErrorMessage(err);
    if (/does not exist|Catalog Error/i.test(msg)) {
      throw err;
    }
    hasRowId = false;
    try {
      res = await runArrowQuery(
        runner,
        `SELECT (row_number() OVER () - 1) AS _viz_rid, * FROM ${quotedRef} LIMIT ${MAX_VIZ_ROWS}`
      );
    } catch {
      res = await runArrowQuery(runner, `SELECT * FROM ${quotedRef} LIMIT ${MAX_VIZ_ROWS}`);
    }
  }

  const ridIdx = res.columns.indexOf('_viz_rid');
  const visibleCols = res.columns.filter((_, i) => i !== ridIdx);
  const visibleTypes = res.columnTypes.filter((_, i) => i !== ridIdx);

  return {
    id: ref.id,
    label: ref.alias && ref.alias !== ref.tableName ? `${ref.tableName} (${ref.alias})` : ref.tableName,
    role,
    sourceKind,
    columns: visibleCols,
    columnTypes: visibleTypes,
    rows: toVizRows(res.columns, res.rows, ref.id, ridIdx),
    totalRowCount: totalRowCount || res.rows.length,
    truncated: totalRowCount > MAX_VIZ_ROWS,
    hasRowId,
    highlightedColumns,
  };
}

export function buildSnapshotSubquery(ref: TableRef, ridCol: string, hasRowId: boolean): string {
  const quotedRef = quoteTableRef(ref.tableName);
  const selectRid = hasRowId
    ? `SELECT rowid AS ${ridCol}, * FROM ${quotedRef} ORDER BY ${ridCol} LIMIT ${MAX_VIZ_ROWS}`
    : `SELECT (row_number() OVER () - 1) AS ${ridCol}, * FROM ${quotedRef} LIMIT ${MAX_VIZ_ROWS}`;
  return `(${selectRid}) AS ${quoteIdent(ref.alias)}`;
}
