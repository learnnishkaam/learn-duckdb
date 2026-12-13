import type { TraceStep, VizRow, VizTable } from '../tracer';
import type { RowVisualStatus } from './types';

export const MAX_SCENE_ROWS = 12;
export const MAX_SOURCE_COLS = 6;
export const MAX_RESULT_COLS = 8;
export const MAX_SOURCE_CELL_CHARS = 36;
export const MAX_RESULT_CELL_CHARS = 64;

export const ZONE_PAD_X = 18;
export const ZONE_PAD_TOP = 42;
export const ZONE_PAD_BOTTOM = 18;
export const SLAB_HEADER_H = 44;
export const COL_HEADER_H = 26;
export const ROW_H = 30;
export const ROW_PITCH = 36;
export const ROW_INSET = 12;
export const TABLE_GAP_X = 64;
export const ZONE_GAP_X = 68;
export const SLOT_H = 40;
export const SLOT_GAP = 8;

export function hashKeyBadge(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.abs(Math.trunc(val)) % 6;
  }
  const str = String(val ?? '');
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h) % 6;
}

export function safeStringify(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'bigint') return val.toString();
  if (val instanceof Date) return val.toISOString();
  if (val instanceof Uint8Array) {
    return `0x${Array.from(val.slice(0, 16), b => b.toString(16).padStart(2, '0')).join('')}`;
  }
  if (typeof val === 'object') {
    try {
      return JSON.stringify(val, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    } catch {
      return String(val);
    }
  }
  return String(val);
}

export function formatVal(
  val: unknown,
  maxChars = MAX_RESULT_CELL_CHARS
): { text: string; fullText: string } {
  const fullText = safeStringify(val);
  if (fullText.length <= maxChars) {
    return { text: fullText, fullText };
  }
  return { text: fullText.slice(0, maxChars - 1) + '…', fullText };
}

export function shortColName(col: string): string {
  const qual = col.match(/^[a-zA-Z_][a-zA-Z0-9_]*\.([a-zA-Z_][a-zA-Z0-9_]*)$/);
  return qual ? qual[1] : col;
}

export function pickColumns(table: VizTable, maxCols = MAX_RESULT_COLS): string[] {
  if (table.columns.length <= maxCols) return table.columns;
  const hl = new Set(table.highlightedColumns || []);
  const prioritized = [
    ...table.columns.filter(c => hl.has(c)),
    ...table.columns.filter(c => !hl.has(c)),
  ];
  return prioritized.slice(0, maxCols);
}

export function measureColumnWidths(
  cols: string[],
  rows: VizRow[],
  options: { isResult: boolean; maxChars: number }
): number[] {
  const minW = options.isResult ? 64 : 58;
  const maxW = options.isResult ? 520 : 300;
  return cols.map(col => {
    const headerW = Math.ceil(shortColName(col).length * 6.8 + 16);
    let cellW = 0;
    for (const r of rows) {
      const formatted = formatVal(r.values[col], options.maxChars).text;
      let len = formatted.length;
      if (r.status === 'updated' && r.updatedCols?.includes(col) && r.oldValues) {
        const oldFormatted = formatVal(r.oldValues[col], options.maxChars).text;
        len = oldFormatted.length + formatted.length + 2;
      }
      const w = Math.ceil(len * 8.1 + 18);
      if (w > cellW) cellW = w;
    }
    return Math.min(maxW, Math.max(minW, headerW, cellW));
  });
}

export interface SlabMetrics {
  colWidths: number[];
  sublabelText: string;
  slabW: number;
  slabH: number;
}

export function measureSlabMetrics(
  label: string,
  visCols: string[],
  visRows: VizRow[],
  totalRowCount: number | undefined,
  hiddenColsCount: number,
  options: { isResult: boolean; maxChars: number; minSlabW: number; extraInnerPad?: number }
): SlabMetrics {
  const colWidths = measureColumnWidths(visCols, visRows, {
    isResult: options.isResult,
    maxChars: options.maxChars,
  });
  const innerW = colWidths.reduce((a, b) => a + b, 0);
  const rowCountLabel =
    totalRowCount && totalRowCount > visRows.length
      ? `${visRows.length}/${totalRowCount} rows`
      : `${visRows.length} ${visRows.length === 1 ? 'row' : 'rows'}`;
  const sublabelText =
    hiddenColsCount > 0 ? `${rowCountLabel} · +${hiddenColsCount} cols` : rowCountLabel;
  const headerMinW = Math.min(380, Math.ceil(label.length * 8.4 + sublabelText.length * 7.2 + 86));
  const slabW = Math.max(
    options.minSlabW,
    headerMinW,
    innerW + ROW_INSET * 2 + (options.extraInnerPad ?? 0)
  );
  const slabH = SLAB_HEADER_H + COL_HEADER_H + Math.max(1, visRows.length) * ROW_PITCH + 12;

  return { colWidths, sublabelText, slabW, slabH };
}

export function mapRowStatus(
  status: VizRow['status'],
  stepId: TraceStep['id']
): RowVisualStatus {
  switch (status) {
    case 'pass':
      return 'match';
    case 'fail':
      return stepId === 'JOIN' ? 'nomatch' : 'out';
    case 'inserted':
      return 'inserted';
    case 'deleted':
      return 'deleted';
    case 'updated':
      return 'updated';
    default:
      return 'idle';
  }
}
