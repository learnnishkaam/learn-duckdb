import {
  MAX_VIZ_ROWS,
  buildSnapshotSubquery,
  elapsedMs,
  matchBucketForRow,
  parseRidList,
  parseSourceRids,
  runArrowQuery,
  serializeCellValue,
  snapshotTable,
  toVizRows,
} from './dbHelpers';
import {
  extractColumnIdentifiers,
  extractColumnsByTable,
  extractJoinColsFromOn,
  inferResultColumnTones,
  normalizeJoinType,
  parseTableRef,
  splitJoinFromClause,
  splitSelectClauses,
} from './sqlParser';
import {
  hasComplexSelectConstruct,
  quoteIdent,
  stripLeadingComments,
  stripTrailingSemicolons,
} from './sqlScanner';
import { traceExplainFallback } from './traceDmlAndExplain';
import type {
  ClauseId,
  GroupBucket,
  JoinLink,
  QueryRunner,
  QueryTraceResult,
  TableRef,
  TraceStep,
  VizRow,
  VizTable,
} from './types';

export async function traceSelectQuery(
  runner: QueryRunner,
  sql: string,
  startTime: number
): Promise<QueryTraceResult> {
  const cleanSql = stripLeadingComments(stripTrailingSemicolons(sql));

  if (hasComplexSelectConstruct(cleanSql)) {
    return traceExplainFallback(runner, cleanSql, startTime);
  }

  const clauses = splitSelectClauses(cleanSql);
  if (!clauses || !clauses.from) {
    return traceExplainFallback(runner, cleanSql, startTime);
  }

  if (clauses.groupBy && /^\s*(ALL|\d+(?:\s*,\s*\d+)*)\s*$/i.test(clauses.groupBy)) {
    return traceExplainFallback(runner, cleanSql, startTime);
  }

  const joinParts = splitJoinFromClause(clauses.from);
  let primaryRef: TableRef | null = null;
  let secondaryRef: TableRef | null = null;
  let isSimpleJoin = false;
  let joinTypeRaw = 'INNER';

  if (joinParts) {
    if (/\bJOIN\b/i.test(joinParts.leftSql) || /\bJOIN\b/i.test(joinParts.rightSql)) {
      return traceExplainFallback(runner, sql, startTime);
    }
    primaryRef = parseTableRef(joinParts.leftSql);
    secondaryRef = parseTableRef(joinParts.rightSql);
    if (!primaryRef || !secondaryRef) {
      return traceExplainFallback(runner, sql, startTime);
    }
    isSimpleJoin = true;
    if (joinParts.joinKeyword.includes('LEFT')) joinTypeRaw = 'LEFT';
    else if (joinParts.joinKeyword.includes('RIGHT')) joinTypeRaw = 'RIGHT';
    else if (joinParts.joinKeyword.includes('FULL')) joinTypeRaw = 'FULL';
    else if (joinParts.joinKeyword.includes('CROSS')) joinTypeRaw = 'CROSS';
  } else {
    if (clauses.from.includes(',')) {
      return traceExplainFallback(runner, sql, startTime);
    }
    primaryRef = parseTableRef(clauses.from);
    if (!primaryRef) {
      return traceExplainFallback(runner, sql, startTime);
    }
  }

  if (secondaryRef && secondaryRef.id === primaryRef.id) {
    secondaryRef.id = `${secondaryRef.tableName}_2`;
  }

  const whereCols = extractColumnIdentifiers(clauses.where);
  const isGlobalAggregate =
    !clauses.groupBy &&
    /\b(COUNT|SUM|AVG|MIN|MAX|STRING_AGG|MEDIAN)\s*\(/i.test(clauses.select);

  try {
    const primarySnapshot = await snapshotTable(runner, primaryRef, 'primary');
    const secondarySnapshot = secondaryRef
      ? await snapshotTable(runner, secondaryRef, 'secondary')
      : null;

    const { primaryHl, secondaryHl } = extractColumnsByTable(
      clauses.select,
      primaryRef,
      primarySnapshot.columns,
      secondaryRef,
      secondarySnapshot?.columns || []
    );

    const steps: TraceStep[] = [];
    const primarySubquery = buildSnapshotSubquery(primaryRef, '_viz_l_rid', primarySnapshot.hasRowId !== false);
    let workingFromSql = primarySubquery;
    const joinLinks: JoinLink[] = [];
    let joinLeftCol: string | undefined;
    let joinRightCol: string | undefined;

    // 1. FROM
    steps.push({
      id: 'FROM',
      title: 'Read source table' + (secondarySnapshot ? 's' : ''),
      badge: 'SOURCE',
      explanation: secondarySnapshot
        ? `DuckDB starts by loading rows from ${primaryRef.tableName} and ${secondaryRef!.tableName}.`
        : `DuckDB starts by scanning rows from ${primaryRef.tableName}.`,
      activeSqlClause: `FROM ${clauses.from}`,
      sourceTables: secondarySnapshot ? [primarySnapshot, secondarySnapshot] : [primarySnapshot],
    });

    // 2. JOIN
    if (isSimpleJoin && secondaryRef && secondarySnapshot) {
      const joinTypeSql = normalizeJoinType(joinTypeRaw);
      const onSql = joinParts?.onCondition || '';
      const secondarySubquery = buildSnapshotSubquery(
        secondaryRef,
        '_viz_r_rid',
        secondarySnapshot.hasRowId !== false
      );

      const lColsPrefixed = primarySnapshot.columns.map(
        c => `${quoteIdent(primaryRef.alias)}.${quoteIdent(c)} AS ${quoteIdent(`l__${c}`)}`
      );
      const rColsPrefixed = secondarySnapshot.columns.map(
        c => `${quoteIdent(secondaryRef.alias)}.${quoteIdent(c)} AS ${quoteIdent(`r__${c}`)}`
      );

      const joinSql = `SELECT ${quoteIdent(primaryRef.alias)}._viz_l_rid, ${quoteIdent(secondaryRef.alias)}._viz_r_rid, ${[
        ...lColsPrefixed,
        ...rColsPrefixed,
      ].join(', ')} FROM ${primarySubquery} ${joinTypeSql} ${secondarySubquery}${onSql ? ` ON ${onSql}` : ''}`;

      const joinRes = await runArrowQuery(runner, joinSql);
      const { leftCol, rightCol } = extractJoinColsFromOn(onSql);
      joinLeftCol = leftCol;
      joinRightCol = rightCol;

      const matchedLeftRids = new Set<string>();
      const matchedRightRids = new Set<string>();
      const joinedRows: VizRow[] = [];
      const displayJoinCols = [
        ...primarySnapshot.columns.map(c => `${primaryRef.alias}.${c}`),
        ...secondarySnapshot.columns.map(c => `${secondaryRef.alias}.${c}`),
      ];
      const joinedTypes = [
        ...(primarySnapshot.columnTypes || []),
        ...(secondarySnapshot.columnTypes || []),
      ];

      joinRes.rows.forEach((r, idx) => {
        const lRid = r[0] !== null && r[0] !== undefined ? String(r[0]) : null;
        const rRid = r[1] !== null && r[1] !== undefined ? String(r[1]) : null;
        if (lRid !== null) matchedLeftRids.add(lRid);
        if (rRid !== null) matchedRightRids.add(rRid);

        const values: Record<string, unknown> = {};
        displayJoinCols.forEach((colName, cIdx) => {
          values[colName] = r[cIdx + 2];
        });

        const sourceRids: Record<string, string[]> = {};
        if (lRid !== null) sourceRids[primaryRef.id] = [lRid];
        if (rRid !== null) sourceRids[secondaryRef.id] = [rRid];

        if (lRid !== null && rRid !== null) {
          joinLinks.push({
            leftTableId: primaryRef.id,
            leftRid: lRid,
            leftKeyVal: leftCol ? values[`${primaryRef.alias}.${leftCol}`] : undefined,
            rightTableId: secondaryRef.id,
            rightRid: rRid,
            rightKeyVal: rightCol ? values[`${secondaryRef.alias}.${rightCol}`] : undefined,
            matched: true,
          });
        }

        joinedRows.push({
          rid: `${lRid ?? 'null'}|${rRid ?? 'null'}|${idx}`,
          sourceRids,
          values,
          status: 'normal',
        });
      });

      const leftMarked: VizTable = {
        ...primarySnapshot,
        highlightedColumns: leftCol ? [leftCol] : undefined,
        rows: primarySnapshot.rows.map(row => ({
          ...row,
          status: matchedLeftRids.has(row.rid) ? 'pass' : 'fail',
        })),
      };
      const rightMarked: VizTable = {
        ...secondarySnapshot,
        highlightedColumns: rightCol ? [rightCol] : undefined,
        rows: secondarySnapshot.rows.map(row => ({
          ...row,
          status: matchedRightRids.has(row.rid) ? 'pass' : 'fail',
        })),
      };

      steps.push({
        id: 'JOIN',
        resultKind: 'result',
        title: `${joinTypeSql} matched rows`,
        badge: 'JOIN',
        explanation: `Combines ${primaryRef.tableName} and ${secondaryRef.tableName}${onSql ? ` where ${onSql}` : ''}. Unmatched rows are ${joinTypeSql.startsWith('INNER') ? 'dropped' : 'kept with NULLs'}.`,
        activeSqlClause: joinParts ? `${joinParts.joinKeyword} ${joinParts.rightSql}${onSql ? ` ON ${onSql}` : ''}` : undefined,
        sourceTables: [leftMarked, rightMarked],
        joinLinks,
        joinSplitIndex: primarySnapshot.columns.length,
        joinLeftCol,
        joinRightCol,
        resultTable: {
          id: 'joined',
          label: 'joined rows',
          role: 'result',
          columns: displayJoinCols,
          columnTypes: joinedTypes,
          rows: joinedRows.slice(0, MAX_VIZ_ROWS),
          totalRowCount: joinedRows.length,
          truncated: joinedRows.length > MAX_VIZ_ROWS,
        },
      });

      workingFromSql = `${primarySubquery} ${joinTypeSql} ${secondarySubquery}${onSql ? ` ON ${onSql}` : ''}`;
    }

    const ridExpr = isSimpleJoin
      ? `COALESCE(CAST(${quoteIdent(primaryRef.alias)}._viz_l_rid AS VARCHAR), 'null') || '|' || COALESCE(CAST(${quoteIdent(secondaryRef!.alias)}._viz_r_rid AS VARCHAR), 'null')`
      : `CAST(${quoteIdent(primaryRef.alias)}._viz_l_rid AS VARCHAR)`;

    // 3. WHERE
    if (clauses.where) {
      const whereColsSelect = isSimpleJoin
        ? [
            ...primarySnapshot.columns.map(
              c => `${quoteIdent(primaryRef.alias)}.${quoteIdent(c)} AS ${quoteIdent(`${primaryRef.alias}.${c}`)}`
            ),
            ...secondarySnapshot!.columns.map(
              c => `${quoteIdent(secondaryRef!.alias)}.${quoteIdent(c)} AS ${quoteIdent(`${secondaryRef!.alias}.${c}`)}`
            ),
          ].join(', ')
        : '* EXCLUDE (_viz_l_rid)';

      const whereRes = await runArrowQuery(
        runner,
        `SELECT ${ridExpr} AS _viz_rid, COALESCE((${clauses.where}), false) AS _viz_pass, ${whereColsSelect} FROM ${workingFromSql}`
      );
      const dataCols = whereRes.columns.slice(2);
      const dataTypes = whereRes.columnTypes.slice(2);

      const evaluatedRows: VizRow[] = whereRes.rows.slice(0, MAX_VIZ_ROWS).map(r => {
        const rid = String(r[0]);
        const values: Record<string, unknown> = {};
        dataCols.forEach((col, i) => {
          values[col] = r[i + 2];
        });
        return {
          rid,
          sourceRids: parseSourceRids(rid, primaryRef.id, isSimpleJoin ? secondaryRef?.id : undefined),
          values,
          status: Boolean(r[1]) ? 'pass' : 'fail',
        };
      });

      const passCount = whereRes.rows.filter(r => Boolean(r[1])).length;
      const failCount = whereRes.rows.length - passCount;
      const highlightedWhereCols = isSimpleJoin
        ? dataCols.filter(dc => Array.from(whereCols).some(wc => dc.endsWith(`.${wc}`)))
        : Array.from(whereCols);

      steps.push({
        id: 'WHERE',
        title: `Filter rows (${passCount} pass, ${failCount} dropped)`,
        badge: 'FILTER',
        explanation: `Evaluates "${clauses.where}" for every row. Highlighted rows pass; struck-through rows are excluded before grouping or projection.`,
        activeSqlClause: `WHERE ${clauses.where}`,
        sourceTables: [
          {
            id: isSimpleJoin ? 'joined' : primaryRef.id,
            label: isSimpleJoin ? 'joined rows' : primarySnapshot.label,
            role: 'primary',
            columns: dataCols,
            columnTypes: dataTypes,
            rows: evaluatedRows,
            highlightedColumns: highlightedWhereCols,
            totalRowCount: whereRes.rows.length,
            truncated: whereRes.rows.length > MAX_VIZ_ROWS,
          },
        ],
      });
    }

    // 4. GROUP BY / HAVING
    let collectedBuckets: GroupBucket[] = [];
    if (clauses.groupBy || isGlobalAggregate) {
      const whereFilter = clauses.where ? ` WHERE ${clauses.where}` : '';
      const baseSources = secondarySnapshot ? [primarySnapshot, secondarySnapshot] : [primarySnapshot];

      if (isGlobalAggregate && !clauses.groupBy) {
        const allRes = await runArrowQuery(
          runner,
          `SELECT LIST(${ridExpr}) AS _viz_rids FROM ${workingFromSql}${whereFilter}`
        );
        const memberRids = parseRidList(allRes.rows[0]?.[0]);
        collectedBuckets = [{ groupKey: 'all rows', groupValues: {}, memberRids, passedHaving: true }];
        steps.push({
          id: 'GROUP BY',
          title: `Aggregate all ${memberRids.length} row${memberRids.length === 1 ? '' : 's'} into 1 summary`,
          badge: 'GROUP',
          explanation: 'No GROUP BY clause was specified, so DuckDB folds all matching rows into a single aggregate bucket.',
          activeSqlClause: clauses.select,
          sourceTables: baseSources,
          buckets: collectedBuckets,
        });
      } else {
        const groupRes = await runArrowQuery(
          runner,
          `SELECT ${clauses.groupBy}, LIST(${ridExpr}) AS _viz_rids FROM ${workingFromSql}${whereFilter} GROUP BY ${clauses.groupBy}`
        );
        const groupCols = groupRes.columns.slice(0, -1);

        let passingGroupKeys: Set<string> | null = null;
        if (clauses.having) {
          const havingRes = await runArrowQuery(
            runner,
            `SELECT ${clauses.groupBy} FROM ${workingFromSql}${whereFilter} GROUP BY ${clauses.groupBy} HAVING ${clauses.having}`
          );
          passingGroupKeys = new Set(
            havingRes.rows.map(r => r.map(serializeCellValue).join('\u0000'))
          );
        }

        collectedBuckets = groupRes.rows.slice(0, MAX_VIZ_ROWS).map(r => {
          const groupValues: Record<string, unknown> = {};
          groupCols.forEach((col, i) => {
            groupValues[col] = r[i];
          });
          const keySig = groupCols.map((_, i) => serializeCellValue(r[i])).join('\u0000');
          return {
            groupKey: groupCols.map((_, i) => `${r[i] ?? 'NULL'}`).join(' · '),
            groupValues,
            memberRids: parseRidList(r[r.length - 1]),
            passedHaving: passingGroupKeys ? passingGroupKeys.has(keySig) : true,
          };
        });

        steps.push({
          id: 'GROUP BY',
          title: `Group into ${collectedBuckets.length} bucket${collectedBuckets.length === 1 ? '' : 's'}`,
          badge: 'GROUP',
          explanation: `Collapses rows sharing the same ${clauses.groupBy} value into distinct buckets before computing aggregates.`,
          activeSqlClause: `GROUP BY ${clauses.groupBy}`,
          sourceTables: baseSources,
          buckets: collectedBuckets,
        });

        if (clauses.having) {
          const kept = collectedBuckets.filter(b => b.passedHaving).length;
          steps.push({
            id: 'HAVING',
            title: `Filter groups (${kept} kept, ${collectedBuckets.length - kept} dropped)`,
            badge: 'FILTER',
            explanation: `Evaluates "${clauses.having}" on each grouped bucket instead of individual rows.`,
            activeSqlClause: `HAVING ${clauses.having}`,
            sourceTables: baseSources,
            buckets: collectedBuckets,
          });
        }
      }
    }

    // 5. SELECT / DISTINCT / ORDER BY / LIMIT with row-level lineage
    const buildResultWithLineage = async (
      plainSql: string,
      orderClause?: string,
      limitClause?: string
    ): Promise<VizTable> => {
      const wherePart = clauses.where ? ` WHERE ${clauses.where}` : '';
      const orderPart = orderClause ? ` ORDER BY ${orderClause}` : '';
      const limitPart = limitClause ? ` LIMIT ${limitClause}` : '';

      if (!clauses.groupBy && !isGlobalAggregate && !clauses.isDistinct) {
        try {
          const instRes = await runArrowQuery(
            runner,
            `SELECT ${ridExpr} AS _viz_src_rid, ${clauses.select} FROM ${workingFromSql}${wherePart}${orderPart}${limitPart}`
          );
          const hiddenIdxs = new Set<number>();
          instRes.columns.forEach((c, idx) => {
            if (c === '_viz_src_rid' || c === '_viz_l_rid' || c === '_viz_r_rid') hiddenIdxs.add(idx);
          });
          const visCols = instRes.columns.filter((_, idx) => !hiddenIdxs.has(idx));
          const visTypes = instRes.columnTypes.filter((_, idx) => !hiddenIdxs.has(idx));

          const seenRids = new Map<string, number>();
          const vizRows: VizRow[] = instRes.rows.slice(0, MAX_VIZ_ROWS).map((r, rowIdx) => {
            const srcRidStr = String(r[0] ?? rowIdx);
            const occ = seenRids.get(srcRidStr) ?? 0;
            seenRids.set(srcRidStr, occ + 1);
            const values: Record<string, unknown> = {};
            let vIdx = 0;
            instRes.columns.forEach((_, idx) => {
              if (!hiddenIdxs.has(idx)) values[visCols[vIdx++]] = r[idx];
            });
            return {
              rid: occ === 0 ? srcRidStr : `${srcRidStr}~${occ}`,
              sourceRids: parseSourceRids(srcRidStr, primaryRef!.id, isSimpleJoin ? secondaryRef?.id : undefined),
              values,
              status: 'normal',
            };
          });

          return {
            id: 'result',
            label: 'result',
            role: 'result',
            columns: visCols,
            columnTypes: visTypes,
            rows: vizRows,
            totalRowCount: instRes.rows.length,
            truncated: instRes.rows.length > MAX_VIZ_ROWS,
          };
        } catch {
          // Fall back to plain execution if positional ORDER BY / EXCLUDE clashes with _viz_src_rid
        }
      }

      const plainRes = await runArrowQuery(runner, plainSql);
      const plainVizRows = toVizRows(plainRes.columns, plainRes.rows.slice(0, MAX_VIZ_ROWS), 'result');

      if (collectedBuckets.length > 0) {
        for (const vRow of plainVizRows) {
          const matchedBucket = matchBucketForRow(collectedBuckets, vRow.values);
          if (!matchedBucket) continue;
          const leftRids: string[] = [];
          const rightRids: string[] = [];
          for (const mr of matchedBucket.memberRids) {
            const parsed = parseSourceRids(mr, primaryRef!.id, isSimpleJoin ? secondaryRef?.id : undefined);
            if (parsed[primaryRef!.id]) leftRids.push(...parsed[primaryRef!.id]);
            if (secondaryRef && parsed[secondaryRef.id]) rightRids.push(...parsed[secondaryRef.id]);
          }
          const src: Record<string, string[]> = {};
          if (leftRids.length > 0) src[primaryRef!.id] = leftRids;
          if (secondaryRef && rightRids.length > 0) src[secondaryRef.id] = rightRids;
          vRow.sourceRids = src;
        }
      }

      return {
        id: 'result',
        label: 'result',
        role: 'result',
        columns: plainRes.columns,
        columnTypes: plainRes.columnTypes,
        rows: plainVizRows,
        totalRowCount: plainRes.rows.length,
        truncated: plainRes.rows.length > MAX_VIZ_ROWS,
      };
    };

    const clauseTail = `${clauses.where ? ` WHERE ${clauses.where}` : ''}${
      clauses.groupBy ? ` GROUP BY ${clauses.groupBy}` : ''
    }${clauses.having ? ` HAVING ${clauses.having}` : ''}`;
    const selectNoDistinctSql = `SELECT ${clauses.select} FROM ${clauses.from}${clauseTail}`;
    const selectWithDistinctSql = `SELECT ${clauses.isDistinct ? 'DISTINCT ' : ''}${clauses.select} FROM ${clauses.from}${clauseTail}`;
    const preLimitSql = `${selectWithDistinctSql}${clauses.orderBy ? ` ORDER BY ${clauses.orderBy}` : ''}`;

    const preDistinctResultTable = clauses.isDistinct
      ? await buildResultWithLineage(selectNoDistinctSql)
      : await buildResultWithLineage(selectWithDistinctSql);
    const distinctResultTable = clauses.isDistinct
      ? await buildResultWithLineage(selectWithDistinctSql)
      : preDistinctResultTable;
    const orderedResultTable = clauses.orderBy
      ? await buildResultWithLineage(preLimitSql, clauses.orderBy)
      : distinctResultTable;
    const finalResultTable = clauses.limit
      ? await buildResultWithLineage(stripTrailingSemicolons(sql), clauses.orderBy, clauses.limit)
      : orderedResultTable;

    const resultColTones = inferResultColumnTones(
      clauses.select,
      preDistinctResultTable.columns,
      primaryRef,
      primarySnapshot.columns,
      secondaryRef,
      secondarySnapshot?.columns || []
    );

    const selectSourceHighlighted: VizTable[] = [
      { ...primarySnapshot, highlightedColumns: primaryHl },
      ...(secondarySnapshot ? [{ ...secondarySnapshot, highlightedColumns: secondaryHl }] : []),
    ];

    const pushProjectionStep = (
      id: ClauseId,
      title: string,
      badge: string,
      explanation: string,
      activeSqlClause: string,
      resultTable: VizTable
    ) => {
      steps.push({
        id,
        resultKind: 'result',
        title,
        badge,
        explanation,
        activeSqlClause,
        sourceTables: selectSourceHighlighted,
        joinLinks: joinLinks.length > 0 ? joinLinks : undefined,
        joinLeftCol,
        joinRightCol,
        resultColTones,
        buckets: collectedBuckets.length > 0 ? collectedBuckets : undefined,
        resultTable,
      });
    };

    pushProjectionStep(
      'SELECT',
      `Project ${preDistinctResultTable.columns.length} column${preDistinctResultTable.columns.length === 1 ? '' : 's'}`,
      'PROJECT',
      `Evaluates expressions and keeps only the columns listed in SELECT (${clauses.select}).`,
      `SELECT ${clauses.select}`,
      preDistinctResultTable
    );

    if (clauses.isDistinct) {
      const beforeCnt = preDistinctResultTable.totalRowCount ?? preDistinctResultTable.rows.length;
      const afterCnt = distinctResultTable.totalRowCount ?? distinctResultTable.rows.length;
      pushProjectionStep(
        'DISTINCT',
        `Remove duplicates (${beforeCnt} → ${afterCnt} unique)`,
        'DEDUP',
        'Eliminates duplicate rows from the projected output so each distinct combination appears once.',
        `SELECT DISTINCT ${clauses.select}`,
        distinctResultTable
      );
    }

    if (clauses.orderBy) {
      pushProjectionStep(
        'ORDER BY',
        `Sort by ${clauses.orderBy}`,
        'SORT',
        `Reorders the result rows according to "${clauses.orderBy}".`,
        `ORDER BY ${clauses.orderBy}`,
        orderedResultTable
      );
    }

    if (clauses.limit) {
      pushProjectionStep(
        'LIMIT',
        `Keep first ${clauses.limit} row${clauses.limit === '1' ? '' : 's'}`,
        'LIMIT',
        `Slices the sorted output to return at most ${clauses.limit} rows.`,
        `LIMIT ${clauses.limit}`,
        finalResultTable
      );
    }

    return {
      kind: 'select-staged',
      sql,
      executionOrder: steps.map(s => s.id),
      steps,
      executionTimeMs: elapsedMs(startTime),
    };
  } catch {
    return traceExplainFallback(runner, cleanSql, startTime);
  }
}
