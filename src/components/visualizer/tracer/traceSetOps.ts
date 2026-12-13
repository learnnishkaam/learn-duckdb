import {
  MAX_VIZ_ROWS,
  elapsedMs,
  makeErrorResult,
  makeResultTable,
  runArrowQuery,
  serializeCellValue,
  toVizRows,
} from './dbHelpers';
import {
  extractReferencedTables,
  type ParsedSetOpQuery,
  type SetOpKind,
} from './sqlParser';
import { stripLeadingComments, stripTrailingSemicolons } from './sqlScanner';
import type {
  ClauseId,
  QueryRunner,
  QueryTraceResult,
  TraceStep,
  VizRow,
  VizTable,
} from './types';

function unwrapOuterParens(sql: string): string {
  const trimmed = sql.trim();
  if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function rowSignature(
  values: Record<string, unknown>,
  cols: string[],
  byName: boolean,
  targetCols: string[]
): string {
  if (byName) {
    return targetCols.map(c => serializeCellValue(values[c] ?? null)).join('\u0000');
  }
  return cols.map(c => serializeCellValue(values[c])).join('\u0000');
}

function buildBranchLabel(branchSql: string, idx: number): string {
  const tables = extractReferencedTables(branchSql);
  if (tables.length === 1) {
    return `Branch ${idx + 1}: ${tables[0]}`;
  }
  if (tables.length > 1) {
    return `Branch ${idx + 1}: ${tables[0]} + ${tables[1]}`;
  }
  return `Branch ${idx + 1}`;
}

function describeSetOp(
  op: SetOpKind,
  branchCount: number,
  resultCount: number,
  droppedCount: number
): { title: string; badge: string; explanation: string } {
  const rowWord = resultCount === 1 ? 'row' : 'rows';
  switch (op) {
    case 'UNION ALL':
      return {
        title: `Stack all rows from ${branchCount} branches (${resultCount} ${rowWord})`,
        badge: 'UNION ALL',
        explanation:
          'Appends every row from each SELECT branch vertically without checking for duplicates.',
      };
    case 'UNION':
      return {
        title: `Combine & deduplicate (${resultCount} unique, ${droppedCount} duplicate${droppedCount === 1 ? '' : 's'} dropped)`,
        badge: 'UNION',
        explanation:
          'Stacks all branch rows together and removes duplicate rows so every distinct row appears once.',
      };
    case 'INTERSECT':
      return {
        title: `Keep rows present in every branch (${resultCount} shared ${rowWord})`,
        badge: 'INTERSECT',
        explanation:
          'Keeps only distinct rows that appear in both branches; rows unique to one side are dropped.',
      };
    case 'EXCEPT':
      return {
        title: `Subtract right branch matches (${resultCount} kept, ${droppedCount} removed)`,
        badge: 'EXCEPT',
        explanation:
          'Starts with the top branch and removes any row that also appears in the bottom branch.',
      };
  }
}

export async function traceSetOpQuery(
  runner: QueryRunner,
  sql: string,
  parsed: ParsedSetOpQuery,
  startTime: number
): Promise<QueryTraceResult> {
  const clean = stripLeadingComments(stripTrailingSemicolons(sql));

  try {
    // Reconstruct combined base query without trailing ORDER BY / LIMIT
    const baseParts: string[] = [];
    for (let i = 0; i < parsed.branches.length; i++) {
      baseParts.push(parsed.branches[i]);
      if (i < parsed.operators.length) {
        const opText = parsed.byName ? `${parsed.operators[i]} BY NAME` : parsed.operators[i];
        baseParts.push(opText);
      }
    }
    const combinedBaseSql = baseParts.join(' ');
    const orderedSql = parsed.orderBy ? `${combinedBaseSql} ORDER BY ${parsed.orderBy}` : combinedBaseSql;

    // 1. Evaluate each branch into its own source slab
    const rawBranchTables: VizTable[] = [];
    for (let i = 0; i < parsed.branches.length; i++) {
      const bSql = unwrapOuterParens(parsed.branches[i]);
      const bRes = await runArrowQuery(runner, bSql);
      const branchId = `branch_${i + 1}`;
      rawBranchTables.push({
        id: branchId,
        label: buildBranchLabel(bSql, i),
        role: i === 0 ? 'primary' : 'secondary',
        sourceKind: 'branch',
        columns: bRes.columns,
        columnTypes: bRes.columnTypes,
        rows: toVizRows(bRes.columns, bRes.rows.slice(0, MAX_VIZ_ROWS), branchId),
        totalRowCount: bRes.rows.length,
        truncated: bRes.rows.length > MAX_VIZ_ROWS,
      });
    }

    // 2. Evaluate combined result (base, ordered, and final with limit)
    const combinedBaseRes = await runArrowQuery(runner, combinedBaseSql);
    const orderedRes = parsed.orderBy ? await runArrowQuery(runner, orderedSql) : combinedBaseRes;
    const finalRes = parsed.limit ? await runArrowQuery(runner, clean) : orderedRes;

    const primaryOp = parsed.operators[0];
    const allUnionAll = parsed.operators.every(op => op === 'UNION ALL');
    const allUnion = parsed.operators.every(op => op === 'UNION');
    const allIntersect = parsed.operators.every(op => op === 'INTERSECT');
    const allExcept = parsed.operators.every(op => op === 'EXCEPT');

    const resultSigSet = new Set(
      combinedBaseRes.rows.map(r => {
        const values: Record<string, unknown> = {};
        combinedBaseRes.columns.forEach((c, idx) => {
          values[c] = r[idx];
        });
        return rowSignature(values, combinedBaseRes.columns, parsed.byName, combinedBaseRes.columns);
      })
    );

    // 3. Mark branch rows pass/fail and index surviving source row pointers by signature
    const survivingBySig = new Map<string, { branchId: string; rid: string }[]>();
    const seenGlobalSigs = new Set<string>();
    let droppedCount = 0;

    const markedBranchTables: VizTable[] = rawBranchTables.map((tbl, bIdx) => {
      const seenInBranch = new Set<string>();
      const markedRows: VizRow[] = tbl.rows.map(row => {
        const sig = rowSignature(row.values, tbl.columns, parsed.byName, combinedBaseRes.columns);
        let status: VizRow['status'] = 'normal';

        if (allUnionAll) {
          status = 'pass';
          const list = survivingBySig.get(sig) ?? [];
          list.push({ branchId: tbl.id, rid: row.rid });
          survivingBySig.set(sig, list);
        } else if (allUnion) {
          if (!seenGlobalSigs.has(sig) && resultSigSet.has(sig)) {
            seenGlobalSigs.add(sig);
            status = 'pass';
            survivingBySig.set(sig, [{ branchId: tbl.id, rid: row.rid }]);
          } else {
            status = 'fail';
            droppedCount++;
          }
        } else if (allIntersect) {
          if (resultSigSet.has(sig) && !seenInBranch.has(sig)) {
            seenInBranch.add(sig);
            status = 'pass';
            const list = survivingBySig.get(sig) ?? [];
            list.push({ branchId: tbl.id, rid: row.rid });
            survivingBySig.set(sig, list);
          } else {
            status = 'fail';
            droppedCount++;
          }
        } else if (allExcept) {
          if (bIdx === 0) {
            if (resultSigSet.has(sig) && !seenInBranch.has(sig)) {
              seenInBranch.add(sig);
              status = 'pass';
              survivingBySig.set(sig, [{ branchId: tbl.id, rid: row.rid }]);
            } else {
              status = 'fail';
              droppedCount++;
            }
          } else {
            status = 'normal';
          }
        } else {
          // Mixed set-op chain fallback: keep first occurrence matching DuckDB output
          if (resultSigSet.has(sig) && !seenGlobalSigs.has(sig)) {
            seenGlobalSigs.add(sig);
            status = 'pass';
            survivingBySig.set(sig, [{ branchId: tbl.id, rid: row.rid }]);
          } else {
            status = 'fail';
            droppedCount++;
          }
        }

        return { ...row, status };
      });

      return { ...tbl, rows: markedRows };
    });

    const attachLineage = (res: typeof combinedBaseRes): VizTable => {
      const consumedCounts = new Map<string, number>();
      const rows = toVizRows(res.columns, res.rows.slice(0, MAX_VIZ_ROWS), 'result').map(r => {
        const sig = rowSignature(r.values, res.columns, parsed.byName, combinedBaseRes.columns);
        const candidates = survivingBySig.get(sig) ?? [];
        const sourceRids: Record<string, string[]> = {};

        if (allUnionAll && candidates.length > 0) {
          const used = consumedCounts.get(sig) ?? 0;
          const pick = candidates[Math.min(used, candidates.length - 1)];
          consumedCounts.set(sig, used + 1);
          sourceRids[pick.branchId] = [pick.rid];
        } else {
          for (const c of candidates) {
            const arr = sourceRids[c.branchId] ?? [];
            arr.push(c.rid);
            sourceRids[c.branchId] = arr;
          }
        }

        return { ...r, sourceRids };
      });
      return makeResultTable('result', 'result', res, rows);
    };

    const combinedResultTable = attachLineage(combinedBaseRes);
    const orderedResultTable = parsed.orderBy ? attachLineage(orderedRes) : combinedResultTable;
    const finalResultTable = parsed.limit ? attachLineage(finalRes) : orderedResultTable;

    const steps: TraceStep[] = [];

    // Step 1: Evaluate input branches
    steps.push({
      id: 'FROM',
      title: `Evaluate ${rawBranchTables.length} input branches`,
      badge: 'BRANCHES',
      explanation: `DuckDB runs each SELECT branch independently before applying ${primaryOp}.`,
      activeSqlClause: parsed.branches.join(` ${primaryOp} `),
      sourceTables: rawBranchTables,
    });

    // Step 2: Apply set operation
    const opCopy = describeSetOp(
      primaryOp,
      rawBranchTables.length,
      combinedBaseRes.rows.length,
      droppedCount
    );
    steps.push({
      id: primaryOp as ClauseId,
      resultKind: 'result',
      title: opCopy.title,
      badge: opCopy.badge,
      explanation: opCopy.explanation,
      activeSqlClause: parsed.byName ? `${primaryOp} BY NAME` : primaryOp,
      sourceTables: markedBranchTables,
      resultTable: combinedResultTable,
    });

    // Optional Step 3: ORDER BY
    if (parsed.orderBy) {
      steps.push({
        id: 'ORDER BY',
        resultKind: 'result',
        title: `Sort combined result by ${parsed.orderBy}`,
        badge: 'SORT',
        explanation: `Reorders the combined ${primaryOp} rows according to "${parsed.orderBy}".`,
        activeSqlClause: `ORDER BY ${parsed.orderBy}`,
        sourceTables: markedBranchTables,
        resultTable: orderedResultTable,
      });
    }

    // Optional Step 4: LIMIT
    if (parsed.limit) {
      steps.push({
        id: 'LIMIT',
        resultKind: 'result',
        title: `Keep first ${parsed.limit} row${parsed.limit === '1' ? '' : 's'}`,
        badge: 'LIMIT',
        explanation: `Slices the combined output to return at most ${parsed.limit} rows.`,
        activeSqlClause: `LIMIT ${parsed.limit}`,
        sourceTables: markedBranchTables,
        resultTable: finalResultTable,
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
