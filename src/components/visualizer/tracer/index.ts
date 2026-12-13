import type { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import { makeErrorResult, withDryRunTransaction } from './dbHelpers';
import { parseCreateViewStatement } from './sqlParser';
import {
  extractAllStatements,
  stripLeadingComments,
  stripTrailingSemicolons,
} from './sqlScanner';
import { traceCteQuery } from './traceCte';
import { traceDmlQuery, traceExplainFallback } from './traceDmlAndExplain';
import { traceSelectQuery } from './traceSelect';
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
}
