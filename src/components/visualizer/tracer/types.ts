export type ClauseId =
  | 'FROM'
  | 'JOIN'
  | 'WHERE'
  | 'GROUP BY'
  | 'HAVING'
  | 'WINDOW'
  | 'QUALIFY'
  | 'SELECT'
  | 'DISTINCT'
  | 'ORDER BY'
  | 'LIMIT'
  | 'PIVOT'
  | 'UNPIVOT'
  | 'UNION'
  | 'UNION ALL'
  | 'INTERSECT'
  | 'EXCEPT'
  | 'SUMMARIZE'
  | 'DESCRIBE'
  | 'PRAGMA'
  | 'SHOW'
  | 'INSERT'
  | 'UPDATE'
  | 'DELETE'
  | 'EXPLAIN'
  | `CTE: ${string}`;

export type RowStatus = 'normal' | 'pass' | 'fail' | 'inserted' | 'deleted' | 'updated';
export type TableSourceKind = 'table' | 'cte' | 'view' | 'catalog' | 'expression' | 'branch';
export type ResultKind = 'result' | 'cte' | 'view' | 'dml';
export type ColumnTone = 'a' | 'b' | 'c' | 'neutral';

export interface VizRow {
  rid: string;
  sourceRids: Record<string, string[]>;
  values: Record<string, unknown>;
  status?: RowStatus;
  updatedCols?: string[];
  oldValues?: Record<string, unknown>;
}

export interface VizTable {
  id: string;
  label: string;
  role: 'primary' | 'secondary' | 'result';
  sourceKind?: TableSourceKind;
  columns: string[];
  columnTypes?: string[];
  rows: VizRow[];
  totalRowCount?: number;
  truncated?: boolean;
  hasRowId?: boolean;
  highlightedColumns?: string[];
}

export interface JoinLink {
  leftTableId: string;
  leftRid: string;
  leftKeyVal: unknown;
  rightTableId: string;
  rightRid: string;
  rightKeyVal: unknown;
  matched: boolean;
}

export interface GroupBucket {
  groupKey: string;
  groupValues: Record<string, unknown>;
  memberRids: string[];
  passedHaving: boolean;
}

export interface ExplainOpInfo {
  name: string;
  detail?: string;
}

export interface TraceStep {
  id: ClauseId;
  stageLabel?: string;
  resultKind?: ResultKind;
  title: string;
  badge: string;
  explanation: string;
  activeSqlClause?: string;
  sourceTables: VizTable[];
  joinLinks?: JoinLink[];
  joinSplitIndex?: number;
  joinLeftCol?: string;
  joinRightCol?: string;
  resultColTones?: ColumnTone[];
  buckets?: GroupBucket[];
  explainOps?: string[];
  explainOpDetails?: ExplainOpInfo[];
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
  query: (sql: string) => Promise<unknown>;
}

export interface TableRef {
  tableName: string;
  alias: string;
  id: string;
}

export interface ParsedClauses {
  select: string;
  isDistinct: boolean;
  distinctOn?: string;
  from: string;
  where?: string;
  groupBy?: string;
  having?: string;
  windowClause?: string;
  qualify?: string;
  orderBy?: string;
  limit?: string;
}

export interface ParsedCteDef {
  name: string;
  bodySql: string;
  rawDef: string;
}

export interface ParsedWithQuery {
  isRecursive: boolean;
  ctes: ParsedCteDef[];
  mainSql: string;
}
