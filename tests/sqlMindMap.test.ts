import { describe, it, expect } from 'vitest';
import { render } from 'svelte/server';
import {
  SQL_MIND_MAP_ROOT,
  collectIdsAtDepth,
  countDescendants,
  type MindMapNode,
} from '../src/components/mindmap/mindMapData';
import { DUCKDB_CHEAT_SHEET_ITEMS } from '../src/data/duckdbCheatSheetData';
import { computeMindMapLayout } from '../src/components/mindmap/mindMapLayout';
import SqlMindMap from '../src/components/mindmap/SqlMindMap.svelte';

function flattenNodes(node: MindMapNode, out: MindMapNode[] = []): MindMapNode[] {
  out.push(node);
  if (node.children) {
    for (const c of node.children) flattenNodes(c, out);
  }
  return out;
}

describe('SQL & DuckDB Interactive Mind Map', () => {
  it('covers DQL, DDL, DML, Strings & Regex, Dates, Window & Aggregates, and Nested Types', () => {
    const topIds = (SQL_MIND_MAP_ROOT.children ?? []).map(c => c.id);
    expect(topIds).toEqual(
      expect.arrayContaining(['dql', 'ddl', 'dml', 'strings', 'dates', 'window-agg', 'nested'])
    );
    expect(countDescendants(SQL_MIND_MAP_ROOT)).toBeGreaterThan(55);
  });

  it('links every cheatSheetId to a real item in DUCKDB_CHEAT_SHEET_ITEMS', () => {
    const validIds = new Set(DUCKDB_CHEAT_SHEET_ITEMS.map(i => i.id));
    const allNodes = flattenNodes(SQL_MIND_MAP_ROOT);
    const linked = allNodes.filter(n => n.cheatSheetId);

    expect(linked.length).toBeGreaterThan(25);
    for (const n of linked) {
      expect(validIds.has(n.cheatSheetId!), `Invalid cheatSheetId "${n.cheatSheetId}" on node "${n.id}"`).toBe(true);
    }
  });

  it('computes non-overlapping layout, honors collapsedIds, and auto-expands search hits', () => {
    const overviewCollapsed = collectIdsAtDepth(SQL_MIND_MAP_ROOT, 2);
    const overviewLayout = computeMindMapLayout(SQL_MIND_MAP_ROOT, overviewCollapsed, '');
    const fullLayout = computeMindMapLayout(SQL_MIND_MAP_ROOT, new Set(), '');

    expect(fullLayout.nodes.length).toBeGreaterThan(overviewLayout.nodes.length);
    expect(fullLayout.edges.length).toBe(fullLayout.nodes.length - 1);

    // Search for a deep leaf ("regexp_extract") auto-expands its collapsed parent branch
    const searchLayout = computeMindMapLayout(SQL_MIND_MAP_ROOT, overviewCollapsed, 'regexp_extract');
    expect(searchLayout.matchIds.has('str-regexp-extract')).toBe(true);
    expect(searchLayout.nodes.some(n => n.id === 'str-regexp-extract')).toBe(true);
  });

  it('renders SqlMindMap.svelte cleanly with Svelte 5 SSR', () => {
    const { body } = render(SqlMindMap, { props: {} });
    expect(body).toContain('Interactive SQL &amp; DuckDB Mind Map');
    expect(body).toContain('DuckDB &amp; SQL');
    expect(body).toContain('DQL · Querying');
    expect(body).toContain('DDL · Definition');
    expect(body).toContain('DML &amp; I/O');
  });
});
