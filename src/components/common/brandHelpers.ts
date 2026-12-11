export type BrandId =
  | 'duckdb'
  | 'snowflake'
  | 'python'
  | 'postgres'
  | 'bigquery'
  | 'sqlite'
  | 'presto'
  | 'buymeacoffee';

export interface ParityBadgePart {
  text: string;
  brand: BrandId | null;
}

export function resolveBrandId(name: string): BrandId | null {
  const lower = name.toLowerCase();

  if (lower === 'duckdb') return 'duckdb';
  if (lower === 'snowflake') return 'snowflake';
  if (lower === 'python') return 'python';
  if (lower === 'postgres' || lower === 'postgresql') return 'postgres';
  if (lower === 'bigquery') return 'bigquery';
  if (lower === 'sqlite') return 'sqlite';
  if (lower === 'presto') return 'presto';

  return null;
}

export function parseParityBadge(badge: string): ParityBadgePart[] {
  const parts = badge.split(/(DuckDB|Snowflake|BigQuery|PostgreSQL|Postgres|SQLite|Python|Presto)/g);

  return parts.map(part => ({
    text: part,
    brand: resolveBrandId(part),
  }));
}
