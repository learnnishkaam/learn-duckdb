import {
  MAX_VIZ_ROWS,
  elapsedMs,
  makeErrorResult,
  makeResultTable,
  runArrowQuery,
  safeCellEquals,
  snapshotTable,
  toVizRows,
} from './dbHelpers';
import {
  extractColumnIdentifiers,
  type ParsedPivotQuery,
} from './sqlParser';
import type {
  ClauseId,
  ColumnTone,
  QueryRunner,
  QueryTraceResult,
  TraceStep,
  VizRow,
  VizTable,
} from './types';

function matchSourceColumns(expr: string | undefined, sourceCols: string[]): string[] {
  if (!expr) return [];
  const ids = extractColumnIdentifiers(expr);
  const lowToOrig = new Map(sourceCols.map(c => [c.toLowerCase(), c]));
  const matched: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const orig = lowToOrig.get(id.toLowerCase());
    if (orig && !seen.has(orig)) {
      seen.add(orig);
      matched.push(orig);
    }
  }
  return matched;
}

export async function tracePivotQuery(
  runner: QueryRunner,
  sql: string,
  parsed: ParsedPivotQuery,
  startTime: number
): Promise<QueryTraceResult> {
  try {
    let srcTable: VizTable;
    let srcLabel: string;

    if (parsed.sourceTable) {
      srcTable = await snapshotTable(
        runner,
        { tableName: parsed.sourceTable, alias: parsed.sourceTable, id: parsed.sourceTable },
        'primary'
      );
      srcLabel = parsed.sourceTable;
    } else if (parsed.sourceSubquery) {
      const subRes = await runArrowQuery(
        runner,
        `SELECT * FROM (${parsed.sourceSubquery}) AS _viz_pivot_src LIMIT ${MAX_VIZ_ROWS}`
      );
      srcTable = {
        id: 'pivot_src',
        label: 'subquery input',
        role: 'primary',
        sourceKind: 'view',
        columns: subRes.columns,
        columnTypes: subRes.columnTypes,
        rows: toVizRows(subRes.columns, subRes.rows, 'pivot_src'),
        totalRowCount: subRes.rows.length,
        truncated: subRes.rows.length >= MAX_VIZ_ROWS,
      };
      srcLabel = 'subquery input';
    } else {
      return makeErrorResult(sql, new Error(`Could not determine input source for ${parsed.kind}`), startTime);
    }

    const finalRes = await runArrowQuery(runner, parsed.rawSql);

    const onCols = matchSourceColumns(parsed.onExpr, srcTable.columns);
    const groupCols = matchSourceColumns(parsed.groupByExpr, srcTable.columns);
    const usingCols = matchSourceColumns(parsed.usingExpr, srcTable.columns);
    const highlightedCols = Array.from(new Set([...onCols, ...groupCols, ...usingCols]));

    const srcColSet = new Map(srcTable.columns.map(c => [c.toLowerCase(), c]));
    const sharedCols: { resCol: string; srcCol: string }[] = [];
    for (const rCol of finalRes.columns) {
      const match = srcColSet.get(rCol.toLowerCase());
      if (match) {
        sharedCols.push({ resCol: rCol, srcCol: match });
      }
    }

    const unpivotNameCol =
      parsed.kind === 'UNPIVOT'
        ? parsed.nameCol ??
          finalRes.columns.find(c => !srcColSet.has(c.toLowerCase()))
        : undefined;
    const unpivotValCol =
      parsed.kind === 'UNPIVOT'
        ? parsed.valueCol ??
          finalRes.columns.filter(c => !srcColSet.has(c.toLowerCase()))[1]
        : undefined;

    const resultRows: VizRow[] = toVizRows(
      finalRes.columns,
      finalRes.rows.slice(0, MAX_VIZ_ROWS),
      'result'
    ).map(rRow => {
      let matchingSrcRids: string[] = [];

      if (sharedCols.length > 0) {
        let matched = srcTable.rows.filter(sRow =>
          sharedCols.every(({ resCol, srcCol }) =>
            safeCellEquals(sRow.values[srcCol], rRow.values[resCol])
          )
        );
        if (
          parsed.kind === 'UNPIVOT' &&
          matched.length > 1 &&
          unpivotNameCol &&
          unpivotValCol
        ) {
          const meltedColName = String(rRow.values[unpivotNameCol] ?? '');
          const meltedVal = rRow.values[unpivotValCol];
          const narrowed = matched.filter(
            sRow =>
              meltedColName in sRow.values &&
              safeCellEquals(sRow.values[meltedColName], meltedVal)
          );
          if (narrowed.length > 0) matched = narrowed;
        }
        matchingSrcRids = matched.map(m => m.rid);
      } else if (parsed.kind === 'UNPIVOT' && unpivotNameCol && unpivotValCol) {
        const meltedColName = String(rRow.values[unpivotNameCol] ?? '');
        const meltedVal = rRow.values[unpivotValCol];
        matchingSrcRids = srcTable.rows
          .filter(
            sRow =>
              meltedColName in sRow.values &&
              safeCellEquals(sRow.values[meltedColName], meltedVal)
          )
          .map(m => m.rid);
      }

      if (matchingSrcRids.length === 0 && srcTable.rows.length > 0) {
        matchingSrcRids = srcTable.rows.map(r => r.rid);
      }

      const sourceRids: Record<string, string[]> =
        matchingSrcRids.length > 0 ? { [srcTable.id]: matchingSrcRids } : {};
      return {
        ...rRow,
        sourceRids,
      };
    });

    const sharedResColSet = new Set(sharedCols.map(s => s.resCol));
    const resultColTones: ColumnTone[] = finalRes.columns.map(c =>
      sharedResColSet.has(c) ? 'a' : 'c'
    );

    const resultTable = makeResultTable(
      'result',
      parsed.kind === 'PIVOT' ? 'pivoted result' : 'unpivoted result',
      finalRes,
      resultRows
    );

    const highlightedSrcTable: VizTable = {
      ...srcTable,
      highlightedColumns: highlightedCols.length > 0 ? highlightedCols : srcTable.columns,
    };

    const steps: TraceStep[] = [
      {
        id: 'FROM',
        title: `Read input rows from ${srcLabel}`,
        badge: 'SOURCE',
        explanation:
          parsed.kind === 'PIVOT'
            ? `DuckDB loads ${srcTable.totalRowCount ?? srcTable.rows.length} rows from ${srcLabel} before rotating values into new columns.`
            : `DuckDB loads ${srcTable.totalRowCount ?? srcTable.rows.length} wide rows from ${srcLabel} before melting columns into rows.`,
        activeSqlClause: parsed.sourceTable ?? parsed.sourceSubquery,
        sourceTables: [srcTable],
      },
      {
        id: parsed.kind as ClauseId,
        resultKind: 'result',
        title:
          parsed.kind === 'PIVOT'
            ? `Pivot "${parsed.onExpr || 'values'}" into ${finalRes.columns.length} columns (${finalRes.rows.length} row${finalRes.rows.length === 1 ? '' : 's'})`
            : `Unpivot ${onCols.length || 'selected'} columns into ${finalRes.rows.length} key-value row${finalRes.rows.length === 1 ? '' : 's'}`,
        badge: parsed.kind,
        explanation:
          parsed.kind === 'PIVOT'
            ? `Turns unique values of ${parsed.onExpr || 'the pivot column'} into output columns${parsed.usingExpr ? ` aggregated with ${parsed.usingExpr}` : ''}. Hover any output row to see all source rows folded into it.`
            : `Rotates wide columns (${parsed.onExpr || 'ON columns'}) into vertical ${unpivotNameCol || 'name'}/${unpivotValCol || 'value'} rows, fanning each input row out into multiple output rows.`,
        activeSqlClause: parsed.rawSql,
        sourceTables: [highlightedSrcTable],
        resultColTones,
        resultTable,
      },
    ];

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
