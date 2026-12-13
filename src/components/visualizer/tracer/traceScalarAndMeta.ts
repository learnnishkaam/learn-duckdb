import {
  MAX_VIZ_ROWS,
  elapsedMs,
  makeErrorResult,
  makeResultTable,
  runArrowQuery,
  snapshotTable,
  toVizRows,
} from './dbHelpers';
import type { ParsedMetadataStmt } from './sqlParser';
import {
  splitTopLevelCommas,
  stripLeadingComments,
  stripTrailingSemicolons,
} from './sqlScanner';
import type {
  ClauseId,
  QueryRunner,
  QueryTraceResult,
  TraceStep,
  VizRow,
  VizTable,
} from './types';

function extractScalarExpressions(sql: string): string[] {
  const clean = stripLeadingComments(stripTrailingSemicolons(sql));
  const body = clean.replace(/^SELECT\s+(?:DISTINCT\s+)?/i, '').trim();
  // Strip trailing WHERE / ORDER BY / LIMIT if present on a FROM-less SELECT
  const trimmed = body.replace(/\s+(?:WHERE|ORDER\s+BY|LIMIT)\b[\s\S]*$/i, '').trim();
  const items = splitTopLevelCommas(trimmed);
  return items.length > 0 ? items : [trimmed || clean];
}

export async function traceScalarQuery(
  runner: QueryRunner,
  sql: string,
  startTime: number
): Promise<QueryTraceResult> {
  const clean = stripLeadingComments(stripTrailingSemicolons(sql));
  try {
    const finalRes = await runArrowQuery(runner, clean);
    const exprItems = extractScalarExpressions(clean);

    const exprRows: VizRow[] = exprItems.slice(0, MAX_VIZ_ROWS).map((expr, idx) => {
      const colName = finalRes.columns[idx] ?? `col_${idx + 1}`;
      const formula = expr
        .replace(/\s+AS\s+(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*$/i, '')
        .trim();
      return {
        rid: String(idx),
        sourceRids: { expr: [String(idx)] },
        values: {
          output: colName,
          expression: formula || expr,
        },
        status: 'pass',
      };
    });

    const exprTable: VizTable = {
      id: 'expr',
      label: 'expressions',
      role: 'primary',
      sourceKind: 'expression',
      columns: ['output', 'expression'],
      rows: exprRows,
      totalRowCount: exprItems.length,
      truncated: exprItems.length > MAX_VIZ_ROWS,
      highlightedColumns: ['expression'],
    };

    const allExprRids = exprRows.map(r => r.rid);
    const exprSourceRids: Record<string, string[]> =
      allExprRids.length > 0 ? { expr: allExprRids } : {};
    const resultRows: VizRow[] = toVizRows(
      finalRes.columns,
      finalRes.rows.slice(0, MAX_VIZ_ROWS),
      'result'
    ).map(r => ({
      ...r,
      sourceRids: exprSourceRids,
    }));

    const resultTable = makeResultTable('result', 'result', finalRes, resultRows);

    const step: TraceStep = {
      id: 'SELECT',
      resultKind: 'result',
      title: `Evaluate ${exprItems.length} scalar expression${exprItems.length === 1 ? '' : 's'}`,
      badge: 'EVAL',
      explanation:
        'No FROM table is referenced, so DuckDB evaluates each expression directly and emits the computed result.',
      activeSqlClause: clean,
      sourceTables: [exprTable],
      resultColTones: finalRes.columns.map(() => 'c'),
      resultTable,
    };

    return {
      kind: 'select-staged',
      sql,
      executionOrder: ['SELECT'],
      steps: [step],
      executionTimeMs: elapsedMs(startTime),
    };
  } catch (err) {
    return makeErrorResult(sql, err, startTime);
  }
}

export async function traceValuesQuery(
  runner: QueryRunner,
  sql: string,
  startTime: number
): Promise<QueryTraceResult> {
  const clean = stripLeadingComments(stripTrailingSemicolons(sql));
  try {
    const finalRes = await runArrowQuery(runner, clean);
    const body = clean.replace(/^VALUES\s+/i, '').trim();
    const tuples = splitTopLevelCommas(body);

    const srcRows: VizRow[] = tuples.slice(0, MAX_VIZ_ROWS).map((tup, idx) => ({
      rid: String(idx),
      sourceRids: { values_src: [String(idx)] },
      values: { tuple: tup },
      status: 'pass',
    }));

    const srcTable: VizTable = {
      id: 'values_src',
      label: 'VALUES literals',
      role: 'primary',
      sourceKind: 'expression',
      columns: ['tuple'],
      rows: srcRows,
      totalRowCount: tuples.length,
      truncated: tuples.length > MAX_VIZ_ROWS,
      highlightedColumns: ['tuple'],
    };

    const resultRows: VizRow[] = toVizRows(
      finalRes.columns,
      finalRes.rows.slice(0, MAX_VIZ_ROWS),
      'result'
    ).map((r, idx) => {
      const sourceRids: Record<string, string[]> =
        idx < srcRows.length ? { values_src: [String(idx)] } : {};
      return { ...r, sourceRids };
    });

    const resultTable = makeResultTable('result', 'result', finalRes, resultRows);

    return {
      kind: 'select-staged',
      sql,
      executionOrder: ['SELECT'],
      steps: [
        {
          id: 'SELECT',
          resultKind: 'result',
          title: `Construct ${finalRes.rows.length} literal row${finalRes.rows.length === 1 ? '' : 's'} via VALUES`,
          badge: 'VALUES',
          explanation:
            'Evaluates each inline VALUES tuple directly into a table without reading from disk.',
          activeSqlClause: clean,
          sourceTables: [srcTable],
          resultColTones: finalRes.columns.map(() => 'c'),
          resultTable,
        },
      ],
      executionTimeMs: elapsedMs(startTime),
    };
  } catch (err) {
    return makeErrorResult(sql, err, startTime);
  }
}

function describeMetadataStep(
  kind: ParsedMetadataStmt['kind'],
  targetLabel?: string,
  rowCount = 0
): { title: string; badge: string; explanation: string } {
  const rowWord = rowCount === 1 ? 'row' : 'rows';
  switch (kind) {
    case 'SUMMARIZE':
      return {
        title: `Profile ${rowCount} column${rowCount === 1 ? '' : 's'} of ${targetLabel || 'input'}`,
        badge: 'PROFILE',
        explanation: `Computes per-column summary statistics (min, max, approx unique, avg, std, quartiles, and null %) across ${targetLabel || 'the input'}.`,
      };
    case 'DESCRIBE':
      return {
        title: `Inspect schema of ${targetLabel || 'input'} (${rowCount} col${rowCount === 1 ? '' : 's'})`,
        badge: 'SCHEMA',
        explanation: `Reads column names, DuckDB data types, nullability, and key metadata from ${targetLabel || 'the input'}.`,
      };
    case 'PRAGMA':
      return {
        title: targetLabel
          ? `Inspect "${targetLabel}" via PRAGMA (${rowCount} ${rowWord})`
          : `Read DuckDB engine metadata (${rowCount} ${rowWord})`,
        badge: 'PRAGMA',
        explanation: targetLabel
          ? `Queries DuckDB internal table metadata for ${targetLabel}.`
          : 'Queries DuckDB runtime configuration and catalog state directly from the engine.',
      };
    case 'SHOW':
      return {
        title: targetLabel
          ? `Show columns of "${targetLabel}" (${rowCount} ${rowWord})`
          : `List DuckDB catalog objects (${rowCount} ${rowWord})`,
        badge: 'CATALOG',
        explanation: targetLabel
          ? `Lists column names and types defined on ${targetLabel}.`
          : 'Reads the live DuckDB system catalog to list available tables or databases.',
      };
  }
}

export async function traceMetadataQuery(
  runner: QueryRunner,
  sql: string,
  parsed: ParsedMetadataStmt,
  startTime: number
): Promise<QueryTraceResult> {
  try {
    const finalRes = await runArrowQuery(runner, parsed.rawSql);
    const steps: TraceStep[] = [];
    const targetName = parsed.targetTable;

    if (targetName) {
      const snap = await snapshotTable(
        runner,
        { tableName: targetName, alias: targetName, id: targetName },
        'primary'
      );
      const highlightedSnap: VizTable = {
        ...snap,
        highlightedColumns: snap.columns,
      };

      const resultRows = toVizRows(
        finalRes.columns,
        finalRes.rows.slice(0, MAX_VIZ_ROWS),
        'result'
      ).map(r => ({ ...r, sourceRids: {} }));

      const resultTable = makeResultTable(
        'result',
        `${parsed.kind.toLowerCase()} result`,
        finalRes,
        resultRows
      );

      steps.push({
        id: 'FROM',
        title: `Read target table "${targetName}"`,
        badge: 'SOURCE',
        explanation: `DuckDB inspects the columns and data of ${targetName}.`,
        activeSqlClause: targetName,
        sourceTables: [snap],
      });

      const metaCopy = describeMetadataStep(parsed.kind, targetName, finalRes.rows.length);
      steps.push({
        id: parsed.kind as ClauseId,
        resultKind: 'result',
        title: metaCopy.title,
        badge: metaCopy.badge,
        explanation: metaCopy.explanation,
        activeSqlClause: parsed.rawSql,
        sourceTables: [highlightedSnap],
        resultTable,
      });
    } else if (parsed.targetSubquery) {
      const subRes = await runArrowQuery(
        runner,
        `SELECT * FROM (${parsed.targetSubquery}) AS _viz_sub LIMIT ${MAX_VIZ_ROWS}`
      );
      const subTable: VizTable = {
        id: 'subquery',
        label: 'subquery input',
        role: 'primary',
        sourceKind: 'view',
        columns: subRes.columns,
        columnTypes: subRes.columnTypes,
        rows: toVizRows(subRes.columns, subRes.rows, 'subquery'),
        totalRowCount: subRes.rows.length,
        truncated: subRes.rows.length >= MAX_VIZ_ROWS,
      };
      const highlightedSub: VizTable = {
        ...subTable,
        highlightedColumns: subTable.columns,
      };

      const resultRows = toVizRows(
        finalRes.columns,
        finalRes.rows.slice(0, MAX_VIZ_ROWS),
        'result'
      ).map(r => ({ ...r, sourceRids: {} }));

      const resultTable = makeResultTable(
        'result',
        `${parsed.kind.toLowerCase()} result`,
        finalRes,
        resultRows
      );

      steps.push({
        id: 'FROM',
        title: `Evaluate input subquery (${subTable.rows.length} row${subTable.rows.length === 1 ? '' : 's'})`,
        badge: 'SOURCE',
        explanation: 'DuckDB evaluates the inner query first so its columns and rows can be inspected.',
        activeSqlClause: parsed.targetSubquery,
        sourceTables: [subTable],
      });

      const metaCopy = describeMetadataStep(parsed.kind, 'subquery input', finalRes.rows.length);
      steps.push({
        id: parsed.kind as ClauseId,
        resultKind: 'result',
        title: metaCopy.title,
        badge: metaCopy.badge,
        explanation: metaCopy.explanation,
        activeSqlClause: parsed.rawSql,
        sourceTables: [highlightedSub],
        resultTable,
      });
    } else {
      const isShow = parsed.kind === 'SHOW';
      const catalogTable: VizTable = {
        id: 'catalog',
        label: isShow ? 'DuckDB Catalog' : 'DuckDB Engine',
        role: 'primary',
        sourceKind: 'catalog',
        columns: ['scope', 'command'],
        rows: [
          {
            rid: '0',
            sourceRids: { catalog: ['0'] },
            values: {
              scope: isShow ? 'system catalog' : 'engine pragma',
              command: parsed.rawSql,
            },
            status: 'pass',
          },
        ],
        totalRowCount: 1,
        highlightedColumns: ['command'],
      };

      const resultRows = toVizRows(
        finalRes.columns,
        finalRes.rows.slice(0, MAX_VIZ_ROWS),
        'result'
      ).map(r => ({
        ...r,
        sourceRids: { catalog: ['0'] },
      }));

      const resultTable = makeResultTable('result', 'result', finalRes, resultRows);
      const metaCopy = describeMetadataStep(parsed.kind, undefined, finalRes.rows.length);

      steps.push({
        id: parsed.kind as ClauseId,
        resultKind: 'result',
        title: metaCopy.title,
        badge: metaCopy.badge,
        explanation: metaCopy.explanation,
        activeSqlClause: parsed.rawSql,
        sourceTables: [catalogTable],
        resultTable,
      });
    }

    return {
      kind: 'select-staged',
      sql,
      executionOrder: steps.map(s => s.id),
      steps,
      executionTimeMs: elapsedMs(startTime),
    };
  } catch (err) {
    return makeErrorResult(sql, err, startTime);
  }
}
