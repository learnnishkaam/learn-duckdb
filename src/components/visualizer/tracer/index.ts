import type { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import { makeErrorResult, withDryRunTransaction, withRunnerLock } from './dbHelpers';
import {
  parseCreateTableAsStatement,
  parseCreateViewStatement,
  parseFromFirstSelect,
  parseMetadataStatement,
  parsePivotOrUnpivot,
  splitTopLevelSetOps,
} from './sqlParser';
import {
  extractAllStatements,
  stripLeadingComments,
  stripTrailingSemicolons,
} from './sqlScanner';
import { traceCteQuery } from './traceCte';
import { traceDmlQuery } from './traceDml';
import { traceExplainFallback } from './traceFallback';
import { tracePivotQuery } from './tracePivot';
import { traceMetadataQuery, traceValuesQuery } from './traceScalarAndMeta';
import { traceSelectQuery } from './traceSelect';
import { traceSetOpQuery } from './traceSetOps';
import type { QueryRunner, QueryTraceResult } from './types';

export * from './types';
export {
  extractAllStatements,
  extractLastStatement,
  splitTopLevelCommas,
  tokenizeSql,
} from './sqlScanner';
export { parseWithCtes, splitSelectClauses } from './sqlParser';
export { matchBucketForRow, safeCellEquals } from './dbHelpers';

async function traceSingleStatement(
  runner: QueryRunner,
  sql: string,
  startTime: number,
  inTransaction = false
): Promise<QueryTraceResult> {
  const clean = stripLeadingComments(stripTrailingSemicolons(sql));

  const createView = parseCreateViewStatement(clean);
  if (createView) {
    const innerTrace = await traceSingleStatement(runner, createView.selectSql, startTime, inTransaction);
    if (innerTrace.kind !== 'error' && innerTrace.steps.length > 0) {
      const last = innerTrace.steps[innerTrace.steps.length - 1];
      if (last.resultTable) {
        last.resultTable = {
          ...last.resultTable,
          label: `VIEW: ${createView.viewName}`,
          sourceKind: 'view',
        };
      }
      last.resultKind = 'view';
      last.badge = 'VIEW';
      last.title = `Define view "${createView.viewName}" (${last.resultTable?.totalRowCount ?? last.resultTable?.rows.length ?? 0} rows)`;
    }
    return { ...innerTrace, sql };
  }

  const createTableAs = parseCreateTableAsStatement(clean);
  if (createTableAs) {
    const innerTrace = await traceSingleStatement(runner, createTableAs.selectSql, startTime, inTransaction);
    if (innerTrace.kind !== 'error' && innerTrace.steps.length > 0) {
      const last = innerTrace.steps[innerTrace.steps.length - 1];
      if (last.resultTable) {
        last.resultTable = {
          ...last.resultTable,
          label: `TABLE: ${createTableAs.tableName}`,
          sourceKind: 'table',
        };
      }
      last.resultKind = 'result';
      last.badge = 'TABLE';
      last.title = `Create table "${createTableAs.tableName}" (${last.resultTable?.totalRowCount ?? last.resultTable?.rows.length ?? 0} rows)`;
    }
    return { ...innerTrace, sql };
  }

  const dmlMatch = clean.match(/^(INSERT|UPDATE|DELETE)\b/i);
  if (dmlMatch) {
    return traceDmlQuery(
      runner,
      clean,
      dmlMatch[1].toUpperCase() as 'INSERT' | 'UPDATE' | 'DELETE',
      startTime,
      inTransaction
    );
  }

  if (/^WITH\b/i.test(clean)) {
    return traceCteQuery(runner, clean, startTime, inTransaction);
  }

  const pivotStmt = parsePivotOrUnpivot(clean);
  if (pivotStmt) {
    return tracePivotQuery(runner, clean, pivotStmt, startTime);
  }

  const metaStmt = parseMetadataStatement(clean);
  if (metaStmt) {
    return traceMetadataQuery(runner, clean, metaStmt, startTime);
  }

  const setOps = splitTopLevelSetOps(clean);
  if (setOps) {
    return traceSetOpQuery(runner, clean, setOps, startTime);
  }

  const tableShorthand = clean.match(/^TABLE\s+("?[a-zA-Z_][a-zA-Z0-9_."]*"?)$/i);
  if (tableShorthand) {
    return traceSelectQuery(runner, `SELECT * FROM ${tableShorthand[1]}`, startTime);
  }

  const fromFirstSql = parseFromFirstSelect(clean);
  if (fromFirstSql) {
    return traceSelectQuery(runner, fromFirstSql, startTime);
  }

  if (/^VALUES\b/i.test(clean)) {
    return traceValuesQuery(runner, clean, startTime);
  }

  if (/^SELECT\b/i.test(clean)) {
    return traceSelectQuery(runner, clean, startTime);
  }

  return traceExplainFallback(runner, clean, startTime);
}

export async function traceQuery(
  runner: QueryRunner | AsyncDuckDBConnection,
  rawSql: string
): Promise<QueryTraceResult> {
  const startTime = performance.now();
  const statements = extractAllStatements(rawSql);

  if (statements.length === 0) {
    return {
      kind: 'empty',
      sql: '',
      executionOrder: [],
      steps: [],
      executionTimeMs: 0,
    };
  }

  return withRunnerLock(runner, async () => {
    const lastSql = statements[statements.length - 1];
    const setupStatements = statements.slice(0, -1);

    if (setupStatements.length > 0) {
      try {
        return await withDryRunTransaction(runner, false, async () => {
          for (const stmt of setupStatements) {
            await runner.query(stmt);
          }
          return traceSingleStatement(runner, lastSql, startTime, true);
        });
      } catch (err) {
        return makeErrorResult(lastSql, err, startTime);
      }
    }

    return traceSingleStatement(runner, lastSql, startTime);
  });
}
