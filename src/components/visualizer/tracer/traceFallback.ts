import {
  elapsedMs,
  makeErrorResult,
  makeResultTable,
  runArrowQuery,
} from './dbHelpers';
import { stripLeadingComments, stripTrailingSemicolons } from './sqlScanner';
import type { ExplainOpInfo, QueryRunner, QueryTraceResult } from './types';

interface DuckDbExplainNode {
  name?: unknown;
  extra_info?: unknown;
  children?: unknown;
}

function formatExtraInfo(extra: unknown): string | undefined {
  if (!extra) return undefined;
  if (typeof extra === 'string') return extra.trim() || undefined;
  if (typeof extra === 'object') {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(extra as Record<string, unknown>)) {
      if (k === 'Estimated Cardinality' || v === null || v === undefined) continue;
      const valStr = Array.isArray(v)
        ? v.join(', ')
        : typeof v === 'object'
        ? JSON.stringify(v)
        : String(v);
      if (valStr.trim()) parts.push(`${k}: ${valStr.trim()}`);
    }
    return parts.length > 0 ? parts.join(' · ') : undefined;
  }
  return undefined;
}

function describeFallbackStatement(cleanSql: string, opCount: number, reason?: string): {
  title: string;
  badge: string;
  explanation: string;
} {
  if (/^(CREATE|ALTER|DROP)\b/i.test(cleanSql)) {
    return {
      title: 'Schema / DDL Statement',
      badge: 'DDL',
      explanation:
        reason ??
        'Modifies database schema definitions rather than transforming table rows. Executed directly in DuckDB-Wasm.',
    };
  }
  if (/^COPY\b/i.test(cleanSql)) {
    return {
      title: 'DuckDB Bulk COPY Pipeline',
      badge: 'COPY',
      explanation:
        reason ??
        'Streams query output directly to or from an external file format via DuckDB physical operators.',
    };
  }
  if (/^EXPLAIN\b/i.test(cleanSql)) {
    return {
      title: 'DuckDB Query Plan Output',
      badge: 'EXPLAIN',
      explanation:
        reason ??
        'Displays DuckDB’s own logical/physical execution plan output directly.',
    };
  }
  return {
    title: 'DuckDB Operator Pipeline & Result',
    badge: 'PLAN',
    explanation:
      reason ??
      (opCount > 0
        ? `Executed through ${opCount} DuckDB physical operators. Click any operator on the left to inspect its details.`
        : 'Executed statement directly in DuckDB-Wasm.'),
  };
}

/**
 * Single centralized fallback tracer used by all other tracers only when a statement
 * genuinely cannot be animated as a table-to-table flow (pure DDL, COPY, EXPLAIN, etc.).
 */
export async function traceExplainFallback(
  runner: QueryRunner,
  sql: string,
  startTime: number,
  reason?: string
): Promise<QueryTraceResult> {
  try {
    const clean = stripLeadingComments(stripTrailingSemicolons(sql));
    let planOps: string[] = [];
    let planDetails: ExplainOpInfo[] = [];

    if (!/^EXPLAIN\b/i.test(clean)) {
      try {
        const explainRes = await runArrowQuery(runner, `EXPLAIN (FORMAT JSON) ${clean}`);
        const planText = String(explainRes.rows[0]?.[1] ?? explainRes.rows[0]?.[0] ?? '[]');
        const planTree: unknown = JSON.parse(planText);

        const walk = (node: unknown) => {
          if (!node) return;
          if (Array.isArray(node)) {
            node.forEach(walk);
            return;
          }
          if (typeof node !== 'object') return;
          const n = node as DuckDbExplainNode;
          if (n.name) {
            const op = String(n.name);
            const detail = formatExtraInfo(n.extra_info);
            const prev = planDetails[planDetails.length - 1];
            if (!prev || prev.name !== op || prev.detail !== detail) {
              planOps.push(op);
              planDetails.push({ name: op, detail });
            }
          }
          if (Array.isArray(n.children)) n.children.forEach(walk);
        };
        walk(planTree);
      } catch {
        planOps = [];
        planDetails = [];
      }
    }

    const finalRes = await runArrowQuery(runner, clean);
    const resultTable = makeResultTable('result', 'result', finalRes);
    const copy = describeFallbackStatement(clean, planOps.length, reason);

    return {
      kind: 'explain-fallback',
      sql,
      executionOrder: ['EXPLAIN'],
      steps: [
        {
          id: 'EXPLAIN',
          resultKind: 'result',
          title: copy.title,
          badge: copy.badge,
          explanation: copy.explanation,
          activeSqlClause: clean,
          sourceTables: [],
          explainOps: planOps.slice().reverse(),
          explainOpDetails: planDetails.slice().reverse(),
          resultTable,
        },
      ],
      executionTimeMs: elapsedMs(startTime),
    };
  } catch (err) {
    return makeErrorResult(sql, err, startTime);
  }
}
