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
  extractGroupingSetColumns,
  extractJoinColsFromOn,
  inferResultColumnTones,
  isGroupingSetClause,
  normalizeJoinType,
  parseJoinChain,
  parseLateralFromClause,
  parseTableRef,
  resolveGroupByExpressions,
  splitJoinFromClause,
  splitSelectClauses,
  substituteSelectAliases,
  unwrapParenFromJoin,
  type ParsedJoinChain,
} from './sqlParser';
import {
  hasAggregateFilter,
  hasComplexSelectConstruct,
  hasWindowFunction,
  quoteIdent,
  splitTopLevelCommas,
  stripLeadingComments,
  stripTrailingSemicolons,
  tokenizeSql,
} from './sqlScanner';
import { traceExplainFallback } from './traceFallback';
import { traceScalarQuery } from './traceScalarAndMeta';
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

const GLOBAL_AGG_NAMES = new Set([
  'COUNT',
  'SUM',
  'AVG',
  'MIN',
  'MAX',
  'STRING_AGG',
  'MEDIAN',
  'STDDEV',
  'STDDEV_SAMP',
  'STDDEV_POP',
  'VARIANCE',
  'VAR_SAMP',
  'VAR_POP',
  'LIST',
  'ARRAY_AGG',
  'APPROX_COUNT_DISTINCT',
  'APPROX_QUANTILE',
]);

function hasNonWindowAggregate(selectExpr: string): boolean {
  const tokens = tokenizeSql(selectExpr);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (
      t.kind !== 'word' ||
      !GLOBAL_AGG_NAMES.has(t.upper) ||
      tokens[i + 1]?.kind !== 'punct' ||
      tokens[i + 1].text !== '('
    ) {
      continue;
    }
    const openDepth = tokens[i + 1].depth;
    let closeIdx = -1;
    for (let j = i + 2; j < tokens.length; j++) {
      if (tokens[j].kind === 'punct' && tokens[j].text === ')' && tokens[j].depth === openDepth) {
        closeIdx = j;
        break;
      }
    }
    if (closeIdx === -1) continue;

    let nextIdx = closeIdx + 1;
    if (tokens[nextIdx]?.kind === 'word' && tokens[nextIdx].upper === 'FILTER') {
      if (tokens[nextIdx + 1]?.kind === 'punct' && tokens[nextIdx + 1].text === '(') {
        const fDepth = tokens[nextIdx + 1].depth;
        for (let j = nextIdx + 2; j < tokens.length; j++) {
          if (tokens[j].kind === 'punct' && tokens[j].text === ')' && tokens[j].depth === fDepth) {
            nextIdx = j + 1;
            break;
          }
        }
      }
    }

    const overNext = tokens[nextIdx + 1];
    const isWindow =
      tokens[nextIdx]?.kind === 'word' &&
      tokens[nextIdx].upper === 'OVER' &&
      Boolean(overNext) &&
      ((overNext.kind === 'punct' && overNext.text === '(') ||
        overNext.kind === 'word' ||
        overNext.kind === 'quoted');
    if (!isWindow) return true;
  }
  return false;
}

function extractFirstWindowExpr(expr: string): string | null {
  const tokens = tokenizeSql(expr);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind !== 'word' || t.upper !== 'OVER') continue;
    const afterOver = tokens[i + 1];
    if (!afterOver) continue;

    let overEndPos = -1;
    if (afterOver.kind === 'punct' && afterOver.text === '(') {
      const overOpenDepth = afterOver.depth;
      for (let j = i + 2; j < tokens.length; j++) {
        if (
          tokens[j].kind === 'punct' &&
          tokens[j].text === ')' &&
          tokens[j].depth === overOpenDepth
        ) {
          overEndPos = tokens[j].end;
          break;
        }
      }
    } else if (afterOver.kind === 'word' || afterOver.kind === 'quoted') {
      overEndPos = afterOver.end;
    }
    if (overEndPos === -1) continue;

    // Walk backwards from OVER to find func(...)
    if (i < 3 || tokens[i - 1].kind !== 'punct' || tokens[i - 1].text !== ')') continue;
    const fnCloseDepth = tokens[i - 1].depth;
    let fnOpenIdx = -1;
    for (let j = i - 2; j >= 0; j--) {
      if (tokens[j].kind === 'punct' && tokens[j].text === '(' && tokens[j].depth === fnCloseDepth) {
        fnOpenIdx = j;
        break;
      }
    }
    if (fnOpenIdx <= 0) continue;
    const fnNameIdx = fnOpenIdx - 1;
    return expr.slice(tokens[fnNameIdx].start, overEndPos).trim();
  }
  return null;
}

function parseMultiSourceRids(ridStr: string, refs: TableRef[]): Record<string, string[]> {
  if (refs.length <= 2) {
    return parseSourceRids(ridStr, refs[0].id, refs[1]?.id);
  }
  const parts = ridStr.split('|');
  const out: Record<string, string[]> = {};
  refs.forEach((ref, idx) => {
    const part = parts[idx];
    if (part && part !== 'null') {
      out[ref.id] = [part];
    }
  });
  return out;
}

function extractDerivedAlias(fromClause: string): { alias: string; label: string } {
  const tokens = tokenizeSql(fromClause);
  if (tokens.length === 0) return { alias: 'subquery', label: 'subquery' };

  // Find the closing ')' that matches the FIRST '(' (either a subquery `(SELECT ...)` / `(VALUES ...)` or TVF `range(...)`)
  let firstOpenIdx = -1;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].kind === 'punct' && tokens[i].text === '(') {
      firstOpenIdx = i;
      break;
    }
  }

  let matchCloseIdx = -1;
  if (firstOpenIdx >= 0) {
    const openDepth = tokens[firstOpenIdx].depth;
    for (let i = firstOpenIdx + 1; i < tokens.length; i++) {
      if (tokens[i].kind === 'punct' && tokens[i].text === ')' && tokens[i].depth === openDepth) {
        matchCloseIdx = i;
        break;
      }
    }
  }

  const isTvf = firstOpenIdx === 1 && tokens[0].kind === 'word';
  const fnPrefix = isTvf ? `${tokens[0].text}(…)` : '';

  if (matchCloseIdx >= 0 && matchCloseIdx + 1 < tokens.length) {
    let idx = matchCloseIdx + 1;
    if (tokens[idx]?.kind === 'word' && tokens[idx].upper === 'AS') idx++;
    const aliasTok = tokens[idx];
    if (aliasTok && (aliasTok.kind === 'word' || aliasTok.kind === 'quoted')) {
      const alias = aliasTok.text.replace(/^"|"$/g, '');
      return { alias, label: fnPrefix ? `${fnPrefix} (${alias})` : alias };
    }
  }

  if (isTvf) {
    return { alias: tokens[0].text, label: fnPrefix };
  }

  return { alias: 'subquery', label: 'subquery' };
}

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
    if (/^SELECT\b/i.test(cleanSql)) {
      return traceScalarQuery(runner, cleanSql, startTime);
    }
    return traceExplainFallback(runner, cleanSql, startTime);
  }

  let resolvedGroupBy = clauses.groupBy;
  let forceGlobalAggregate = false;
  if (clauses.groupBy) {
    const resolved = resolveGroupByExpressions(clauses.groupBy, clauses.select);
    if (!resolved) {
      if (/^\s*ALL\s*$/i.test(clauses.groupBy)) {
        resolvedGroupBy = undefined;
        forceGlobalAggregate = true;
      } else {
        return traceExplainFallback(runner, cleanSql, startTime);
      }
    } else {
      resolvedGroupBy = resolved;
    }
  }

  const effectiveFrom = unwrapParenFromJoin(clauses.from);
  const lateralParts = parseLateralFromClause(effectiveFrom);
  let joinChain: ParsedJoinChain | null = lateralParts ? null : parseJoinChain(effectiveFrom);
  let joinParts = lateralParts || joinChain ? null : splitJoinFromClause(effectiveFrom);

  let primaryRef: TableRef | null = null;
  let secondaryRef: TableRef | null = null;
  let allRefs: TableRef[] = [];
  let chainDerivedSqls: (string | undefined)[] = [];
  let isSimpleJoin = false;
  let isMultiJoin = false;
  let isLateralJoin = false;
  let isDerivedFrom = false;
  let derivedFromLabel = '';
  let leftDerivedSql: string | null = null;
  let rightDerivedSql: string | null = null;
  let joinTypeRaw = 'INNER';

  if (lateralParts) {
    isLateralJoin = true;
    primaryRef = parseTableRef(lateralParts.leftSql);
    if (!primaryRef) {
      const d = extractDerivedAlias(lateralParts.leftSql);
      leftDerivedSql = lateralParts.leftSql;
      primaryRef = { tableName: d.label, alias: d.alias, id: d.alias };
    }
    allRefs = [primaryRef];
  } else if (joinChain) {
    isMultiJoin = true;
    allRefs = [joinChain.baseRef, ...joinChain.joins.map(j => j.tableRef)];
    chainDerivedSqls = [joinChain.baseDerivedSql, ...joinChain.joins.map(j => j.derivedSql)];
    const seenIds = new Map<string, number>();
    for (const ref of allRefs) {
      const cnt = seenIds.get(ref.id) ?? 0;
      seenIds.set(ref.id, cnt + 1);
      if (cnt > 0) ref.id = `${ref.tableName}_${cnt + 1}`;
    }
    primaryRef = allRefs[0];
    secondaryRef = allRefs[1];
  } else if (joinParts) {
    primaryRef = parseTableRef(joinParts.leftSql);
    if (!primaryRef && joinParts.leftSql.includes('(')) {
      const d = extractDerivedAlias(joinParts.leftSql);
      leftDerivedSql = joinParts.leftSql;
      primaryRef = { tableName: d.label, alias: d.alias, id: d.alias };
    }
    secondaryRef = parseTableRef(joinParts.rightSql);
    if (!secondaryRef && joinParts.rightSql.includes('(')) {
      const d = extractDerivedAlias(joinParts.rightSql);
      rightDerivedSql = joinParts.rightSql;
      secondaryRef = { tableName: d.label, alias: d.alias, id: d.alias };
    }
    if (!primaryRef || !secondaryRef) {
      return traceExplainFallback(runner, sql, startTime);
    }
    isSimpleJoin = true;
    joinTypeRaw = joinParts.joinKeyword;
    if (secondaryRef.id === primaryRef.id) {
      secondaryRef.id = `${secondaryRef.tableName}_2`;
    }
    allRefs = [primaryRef, secondaryRef];
  } else {
    const commaParts = splitTopLevelCommas(effectiveFrom);
    if (commaParts.length === 2) {
      primaryRef = parseTableRef(commaParts[0]);
      if (!primaryRef && commaParts[0].includes('(')) {
        const d = extractDerivedAlias(commaParts[0]);
        leftDerivedSql = commaParts[0];
        primaryRef = { tableName: d.label, alias: d.alias, id: d.alias };
      }
      secondaryRef = parseTableRef(commaParts[1]);
      if (!secondaryRef && commaParts[1].includes('(')) {
        const d = extractDerivedAlias(commaParts[1]);
        rightDerivedSql = commaParts[1];
        secondaryRef = { tableName: d.label, alias: d.alias, id: d.alias };
      }
      if (!primaryRef || !secondaryRef) {
        return traceExplainFallback(runner, sql, startTime);
      }
      isSimpleJoin = true;
      joinTypeRaw = 'CROSS JOIN';
      joinParts = {
        leftSql: commaParts[0],
        rightSql: commaParts[1],
        joinKeyword: 'CROSS JOIN',
      };
      if (secondaryRef.id === primaryRef.id) {
        secondaryRef.id = `${secondaryRef.tableName}_2`;
      }
      allRefs = [primaryRef, secondaryRef];
    } else if (commaParts.length >= 3) {
      const parsedItems = commaParts.map(p => {
        const t = parseTableRef(p);
        if (t) return { ref: t, derivedSql: undefined as string | undefined };
        if (p.includes('(')) {
          const d = extractDerivedAlias(p);
          return { ref: { tableName: d.label, alias: d.alias, id: d.alias }, derivedSql: p };
        }
        return null;
      });
      if (parsedItems.some(x => !x)) {
        return traceExplainFallback(runner, sql, startTime);
      }
      const valid = parsedItems as { ref: TableRef; derivedSql?: string }[];
      joinChain = {
        baseRef: valid[0].ref,
        baseDerivedSql: valid[0].derivedSql,
        joins: valid.slice(1).map(v => ({
          joinKeyword: 'CROSS JOIN',
          tableRef: v.ref,
          derivedSql: v.derivedSql,
        })),
      };
      isMultiJoin = true;
      allRefs = valid.map(v => v.ref);
      chainDerivedSqls = valid.map(v => v.derivedSql);
      const seenIds = new Map<string, number>();
      for (const ref of allRefs) {
        const cnt = seenIds.get(ref.id) ?? 0;
        seenIds.set(ref.id, cnt + 1);
        if (cnt > 0) ref.id = `${ref.tableName}_${cnt + 1}`;
      }
      primaryRef = allRefs[0];
      secondaryRef = allRefs[1];
    } else {
      primaryRef = parseTableRef(effectiveFrom);
      if (!primaryRef) {
        const derivedInfo = extractDerivedAlias(effectiveFrom);
        isDerivedFrom = true;
        derivedFromLabel = derivedInfo.label;
        primaryRef = {
          tableName: derivedInfo.label,
          alias: derivedInfo.alias,
          id: derivedInfo.alias,
        };
      }
      allRefs = [primaryRef];
    }
  }

  const resolvedWhere = clauses.where
    ? substituteSelectAliases(clauses.where, clauses.select)
    : undefined;
  const resolvedHaving = clauses.having
    ? substituteSelectAliases(clauses.having, clauses.select)
    : undefined;
  const whereCols = extractColumnIdentifiers(resolvedWhere);
  const hasWindow =
    hasWindowFunction(clauses.select) || hasWindowFunction(clauses.qualify || '');
  const isGlobalAggregate =
    forceGlobalAggregate || (!resolvedGroupBy && hasNonWindowAggregate(clauses.select));

  const snapshotDerivedSource = async (
    fromSql: string,
    ref: TableRef,
    label: string,
    role: 'primary' | 'secondary'
  ): Promise<VizTable> => {
    const derivedRes = await runArrowQuery(
      runner,
      `SELECT (row_number() OVER () - 1) AS _viz_l_rid, * FROM ${fromSql} LIMIT ${MAX_VIZ_ROWS}`
    );
    let totalRowCount = derivedRes.rows.length;
    try {
      const cntRes = await runArrowQuery(runner, `SELECT COUNT(*) AS cnt FROM ${fromSql}`);
      totalRowCount = Number(cntRes.rows[0]?.[0] ?? derivedRes.rows.length);
    } catch {
      // Keep capped count
    }
    const ridIdx = derivedRes.columns.indexOf('_viz_l_rid');
    const visibleCols = derivedRes.columns.filter((_, i) => i !== ridIdx);
    const visibleTypes = derivedRes.columnTypes.filter((_, i) => i !== ridIdx);
    return {
      id: ref.id,
      label,
      role,
      sourceKind: 'view',
      columns: visibleCols,
      columnTypes: visibleTypes,
      rows: toVizRows(derivedRes.columns, derivedRes.rows, ref.id, ridIdx),
      totalRowCount,
      truncated: totalRowCount > MAX_VIZ_ROWS,
      hasRowId: false,
    };
  };

  try {
    const snapshots: VizTable[] = [];
    if (isDerivedFrom) {
      snapshots.push(await snapshotDerivedSource(effectiveFrom, primaryRef, derivedFromLabel, 'primary'));
    } else if (isMultiJoin) {
      for (let i = 0; i < allRefs.length; i++) {
        const role = i === 0 ? 'primary' : 'secondary';
        const dSql = chainDerivedSqls[i];
        if (dSql) {
          snapshots.push(await snapshotDerivedSource(dSql, allRefs[i], allRefs[i].tableName, role));
        } else {
          snapshots.push(await snapshotTable(runner, allRefs[i], role));
        }
      }
    } else {
      for (let i = 0; i < allRefs.length; i++) {
        const role = i === 0 ? 'primary' : 'secondary';
        if (i === 0 && leftDerivedSql) {
          snapshots.push(await snapshotDerivedSource(leftDerivedSql, allRefs[i], allRefs[i].tableName, role));
        } else if (i === 1 && rightDerivedSql) {
          snapshots.push(await snapshotDerivedSource(rightDerivedSql, allRefs[i], allRefs[i].tableName, role));
        } else {
          snapshots.push(await snapshotTable(runner, allRefs[i], role));
        }
      }
    }
    const primarySnapshot = snapshots[0];
    const secondarySnapshot = snapshots[1] ?? null;

    const { primaryHl, secondaryHl } = extractColumnsByTable(
      clauses.select,
      primaryRef,
      primarySnapshot.columns,
      secondaryRef,
      secondarySnapshot?.columns || []
    );

    const steps: TraceStep[] = [];
    const primarySubquery = isDerivedFrom
      ? `(SELECT (row_number() OVER () - 1) AS _viz_l_rid, * FROM ${effectiveFrom} LIMIT ${MAX_VIZ_ROWS}) AS ${quoteIdent(primaryRef.alias)}`
      : leftDerivedSql
      ? `(SELECT (row_number() OVER () - 1) AS _viz_l_rid, * FROM ${leftDerivedSql} LIMIT ${MAX_VIZ_ROWS}) AS ${quoteIdent(primaryRef.alias)}`
      : buildSnapshotSubquery(primaryRef, '_viz_l_rid', primarySnapshot.hasRowId !== false);
    let workingFromSql = primarySubquery;
    const joinLinks: JoinLink[] = [];
    let joinLeftCol: string | undefined;
    let joinRightCol: string | undefined;
    let isSemiOrAnti = false;

    // 1. FROM
    steps.push({
      id: 'FROM',
      title: 'Read source table' + (snapshots.length > 1 ? 's' : ''),
      badge: 'SOURCE',
      explanation:
        snapshots.length > 1
          ? `DuckDB starts by loading rows from ${allRefs.map(r => r.tableName).join(', ')}.`
          : `DuckDB starts by scanning rows from ${primaryRef.tableName}.`,
      activeSqlClause: `FROM ${clauses.from}`,
      sourceTables: snapshots,
    });

    // 2. LATERAL JOIN (1-to-many correlated fan-out per left row)
    if (isLateralJoin && lateralParts) {
      const latJoinType = normalizeJoinType(lateralParts.joinKeyword);
      const latOnSql = lateralParts.onCondition ? ` ON ${lateralParts.onCondition}` : '';
      const latFromSql = `${primarySubquery} ${latJoinType} LATERAL ${lateralParts.lateralSql}${latOnSql}`;

      const latRes = await runArrowQuery(
        runner,
        `SELECT ${quoteIdent(primaryRef.alias)}._viz_l_rid, * EXCLUDE (_viz_l_rid) FROM ${latFromSql}`
      );
      const visCols = latRes.columns.slice(1);
      const visTypes = latRes.columnTypes.slice(1);
      const matchedLeftRids = new Set<string>();
      const latRows: VizRow[] = latRes.rows.slice(0, MAX_VIZ_ROWS).map((r, idx) => {
        const lRid = r[0] !== null && r[0] !== undefined ? String(r[0]) : null;
        if (lRid !== null) matchedLeftRids.add(lRid);
        const values: Record<string, unknown> = {};
        visCols.forEach((col, cIdx) => {
          values[col] = r[cIdx + 1];
        });
        const sourceRids: Record<string, string[]> = lRid !== null ? { [primaryRef.id]: [lRid] } : {};
        return {
          rid: `${lRid ?? 'null'}|${idx}`,
          sourceRids,
          values,
          status: 'normal',
        };
      });

      const leftMarked: VizTable = {
        ...primarySnapshot,
        rows: primarySnapshot.rows.map(row => ({
          ...row,
          status: matchedLeftRids.has(row.rid) ? 'pass' : 'fail',
        })),
      };

      steps.push({
        id: 'JOIN',
        resultKind: 'result',
        title: `LATERAL join expanded ${primarySnapshot.rows.length} row${primarySnapshot.rows.length === 1 ? '' : 's'} into ${latRes.rows.length}`,
        badge: 'LATERAL',
        explanation:
          'Evaluates the correlated LATERAL subquery once for each left input row, fanning each row out into matching right-side results.',
        activeSqlClause: `LATERAL ${lateralParts.lateralSql}`,
        sourceTables: [leftMarked],
        resultTable: {
          id: 'joined',
          label: 'lateral joined rows',
          role: 'result',
          columns: visCols,
          columnTypes: visTypes,
          rows: latRows,
          totalRowCount: latRes.rows.length,
          truncated: latRes.rows.length > MAX_VIZ_ROWS,
        },
      });

      workingFromSql = latFromSql;
    }

    // 2A. Multi-table JOIN chain (3+ tables)
    if (isMultiJoin && joinChain) {
      const subqueries = allRefs.map((ref, idx) => {
        const dSql = chainDerivedSqls[idx];
        return dSql
          ? `(SELECT (row_number() OVER () - 1) AS _viz_rid_${idx}, * FROM ${dSql} LIMIT ${MAX_VIZ_ROWS}) AS ${quoteIdent(ref.alias)}`
          : buildSnapshotSubquery(ref, `_viz_rid_${idx}`, snapshots[idx].hasRowId !== false);
      });
      let chainFrom = subqueries[0];
      for (let j = 0; j < joinChain.joins.length; j++) {
        const link = joinChain.joins[j];
        const jType = normalizeJoinType(link.joinKeyword);
        const condSql = link.onCondition
          ? ` ON ${link.onCondition}`
          : link.usingCols
          ? ` USING (${link.usingCols.map(quoteIdent).join(', ')})`
          : '';
        chainFrom += ` ${jType} ${subqueries[j + 1]}${condSql}`;
      }

      const ridColsSql = allRefs.map(
        (ref, idx) => `${quoteIdent(ref.alias)}._viz_rid_${idx}`
      );
      const dataColsSql: string[] = [];
      const displayJoinCols: string[] = [];
      const joinedTypes: string[] = [];

      allRefs.forEach((ref, idx) => {
        const snap = snapshots[idx];
        snap.columns.forEach(c => {
          dataColsSql.push(`${quoteIdent(ref.alias)}.${quoteIdent(c)} AS ${quoteIdent(`t${idx}__${c}`)}`);
          displayJoinCols.push(`${ref.alias}.${c}`);
        });
        joinedTypes.push(...(snap.columnTypes || []));
      });

      const joinRes = await runArrowQuery(
        runner,
        `SELECT ${[...ridColsSql, ...dataColsSql].join(', ')} FROM ${chainFrom}`
      );

      const matchedByTable: Set<string>[] = allRefs.map(() => new Set<string>());
      const joinedRows: VizRow[] = [];

      joinRes.rows.forEach((r, rowIdx) => {
        const rids = allRefs.map((_, idx) =>
          r[idx] !== null && r[idx] !== undefined ? String(r[idx]) : null
        );
        const sourceRids: Record<string, string[]> = {};
        rids.forEach((ridVal, idx) => {
          if (ridVal !== null) {
            matchedByTable[idx].add(ridVal);
            sourceRids[allRefs[idx].id] = [ridVal];
          }
        });

        const values: Record<string, unknown> = {};
        displayJoinCols.forEach((colName, cIdx) => {
          values[colName] = r[allRefs.length + cIdx];
        });

        joinedRows.push({
          rid: `${rids.map(x => x ?? 'null').join('|')}|${rowIdx}`,
          sourceRids,
          values,
          status: 'normal',
        });
      });

      const markedSources: VizTable[] = snapshots.map((snap, idx) => ({
        ...snap,
        rows: snap.rows.map(row => ({
          ...row,
          status: matchedByTable[idx].has(row.rid) ? 'pass' : 'fail',
        })),
      }));

      steps.push({
        id: 'JOIN',
        resultKind: 'result',
        title: `Join ${allRefs.length} tables (${joinedRows.length} row${joinedRows.length === 1 ? '' : 's'})`,
        badge: 'JOIN',
        explanation: `Combines ${allRefs.map(r => r.tableName).join(' → ')} step-by-step according to each JOIN condition.`,
        activeSqlClause: `FROM ${clauses.from}`,
        sourceTables: markedSources,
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

      workingFromSql = chainFrom;
    }

    // 2B. 2-table JOIN (INNER, LEFT, RIGHT, FULL, CROSS, USING, NATURAL, SEMI, ANTI, ASOF)
    if (isSimpleJoin && secondaryRef && secondarySnapshot && joinParts) {
      const joinTypeSql = normalizeJoinType(joinTypeRaw);
      const isSemi = joinTypeSql === 'SEMI JOIN';
      const isAnti = joinTypeSql === 'ANTI JOIN';
      const isNatural = joinTypeSql.startsWith('NATURAL');
      isSemiOrAnti = isSemi || isAnti;

      const onSql = joinParts.onCondition || '';
      const usingCols = joinParts.usingCols;
      const condSql = onSql
        ? ` ON ${onSql}`
        : usingCols && usingCols.length > 0
        ? ` USING (${usingCols.map(quoteIdent).join(', ')})`
        : '';

      const secondarySubquery = rightDerivedSql
        ? `(SELECT (row_number() OVER () - 1) AS _viz_r_rid, * FROM ${rightDerivedSql} LIMIT ${MAX_VIZ_ROWS}) AS ${quoteIdent(secondaryRef.alias)}`
        : buildSnapshotSubquery(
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

      const sharedNaturalCols = isNatural
        ? primarySnapshot.columns.filter(c => secondarySnapshot.columns.includes(c))
        : [];
      const extractedOn = extractJoinColsFromOn(onSql);
      const leftCol = usingCols?.[0] ?? sharedNaturalCols[0] ?? extractedOn.leftCol;
      const rightCol = usingCols?.[0] ?? sharedNaturalCols[0] ?? extractedOn.rightCol;
      joinLeftCol = leftCol;
      joinRightCol = rightCol;

      if (isSemiOrAnti) {
        const semiJoinSql = `SELECT ${quoteIdent(primaryRef.alias)}._viz_l_rid, ${lColsPrefixed.join(', ')} FROM ${primarySubquery} ${joinTypeSql} ${secondarySubquery}${condSql}`;
        const semiRes = await runArrowQuery(runner, semiJoinSql);

        const keptLeftRids = new Set<string>();
        const joinedRows: VizRow[] = [];
        const displayJoinCols = primarySnapshot.columns.map(c => `${primaryRef.alias}.${c}`);

        semiRes.rows.forEach((r, idx) => {
          const lRid = r[0] !== null && r[0] !== undefined ? String(r[0]) : null;
          if (lRid !== null) keptLeftRids.add(lRid);
          const values: Record<string, unknown> = {};
          displayJoinCols.forEach((colName, cIdx) => {
            values[colName] = r[cIdx + 1];
          });
          joinedRows.push({
            rid: `${lRid ?? 'null'}|${idx}`,
            sourceRids: lRid !== null ? { [primaryRef.id]: [lRid] } : {},
            values,
            status: 'normal',
          });
        });

        // Also compute matching pairs for visual match cords between left and right slabs
        const matchedRightRids = new Set<string>();
        try {
          const probeRes = await runArrowQuery(
            runner,
            `SELECT ${quoteIdent(primaryRef.alias)}._viz_l_rid, ${quoteIdent(secondaryRef.alias)}._viz_r_rid FROM ${primarySubquery} INNER JOIN ${secondarySubquery}${condSql}`
          );
          for (const pr of probeRes.rows) {
            const lRid = pr[0] !== null && pr[0] !== undefined ? String(pr[0]) : null;
            const rRid = pr[1] !== null && pr[1] !== undefined ? String(pr[1]) : null;
            if (lRid !== null && rRid !== null) {
              matchedRightRids.add(rRid);
              joinLinks.push({
                leftTableId: primaryRef.id,
                leftRid: lRid,
                leftKeyVal: undefined,
                rightTableId: secondaryRef.id,
                rightRid: rRid,
                rightKeyVal: undefined,
                matched: true,
              });
            }
          }
        } catch {
          // Optional match cords only
        }

        const leftMarked: VizTable = {
          ...primarySnapshot,
          highlightedColumns: leftCol ? [leftCol] : undefined,
          rows: primarySnapshot.rows.map(row => ({
            ...row,
            status: keptLeftRids.has(row.rid) ? 'pass' : 'fail',
          })),
        };
        const rightMarked: VizTable = {
          ...secondarySnapshot,
          highlightedColumns: rightCol ? [rightCol] : undefined,
          rows: secondarySnapshot.rows.map(row => ({
            ...row,
            status: matchedRightRids.has(row.rid) ? 'pass' : 'normal',
          })),
        };

        steps.push({
          id: 'JOIN',
          resultKind: 'result',
          title: isSemi
            ? `SEMI JOIN kept ${joinedRows.length} matching left row${joinedRows.length === 1 ? '' : 's'}`
            : `ANTI JOIN kept ${joinedRows.length} unmatched left row${joinedRows.length === 1 ? '' : 's'}`,
          badge: isSemi ? 'SEMI JOIN' : 'ANTI JOIN',
          explanation: isSemi
            ? `Keeps rows from ${primaryRef.tableName} that have at least one match in ${secondaryRef.tableName}, without duplicating or adding right-side columns.`
            : `Keeps rows from ${primaryRef.tableName} that have NO match in ${secondaryRef.tableName}.`,
          activeSqlClause: `${joinParts.joinKeyword} ${joinParts.rightSql}${condSql}`,
          sourceTables: [leftMarked, rightMarked],
          joinLinks,
          joinLeftCol,
          joinRightCol,
          resultTable: {
            id: 'joined',
            label: isSemi ? 'semi-joined rows' : 'anti-joined rows',
            role: 'result',
            columns: displayJoinCols,
            columnTypes: primarySnapshot.columnTypes,
            rows: joinedRows.slice(0, MAX_VIZ_ROWS),
            totalRowCount: joinedRows.length,
            truncated: joinedRows.length > MAX_VIZ_ROWS,
          },
        });

        workingFromSql = `${primarySubquery} ${joinTypeSql} ${secondarySubquery}${condSql}`;
      } else {
        const joinSql = `SELECT ${quoteIdent(primaryRef.alias)}._viz_l_rid, ${quoteIdent(secondaryRef.alias)}._viz_r_rid, ${[
          ...lColsPrefixed,
          ...rColsPrefixed,
        ].join(', ')} FROM ${primarySubquery} ${joinTypeSql} ${secondarySubquery}${condSql}`;

        const joinRes = await runArrowQuery(runner, joinSql);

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
          explanation: `Combines ${primaryRef.tableName} and ${secondaryRef.tableName}${condSql ? ` (${condSql.trim()})` : ''}. Unmatched rows are ${joinTypeSql.startsWith('INNER') || joinTypeSql === 'NATURAL JOIN' ? 'dropped' : 'kept with NULLs'}.`,
          activeSqlClause: `${joinParts.joinKeyword} ${joinParts.rightSql}${condSql}`,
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

        workingFromSql = `${primarySubquery} ${joinTypeSql} ${secondarySubquery}${condSql}`;
      }
    }

    const activeRefs = isSemiOrAnti ? [primaryRef] : allRefs;
    const ridExpr = isMultiJoin
      ? allRefs
          .map((ref, idx) => `COALESCE(CAST(${quoteIdent(ref.alias)}._viz_rid_${idx} AS VARCHAR), 'null')`)
          .join(` || '|' || `)
      : isSimpleJoin && !isSemiOrAnti
      ? `COALESCE(CAST(${quoteIdent(primaryRef.alias)}._viz_l_rid AS VARCHAR), 'null') || '|' || COALESCE(CAST(${quoteIdent(secondaryRef!.alias)}._viz_r_rid AS VARCHAR), 'null')`
      : `CAST(${quoteIdent(primaryRef.alias)}._viz_l_rid AS VARCHAR)`;

    // 3. WHERE
    if (clauses.where && resolvedWhere) {
      const whereColsSelect = isMultiJoin
        ? allRefs
            .flatMap((ref, idx) =>
              snapshots[idx].columns.map(
                c => `${quoteIdent(ref.alias)}.${quoteIdent(c)} AS ${quoteIdent(`${ref.alias}.${c}`)}`
              )
            )
            .join(', ')
        : isSimpleJoin && !isSemiOrAnti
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
        `SELECT ${ridExpr} AS _viz_rid, COALESCE((${resolvedWhere}), false) AS _viz_pass, ${whereColsSelect} FROM ${workingFromSql}`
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
          sourceRids: parseMultiSourceRids(rid, activeRefs),
          values,
          status: Boolean(r[1]) ? 'pass' : 'fail',
        };
      });

      const passCount = whereRes.rows.filter(r => Boolean(r[1])).length;
      const failCount = whereRes.rows.length - passCount;
      const highlightedWhereCols =
        isSimpleJoin || isMultiJoin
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
            id: isSimpleJoin || isMultiJoin ? 'joined' : primaryRef.id,
            label: isSimpleJoin || isMultiJoin ? 'joined rows' : primarySnapshot.label,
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
    if (resolvedGroupBy || isGlobalAggregate) {
      const whereFilter = resolvedWhere ? ` WHERE ${resolvedWhere}` : '';
      const baseSources = snapshots;

      if (isGlobalAggregate && !resolvedGroupBy) {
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
          explanation: 'No non-aggregate grouping columns were specified, so DuckDB folds all matching rows into a single aggregate bucket.',
          activeSqlClause: clauses.groupBy ? `GROUP BY ${clauses.groupBy}` : clauses.select,
          sourceTables: baseSources,
          buckets: collectedBuckets,
        });
      } else if (resolvedGroupBy) {
        const isGroupingSet = isGroupingSetClause(resolvedGroupBy);
        const groupSelectExpr = isGroupingSet
          ? extractGroupingSetColumns(resolvedGroupBy).join(', ')
          : resolvedGroupBy;

        const groupRes = await runArrowQuery(
          runner,
          `SELECT ${groupSelectExpr}, LIST(${ridExpr}) AS _viz_rids FROM ${workingFromSql}${whereFilter} GROUP BY ${resolvedGroupBy}`
        );
        const groupCols = groupRes.columns.slice(0, -1);

        let passingGroupKeys: Set<string> | null = null;
        if (clauses.having && resolvedHaving) {
          const havingRes = await runArrowQuery(
            runner,
            `SELECT ${groupSelectExpr} FROM ${workingFromSql}${whereFilter} GROUP BY ${resolvedGroupBy} HAVING ${resolvedHaving}`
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
          const allNull = groupCols.every((_, i) => r[i] === null || r[i] === undefined);
          return {
            groupKey:
              isGroupingSet && allNull
                ? 'ALL (grand total)'
                : groupCols.map((_, i) => `${r[i] ?? 'NULL'}`).join(' · '),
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

    // 5. WINDOW & QUALIFY (evaluated after WHERE / GROUP BY / HAVING, before final SELECT projection)
    const whereClauseSql = resolvedWhere ? ` WHERE ${resolvedWhere}` : '';
    const groupClauseSql = resolvedGroupBy ? ` GROUP BY ${resolvedGroupBy}` : '';
    const havingClauseSql = resolvedHaving ? ` HAVING ${resolvedHaving}` : '';
    const windowClauseSql = clauses.windowClause ? ` WINDOW ${clauses.windowClause}` : '';
    const qualifyClauseSql = clauses.qualify ? ` QUALIFY ${clauses.qualify}` : '';

    if (hasWindow) {
      const qualifyWinExpr =
        !hasWindowFunction(clauses.select) && clauses.qualify
          ? extractFirstWindowExpr(clauses.qualify)
          : null;
      const winSelectExpr = qualifyWinExpr
        ? `${clauses.select}, (${qualifyWinExpr}) AS _window_val`
        : clauses.select;

      const winSql = !resolvedGroupBy && !isGlobalAggregate
        ? `SELECT ${ridExpr} AS _viz_src_rid, ${winSelectExpr} FROM ${workingFromSql}${whereClauseSql}${windowClauseSql}`
        : `SELECT ${winSelectExpr} FROM ${workingFromSql}${whereClauseSql}${groupClauseSql}${havingClauseSql}${windowClauseSql}`;

      const winRes = await runArrowQuery(runner, winSql);
      const hasRidCol = winRes.columns[0] === '_viz_src_rid';
      const hiddenIdxs = new Set<number>();
      winRes.columns.forEach((c, idx) => {
        if (c === '_viz_src_rid' || c === '_viz_l_rid' || c === '_viz_r_rid' || c.startsWith('_viz_rid_')) {
          hiddenIdxs.add(idx);
        }
      });
      const visCols = winRes.columns.filter((_, idx) => !hiddenIdxs.has(idx));
      const visTypes = winRes.columnTypes.filter((_, idx) => !hiddenIdxs.has(idx));

      const seenRids = new Map<string, number>();
      const winRows: VizRow[] = winRes.rows.slice(0, MAX_VIZ_ROWS).map((r, rowIdx) => {
        const srcRidStr = hasRidCol ? String(r[0] ?? rowIdx) : String(rowIdx);
        const occ = seenRids.get(srcRidStr) ?? 0;
        seenRids.set(srcRidStr, occ + 1);
        const values: Record<string, unknown> = {};
        let vIdx = 0;
        winRes.columns.forEach((_, idx) => {
          if (!hiddenIdxs.has(idx)) values[visCols[vIdx++]] = r[idx];
        });
        return {
          rid: occ === 0 ? srcRidStr : `${srcRidStr}~${occ}`,
          sourceRids: hasRidCol ? parseMultiSourceRids(srcRidStr, activeRefs) : {},
          values,
          status: 'normal',
        };
      });

      const winResultTable: VizTable = {
        id: 'windowed',
        label: 'windowed rows',
        role: 'result',
        columns: visCols,
        columnTypes: visTypes,
        rows: winRows,
        totalRowCount: winRes.rows.length,
        truncated: winRes.rows.length > MAX_VIZ_ROWS,
      };

      const winClauseDisplay =
        extractFirstWindowExpr(clauses.select) ??
        qualifyWinExpr ??
        clauses.qualify ??
        clauses.select;

      steps.push({
        id: 'WINDOW',
        resultKind: 'result',
        title: `Compute window function across ${winRes.rows.length} row${winRes.rows.length === 1 ? '' : 's'}`,
        badge: 'WINDOW',
        explanation:
          'Evaluates OVER (...) partitions and ordering for every row without collapsing rows like GROUP BY does.',
        activeSqlClause: winClauseDisplay,
        sourceTables: snapshots,
        joinLinks: joinLinks.length > 0 ? joinLinks : undefined,
        joinLeftCol,
        joinRightCol,
        resultColTones: visCols.map((c, idx) =>
          c === '_window_val' || idx === visCols.length - 1 ? 'c' : 'a'
        ),
        buckets: collectedBuckets.length > 0 ? collectedBuckets : undefined,
        resultTable: winResultTable,
      });
    }

    if (clauses.qualify) {
      const qualifyHasInlineWindow = hasWindowFunction(clauses.qualify);
      const qualifyWinExpr =
        !hasWindowFunction(clauses.select) && qualifyHasInlineWindow
          ? extractFirstWindowExpr(clauses.qualify)
          : null;
      const qualSelectExpr = qualifyWinExpr
        ? `${clauses.select}, (${qualifyWinExpr}) AS _window_val`
        : clauses.select;

      const qualRidExpr = !resolvedGroupBy && !isGlobalAggregate ? ridExpr : `'0'`;
      const qualProbeSql = qualifyHasInlineWindow
        ? `SELECT ${qualRidExpr} AS _viz_rid, COALESCE((${clauses.qualify}), false) AS _viz_pass, ${qualSelectExpr} FROM ${workingFromSql}${whereClauseSql}${groupClauseSql}${havingClauseSql}${windowClauseSql}`
        : `SELECT _viz_rid, COALESCE((${clauses.qualify}), false) AS _viz_pass, * EXCLUDE (_viz_rid) FROM (SELECT ${qualRidExpr} AS _viz_rid, ${qualSelectExpr} FROM ${workingFromSql}${whereClauseSql}${groupClauseSql}${havingClauseSql}${windowClauseSql}) AS _viz_qual_src`;

      const qualRes = await runArrowQuery(runner, qualProbeSql);
      const qDataCols = qualRes.columns.slice(2);
      const qDataTypes = qualRes.columnTypes.slice(2);

      const evaluatedQualRows: VizRow[] = qualRes.rows.slice(0, MAX_VIZ_ROWS).map((r, idx) => {
        const rid = !resolvedGroupBy && !isGlobalAggregate ? String(r[0]) : String(idx);
        const values: Record<string, unknown> = {};
        qDataCols.forEach((col, i) => {
          values[col] = r[i + 2];
        });
        return {
          rid: `${rid}~${idx}`,
          sourceRids:
            !resolvedGroupBy && !isGlobalAggregate
              ? parseMultiSourceRids(String(r[0]), activeRefs)
              : {},
          values,
          status: Boolean(r[1]) ? 'pass' : 'fail',
        };
      });

      const passCount = qualRes.rows.filter(r => Boolean(r[1])).length;
      const failCount = qualRes.rows.length - passCount;

      steps.push({
        id: 'QUALIFY',
        title: `Filter window results (${passCount} pass, ${failCount} dropped)`,
        badge: 'QUALIFY',
        explanation: `Evaluates "${clauses.qualify}" after window functions are computed, keeping only matching rows.`,
        activeSqlClause: `QUALIFY ${clauses.qualify}`,
        sourceTables: [
          {
            id: 'windowed',
            label: 'windowed rows',
            role: 'primary',
            columns: qDataCols,
            columnTypes: qDataTypes,
            rows: evaluatedQualRows,
            highlightedColumns: qDataCols.includes('_window_val') ? ['_window_val'] : undefined,
            totalRowCount: qualRes.rows.length,
            truncated: qualRes.rows.length > MAX_VIZ_ROWS,
          },
        ],
      });
    }

    // 6. SELECT / DISTINCT / ORDER BY / LIMIT with row-level lineage
    const buildResultWithLineage = async (
      plainSql: string,
      orderClause?: string,
      limitClause?: string
    ): Promise<VizTable> => {
      const orderPart = orderClause ? ` ORDER BY ${orderClause}` : '';
      const limitPart = limitClause ? ` LIMIT ${limitClause}` : '';

      if (!resolvedGroupBy && !isGlobalAggregate && !clauses.isDistinct) {
        try {
          const instRes = await runArrowQuery(
            runner,
            `SELECT ${ridExpr} AS _viz_src_rid, ${clauses.select} FROM ${workingFromSql}${whereClauseSql}${windowClauseSql}${qualifyClauseSql}${orderPart}${limitPart}`
          );
          const hiddenIdxs = new Set<number>();
          instRes.columns.forEach((c, idx) => {
            if (
              c === '_viz_src_rid' ||
              c === '_viz_l_rid' ||
              c === '_viz_r_rid' ||
              c.startsWith('_viz_rid_')
            ) {
              hiddenIdxs.add(idx);
            }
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
              sourceRids: parseMultiSourceRids(srcRidStr, activeRefs),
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
          const src: Record<string, string[]> = {};
          for (const mr of matchedBucket.memberRids) {
            const parsed = parseMultiSourceRids(mr, activeRefs);
            for (const [k, ids] of Object.entries(parsed)) {
              src[k] = [...(src[k] || []), ...ids];
            }
          }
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
    }${clauses.having ? ` HAVING ${clauses.having}` : ''}${
      clauses.windowClause ? ` WINDOW ${clauses.windowClause}` : ''
    }${clauses.qualify ? ` QUALIFY ${clauses.qualify}` : ''}`;
    const distinctKeyword = clauses.distinctOn
      ? `DISTINCT ON (${clauses.distinctOn}) `
      : clauses.isDistinct
      ? 'DISTINCT '
      : '';
    const selectNoDistinctSql = `SELECT ${clauses.select} FROM ${clauses.from}${clauseTail}`;
    const selectWithDistinctSql = `SELECT ${distinctKeyword}${clauses.select} FROM ${clauses.from}${clauseTail}${
      clauses.distinctOn && clauses.orderBy ? ` ORDER BY ${clauses.orderBy}` : ''
    }`;
    const preLimitSql = `${
      clauses.distinctOn && clauses.orderBy
        ? selectWithDistinctSql
        : `${selectWithDistinctSql}${clauses.orderBy ? ` ORDER BY ${clauses.orderBy}` : ''}`
    }`;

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

    const selectSourceHighlighted: VizTable[] = snapshots.map((snap, idx) =>
      idx === 0
        ? { ...snap, highlightedColumns: primaryHl }
        : idx === 1
        ? { ...snap, highlightedColumns: secondaryHl }
        : snap
    );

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

    const hasAggFilter = hasAggregateFilter(clauses.select);
    pushProjectionStep(
      'SELECT',
      `Project ${preDistinctResultTable.columns.length} column${preDistinctResultTable.columns.length === 1 ? '' : 's'}`,
      'PROJECT',
      hasAggFilter
        ? `Evaluates expressions—including conditional aggregate FILTER (WHERE ...) clauses—and projects the columns listed in SELECT (${clauses.select}).`
        : `Evaluates expressions and keeps only the columns listed in SELECT (${clauses.select}).`,
      `SELECT ${clauses.select}`,
      preDistinctResultTable
    );

    if (clauses.isDistinct) {
      const beforeCnt = preDistinctResultTable.totalRowCount ?? preDistinctResultTable.rows.length;
      const afterCnt = distinctResultTable.totalRowCount ?? distinctResultTable.rows.length;
      pushProjectionStep(
        'DISTINCT',
        clauses.distinctOn
          ? `Keep first row per (${clauses.distinctOn}) (${beforeCnt} → ${afterCnt})`
          : `Remove duplicates (${beforeCnt} → ${afterCnt} unique)`,
        'DEDUP',
        clauses.distinctOn
          ? `Deduplicates rows using DISTINCT ON (${clauses.distinctOn}), keeping one row per distinct key.`
          : 'Eliminates duplicate rows from the projected output so each distinct combination appears once.',
        `SELECT ${distinctKeyword}${clauses.select}`,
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
