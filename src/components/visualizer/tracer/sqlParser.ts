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
  const distinctMatch = selectExpr.match(/^DISTINCT\s+([\s\S]+)$/i);
  if (distinctMatch) {
    isDistinct = true;
    selectExpr = distinctMatch[1].trim();
  }

  return {
    select: selectExpr,
    isDistinct,
    from: getSlice('FROM') || '',
    where: getSlice('WHERE'),
    groupBy: getSlice('GROUP BY'),
    having: getSlice('HAVING'),
    orderBy: getSlice('ORDER BY'),
    limit: getSlice('LIMIT'),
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
  switch ((rawType || 'INNER').toUpperCase()) {
    case 'LEFT':
      return 'LEFT JOIN';
    case 'RIGHT':
      return 'RIGHT JOIN';
    case 'OUTER':
    case 'FULL':
      return 'FULL OUTER JOIN';
    case 'CROSS':
      return 'CROSS JOIN';
    default:
      return 'INNER JOIN';
  }
}

export function splitJoinFromClause(fromClause: string): {
  leftSql: string;
  rightSql: string;
  joinKeyword: string;
  onCondition?: string;
} | null {
  const match = fromClause.match(
    /^([\s\S]+?)\s+((?:INNER|LEFT(?:\s+OUTER)?|RIGHT(?:\s+OUTER)?|FULL(?:\s+OUTER)?|CROSS)?\s*JOIN)\s+([\s\S]+?)(?:\s+ON\s+([\s\S]+))?$/i
  );
  if (!match) return null;
  return {
    leftSql: match[1].trim(),
    joinKeyword: match[2].trim().toUpperCase(),
    rightSql: match[3].trim(),
    onCondition: match[4]?.trim(),
  };
}

export function extractJoinColsFromOn(onCond: string | undefined): { leftCol?: string; rightCol?: string } {
  if (!onCond) return {};
  const m = onCond.match(
    /([a-zA-Z_][a-zA-Z0-9_]*\.)?([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*([a-zA-Z_][a-zA-Z0-9_]*\.)?([a-zA-Z_][a-zA-Z0-9_]*)/
  );
  if (!m) return {};
  return { leftCol: m[2], rightCol: m[4] };
}
