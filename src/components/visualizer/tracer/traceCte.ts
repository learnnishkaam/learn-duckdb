import {
  MAX_VIZ_ROWS,
  elapsedMs,
  makeErrorResult,
  makeResultTable,
  runArrowQuery,
  snapshotTable,
  toVizRows,
  withDryRunTransaction,
} from './dbHelpers';
import { extractReferencedTables, parseWithCtes } from './sqlParser';
import { quoteIdent, stripLeadingComments, stripTrailingSemicolons } from './sqlScanner';
import { traceExplainFallback } from './traceDmlAndExplain';
import { traceSelectQuery } from './traceSelect';
import type {
  ClauseId,
  QueryRunner,
  QueryTraceResult,
  TraceStep,
  VizTable,
} from './types';

export async function traceCteQuery(
  runner: QueryRunner,
  sql: string,
  startTime: number,
  inTransaction = false
): Promise<QueryTraceResult> {
  const clean = stripTrailingSemicolons(sql);
  const parsed = parseWithCtes(clean);
  if (!parsed || !/^\s*SELECT\b/i.test(stripLeadingComments(parsed.mainSql))) {
    return traceExplainFallback(runner, clean, startTime);
  }

  let finalRes;
  try {
    finalRes = await runArrowQuery(runner, clean);
  } catch (err) {
    return makeErrorResult(sql, err, startTime);
  }

  const cteSnapshots = new Map<string, VizTable>();
  const baseTableCache = new Map<string, VizTable | null>();
  const createdTempTables: string[] = [];
  const steps: TraceStep[] = [];
  const withPrefix = parsed.isRecursive ? 'WITH RECURSIVE' : 'WITH';

  const resolveUpstreamSlabs = async (
    bodySql: string,
    excludeCteName?: string
  ): Promise<VizTable[]> => {
    const refs = extractReferencedTables(bodySql);
    const cteRefs: VizTable[] = [];
    const baseRefs: VizTable[] = [];

    for (const refName of refs) {
      const low = refName.toLowerCase();
      if (excludeCteName && low === excludeCteName.toLowerCase()) continue;

      const existingCte = cteSnapshots.get(low);
      if (existingCte) {
        cteRefs.push({
          ...existingCte,
          id: `cte_${existingCte.id}`,
          sourceKind: 'cte',
          role: cteRefs.length === 0 ? 'primary' : 'secondary',
        });
        continue;
      }

      if (!baseTableCache.has(low)) {
        try {
          const snap = await snapshotTable(
            runner,
            { tableName: refName, alias: refName, id: refName },
            'primary'
          );
          baseTableCache.set(low, snap);
        } catch {
          baseTableCache.set(low, null);
        }
      }
      const cached = baseTableCache.get(low);
      if (cached) baseRefs.push({ ...cached });
    }

    return [...cteRefs, ...baseRefs].slice(0, 2).map((tbl, idx) => ({
      ...tbl,
      role: idx === 0 ? 'primary' : 'secondary',
    }));
  };

  try {
    return await withDryRunTransaction(
      runner,
      inTransaction,
      async () => {
        for (let i = 0; i < parsed.ctes.length; i++) {
          const cte = parsed.ctes[i];
          const stageLabel = `CTE: ${cte.name}`;
          const prefixDefs = parsed.ctes
            .slice(0, i + 1)
            .map(c => c.rawDef)
            .join(',\n');

          const selfReferenced =
            parsed.isRecursive &&
            extractReferencedTables(cte.bodySql).some(
              r => r.toLowerCase() === cte.name.toLowerCase()
            );

          const cteRowsRes = await runArrowQuery(
            runner,
            `${withPrefix}\n${prefixDefs}\nSELECT * FROM ${quoteIdent(cte.name)} LIMIT ${MAX_VIZ_ROWS}`
          );
          let totalRowCount = cteRowsRes.rows.length;
          try {
            const cntRes = await runArrowQuery(
              runner,
              `${withPrefix}\n${prefixDefs}\nSELECT COUNT(*) AS cnt FROM ${quoteIdent(cte.name)}`
            );
            totalRowCount = Number(cntRes.rows[0]?.[0] ?? cteRowsRes.rows.length);
          } catch {
            // Keep capped count if COUNT fails
          }

          const cteTable: VizTable = {
            id: cte.name,
            label: `${cte.name} (CTE)`,
            role: 'result',
            sourceKind: 'cte',
            columns: cteRowsRes.columns,
            columnTypes: cteRowsRes.columnTypes,
            rows: toVizRows(cteRowsRes.columns, cteRowsRes.rows, cte.name),
            totalRowCount,
            truncated: totalRowCount > MAX_VIZ_ROWS,
          };

          let expandedBodySteps = false;
          if (!selfReferenced && !/^\s*WITH\b/i.test(stripLeadingComments(cte.bodySql))) {
            try {
              const bodyTrace = await traceSelectQuery(runner, cte.bodySql, startTime);
              if (bodyTrace.kind === 'select-staged' && bodyTrace.steps.length > 0) {
                bodyTrace.steps.forEach((st, sIdx) => {
                  const isLastOfCte = sIdx === bodyTrace.steps.length - 1;
                  const renamedResult =
                    isLastOfCte && st.resultTable
                      ? { ...st.resultTable, label: `${cte.name} (CTE)`, sourceKind: 'cte' as const }
                      : st.resultTable;
                  const taggedSources = st.sourceTables.map(src =>
                    cteSnapshots.has(src.id.toLowerCase()) ||
                    cteSnapshots.has(src.label.split(' ')[0].toLowerCase())
                      ? { ...src, sourceKind: 'cte' as const }
                      : src
                  );
                  steps.push({
                    ...st,
                    stageLabel,
                    resultKind: isLastOfCte ? 'cte' : st.resultKind,
                    sourceTables: taggedSources,
                    resultTable: renamedResult,
                  });
                });
                expandedBodySteps = true;
              }
            } catch {
              // Fall back to materialized CTE step below
            }
          }

          if (!expandedBodySteps) {
            const upstreamTables = await resolveUpstreamSlabs(cte.bodySql, cte.name);
            const stepId: ClauseId = `CTE: ${cte.name}`;
            steps.push({
              id: stepId,
              stageLabel,
              resultKind: 'cte',
              title: selfReferenced
                ? `Recursively build CTE "${cte.name}" (${totalRowCount} row${totalRowCount === 1 ? '' : 's'})`
                : `Build CTE "${cte.name}" (${totalRowCount} row${totalRowCount === 1 ? '' : 's'})`,
              badge: selfReferenced ? 'RECURSIVE' : 'CTE',
              explanation: selfReferenced
                ? `Evaluates the base case of "${cte.name}" and iteratively unions recursive rows until the termination condition stops.`
                : upstreamTables.length > 0
                ? `Materializes temporary named result "${cte.name}" from ${upstreamTables.map(t => t.label).join(' and ')}.`
                : `Materializes temporary named result "${cte.name}" for downstream steps.`,
              activeSqlClause: cte.rawDef,
              sourceTables: upstreamTables,
              resultTable: cteTable,
            });
          }

          cteSnapshots.set(cte.name.toLowerCase(), cteTable);

          try {
            await runner.query(
              `CREATE OR REPLACE TEMP TABLE ${quoteIdent(cte.name)} AS ${withPrefix}\n${prefixDefs}\nSELECT * FROM ${quoteIdent(cte.name)}`
            );
            createdTempTables.push(cte.name);
          } catch {
            // Continue with snapshot fallback if temp table creation fails
          }
        }

        const finalStageLabel = 'Final Query';
        let expandedFinalSteps = false;
        try {
          const mainTrace = await traceSelectQuery(runner, parsed.mainSql, startTime);
          if (mainTrace.kind === 'select-staged' && mainTrace.steps.length > 0) {
            for (const st of mainTrace.steps) {
              const taggedSources = st.sourceTables.map(src =>
                cteSnapshots.has(src.id.toLowerCase()) ||
                cteSnapshots.has(src.label.split(' ')[0].toLowerCase())
                  ? { ...src, sourceKind: 'cte' as const }
                  : src
              );
              steps.push({ ...st, stageLabel: finalStageLabel, sourceTables: taggedSources });
            }
            expandedFinalSteps = true;
          }
        } catch {
          // Fall back to materialized final step below
        }

        if (!expandedFinalSteps) {
          const finalSources = await resolveUpstreamSlabs(parsed.mainSql);
          steps.push({
            id: 'SELECT',
            stageLabel: finalStageLabel,
            resultKind: 'result',
            title: `Final query output (${finalRes.rows.length} row${finalRes.rows.length === 1 ? '' : 's'})`,
            badge: 'FINAL',
            explanation:
              finalSources.length > 0
                ? `Executes the outer SELECT query using ${finalSources.map(t => t.label).join(' and ')} to produce the final output.`
                : 'Executes the outer SELECT query using the materialized CTEs.',
            activeSqlClause: parsed.mainSql,
            sourceTables: finalSources,
            resultTable: makeResultTable('result', 'result', finalRes),
          });
        }

        return {
          kind: 'select-staged',
          sql,
          executionOrder: steps.map(s => s.id),
          steps,
          executionTimeMs: elapsedMs(startTime),
        };
      },
      async () => {
        for (let i = createdTempTables.length - 1; i >= 0; i--) {
          try {
            await runner.query(`DROP TABLE IF EXISTS temp.main.${quoteIdent(createdTempTables[i])}`);
          } catch {
            // Ignore cleanup errors
          }
        }
      }
    );
  } catch {
    return traceExplainFallback(runner, clean, startTime);
  }
}
