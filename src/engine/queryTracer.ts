import type { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import { extractArrowTable } from './duckdb';

export type ClauseId =
  | 'FROM'
  | 'JOIN'
  | 'WHERE'
  | 'GROUP BY'
  | 'HAVING'
  | 'SELECT'
  | 'DISTINCT'
  | 'ORDER BY'
  | 'LIMIT'
  | 'INSERT'
  | 'UPDATE'
  | 'DELETE'
  | 'EXPLAIN';

export type RowStatus = 'normal' | 'pass' | 'fail' | 'inserted' | 'deleted' | 'updated';

export interface VizRow {
  rid: string;
  sourceRids: Record<string, string[]>;
  values: Record<string, any>;
  status?: RowStatus;
  updatedCols?: string[];
  oldValues?: Record<string, any>;
}

export interface VizTable {
  id: string;
  label: string;
  role: 'primary' | 'secondary' | 'result';
  columns: string[];
  columnTypes?: string[];
  rows: VizRow[];
  totalRowCount?: number;
  truncated?: boolean;
  highlightedColumns?: string[];
  dimmedColumns?: string[];
}

export interface JoinLink {
  leftTableId: string;
  leftRid: string;
  leftKeyVal: any;
  rightTableId: string;
  rightRid: string;
  rightKeyVal: any;
  matched: boolean;
}

export interface GroupBucket {
  groupKey: string;
  groupValues: Record<string, any>;
  memberRids: string[];
  passedHaving: boolean;
  aggValues: Record<string, any>;
}

export interface TraceStep {
  id: ClauseId;
  title: string;
  badge: string;
  explanation: string;
  activeSqlClause?: string;
  sourceTables: VizTable[];
  joinLinks?: JoinLink[];
  joinSplitIndex?: number;
  joinLeftCol?: string;
  joinRightCol?: string;
  leftTableLabel?: string;
  rightTableLabel?: string;
  resultColTones?: ('a' | 'b' | 'c' | 'neutral')[];
  buckets?: GroupBucket[];
  explainOps?: string[];
  resultTable?: VizTable;
}

export interface QueryTraceResult {
  kind: 'select-staged' | 'dml-diff' | 'explain-fallback' | 'error' | 'empty';
  sql: string;
  executionOrder: ClauseId[];
  steps: TraceStep[];
  errorMessage?: string;
  executionTimeMs: number;
}

export interface QueryRunner {
  query: (sql: string) => Promise<any>;
}

const MAX_VIZ_ROWS = 30;

interface TableRef {
  tableName: string;
  alias: string;
  id: string;
}

interface ParsedClauses {
  select: string;
  isDistinct: boolean;
  from: string;
  where?: string;
  groupBy?: string;
  having?: string;
  orderBy?: string;
  limit?: string;
}

function stripTrailingSemicolons(sql: string): string {
  return sql.trim().replace(/;+\s*$/, '').trim();
}

export function extractLastStatement(rawSql: string): string {
  const statements: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < rawSql.length; i++) {
    const ch = rawSql[i];
    const next = rawSql[i + 1];

    if (inLineComment) {
      current += ch;
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      current += ch;
      if (ch === '*' && next === '/') {
        current += next;
        i++;
        inBlockComment = false;
      }
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === '-' && next === '-') {
        inLineComment = true;
        current += ch;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        current += ch;
        continue;
      }
      if (ch === ';') {
        if (current.trim()) statements.push(current.trim());
        current = '';
        continue;
      }
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    }
    current += ch;
  }
  if (current.trim()) statements.push(current.trim());
  return statements.length > 0 ? statements[statements.length - 1] : '';
}

/**
 * Splits a single SELECT statement into top-level clauses while respecting quotes, comments, and parentheses.
 */
export function splitSelectClauses(sql: string): ParsedClauses | null {
  const clean = stripTrailingSemicolons(sql);
  const keywords = ['SELECT', 'FROM', 'WHERE', 'GROUP BY', 'HAVING', 'ORDER BY', 'LIMIT'] as const;
  const positions: { kw: string; start: number; end: number }[] = [];

  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        i++;
        inBlockComment = false;
      }
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === '-' && next === '-') {
        inLineComment = true;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        continue;
      }
      if (ch === '(') {
        depth++;
        continue;
      }
      if (ch === ')') {
        depth = Math.max(0, depth - 1);
        continue;
      }
      if (depth === 0) {
        const prevChar = i === 0 ? ' ' : clean[i - 1];
        if (!/[a-zA-Z0-9_$]/.test(prevChar)) {
          const rest = clean.slice(i);
          for (const kw of keywords) {
            const pattern = kw.replace(' ', '\\s+');
            const m = rest.match(new RegExp(`^(${pattern})(?![a-zA-Z0-9_$])`, 'i'));
            if (m) {
              positions.push({ kw, start: i, end: i + m[1].length });
              i += m[1].length - 1;
              break;
            }
          }
        }
      }
    }

    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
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

const SQL_KEYWORDS = new Set([
  'SELECT', 'DISTINCT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL',
  'AS', 'ON', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS',
  'GROUP', 'BY', 'HAVING', 'ORDER', 'ASC', 'DESC', 'LIMIT', 'OFFSET',
  'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'TRUE', 'FALSE', 'LIKE', 'ILIKE',
  'BETWEEN', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'ROUND', 'COALESCE', 'CAST',
]);

function extractColumnIdentifiers(expr: string | undefined): Set<string> {
  const out = new Set<string>();
  if (!expr) return out;
  const cleaned = expr.replace(/'(?:''|[^'])*'/g, ' ');
  const matches = cleaned.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
  for (const m of matches) {
    if (!SQL_KEYWORDS.has(m.toUpperCase())) {
      out.add(m);
    }
  }
  return out;
}

/**
 * Extracts columns per table alias/name so `o.id` only highlights `id` on `o` and not on `c`.
 */
function extractColumnsByTable(
  selectExpr: string,
  primaryRef: TableRef,
  primaryCols: string[],
  secondaryRef: TableRef | null,
  secondaryCols: string[]
): { primaryHl: string[]; secondaryHl: string[] } {
  const cleaned = selectExpr.replace(/'(?:''|[^'])*'/g, ' ');

  // Handle SELECT * EXCLUDE (a, b) or SELECT *
  if (/^\s*\*\s*(?:EXCLUDE\s*\(([^)]+)\))?\s*$/i.test(cleaned)) {
    const excMatch = cleaned.match(/EXCLUDE\s*\(([^)]+)\)/i);
    const excluded = new Set(
      (excMatch?.[1] || '')
        .split(',')
        .map(s => s.trim().toLowerCase())
        .filter(Boolean)
    );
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
  const pColLower = new Set(primaryCols.map(c => c.toLowerCase()));
  const sColLower = new Set(secondaryCols.map(c => c.toLowerCase()));

  // Strip AS alias targets before scanning column references
  const withoutAliases = cleaned.replace(/\bAS\s+[a-zA-Z_][a-zA-Z0-9_]*/gi, ' ');

  // First match qualified refs: alias.col
  const qualMatches = withoutAliases.matchAll(/\b([a-zA-Z_][a-zA-Z0-9_]*)\.([a-zA-Z_][a-zA-Z0-9_]*|\*)\b/g);
  for (const m of qualMatches) {
    const tbl = m[1].toLowerCase();
    const col = m[2];
    if (pNames.has(tbl)) {
      if (col === '*') primaryCols.forEach(c => pSet.add(c));
      else pSet.add(col);
    } else if (sNames.has(tbl)) {
      if (col === '*') secondaryCols.forEach(c => sSet.add(c));
      else sSet.add(col);
    }
  }

  // Then match unqualified identifiers (not preceded by a dot)
  const strippedQual = withoutAliases.replace(/\b[a-zA-Z_][a-zA-Z0-9_]*\.([a-zA-Z_][a-zA-Z0-9_]*|\*)/g, ' ');
  const unqualMatches = strippedQual.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
  for (const id of unqualMatches) {
    if (SQL_KEYWORDS.has(id.toUpperCase())) continue;
    const low = id.toLowerCase();
    if (pColLower.has(low)) pSet.add(primaryCols.find(c => c.toLowerCase() === low) || id);
    if (sColLower.has(low)) sSet.add(secondaryCols.find(c => c.toLowerCase() === low) || id);
  }

  return { primaryHl: Array.from(pSet), secondaryHl: Array.from(sSet) };
}

function splitTopLevelCommas(expr: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let depth = 0;
  let inSingle = false;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === "'") inSingle = !inSingle;
    else if (!inSingle) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        parts.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function inferResultColumnTones(
  selectExpr: string,
  resultCols: string[],
  primaryRef: TableRef,
  primaryCols: string[],
  secondaryRef: TableRef | null,
  secondaryCols: string[]
): ('a' | 'b' | 'c' | 'neutral')[] {
  const pNames = new Set([primaryRef.alias.toLowerCase(), primaryRef.tableName.toLowerCase()]);
  const sNames = secondaryRef
    ? new Set([secondaryRef.alias.toLowerCase(), secondaryRef.tableName.toLowerCase()])
    : new Set<string>();
  const pColSet = new Set(primaryCols.map(c => c.toLowerCase()));
  const sColSet = new Set(secondaryCols.map(c => c.toLowerCase()));

  const items = splitTopLevelCommas(selectExpr);
  if (items.length === resultCols.length) {
    return items.map(item => {
      const exprOnly = item.replace(/\bAS\s+[a-zA-Z_][a-zA-Z0-9_]*\s*$/i, '').trim();
      if (/\b(COUNT|SUM|AVG|MIN|MAX|STRING_AGG|MEDIAN|STDDEV|CASE)\b/i.test(exprOnly) || /[+\-*/]/.test(exprOnly)) {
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

function parseTableRef(expr: string): TableRef | null {
  const trimmed = expr.trim();
  if (!trimmed || trimmed.startsWith('(') || trimmed.includes('(')) return null;
  const m = trimmed.match(/^([a-zA-Z_][a-zA-Z0-9_."]*)(?:\s+(?:AS\s+)?([a-zA-Z_][a-zA-Z0-9_]*))?$/i);
  if (!m) return null;
  const tableName = m[1].replace(/"/g, '');
  const alias = m[2] || tableName;
  return { tableName, alias, id: alias };
}

function extractJoinColsFromOn(onCond: string | undefined): { leftCol?: string; rightCol?: string } {
  if (!onCond) return {};
  const m = onCond.match(/([a-zA-Z_][a-zA-Z0-9_]*\.)?([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*([a-zA-Z_][a-zA-Z0-9_]*\.)?([a-zA-Z_][a-zA-Z0-9_]*)/);
  if (!m) return {};
  return { leftCol: m[2], rightCol: m[4] };
}

async function runArrowQuery(runner: QueryRunner, sql: string) {
  const arrow = await runner.query(sql);
  return extractArrowTable(arrow);
}

function toVizRows(
  columns: string[],
  rows: any[][],
  tableId: string,
  ridIndex = -1
): VizRow[] {
  return rows.map((row, idx) => {
    const rid = ridIndex >= 0 ? String(row[ridIndex]) : String(idx);
    const values: Record<string, any> = {};
    columns.forEach((col, cIdx) => {
      if (cIdx !== ridIndex) {
        values[col] = row[cIdx];
      }
    });
    return {
      rid,
      sourceRids: { [tableId]: [rid] },
      values,
      status: 'normal',
    };
  });
}

async function snapshotTable(
  runner: QueryRunner,
  ref: TableRef,
  role: 'primary' | 'secondary' | 'result',
  highlightedColumns?: string[]
): Promise<VizTable> {
  let totalRowCount = 0;
  try {
    const countRes = await runArrowQuery(runner, `SELECT COUNT(*) AS cnt FROM ${ref.tableName}`);
    totalRowCount = Number(countRes.rows[0]?.[0] ?? 0);
  } catch {
    totalRowCount = 0;
  }

  let res: { columns: string[]; rows: any[][]; columnTypes: string[] };
  let hasRowId = true;
  try {
    res = await runArrowQuery(
      runner,
      `SELECT rowid AS _viz_rid, * FROM ${ref.tableName} ORDER BY _viz_rid LIMIT ${MAX_VIZ_ROWS}`
    );
  } catch {
    hasRowId = false;
    res = await runArrowQuery(
      runner,
      `SELECT * FROM ${ref.tableName} LIMIT ${MAX_VIZ_ROWS}`
    );
  }

  const ridIdx = hasRowId ? res.columns.indexOf('_viz_rid') : -1;
  const visibleCols = res.columns.filter((_, i) => i !== ridIdx);
  const visibleTypes = res.columnTypes.filter((_, i) => i !== ridIdx);

  return {
    id: ref.id,
    label: ref.alias && ref.alias !== ref.tableName ? `${ref.tableName} (${ref.alias})` : ref.tableName,
    role,
    columns: visibleCols,
    columnTypes: visibleTypes,
    rows: toVizRows(res.columns, res.rows, ref.id, ridIdx),
    totalRowCount: totalRowCount || res.rows.length,
    truncated: totalRowCount > MAX_VIZ_ROWS,
    highlightedColumns,
  };
}

function buildSelectOrder(clauses: ParsedClauses, hasJoin: boolean): ClauseId[] {
  const order: ClauseId[] = ['FROM'];
  if (hasJoin) order.push('JOIN');
  if (clauses.where) order.push('WHERE');
  if (clauses.groupBy) order.push('GROUP BY');
  if (clauses.having) order.push('HAVING');
  order.push('SELECT');
  if (clauses.isDistinct) order.push('DISTINCT');
  if (clauses.orderBy) order.push('ORDER BY');
  if (clauses.limit) order.push('LIMIT');
  return order;
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function normalizeJoinType(rawType: string | undefined): string {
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

function splitJoinFromClause(fromClause: string): {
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

async function traceSelectQuery(
  runner: QueryRunner,
  sql: string,
  startTime: number
): Promise<QueryTraceResult> {
  if (/^\s*WITH\b/i.test(sql) || /\bOVER\s*\(/i.test(sql)) {
    return traceExplainFallback(runner, sql, startTime);
  }

  const clauses = splitSelectClauses(sql);
  if (!clauses || !clauses.from) {
    return traceExplainFallback(runner, sql, startTime);
  }

  const joinParts = splitJoinFromClause(clauses.from);
  let primaryRef: TableRef | null = null;
  let secondaryRef: TableRef | null = null;
  let isSimpleJoin = false;
  let joinTypeRaw = 'INNER';

  if (joinParts) {
    // If there are multiple JOINs in leftSql or rightSql, fall back to EXPLAIN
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

  // Avoid duplicate IDs if self-joining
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
    const executionOrder = buildSelectOrder(clauses, Boolean(secondaryRef));
    if (isGlobalAggregate && !executionOrder.includes('GROUP BY')) {
      const selIdx = executionOrder.indexOf('SELECT');
      executionOrder.splice(selIdx >= 0 ? selIdx : executionOrder.length, 0, 'GROUP BY');
    }

  // Build base FROM/JOIN SQL subquery using capped snapshots for row-level lineage
  const primarySubquery = `(SELECT rowid AS _viz_l_rid, * FROM ${primaryRef.tableName} ORDER BY _viz_l_rid LIMIT ${MAX_VIZ_ROWS}) AS ${quoteIdent(primaryRef.alias)}`;
  let workingFromSql = primarySubquery;
  let joinLinks: JoinLink[] = [];
  let joinSplitIndex: number | undefined;
  let joinLeftCol: string | undefined;
  let joinRightCol: string | undefined;
  let joinedCols: string[] = [...primarySnapshot.columns];
  let joinedTypes: string[] = [...(primarySnapshot.columnTypes || [])];

  // Step 1: FROM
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

  // Step 2: JOIN (if applicable)
  if (isSimpleJoin && secondaryRef && secondarySnapshot) {
    const joinTypeSql = normalizeJoinType(joinTypeRaw);
    const onSql = joinParts?.onCondition || '';
    const secondarySubquery = `(SELECT rowid AS _viz_r_rid, * FROM ${secondaryRef.tableName} ORDER BY _viz_r_rid LIMIT ${MAX_VIZ_ROWS}) AS ${quoteIdent(secondaryRef.alias)}`;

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
    joinedCols = displayJoinCols;
    joinedTypes = [
      ...(primarySnapshot.columnTypes || []),
      ...(secondarySnapshot.columnTypes || []),
    ];
    joinSplitIndex = primarySnapshot.columns.length;

    joinRes.rows.forEach((r, idx) => {
      const lRid = r[0] !== null && r[0] !== undefined ? String(r[0]) : null;
      const rRid = r[1] !== null && r[1] !== undefined ? String(r[1]) : null;
      if (lRid !== null) matchedLeftRids.add(lRid);
      if (rRid !== null) matchedRightRids.add(rRid);

      const values: Record<string, any> = {};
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
      title: `${joinTypeSql} matched rows`,
      badge: 'JOIN',
      explanation: `Combines ${primaryRef.tableName} and ${secondaryRef.tableName}${onSql ? ` where ${onSql}` : ''}. Unmatched rows are ${joinTypeSql.startsWith('INNER') ? 'dropped' : 'kept with NULLs'}.`,
      activeSqlClause: joinParts ? `${joinParts.joinKeyword} ${joinParts.rightSql}${onSql ? ` ON ${onSql}` : ''}` : undefined,
      sourceTables: [leftMarked, rightMarked],
      joinLinks,
      joinSplitIndex,
      joinLeftCol,
      joinRightCol,
      leftTableLabel: primarySnapshot.label,
      rightTableLabel: secondarySnapshot.label,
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

  // Step 3: WHERE (if present)
  const ridExpr = isSimpleJoin
    ? `COALESCE(CAST(${quoteIdent(primaryRef.alias)}._viz_l_rid AS VARCHAR), 'null') || '|' || COALESCE(CAST(${quoteIdent(secondaryRef!.alias)}._viz_r_rid AS VARCHAR), 'null')`
    : `CAST(${quoteIdent(primaryRef.alias)}._viz_l_rid AS VARCHAR)`;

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

    const whereEvalSql = `SELECT ${ridExpr} AS _viz_rid, COALESCE((${clauses.where}), false) AS _viz_pass, ${whereColsSelect} FROM ${workingFromSql}`;
    const whereRes = await runArrowQuery(runner, whereEvalSql);
    const dataCols = whereRes.columns.slice(2);
    const dataTypes = whereRes.columnTypes.slice(2);

    const evaluatedRows: VizRow[] = whereRes.rows.slice(0, MAX_VIZ_ROWS).map(r => {
      const rid = String(r[0]);
      const passed = Boolean(r[1]);
      const values: Record<string, any> = {};
      dataCols.forEach((col, i) => {
        values[col] = r[i + 2];
      });
      const sourceRids: Record<string, string[]> = {};
      if (isSimpleJoin && secondaryRef) {
        const [lRid, rRid] = rid.split('|');
        if (lRid && lRid !== 'null') sourceRids[primaryRef.id] = [lRid];
        if (rRid && rRid !== 'null') sourceRids[secondaryRef.id] = [rRid];
      } else {
        sourceRids[primaryRef.id] = [rid];
      }
      return {
        rid,
        sourceRids,
        values,
        status: passed ? 'pass' : 'fail',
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

  // Step 4: GROUP BY / HAVING (or Global Aggregate single bucket)
  let collectedBuckets: GroupBucket[] = [];
  if (clauses.groupBy || isGlobalAggregate) {
    const whereFilter = clauses.where ? ` WHERE ${clauses.where}` : '';

    if (isGlobalAggregate && !clauses.groupBy) {
      const allRes = await runArrowQuery(
        runner,
        `SELECT LIST(${ridExpr}) AS _viz_rids FROM ${workingFromSql}${whereFilter}`
      );
      const rawRids = allRes.rows[0]?.[0];
      let memberRids: string[] = [];
      try {
        memberRids =
          typeof rawRids === 'string'
            ? JSON.parse(rawRids).map(String)
            : Array.isArray(rawRids)
            ? rawRids.map(String)
            : [];
      } catch {
        memberRids = [];
      }
      collectedBuckets = [
        {
          groupKey: 'all rows',
          groupValues: {},
          memberRids,
          passedHaving: true,
          aggValues: {},
        },
      ];
      steps.push({
        id: 'GROUP BY',
        title: `Aggregate all ${memberRids.length} row${memberRids.length === 1 ? '' : 's'} into 1 summary`,
        badge: 'GROUP',
        explanation: `No GROUP BY clause was specified, so DuckDB folds all matching rows into a single aggregate bucket.`,
        activeSqlClause: clauses.select,
        sourceTables: secondarySnapshot ? [primarySnapshot, secondarySnapshot] : [primarySnapshot],
        buckets: collectedBuckets,
      });
    } else {
      const groupSql = `SELECT ${clauses.groupBy}, LIST(${ridExpr}) AS _viz_rids FROM ${workingFromSql}${whereFilter} GROUP BY ${clauses.groupBy}`;
      const groupRes = await runArrowQuery(runner, groupSql);
      const groupCols = groupRes.columns.slice(0, -1);

      let passingGroupKeys: Set<string> | null = null;
      if (clauses.having) {
        const havingSql = `SELECT ${clauses.groupBy} FROM ${workingFromSql}${whereFilter} GROUP BY ${clauses.groupBy} HAVING ${clauses.having}`;
        const havingRes = await runArrowQuery(runner, havingSql);
        passingGroupKeys = new Set(
          havingRes.rows.map(r => JSON.stringify(r))
        );
      }

      const buckets: GroupBucket[] = groupRes.rows.slice(0, MAX_VIZ_ROWS).map(r => {
        const groupValues: Record<string, any> = {};
        groupCols.forEach((col, i) => {
          groupValues[col] = r[i];
        });
        const rawRids = r[r.length - 1];
        let memberRids: string[] = [];
        try {
          memberRids = typeof rawRids === 'string' ? JSON.parse(rawRids).map(String) : Array.isArray(rawRids) ? rawRids.map(String) : [];
        } catch {
          memberRids = [];
        }
        const keyArr = groupCols.map((_, i) => r[i]);
        const passedHaving = passingGroupKeys ? passingGroupKeys.has(JSON.stringify(keyArr)) : true;
        return {
          groupKey: groupCols.map((c, i) => `${r[i] ?? 'NULL'}`).join(' · '),
          groupValues,
          memberRids,
          passedHaving,
          aggValues: {},
        };
      });

      collectedBuckets = buckets;

      steps.push({
        id: 'GROUP BY',
        title: `Group into ${buckets.length} bucket${buckets.length === 1 ? '' : 's'}`,
        badge: 'GROUP',
        explanation: `Collapses rows sharing the same ${clauses.groupBy} value into distinct buckets before computing aggregates.`,
        activeSqlClause: `GROUP BY ${clauses.groupBy}`,
        sourceTables: secondarySnapshot ? [primarySnapshot, secondarySnapshot] : [primarySnapshot],
        buckets,
      });

      if (clauses.having) {
        const kept = buckets.filter(b => b.passedHaving).length;
        const dropped = buckets.length - kept;
        steps.push({
          id: 'HAVING',
          title: `Filter groups (${kept} kept, ${dropped} dropped)`,
          badge: 'FILTER',
          explanation: `Evaluates "${clauses.having}" on each grouped bucket instead of individual rows.`,
          activeSqlClause: `HAVING ${clauses.having}`,
          sourceTables: secondarySnapshot ? [primarySnapshot, secondarySnapshot] : [primarySnapshot],
          buckets,
        });
      }
    }
  }

  // Helper to run SELECT/ORDER/LIMIT with preserved source row lineage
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
        const instSql = `SELECT ${ridExpr} AS _viz_src_rid, ${clauses.select} FROM ${workingFromSql}${wherePart}${orderPart}${limitPart}`;
        const instRes = await runArrowQuery(runner, instSql);
        const hiddenIdxs = new Set<number>();
        instRes.columns.forEach((c, idx) => {
          if (c === '_viz_src_rid' || c === '_viz_l_rid' || c === '_viz_r_rid') {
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
          const stableRid = occ === 0 ? srcRidStr : `${srcRidStr}~${occ}`;

          const values: Record<string, any> = {};
          let vIdx = 0;
          instRes.columns.forEach((_, idx) => {
            if (!hiddenIdxs.has(idx)) {
              values[visCols[vIdx++]] = r[idx];
            }
          });

          const sourceRids: Record<string, string[]> = {};
          if (isSimpleJoin && secondaryRef) {
            const [lRid, rRid] = srcRidStr.split('|');
            if (lRid && lRid !== 'null') sourceRids[primaryRef.id] = [lRid];
            if (rRid && rRid !== 'null') sourceRids[secondaryRef.id] = [rRid];
          } else if (srcRidStr && srcRidStr !== 'null') {
            sourceRids[primaryRef.id] = [srcRidStr];
          }

          return {
            rid: stableRid,
            sourceRids,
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
        // Fallback to plain execution if positional ORDER BY / EXCLUDE clashes with _viz_src_rid
      }
    }

    const plainRes = await runArrowQuery(runner, plainSql);
    const plainVizRows = toVizRows(plainRes.columns, plainRes.rows.slice(0, MAX_VIZ_ROWS), 'result');

    // Attach group member lineage if GROUP BY buckets are present
    if (collectedBuckets.length > 0) {
      for (const vRow of plainVizRows) {
        const matchedBucket = collectedBuckets.find(b =>
          Object.entries(b.groupValues).every(([k, val]) => vRow.values[k] === val)
        );
        if (matchedBucket) {
          const leftRids: string[] = [];
          const rightRids: string[] = [];
          for (const mr of matchedBucket.memberRids) {
            if (isSimpleJoin && secondaryRef) {
              const [l, r] = mr.split('|');
              if (l && l !== 'null') leftRids.push(l);
              if (r && r !== 'null') rightRids.push(r);
            } else {
              leftRids.push(mr);
            }
          }
          const src: Record<string, string[]> = {};
          if (leftRids.length > 0) src[primaryRef.id] = leftRids;
          if (secondaryRef && rightRids.length > 0) src[secondaryRef.id] = rightRids;
          vRow.sourceRids = src;
        }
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

  // Step 5+: SELECT / DISTINCT / ORDER BY / LIMIT against the real query
  const selectNoDistinctSql = `SELECT ${clauses.select} FROM ${clauses.from}${
    clauses.where ? ` WHERE ${clauses.where}` : ''
  }${clauses.groupBy ? ` GROUP BY ${clauses.groupBy}` : ''}${
    clauses.having ? ` HAVING ${clauses.having}` : ''
  }`;
  const selectWithDistinctSql = `SELECT ${clauses.isDistinct ? 'DISTINCT ' : ''}${clauses.select} FROM ${clauses.from}${
    clauses.where ? ` WHERE ${clauses.where}` : ''
  }${clauses.groupBy ? ` GROUP BY ${clauses.groupBy}` : ''}${
    clauses.having ? ` HAVING ${clauses.having}` : ''
  }`;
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

  const selectSourceHighlighted = [
    {
      ...primarySnapshot,
      highlightedColumns: primaryHl,
    },
    ...(secondarySnapshot
      ? [
          {
            ...secondarySnapshot,
            highlightedColumns: secondaryHl,
          },
        ]
      : []),
  ];

  steps.push({
    id: 'SELECT',
    title: `Project ${preDistinctResultTable.columns.length} column${preDistinctResultTable.columns.length === 1 ? '' : 's'}`,
    badge: 'PROJECT',
    explanation: `Evaluates expressions and keeps only the columns listed in SELECT (${clauses.select}).`,
    activeSqlClause: `SELECT ${clauses.select}`,
    sourceTables: selectSourceHighlighted,
    joinLinks: joinLinks.length > 0 ? joinLinks : undefined,
    joinLeftCol,
    joinRightCol,
    resultColTones,
    buckets: collectedBuckets.length > 0 ? collectedBuckets : undefined,
    resultTable: preDistinctResultTable,
  });

  if (clauses.isDistinct) {
    const beforeCnt = preDistinctResultTable.totalRowCount ?? preDistinctResultTable.rows.length;
    const afterCnt = distinctResultTable.totalRowCount ?? distinctResultTable.rows.length;
    steps.push({
      id: 'DISTINCT',
      title: `Remove duplicates (${beforeCnt} → ${afterCnt} unique)`,
      badge: 'DEDUP',
      explanation: `Eliminates duplicate rows from the projected output so each distinct combination appears once.`,
      activeSqlClause: `SELECT DISTINCT ${clauses.select}`,
      sourceTables: selectSourceHighlighted,
      joinLinks: joinLinks.length > 0 ? joinLinks : undefined,
      joinLeftCol,
      joinRightCol,
      resultColTones,
      buckets: collectedBuckets.length > 0 ? collectedBuckets : undefined,
      resultTable: distinctResultTable,
    });
  }

  if (clauses.orderBy) {
    steps.push({
      id: 'ORDER BY',
      title: `Sort by ${clauses.orderBy}`,
      badge: 'SORT',
      explanation: `Reorders the result rows according to "${clauses.orderBy}".`,
      activeSqlClause: `ORDER BY ${clauses.orderBy}`,
      sourceTables: selectSourceHighlighted,
      joinLinks: joinLinks.length > 0 ? joinLinks : undefined,
      joinLeftCol,
      joinRightCol,
      resultColTones,
      buckets: collectedBuckets.length > 0 ? collectedBuckets : undefined,
      resultTable: orderedResultTable,
    });
  }

  if (clauses.limit) {
    steps.push({
      id: 'LIMIT',
      title: `Keep first ${clauses.limit} row${clauses.limit === '1' ? '' : 's'}`,
      badge: 'LIMIT',
      explanation: `Slices the sorted output to return at most ${clauses.limit} rows.`,
      activeSqlClause: `LIMIT ${clauses.limit}`,
      sourceTables: selectSourceHighlighted,
      joinLinks: joinLinks.length > 0 ? joinLinks : undefined,
      joinLeftCol,
      joinRightCol,
      resultColTones,
      buckets: collectedBuckets.length > 0 ? collectedBuckets : undefined,
      resultTable: finalResultTable,
    });
  }

  return {
    kind: 'select-staged',
    sql,
    executionOrder,
    steps,
    executionTimeMs: Math.round((performance.now() - startTime) * 100) / 100,
  };
  } catch (err: any) {
    return {
      kind: 'error',
      sql,
      executionOrder: [],
      steps: [],
      errorMessage: err?.message || String(err),
      executionTimeMs: Math.round((performance.now() - startTime) * 100) / 100,
    };
  }
}

async function traceDmlQuery(
  runner: QueryRunner,
  sql: string,
  dmlKind: 'INSERT' | 'UPDATE' | 'DELETE',
  startTime: number
): Promise<QueryTraceResult> {
  const tableMatch =
    dmlKind === 'INSERT'
      ? sql.match(/INSERT\s+INTO\s+([a-zA-Z0-9_."]+)/i)
      : dmlKind === 'UPDATE'
      ? sql.match(/UPDATE\s+([a-zA-Z0-9_."]+)/i)
      : sql.match(/DELETE\s+FROM\s+([a-zA-Z0-9_."]+)/i);

  const tableName = tableMatch?.[1]?.replace(/"/g, '');
  if (!tableName) {
    return traceExplainFallback(runner, sql, startTime);
  }

  const ref: TableRef = { tableName, alias: tableName, id: tableName };
  const beforeSnap = await snapshotTable(runner, ref, 'primary');

  let afterSnap: VizTable;
  try {
    await runner.query('BEGIN;');
    await runner.query(sql);
    afterSnap = await snapshotTable(runner, ref, 'result');
  } catch (err: any) {
    return {
      kind: 'error',
      sql,
      executionOrder: [dmlKind],
      steps: [],
      errorMessage: err?.message || String(err),
      executionTimeMs: Math.round((performance.now() - startTime) * 100) / 100,
    };
  } finally {
    try {
      await runner.query('ROLLBACK;');
    } catch {
      // Ensure no dangling transaction
    }
  }

  const beforeMap = new Map(beforeSnap.rows.map(r => [r.rid, r]));
  const afterMap = new Map(afterSnap.rows.map(r => [r.rid, r]));

  const diffRows: VizRow[] = [];
  let changedCount = 0;

  for (const bRow of beforeSnap.rows) {
    const aRow = afterMap.get(bRow.rid);
    if (!aRow) {
      changedCount++;
      diffRows.push({ ...bRow, status: 'deleted' });
    } else {
      const updatedCols = beforeSnap.columns.filter(
        col => JSON.stringify(bRow.values[col]) !== JSON.stringify(aRow.values[col])
      );
      if (updatedCols.length > 0) {
        changedCount++;
        diffRows.push({
          ...aRow,
          status: 'updated',
          updatedCols,
          oldValues: bRow.values,
        });
      } else {
        diffRows.push({ ...aRow, status: 'normal' });
      }
    }
  }

  for (const aRow of afterSnap.rows) {
    if (!beforeMap.has(aRow.rid)) {
      changedCount++;
      diffRows.push({ ...aRow, status: 'inserted' });
    }
  }

  const diffTable: VizTable = {
    ...afterSnap,
    label: `${tableName} (after ${dmlKind})`,
    rows: diffRows.slice(0, MAX_VIZ_ROWS),
  };

  return {
    kind: 'dml-diff',
    sql,
    executionOrder: [dmlKind],
    steps: [
      {
        id: dmlKind,
        title: `${dmlKind} preview (${changedCount} row${changedCount === 1 ? '' : 's'} affected)`,
        badge: 'DML',
        explanation: `Dry-run preview inside a rolled-back transaction showing how ${tableName} changes without modifying saved data yet.`,
        activeSqlClause: stripTrailingSemicolons(sql),
        sourceTables: [beforeSnap],
        resultTable: diffTable,
      },
    ],
    executionTimeMs: Math.round((performance.now() - startTime) * 100) / 100,
  };
}

async function traceExplainFallback(
  runner: QueryRunner,
  sql: string,
  startTime: number
): Promise<QueryTraceResult> {
  try {
    const clean = stripTrailingSemicolons(sql);
    const explainRes = await runArrowQuery(runner, `EXPLAIN (FORMAT JSON) ${clean}`);
    const planText = String(explainRes.rows[0]?.[1] ?? explainRes.rows[0]?.[0] ?? '[]');
    let planOps: string[] = [];
    try {
      const planTree = JSON.parse(planText);
      const walk = (n: any) => {
        if (!n) return;
        if (Array.isArray(n)) {
          n.forEach(walk);
          return;
        }
        if (n.name) planOps.push(String(n.name));
        if (Array.isArray(n.children)) n.children.forEach(walk);
      };
      walk(planTree);
    } catch {
      planOps = [];
    }

    const finalRes = await runArrowQuery(runner, clean);
    const resultTable: VizTable = {
      id: 'result',
      label: 'result',
      role: 'result',
      columns: finalRes.columns,
      columnTypes: finalRes.columnTypes,
      rows: toVizRows(finalRes.columns, finalRes.rows.slice(0, MAX_VIZ_ROWS), 'result'),
      totalRowCount: finalRes.rows.length,
      truncated: finalRes.rows.length > MAX_VIZ_ROWS,
    };

    return {
      kind: 'explain-fallback',
      sql,
      executionOrder: ['EXPLAIN'],
      steps: [
        {
          id: 'EXPLAIN',
          title: 'DuckDB Operator Pipeline & Result',
          badge: 'PLAN',
          explanation:
            planOps.length > 0
              ? `Executed through ${planOps.length} DuckDB physical operators.`
              : 'Executed query directly in DuckDB-Wasm.',
          activeSqlClause: clean,
          sourceTables: [],
          explainOps: planOps.slice().reverse(),
          resultTable,
        },
      ],
      executionTimeMs: Math.round((performance.now() - startTime) * 100) / 100,
    };
  } catch (err: any) {
    return {
      kind: 'error',
      sql,
      executionOrder: [],
      steps: [],
      errorMessage: err?.message || String(err),
      executionTimeMs: Math.round((performance.now() - startTime) * 100) / 100,
    };
  }
}

export async function traceQuery(
  runner: QueryRunner | AsyncDuckDBConnection,
  rawSql: string
): Promise<QueryTraceResult> {
  const startTime = performance.now();
  const sql = extractLastStatement(rawSql);

  if (!sql) {
    return {
      kind: 'empty',
      sql: '',
      executionOrder: [],
      steps: [],
      executionTimeMs: 0,
    };
  }

  const dmlMatch = sql.match(/^\s*(INSERT|UPDATE|DELETE)\b/i);
  if (dmlMatch) {
    return traceDmlQuery(
      runner,
      sql,
      dmlMatch[1].toUpperCase() as 'INSERT' | 'UPDATE' | 'DELETE',
      startTime
    );
  }

  if (/^\s*(SELECT|WITH)\b/i.test(sql)) {
    return traceSelectQuery(runner, sql, startTime);
  }

  return traceExplainFallback(runner, sql, startTime);
}
