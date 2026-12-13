export type SqlTokenKind = 'word' | 'quoted' | 'string' | 'punct' | 'other';

export interface SqlToken {
  kind: SqlTokenKind;
  text: string;
  upper: string;
  start: number;
  end: number;
  depth: number;
}

/**
 * Single canonical SQL lexer respecting single-quoted strings (with '' escapes),
 * double-quoted identifiers (with "" escapes), -- line comments, /* block comments * /,
 * and parenthesis nesting depth. Comments and whitespace are omitted from the stream.
 */
export function tokenizeSql(sql: string): SqlToken[] {
  const tokens: SqlToken[] = [];
  let depth = 0;
  let i = 0;
  const n = sql.length;

  while (i < n) {
    const ch = sql[i];
    const next = sql[i + 1];

    // Whitespace
    if (ch <= ' ') {
      i++;
      continue;
    }

    // Line comment
    if (ch === '-' && next === '-') {
      const nl = sql.indexOf('\n', i + 2);
      i = nl === -1 ? n : nl + 1;
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }

    // Single-quoted string literal
    if (ch === "'") {
      const start = i++;
      while (i < n) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      const text = sql.slice(start, i);
      tokens.push({ kind: 'string', text, upper: text, start, end: i, depth });
      continue;
    }

    // Double-quoted identifier
    if (ch === '"') {
      const start = i++;
      while (i < n) {
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      const text = sql.slice(start, i);
      tokens.push({ kind: 'quoted', text, upper: text.toUpperCase(), start, end: i, depth });
      continue;
    }

    // Parentheses & punctuation
    if (ch === '(') {
      tokens.push({ kind: 'punct', text: '(', upper: '(', start: i, end: i + 1, depth });
      depth++;
      i++;
      continue;
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1);
      tokens.push({ kind: 'punct', text: ')', upper: ')', start: i, end: i + 1, depth });
      i++;
      continue;
    }
    if (ch === ',' || ch === ';' || ch === '.' || ch === '*') {
      tokens.push({ kind: 'punct', text: ch, upper: ch, start: i, end: i + 1, depth });
      i++;
      continue;
    }

    // Word / identifier / keyword
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i++;
      while (i < n && /[a-zA-Z0-9_$]/.test(sql[i])) i++;
      const text = sql.slice(start, i);
      tokens.push({ kind: 'word', text, upper: text.toUpperCase(), start, end: i, depth });
      continue;
    }

    // Other symbols / numbers
    const start = i++;
    while (i < n && !/[\s'"(),;.*a-zA-Z_]/.test(sql[i])) {
      if ((sql[i] === '-' && sql[i + 1] === '-') || (sql[i] === '/' && sql[i + 1] === '*')) break;
      i++;
    }
    const text = sql.slice(start, i);
    tokens.push({ kind: 'other', text, upper: text.toUpperCase(), start, end: i, depth });
  }

  return tokens;
}

export function stripTrailingSemicolons(sql: string): string {
  return sql.trim().replace(/;+\s*$/, '').trim();
}

export function stripLeadingComments(sql: string): string {
  const tokens = tokenizeSql(sql);
  if (tokens.length === 0) return '';
  return sql.slice(tokens[0].start).trim();
}

export function extractAllStatements(rawSql: string): string[] {
  const tokens = tokenizeSql(rawSql);
  const statements: string[] = [];
  let stmtStart = 0;

  for (const tok of tokens) {
    if (tok.depth === 0 && tok.kind === 'punct' && tok.text === ';') {
      const slice = rawSql.slice(stmtStart, tok.start).trim();
      if (stripLeadingComments(slice)) statements.push(slice);
      stmtStart = tok.end;
    }
  }

  const tail = rawSql.slice(stmtStart).trim();
  if (stripLeadingComments(tail)) statements.push(tail);
  return statements;
}

export function extractLastStatement(rawSql: string): string {
  const statements = extractAllStatements(rawSql);
  return statements.length > 0 ? statements[statements.length - 1] : '';
}

export function splitTopLevelCommas(expr: string): string[] {
  const tokens = tokenizeSql(expr);
  const parts: string[] = [];
  let start = 0;
  for (const tok of tokens) {
    if (tok.depth === 0 && tok.kind === 'punct' && tok.text === ',') {
      const slice = expr.slice(start, tok.start).trim();
      if (slice) parts.push(slice);
      start = tok.end;
    }
  }
  const tail = expr.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

const UNSUPPORTED_STAGED_SINGLES = new Set([
  'UNION',
  'INTERSECT',
  'EXCEPT',
  'PIVOT',
  'UNPIVOT',
]);

/**
 * Returns true if the SQL contains any window function (`OVER (...)` or named `OVER w`).
 */
export function hasWindowFunction(sql: string): boolean {
  const tokens = tokenizeSql(sql);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const next = tokens[i + 1];
    if (
      t.kind === 'word' &&
      t.upper === 'OVER' &&
      next &&
      ((next.kind === 'punct' && next.text === '(') || next.kind === 'word' || next.kind === 'quoted')
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if the SQL contains an aggregate `FILTER (WHERE ...)` clause.
 */
export function hasAggregateFilter(sql: string): boolean {
  const tokens = tokenizeSql(sql);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const next = tokens[i + 1];
    if (t.kind === 'word' && t.upper === 'FILTER' && next?.kind === 'punct' && next.text === '(') {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if the SQL contains constructs that cannot be decomposed inside single-SELECT
 * tracing (set ops, top-level PIVOT/UNPIVOT, LATERAL).
 */
export function hasComplexSelectConstruct(sql: string): boolean {
  const tokens = tokenizeSql(sql);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.depth !== 0 || t.kind !== 'word') continue;
    if (UNSUPPORTED_STAGED_SINGLES.has(t.upper)) return true;
  }
  return false;
}

export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

export function quoteTableRef(tableName: string): string {
  return tableName
    .split('.')
    .map(part => quoteIdent(part.replace(/^"|"$/g, '')))
    .join('.');
}

export function unquoteIdent(tokenText: string): string {
  if (tokenText.startsWith('"') && tokenText.endsWith('"') && tokenText.length >= 2) {
    return tokenText.slice(1, -1).replace(/""/g, '"');
  }
  return tokenText;
}
