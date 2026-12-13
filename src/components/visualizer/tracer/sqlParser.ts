import {
  splitTopLevelCommas,
  stripLeadingComments,
  stripTrailingSemicolons,
  tokenizeSql,
  unquoteIdent,
} from './sqlScanner';
import type {
  ColumnTone,
  ParsedClauses,
  ParsedCteDef,
  ParsedWithQuery,
  TableRef,
} from './types';

export const SQL_KEYWORDS = new Set([
  'SELECT', 'DISTINCT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL',
  'AS', 'ON', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS',
  'GROUP', 'BY', 'HAVING', 'ORDER', 'ASC', 'DESC', 'LIMIT', 'OFFSET',
  'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'TRUE', 'FALSE', 'LIKE', 'ILIKE',
  'BETWEEN', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'ROUND', 'COALESCE', 'CAST',
]);

/**
 * Parses a top-level WITH [RECURSIVE] cte1 AS (...), cte2 AS (...) <main_query> statement
 * using the canonical token stream.
 */
export function parseWithCtes(rawSql: string): ParsedWithQuery | null {
  const clean = stripLeadingComments(stripTrailingSemicolons(rawSql));
  const tokens = tokenizeSql(clean);
  if (tokens.length === 0 || tokens[0].kind !== 'word' || tokens[0].upper !== 'WITH') {
    return null;
  }

  let idx = 1;
  let isRecursive = false;
  if (tokens[idx]?.kind === 'word' && tokens[idx].upper === 'RECURSIVE') {
    isRecursive = true;
    idx++;
  }

  const ctes: ParsedCteDef[] = [];

  const skipParenGroup = (openIdx: number): number => {
    const openDepth = tokens[openIdx].depth;
    for (let j = openIdx + 1; j < tokens.length; j++) {
      if (tokens[j].kind === 'punct' && tokens[j].text === ')' && tokens[j].depth === openDepth) {
        return j;
      }
    }
    return -1;
  };

  while (idx < tokens.length) {
    const nameTok = tokens[idx];
    if (!nameTok || (nameTok.kind !== 'word' && nameTok.kind !== 'quoted')) return null;
    const defStart = nameTok.start;
    const name = unquoteIdent(nameTok.text);
    idx++;

    // Optional column list: cte(a, b)
    if (tokens[idx]?.kind === 'punct' && tokens[idx].text === '(') {
      const closeIdx = skipParenGroup(idx);
      if (closeIdx === -1) return null;
      idx = closeIdx + 1;
    }

    // AS [NOT] [MATERIALIZED]
    if (tokens[idx]?.kind !== 'word' || tokens[idx].upper !== 'AS') return null;
    idx++;
    if (tokens[idx]?.kind === 'word' && tokens[idx].upper === 'NOT') idx++;
    if (tokens[idx]?.kind === 'word' && tokens[idx].upper === 'MATERIALIZED') idx++;

    // Body (...)
    if (tokens[idx]?.kind !== 'punct' || tokens[idx].text !== '(') return null;
    const bodyOpen = tokens[idx];
    const bodyCloseIdx = skipParenGroup(idx);
    if (bodyCloseIdx === -1) return null;
    const bodyClose = tokens[bodyCloseIdx];

    const bodySql = clean.slice(bodyOpen.end, bodyClose.start).trim();
    const rawDef = clean.slice(defStart, bodyClose.end).trim();
    ctes.push({ name, bodySql, rawDef });

    idx = bodyCloseIdx + 1;
    if (tokens[idx]?.kind === 'punct' && tokens[idx].text === ',') {
      idx++;
      continue;
    }
    break;
  }

  if (ctes.length === 0 || idx >= tokens.length) return null;
  const mainSql = clean.slice(tokens[idx].start).trim();
  if (!mainSql) return null;
  return { isRecursive, ctes, mainSql };
}

/**
 * Splits a single SELECT statement into top-level clauses using the canonical token stream.
 */
export function splitSelectClauses(sql: string): ParsedClauses | null {
  const clean = stripTrailingSemicolons(sql);
  const tokens = tokenizeSql(clean);
  const positions: { kw: string; start: number; end: number }[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.depth !== 0 || t.kind !== 'word') continue;
    const next = tokens[i + 1];

    if (
      t.upper === 'SELECT' ||
      t.upper === 'FROM' ||
      t.upper === 'WHERE' ||
      t.upper === 'HAVING' ||
      t.upper === 'WINDOW' ||
      t.upper === 'QUALIFY' ||
      t.upper === 'LIMIT'
    ) {
      positions.push({ kw: t.upper, start: t.start, end: t.end });
    } else if (
      (t.upper === 'GROUP' || t.upper === 'ORDER') &&
      next?.depth === 0 &&
      next.kind === 'word' &&
      next.upper === 'BY'
    ) {
      positions.push({ kw: `${t.upper} BY`, start: t.start, end: next.end });
      i++;
    }
  }

  const selectPos = positions.find(p => p.kw === 'SELECT');
  const fromPos = positions.find(p => p.kw === 'FROM');
  if (!selectPos || !fromPos) return null;

  const getSlice = (kw: string): string | undefined => {
    const idx = positions.findIndex(p => p.kw === kw);
    if (idx === -1) return undefined;
    const start = positions[idx].end;
    const end = idx + 1 < positions.length ? positions[idx + 1].start : clean.length;
    return clean.slice(start, end).trim();
  };

  let selectExpr = getSlice('SELECT') || '';
  let isDistinct = false;
  let distinctOn: string | undefined;
  const distinctOnMatch = selectExpr.match(/^DISTINCT\s+ON\s*\(([^)]+)\)\s+([\s\S]+)$/i);
  if (distinctOnMatch) {
    isDistinct = true;
    distinctOn = distinctOnMatch[1].trim();
    selectExpr = distinctOnMatch[2].trim();
  } else {
    const distinctMatch = selectExpr.match(/^DISTINCT\s+([\s\S]+)$/i);
    if (distinctMatch) {
      isDistinct = true;
      selectExpr = distinctMatch[1].trim();
    }
  }

  return {
    select: selectExpr,
    isDistinct,
    distinctOn,
    from: getSlice('FROM') || '',
    where: getSlice('WHERE'),
    groupBy: getSlice('GROUP BY'),
    having: getSlice('HAVING'),
    windowClause: getSlice('WINDOW'),
    qualify: getSlice('QUALIFY'),
    orderBy: getSlice('ORDER BY'),
    limit: getSlice('LIMIT'),
  };
}

export function parseCreateTableAsStatement(
  sql: string
): { tableName: string; selectSql: string } | null {
  const clean = stripLeadingComments(stripTrailingSemicolons(sql));
  const m = clean.match(
    /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:TEMP|TEMPORARY)\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?("?[a-zA-Z_][a-zA-Z0-9_."]*"?)\s+AS\s+([\s\S]+)$/i
  );
  if (!m) return null;
  return {
    tableName: m[1].replace(/"/g, '').trim(),
    selectSql: m[2].trim(),
  };
}

export function parseCreateViewStatement(sql: string): { viewName: string; selectSql: string } | null {
  const clean = stripLeadingComments(stripTrailingSemicolons(sql));
  const m = clean.match(
    /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:TEMP|TEMPORARY)\s+)?VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?("?[a-zA-Z_][a-zA-Z0-9_."]*"?)(?:\s*\([^)]*\))?\s+AS\s+([\s\S]+)$/i
  );
  if (!m) return null;
  return {
    viewName: m[1].replace(/"/g, '').trim(),
    selectSql: m[2].trim(),
  };
}

export function extractReferencedTables(sql: string): string[] {
  const tokens = tokenizeSql(sql);
  const found: string[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind !== 'word' || (t.upper !== 'FROM' && t.upper !== 'JOIN')) continue;
    const next = tokens[i + 1];
    if (!next || (next.kind !== 'word' && next.kind !== 'quoted')) continue;

    // Support schema.table
    let raw = unquoteIdent(next.text);
    if (tokens[i + 2]?.kind === 'punct' && tokens[i + 2].text === '.' && tokens[i + 3]) {
      raw = `${raw}.${unquoteIdent(tokens[i + 3].text)}`;
    }
    const low = raw.toLowerCase();
    if (!raw || SQL_KEYWORDS.has(raw.toUpperCase()) || seen.has(low)) continue;
    seen.add(low);
    found.push(raw);
  }
  return found;
}

export function extractColumnIdentifiers(expr: string | undefined): Set<string> {
  const out = new Set<string>();
  if (!expr) return out;
  for (const tok of tokenizeSql(expr)) {
    if (tok.kind === 'word' && !SQL_KEYWORDS.has(tok.upper)) {
      out.add(tok.text);
    } else if (tok.kind === 'quoted') {
      out.add(unquoteIdent(tok.text));
    }
  }
  return out;
}

/**
 * Extracts columns per table alias/name so `o.id` only highlights `id` on `o` and not on `c`.
 */
export function extractColumnsByTable(
  selectExpr: string,
  primaryRef: TableRef,
  primaryCols: string[],
  secondaryRef: TableRef | null,
  secondaryCols: string[]
): { primaryHl: string[]; secondaryHl: string[] } {
  const tokens = tokenizeSql(selectExpr);

  // Handle SELECT * or SELECT * EXCLUDE (a, b)
  if (tokens[0]?.kind === 'punct' && tokens[0].text === '*') {
    const excluded = new Set<string>();
    const excIdx = tokens.findIndex(t => t.kind === 'word' && t.upper === 'EXCLUDE');
    if (excIdx !== -1) {
      for (let i = excIdx + 1; i < tokens.length; i++) {
        if (tokens[i].kind === 'word' || tokens[i].kind === 'quoted') {
          excluded.add(unquoteIdent(tokens[i].text).toLowerCase());
        }
      }
    }
    return {
      primaryHl: primaryCols.filter(c => !excluded.has(c.toLowerCase())),
      secondaryHl: secondaryCols.filter(c => !excluded.has(c.toLowerCase())),
    };
  }

  const pSet = new Set<string>();
  const sSet = new Set<string>();
  const pNames = new Set([primaryRef.alias.toLowerCase(), primaryRef.tableName.toLowerCase()]);
  const sNames = secondaryRef
    ? new Set([secondaryRef.alias.toLowerCase(), secondaryRef.tableName.toLowerCase()])
    : new Set<string>();
  const pColByLow = new Map(primaryCols.map(c => [c.toLowerCase(), c]));
  const sColByLow = new Map(secondaryCols.map(c => [c.toLowerCase(), c]));

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    // Skip alias targets after AS
    if (tok.kind === 'word' && tok.upper === 'AS') {
      i++;
      continue;
    }

    // Qualified ref: alias.col or alias.*
    if (
      (tok.kind === 'word' || tok.kind === 'quoted') &&
      tokens[i + 1]?.kind === 'punct' &&
      tokens[i + 1].text === '.' &&
      tokens[i + 2]
    ) {
      const tbl = unquoteIdent(tok.text).toLowerCase();
      const colTok = tokens[i + 2];
      const col = colTok.text === '*' ? '*' : unquoteIdent(colTok.text);
      if (pNames.has(tbl)) {
        if (col === '*') primaryCols.forEach(c => pSet.add(c));
        else pSet.add(pColByLow.get(col.toLowerCase()) ?? col);
      } else if (sNames.has(tbl)) {
        if (col === '*') secondaryCols.forEach(c => sSet.add(c));
        else sSet.add(sColByLow.get(col.toLowerCase()) ?? col);
      }
      i += 2;
      continue;
    }

    // Unqualified identifier
    if ((tok.kind === 'word' && !SQL_KEYWORDS.has(tok.upper)) || tok.kind === 'quoted') {
      const id = unquoteIdent(tok.text).toLowerCase();
      const pMatch = pColByLow.get(id);
      const sMatch = sColByLow.get(id);
      if (pMatch) pSet.add(pMatch);
      if (sMatch) sSet.add(sMatch);
    }
  }

  return { primaryHl: Array.from(pSet), secondaryHl: Array.from(sSet) };
}

export function inferResultColumnTones(
  selectExpr: string,
  resultCols: string[],
  primaryRef: TableRef,
  primaryCols: string[],
  secondaryRef: TableRef | null,
  secondaryCols: string[]
): ColumnTone[] {
  const pNames = new Set([primaryRef.alias.toLowerCase(), primaryRef.tableName.toLowerCase()]);
  const sNames = secondaryRef
    ? new Set([secondaryRef.alias.toLowerCase(), secondaryRef.tableName.toLowerCase()])
    : new Set<string>();
  const pColSet = new Set(primaryCols.map(c => c.toLowerCase()));
  const sColSet = new Set(secondaryCols.map(c => c.toLowerCase()));

  const items = splitTopLevelCommas(selectExpr);
  if (items.length === resultCols.length) {
    return items.map(item => {
      const exprOnly = item.replace(/\bAS\s+(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*$/i, '').trim();
      if (
        /\b(COUNT|SUM|AVG|MIN|MAX|STRING_AGG|MEDIAN|STDDEV|CASE)\b/i.test(exprOnly) ||
        /[+\-*/]/.test(exprOnly)
      ) {
        return 'c';
      }
      const qm = exprOnly.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\.([a-zA-Z_][a-zA-Z0-9_]*)$/);
      if (qm) {
        if (sNames.has(qm[1].toLowerCase())) return 'b';
        if (pNames.has(qm[1].toLowerCase())) return 'a';
      }
      const low = exprOnly.toLowerCase();
      if (secondaryRef && sColSet.has(low) && !pColSet.has(low)) return 'b';
      if (pColSet.has(low)) return 'a';
      return 'c';
    });
  }

  return resultCols.map(col => {
    const low = col.toLowerCase();
    if (secondaryRef && sColSet.has(low) && !pColSet.has(low)) return 'b';
    if (pColSet.has(low)) return 'a';
    return 'c';
  });
}

export function parseTableRef(expr: string): TableRef | null {
  const trimmed = expr.trim();
  if (!trimmed || trimmed.includes('(')) return null;
  const m = trimmed.match(/^([a-zA-Z_][a-zA-Z0-9_."]*)(?:\s+(?:AS\s+)?([a-zA-Z_][a-zA-Z0-9_]*))?$/i);
  if (!m) return null;
  const tableName = m[1].replace(/"/g, '');
  const alias = m[2] || tableName;
  return { tableName, alias, id: alias };
}

export function normalizeJoinType(rawType: string | undefined): string {
  const up = (rawType || 'INNER').replace(/\s+/g, ' ').trim().toUpperCase();
  if (up.includes('SEMI')) return 'SEMI JOIN';
  if (up.includes('ANTI')) return 'ANTI JOIN';
  if (up.includes('ASOF')) {
    if (up.includes('LEFT')) return 'ASOF LEFT JOIN';
    if (up.includes('RIGHT')) return 'ASOF RIGHT JOIN';
    return 'ASOF JOIN';
  }
  if (up.includes('NATURAL')) {
    if (up.includes('LEFT')) return 'NATURAL LEFT JOIN';
    if (up.includes('RIGHT')) return 'NATURAL RIGHT JOIN';
    if (up.includes('FULL')) return 'NATURAL FULL OUTER JOIN';
    return 'NATURAL JOIN';
  }
  if (up.includes('LEFT')) return 'LEFT JOIN';
  if (up.includes('RIGHT')) return 'RIGHT JOIN';
  if (up.includes('FULL') || up.includes('OUTER')) return 'FULL OUTER JOIN';
  if (up.includes('CROSS')) return 'CROSS JOIN';
  return 'INNER JOIN';
}

export function splitJoinFromClause(fromClause: string): {
  leftSql: string;
  rightSql: string;
  joinKeyword: string;
  onCondition?: string;
  usingCols?: string[];
} | null {
  const match = fromClause.match(
    /^([\s\S]+?)\s+((?:(?:NATURAL|ASOF)\s+)?(?:INNER|LEFT(?:\s+OUTER|\s+SEMI|\s+ANTI)?|RIGHT(?:\s+OUTER)?|FULL(?:\s+OUTER)?|CROSS|SEMI|ANTI)?\s*JOIN)\s+([\s\S]+?)(?:\s+(ON\s+[\s\S]+|USING\s*\([^)]+\)))?$/i
  );
  if (!match) return null;

  const condPart = match[4]?.trim();
  let onCondition: string | undefined;
  let usingCols: string[] | undefined;

  if (condPart) {
    const usingMatch = condPart.match(/^USING\s*\(([^)]+)\)$/i);
    if (usingMatch) {
      usingCols = splitTopLevelCommas(usingMatch[1])
        .map(c => unquoteIdent(c.trim()))
        .filter(Boolean);
    } else if (/^ON\b/i.test(condPart)) {
      onCondition = condPart.replace(/^ON\s+/i, '').trim();
    }
  }

  return {
    leftSql: match[1].trim(),
    joinKeyword: match[2].replace(/\s+/g, ' ').trim().toUpperCase(),
    rightSql: match[3].trim(),
    onCondition,
    usingCols,
  };
}

export function extractJoinColsFromOn(onCond: string | undefined): { leftCol?: string; rightCol?: string } {
  if (!onCond) return {};
  const m = onCond.match(
    /([a-zA-Z_][a-zA-Z0-9_]*\.)?([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:=|>=|<=|>|<)\s*([a-zA-Z_][a-zA-Z0-9_]*\.)?([a-zA-Z_][a-zA-Z0-9_]*)/
  );
  if (!m) return {};
  return { leftCol: m[2], rightCol: m[4] };
}

export interface ParsedMetadataStmt {
  kind: 'SUMMARIZE' | 'DESCRIBE' | 'PRAGMA' | 'SHOW';
  targetTable?: string;
  targetSubquery?: string;
  pragmaName?: string;
  rawSql: string;
}

export function parseMetadataStatement(rawSql: string): ParsedMetadataStmt | null {
  const clean = stripLeadingComments(stripTrailingSemicolons(rawSql));
  const tokens = tokenizeSql(clean);
  if (tokens.length === 0 || tokens[0].kind !== 'word') return null;

  const first = tokens[0].upper;

  if (first === 'SUMMARIZE' || first === 'DESCRIBE' || first === 'DESC') {
    const kind = first === 'SUMMARIZE' ? 'SUMMARIZE' : 'DESCRIBE';
    const rest = clean.slice(tokens[0].end).trim();
    if (!rest) return null;

    if (rest.startsWith('(') && rest.endsWith(')')) {
      return { kind, targetSubquery: rest.slice(1, -1).trim(), rawSql: clean };
    }
    if (/^(SELECT|WITH|FROM|PIVOT|UNPIVOT|VALUES|TABLE)\b/i.test(rest)) {
      const tableMatch = rest.match(/^TABLE\s+("?[a-zA-Z_][a-zA-Z0-9_."]*"?)$/i);
      if (tableMatch) {
        return { kind, targetTable: tableMatch[1].replace(/"/g, ''), rawSql: clean };
      }
      return { kind, targetSubquery: rest, rawSql: clean };
    }
    const tableRef = parseTableRef(rest);
    if (tableRef) {
      return { kind, targetTable: tableRef.tableName, rawSql: clean };
    }
    return { kind, rawSql: clean };
  }

  if (first === 'SHOW') {
    const rest = clean.slice(tokens[0].end).trim();
    if (!rest || /^(ALL\s+)?(TABLES|DATABASES|SCHEMAS|VARIABLES|SETTINGS)\b/i.test(rest)) {
      return { kind: 'SHOW', rawSql: clean };
    }
    const tableRef = parseTableRef(rest);
    if (tableRef) {
      return { kind: 'SHOW', targetTable: tableRef.tableName, rawSql: clean };
    }
    return { kind: 'SHOW', rawSql: clean };
  }

  if (first === 'PRAGMA') {
    const rest = clean.slice(tokens[0].end).trim();
    const fnMatch = rest.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*\(\s*(['"]?)([^)'"]+)\2\s*\)/i);
    if (fnMatch) {
      const pragmaName = fnMatch[1].toLowerCase();
      const arg = fnMatch[3].trim();
      const targetTable =
        pragmaName === 'table_info' || pragmaName === 'storage_info' ? arg : undefined;
      return { kind: 'PRAGMA', pragmaName, targetTable, rawSql: clean };
    }
    const bareMatch = rest.match(/^([a-zA-Z_][a-zA-Z0-9_]*)/i);
    return { kind: 'PRAGMA', pragmaName: bareMatch?.[1]?.toLowerCase(), rawSql: clean };
  }

  return null;
}

export type SetOpKind = 'UNION' | 'UNION ALL' | 'INTERSECT' | 'EXCEPT';

export interface ParsedSetOpQuery {
  branches: string[];
  operators: SetOpKind[];
  byName: boolean;
  orderBy?: string;
  limit?: string;
}

export function splitTopLevelSetOps(rawSql: string): ParsedSetOpQuery | null {
  const clean = stripLeadingComments(stripTrailingSemicolons(rawSql));
  const tokens = tokenizeSql(clean);
  if (tokens.length === 0) return null;

  const ops: { kind: SetOpKind; start: number; end: number; byName: boolean }[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.depth !== 0 || t.kind !== 'word') continue;
    if (t.upper !== 'UNION' && t.upper !== 'INTERSECT' && t.upper !== 'EXCEPT') continue;

    let endTok = t;
    let kind: SetOpKind = t.upper as SetOpKind;
    let byName = false;
    let j = i + 1;

    if (tokens[j]?.depth === 0 && tokens[j].kind === 'word' && tokens[j].upper === 'ALL') {
      if (t.upper === 'UNION') kind = 'UNION ALL';
      endTok = tokens[j];
      j++;
    } else if (tokens[j]?.depth === 0 && tokens[j].kind === 'word' && tokens[j].upper === 'DISTINCT') {
      endTok = tokens[j];
      j++;
    }

    if (
      tokens[j]?.depth === 0 &&
      tokens[j].kind === 'word' &&
      tokens[j].upper === 'BY' &&
      tokens[j + 1]?.depth === 0 &&
      tokens[j + 1].kind === 'word' &&
      tokens[j + 1].upper === 'NAME'
    ) {
      byName = true;
      endTok = tokens[j + 1];
      j += 2;
    }

    ops.push({ kind, start: t.start, end: endTok.end, byName });
    i = j - 1;
  }

  if (ops.length === 0) return null;

  const branches: string[] = [];
  let cursor = 0;
  for (const op of ops) {
    branches.push(clean.slice(cursor, op.start).trim());
    cursor = op.end;
  }
  let lastBranch = clean.slice(cursor).trim();

  // Extract query-level trailing ORDER BY / LIMIT from an unparenthesized final branch
  let orderBy: string | undefined;
  let limit: string | undefined;
  const lastTokens = tokenizeSql(lastBranch);
  const isWrappedInParens =
    lastTokens.length >= 2 &&
    lastTokens[0].kind === 'punct' &&
    lastTokens[0].text === '(' &&
    lastTokens[lastTokens.length - 1].kind === 'punct' &&
    lastTokens[lastTokens.length - 1].text === ')' &&
    lastTokens.slice(1, -1).every(t => t.depth >= 1);

  if (!isWrappedInParens) {
    let orderIdx = -1;
    let limitIdx = -1;
    let orderEnd = -1;
    let limitEnd = -1;
    for (let i = 0; i < lastTokens.length; i++) {
      const t = lastTokens[i];
      if (t.depth !== 0 || t.kind !== 'word') continue;
      const next = lastTokens[i + 1];
      if (t.upper === 'ORDER' && next?.depth === 0 && next.kind === 'word' && next.upper === 'BY') {
        orderIdx = t.start;
        orderEnd = next.end;
        i++;
      } else if (t.upper === 'LIMIT') {
        limitIdx = t.start;
        limitEnd = t.end;
      }
    }

    if (orderIdx !== -1 || limitIdx !== -1) {
      const cutAt =
        orderIdx !== -1 && limitIdx !== -1
          ? Math.min(orderIdx, limitIdx)
          : orderIdx !== -1
          ? orderIdx
          : limitIdx;
      if (orderIdx !== -1) {
        const end = limitIdx > orderIdx ? limitIdx : lastBranch.length;
        orderBy = lastBranch.slice(orderEnd, end).trim();
      }
      if (limitIdx !== -1) {
        limit = lastBranch.slice(limitEnd).trim();
      }
      lastBranch = lastBranch.slice(0, cutAt).trim();
    }
  }

  branches.push(lastBranch);
  if (branches.some(b => !b)) return null;

  return {
    branches,
    operators: ops.map(o => o.kind),
    byName: ops.some(o => o.byName),
    orderBy,
    limit,
  };
}

export interface ParsedPivotQuery {
  kind: 'PIVOT' | 'UNPIVOT';
  sourceTable?: string;
  sourceSubquery?: string;
  onExpr?: string;
  usingExpr?: string;
  groupByExpr?: string;
  nameCol?: string;
  valueCol?: string;
  orderBy?: string;
  limit?: string;
  rawSql: string;
}

export function parsePivotOrUnpivot(rawSql: string): ParsedPivotQuery | null {
  const clean = stripLeadingComments(stripTrailingSemicolons(rawSql));
  const tokens = tokenizeSql(clean);
  if (tokens.length < 3 || tokens[0].kind !== 'word') return null;

  const first = tokens[0].upper;
  if (first !== 'PIVOT' && first !== 'UNPIVOT') return null;

  let idx = 1;
  let sourceTable: string | undefined;
  let sourceSubquery: string | undefined;

  if (tokens[idx]?.kind === 'punct' && tokens[idx].text === '(') {
    const openTok = tokens[idx];
    const openDepth = openTok.depth;
    let closeIdx = -1;
    for (let j = idx + 1; j < tokens.length; j++) {
      if (tokens[j].kind === 'punct' && tokens[j].text === ')' && tokens[j].depth === openDepth) {
        closeIdx = j;
        break;
      }
    }
    if (closeIdx === -1) return null;
    sourceSubquery = clean.slice(openTok.end, tokens[closeIdx].start).trim();
    idx = closeIdx + 1;
  } else if (tokens[idx] && (tokens[idx].kind === 'word' || tokens[idx].kind === 'quoted')) {
    let rawName = unquoteIdent(tokens[idx].text);
    idx++;
    while (tokens[idx]?.kind === 'punct' && tokens[idx].text === '.' && tokens[idx + 1]) {
      rawName += `.${unquoteIdent(tokens[idx + 1].text)}`;
      idx += 2;
    }
    sourceTable = rawName;
  } else {
    return null;
  }

  // Scan top-level clause keywords after source
  const positions: { kw: string; start: number; end: number }[] = [];
  for (let i = idx; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.depth !== 0 || t.kind !== 'word') continue;
    const next = tokens[i + 1];

    if (
      t.upper === 'ON' ||
      t.upper === 'USING' ||
      t.upper === 'INTO' ||
      t.upper === 'LIMIT'
    ) {
      positions.push({ kw: t.upper, start: t.start, end: t.end });
    } else if (
      (t.upper === 'GROUP' || t.upper === 'ORDER') &&
      next?.depth === 0 &&
      next.kind === 'word' &&
      next.upper === 'BY'
    ) {
      positions.push({ kw: `${t.upper} BY`, start: t.start, end: next.end });
      i++;
    }
  }

  const getSlice = (kw: string): string | undefined => {
    const pIdx = positions.findIndex(p => p.kw === kw);
    if (pIdx === -1) return undefined;
    const start = positions[pIdx].end;
    const end = pIdx + 1 < positions.length ? positions[pIdx + 1].start : clean.length;
    return clean.slice(start, end).trim();
  };

  const intoClause = getSlice('INTO');
  let nameCol: string | undefined;
  let valueCol: string | undefined;
  if (intoClause) {
    const nameMatch = intoClause.match(/\bNAME\s+("?[a-zA-Z_][a-zA-Z0-9_]*"?)/i);
    const valMatch = intoClause.match(/\bVALUES?\s+("?[a-zA-Z_][a-zA-Z0-9_]*"?)/i);
    if (nameMatch) nameCol = unquoteIdent(nameMatch[1]);
    if (valMatch) valueCol = unquoteIdent(valMatch[1]);
  }

  return {
    kind: first,
    sourceTable,
    sourceSubquery,
    onExpr: getSlice('ON'),
    usingExpr: getSlice('USING'),
    groupByExpr: getSlice('GROUP BY'),
    nameCol,
    valueCol,
    orderBy: getSlice('ORDER BY'),
    limit: getSlice('LIMIT'),
    rawSql: clean,
  };
}

/**
 * Rewrites DuckDB FROM-first queries (`FROM products WHERE price > 50;` or
 * `FROM products SELECT name, price WHERE price > 50;`) into standard `SELECT ... FROM ...` SQL.
 */
export function parseFromFirstSelect(rawSql: string): string | null {
  const clean = stripLeadingComments(stripTrailingSemicolons(rawSql));
  const tokens = tokenizeSql(clean);
  if (tokens.length < 2 || tokens[0].kind !== 'word' || tokens[0].upper !== 'FROM') {
    return null;
  }

  let selectIdx = -1;
  let selectEnd = -1;
  let afterSelectStart = -1;

  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.depth !== 0 || t.kind !== 'word') continue;
    const next = tokens[i + 1];

    if (selectIdx === -1) {
      if (t.upper === 'SELECT') {
        selectIdx = t.start;
        selectEnd = t.end;
      }
    } else if (
      t.upper === 'WHERE' ||
      t.upper === 'HAVING' ||
      t.upper === 'QUALIFY' ||
      t.upper === 'LIMIT' ||
      ((t.upper === 'GROUP' || t.upper === 'ORDER') &&
        next?.depth === 0 &&
        next.kind === 'word' &&
        next.upper === 'BY')
    ) {
      afterSelectStart = t.start;
      break;
    }
  }

  if (selectIdx === -1) {
    return `SELECT * ${clean}`;
  }

  const fromPart = clean.slice(0, selectIdx).trim();
  const selectExpr =
    afterSelectStart === -1
      ? clean.slice(selectEnd).trim()
      : clean.slice(selectEnd, afterSelectStart).trim();
  const tailPart = afterSelectStart === -1 ? '' : clean.slice(afterSelectStart).trim();

  if (!selectExpr) return null;
  return `SELECT ${selectExpr} ${fromPart}${tailPart ? ` ${tailPart}` : ''}`;
}

const AGG_FUNC_RE =
  /\b(COUNT|SUM|AVG|MIN|MAX|STRING_AGG|MEDIAN|STDDEV|STDDEV_SAMP|STDDEV_POP|VARIANCE|VAR_SAMP|VAR_POP|LIST|ARRAY_AGG|FIRST|LAST|ANY_VALUE|ARG_MIN|ARG_MAX|BOOL_AND|BOOL_OR|HISTOGRAM|QUANTILE|QUANTILE_CONT|QUANTILE_DISC|APPROX_COUNT_DISTINCT|APPROX_QUANTILE|BIT_AND|BIT_OR|BIT_XOR|CORR|COVAR_POP|COVAR_SAMP|ENTROPY|FAVG|FSUM|GEOMETRIC_MEAN|KURTOSIS|MAD|MODE|PRODUCT|SKEWNESS|SUM_NO_OVERFLOW)\s*\(/i;

function stripTrailingAlias(expr: string): string {
  return expr.replace(/\s+AS\s+(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*$/i, '').trim();
}

function buildSelectAliasMap(selectClause: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const item of splitTopLevelCommas(selectClause)) {
    const m = item.match(/^([\s\S]+?)\s+AS\s+("[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*$/i);
    if (m) {
      const alias = unquoteIdent(m[2].trim()).toLowerCase();
      map.set(alias, m[1].trim());
    }
  }
  return map;
}

export function isGroupingSetClause(groupByClause: string): boolean {
  return /^\s*(ROLLUP|CUBE|GROUPING\s+SETS)\s*\(/i.test(groupByClause);
}

/**
 * Extracts the distinct grouping column expressions referenced inside ROLLUP(...), CUBE(...),
 * or GROUPING SETS(...), preserving original order.
 */
export function extractGroupingSetColumns(groupByClause: string): string[] {
  const inner = groupByClause
    .replace(/^\s*(?:ROLLUP|CUBE|GROUPING\s+SETS)\s*\(/i, '')
    .replace(/\)\s*$/, '')
    .trim();
  const cols: string[] = [];
  const seen = new Set<string>();
  for (const part of splitTopLevelCommas(inner)) {
    const cleaned = part.replace(/^\(|\)$/g, '').trim();
    if (!cleaned) continue;
    for (const sub of splitTopLevelCommas(cleaned)) {
      const expr = sub.trim();
      if (!expr) continue;
      const low = expr.toLowerCase();
      if (!seen.has(low)) {
        seen.add(low);
        cols.push(expr);
      }
    }
  }
  return cols;
}

/**
 * Resolves DuckDB `GROUP BY ALL`, positional `GROUP BY 1, 2`, and `SELECT` alias references
 * (e.g. `GROUP BY month` where `strftime(...) AS month`) into explicit expressions so bucket
 * tracing can run cleanly.
 */
export function resolveGroupByExpressions(
  groupByClause: string,
  selectClause: string
): string | null {
  const trimmed = groupByClause.trim();
  const selectItems = splitTopLevelCommas(selectClause);
  if (selectItems.length === 0) return null;

  if (/^ALL$/i.test(trimmed)) {
    const nonAggExprs = selectItems
      .map(stripTrailingAlias)
      .filter(expr => expr && expr !== '*' && !AGG_FUNC_RE.test(expr) && !/\bOVER\s*(?:\(|[a-zA-Z_])/i.test(expr));
    return nonAggExprs.length > 0 ? nonAggExprs.join(', ') : null;
  }

  if (/^\d+(?:\s*,\s*\d+)*$/.test(trimmed)) {
    const indices = trimmed.split(',').map(s => Number(s.trim()));
    const resolved: string[] = [];
    for (const idx of indices) {
      const item = selectItems[idx - 1];
      if (!item) return null;
      resolved.push(stripTrailingAlias(item));
    }
    return resolved.length > 0 ? resolved.join(', ') : null;
  }

  if (isGroupingSetClause(trimmed)) {
    return trimmed;
  }

  const aliasMap = buildSelectAliasMap(selectClause);
  if (aliasMap.size === 0) return trimmed;

  const groupItems = splitTopLevelCommas(trimmed);
  const resolvedItems = groupItems.map(item => {
    const unq = unquoteIdent(item.trim()).toLowerCase();
    return aliasMap.get(unq) ?? item.trim();
  });
  return resolvedItems.join(', ');
}

/**
 * Replaces standalone identifier tokens in a WHERE or HAVING predicate that match
 * a SELECT alias (`expr AS alias`) with `(expr)` so DuckDB's alias-in-WHERE/HAVING
 * syntax works in isolated stage probe queries.
 */
export function substituteSelectAliases(expr: string, selectClause: string): string {
  const aliasMap = buildSelectAliasMap(selectClause);
  if (aliasMap.size === 0) return expr;

  const tokens = tokenizeSql(expr);
  let out = '';
  let lastPos = 0;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.kind !== 'word' && tok.kind !== 'quoted') continue;
    const prev = tokens[i - 1];
    const next = tokens[i + 1];
    if (prev?.kind === 'punct' && prev.text === '.') continue;
    if (next?.kind === 'punct' && next.text === '(') continue;

    const key = unquoteIdent(tok.text).toLowerCase();
    const replacement = aliasMap.get(key);
    if (!replacement) continue;

    // Avoid self-substitution when alias matches column name (e.g. `price AS price`)
    if (replacement.toLowerCase() === key) continue;

    out += expr.slice(lastPos, tok.start) + `(${replacement})`;
    lastPos = tok.end;
  }

  return lastPos === 0 ? expr : out + expr.slice(lastPos);
}

/**
 * Unwraps redundant outer parentheses around a JOIN expression like
 * `FROM (customers c INNER JOIN orders o ON c.id = o.customer_id)`
 * while leaving derived subqueries `(SELECT ...)` or `(VALUES ...)` untouched.
 */
export function unwrapParenFromJoin(fromClause: string): string {
  const trimmed = fromClause.trim();
  const tokens = tokenizeSql(trimmed);
  if (
    tokens.length < 4 ||
    tokens[0].kind !== 'punct' ||
    tokens[0].text !== '(' ||
    tokens[tokens.length - 1].kind !== 'punct' ||
    tokens[tokens.length - 1].text !== ')' ||
    !tokens.slice(1, -1).every(t => t.depth >= 1)
  ) {
    return trimmed;
  }

  const inner = trimmed.slice(1, -1).trim();
  if (/^(SELECT|WITH|VALUES|PIVOT|UNPIVOT)\b/i.test(inner)) {
    return trimmed;
  }
  return inner;
}

export interface ParsedLateralFrom {
  leftSql: string;
  lateralSql: string;
  joinKeyword: string;
  onCondition?: string;
}

/**
 * Parses `FROM <left>, LATERAL <right>` or `FROM <left> [LEFT|INNER|CROSS] JOIN LATERAL <right> [ON ...]`.
 */
export function parseLateralFromClause(fromClause: string): ParsedLateralFrom | null {
  const tokens = tokenizeSql(fromClause);
  let latIdx = -1;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].depth === 0 && tokens[i].kind === 'word' && tokens[i].upper === 'LATERAL') {
      latIdx = i;
      break;
    }
  }
  if (latIdx <= 0) return null;

  const prev = tokens[latIdx - 1];
  let leftEnd = prev.start;
  let joinKeyword = 'CROSS JOIN';

  if (prev.kind === 'punct' && prev.text === ',') {
    leftEnd = prev.start;
    joinKeyword = 'CROSS JOIN';
  } else if (prev.kind === 'word' && prev.upper === 'JOIN') {
    let kwStartIdx = latIdx - 1;
    const PREFIXES = new Set(['INNER', 'LEFT', 'RIGHT', 'OUTER', 'CROSS']);
    while (
      kwStartIdx > 0 &&
      tokens[kwStartIdx - 1].depth === 0 &&
      tokens[kwStartIdx - 1].kind === 'word' &&
      PREFIXES.has(tokens[kwStartIdx - 1].upper)
    ) {
      kwStartIdx--;
    }
    leftEnd = tokens[kwStartIdx].start;
    joinKeyword = fromClause
      .slice(tokens[kwStartIdx].start, prev.end)
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
  } else {
    return null;
  }

  const leftSql = fromClause.slice(0, leftEnd).trim();
  let rightRest = fromClause.slice(tokens[latIdx].end).trim();
  let onCondition: string | undefined;

  // Check for top-level ON after the LATERAL (...) alias
  const rightTokens = tokenizeSql(rightRest);
  for (let i = 0; i < rightTokens.length; i++) {
    if (rightTokens[i].depth === 0 && rightTokens[i].kind === 'word' && rightTokens[i].upper === 'ON') {
      onCondition = rightRest.slice(rightTokens[i].end).trim();
      rightRest = rightRest.slice(0, rightTokens[i].start).trim();
      break;
    }
  }

  if (!leftSql || !rightRest) return null;
  return { leftSql, lateralSql: rightRest, joinKeyword, onCondition };
}

export interface JoinChainLink {
  joinKeyword: string;
  tableRef: TableRef;
  derivedSql?: string;
  onCondition?: string;
  usingCols?: string[];
}

export interface ParsedJoinChain {
  baseRef: TableRef;
  baseDerivedSql?: string;
  joins: JoinChainLink[];
}

function parseTableOrDerivedRef(
  expr: string
): { ref: TableRef; derivedSql?: string } | null {
  const simple = parseTableRef(expr);
  if (simple) return { ref: simple };
  if (!expr.includes('(')) return null;

  const tokens = tokenizeSql(expr);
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
  let alias = 'subquery';
  if (matchCloseIdx >= 0 && matchCloseIdx + 1 < tokens.length) {
    let idx = matchCloseIdx + 1;
    if (tokens[idx]?.kind === 'word' && tokens[idx].upper === 'AS') idx++;
    if (tokens[idx] && (tokens[idx].kind === 'word' || tokens[idx].kind === 'quoted')) {
      alias = unquoteIdent(tokens[idx].text);
    }
  }
  return {
    ref: { tableName: alias, alias, id: alias },
    derivedSql: expr.trim(),
  };
}

/**
 * Parses a FROM clause with 2 or more JOINed tables into a sequence of TableRefs and join conditions.
 */
export function parseJoinChain(fromClause: string): ParsedJoinChain | null {
  const tokens = tokenizeSql(fromClause);
  if (tokens.length === 0) return null;

  const JOIN_PREFIXES = new Set([
    'NATURAL',
    'ASOF',
    'INNER',
    'LEFT',
    'RIGHT',
    'FULL',
    'OUTER',
    'CROSS',
    'SEMI',
    'ANTI',
  ]);

  const joinSlices: { kwStart: number; kwEnd: number; joinKeyword: string }[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.depth !== 0 || t.kind !== 'word' || t.upper !== 'JOIN') continue;

    let kwStartIdx = i;
    while (
      kwStartIdx > 0 &&
      tokens[kwStartIdx - 1].depth === 0 &&
      tokens[kwStartIdx - 1].kind === 'word' &&
      JOIN_PREFIXES.has(tokens[kwStartIdx - 1].upper)
    ) {
      kwStartIdx--;
    }

    joinSlices.push({
      kwStart: tokens[kwStartIdx].start,
      kwEnd: t.end,
      joinKeyword: fromClause
        .slice(tokens[kwStartIdx].start, t.end)
        .replace(/\s+/g, ' ')
        .trim()
        .toUpperCase(),
    });
  }

  if (joinSlices.length < 2) return null;

  const baseParsed = parseTableOrDerivedRef(fromClause.slice(0, joinSlices[0].kwStart).trim());
  if (!baseParsed) return null;

  const joins: JoinChainLink[] = [];
  for (let j = 0; j < joinSlices.length; j++) {
    const bodyStart = joinSlices[j].kwEnd;
    const bodyEnd = j + 1 < joinSlices.length ? joinSlices[j + 1].kwStart : fromClause.length;
    const segment = fromClause.slice(bodyStart, bodyEnd).trim();

    // Find top-level ON or USING in segment
    const segTokens = tokenizeSql(segment);
    let condStart = -1;
    for (let k = 0; k < segTokens.length; k++) {
      const st = segTokens[k];
      if (st.depth === 0 && st.kind === 'word' && (st.upper === 'ON' || st.upper === 'USING')) {
        condStart = st.start;
        break;
      }
    }

    const refPart = (condStart === -1 ? segment : segment.slice(0, condStart)).trim();
    const condPart = condStart === -1 ? undefined : segment.slice(condStart).trim();

    const parsedRef = parseTableOrDerivedRef(refPart);
    if (!parsedRef) return null;

    let onCondition: string | undefined;
    let usingCols: string[] | undefined;
    if (condPart) {
      const usingMatch = condPart.match(/^USING\s*\(([^)]+)\)$/i);
      if (usingMatch) {
        usingCols = splitTopLevelCommas(usingMatch[1])
          .map(c => unquoteIdent(c.trim()))
          .filter(Boolean);
      } else if (/^ON\b/i.test(condPart)) {
        onCondition = condPart.replace(/^ON\s+/i, '').trim();
      }
    }

    joins.push({
      joinKeyword: joinSlices[j].joinKeyword,
      tableRef: parsedRef.ref,
      derivedSql: parsedRef.derivedSql,
      onCondition,
      usingCols,
    });
  }

  return { baseRef: baseParsed.ref, baseDerivedSql: baseParsed.derivedSql, joins };
}
