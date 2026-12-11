import type { MindMapAccent, MindMapNode } from '../../data/sqlMindMapData';

export interface PositionedMindMapNode {
  id: string;
  parentId: string | null;
  ancestorIds: string[];
  depth: number;
  node: MindMapNode;
  accent: MindMapAccent;
  x: number;
  y: number;
  w: number;
  h: number;
  hasChildren: boolean;
  isCollapsed: boolean;
  hiddenChildCount: number;
  isMatch: boolean;
}

export interface MindMapEdge {
  id: string;
  fromId: string;
  toId: string;
  accent: MindMapAccent;
  path: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface MindMapLayout {
  nodes: PositionedMindMapNode[];
  edges: MindMapEdge[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number; w: number; h: number };
  matchIds: Set<string>;
}

const NODE_H_BY_DEPTH = [44, 36, 32, 28];
const COL_GAP_BY_DEPTH = [72, 64, 56, 48];
const ROW_GAP_LEAF = 10;
const ROW_GAP_BRANCH = 18;

function estimateNodeWidth(node: MindMapNode, depth: number, hasChildren: boolean, isCollapsed: boolean): number {
  const charW = depth === 0 ? 9.4 : depth === 1 ? 8.1 : depth === 2 ? 7.4 : 7.0;
  const basePad = depth === 0 ? 34 : 26;
  const badgeW = node.badge ? node.badge.length * 6.2 + 18 : 0;
  const toggleW = hasChildren ? (isCollapsed ? 38 : 26) : 0;
  const raw = Math.ceil(node.label.length * charW + basePad + badgeW + toggleW);
  const minW = depth === 0 ? 180 : depth === 1 ? 150 : 120;
  const maxW = depth === 0 ? 260 : 320;
  return Math.max(minW, Math.min(maxW, raw));
}

function nodeMatchesSearch(node: MindMapNode, q: string): boolean {
  if (!q) return false;
  const lower = q.toLowerCase();
  if (node.label.toLowerCase().includes(lower)) return true;
  if (node.badge && node.badge.toLowerCase().includes(lower)) return true;
  if (node.syntax && node.syntax.toLowerCase().includes(lower)) return true;
  if (node.summary && node.summary.toLowerCase().includes(lower)) return true;
  return false;
}

function findMatchingAndAncestorIds(
  root: MindMapNode,
  searchQuery: string
): { matchIds: Set<string>; forceExpandIds: Set<string> } {
  const matchIds = new Set<string>();
  const forceExpandIds = new Set<string>();
  const trimmed = searchQuery.trim();
  if (!trimmed) return { matchIds, forceExpandIds };

  function walk(node: MindMapNode, ancestors: string[]): boolean {
    const selfHit = nodeMatchesSearch(node, trimmed);
    if (selfHit) matchIds.add(node.id);

    let descendantHit = false;
    if (node.children) {
      for (const child of node.children) {
        if (walk(child, [...ancestors, node.id])) {
          descendantHit = true;
        }
      }
    }

    if (selfHit || descendantHit) {
      for (const anc of ancestors) forceExpandIds.add(anc);
      if (descendantHit) forceExpandIds.add(node.id);
      return true;
    }
    return false;
  }

  walk(root, []);
  return { matchIds, forceExpandIds };
}

interface InternalTree {
  node: MindMapNode;
  parentId: string | null;
  ancestorIds: string[];
  depth: number;
  accent: MindMapAccent;
  w: number;
  h: number;
  hasChildren: boolean;
  isCollapsed: boolean;
  hiddenChildCount: number;
  isMatch: boolean;
  children: InternalTree[];
  subtreeHeight: number;
  x: number;
  y: number;
}

function countAllDirectAndIndirect(node: MindMapNode): number {
  if (!node.children || node.children.length === 0) return 0;
  let n = 0;
  for (const c of node.children) {
    n += 1 + countAllDirectAndIndirect(c);
  }
  return n;
}

export function computeMindMapLayout(
  root: MindMapNode,
  collapsedIds: Set<string>,
  searchQuery = ''
): MindMapLayout {
  const { matchIds, forceExpandIds } = findMatchingAndAncestorIds(root, searchQuery);

  function buildTree(
    node: MindMapNode,
    parentId: string | null,
    ancestorIds: string[],
    depth: number,
    inheritedAccent: MindMapAccent
  ): InternalTree {
    const accent = node.accent ?? inheritedAccent;
    const hasChildren = Boolean(node.children && node.children.length > 0);
    const isCollapsed = hasChildren && collapsedIds.has(node.id) && !forceExpandIds.has(node.id);
    const hiddenChildCount = isCollapsed ? countAllDirectAndIndirect(node) : 0;
    const h = NODE_H_BY_DEPTH[Math.min(depth, NODE_H_BY_DEPTH.length - 1)];
    const w = estimateNodeWidth(node, depth, hasChildren, isCollapsed);

    const visibleChildren: InternalTree[] = [];
    if (hasChildren && !isCollapsed && node.children) {
      const nextAncestors = [...ancestorIds, node.id];
      for (const child of node.children) {
        visibleChildren.push(buildTree(child, node.id, nextAncestors, depth + 1, accent));
      }
    }

    const rowGap = depth <= 1 ? ROW_GAP_BRANCH : ROW_GAP_LEAF;
    let childrenTotalH = 0;
    if (visibleChildren.length > 0) {
      for (let i = 0; i < visibleChildren.length; i++) {
        childrenTotalH += visibleChildren[i].subtreeHeight;
        if (i < visibleChildren.length - 1) childrenTotalH += rowGap;
      }
    }

    const subtreeHeight = Math.max(h, childrenTotalH);

    return {
      node,
      parentId,
      ancestorIds,
      depth,
      accent,
      w,
      h,
      hasChildren,
      isCollapsed,
      hiddenChildCount,
      isMatch: matchIds.has(node.id),
      children: visibleChildren,
      subtreeHeight,
      x: 0,
      y: 0,
    };
  }

  const tree = buildTree(root, null, [], 0, 'ink');

  const nodes: PositionedMindMapNode[] = [];
  const edges: MindMapEdge[] = [];

  function assignCoords(item: InternalTree, x: number, topY: number) {
    item.x = x;
    item.y = Math.round(topY + (item.subtreeHeight - item.h) / 2);

    nodes.push({
      id: item.node.id,
      parentId: item.parentId,
      ancestorIds: item.ancestorIds,
      depth: item.depth,
      node: item.node,
      accent: item.accent,
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      hasChildren: item.hasChildren,
      isCollapsed: item.isCollapsed,
      hiddenChildCount: item.hiddenChildCount,
      isMatch: item.isMatch,
    });

    if (item.children.length === 0) return;

    const gapX = COL_GAP_BY_DEPTH[Math.min(item.depth, COL_GAP_BY_DEPTH.length - 1)];
    const childX = item.x + item.w + gapX;
    const rowGap = item.depth <= 1 ? ROW_GAP_BRANCH : ROW_GAP_LEAF;

    let childrenBlockH = 0;
    for (let i = 0; i < item.children.length; i++) {
      childrenBlockH += item.children[i].subtreeHeight;
      if (i < item.children.length - 1) childrenBlockH += rowGap;
    }

    let cursorY = topY + (item.subtreeHeight - childrenBlockH) / 2;
    const x1 = item.x + item.w;
    const y1 = item.y + item.h / 2;

    for (const child of item.children) {
      assignCoords(child, childX, cursorY);
      const x2 = child.x;
      const y2 = child.y + child.h / 2;
      const midX = x1 + (x2 - x1) * 0.52;
      const path = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;

      edges.push({
        id: `${item.node.id}->${child.node.id}`,
        fromId: item.node.id,
        toId: child.node.id,
        accent: child.accent,
        path,
        x1,
        y1,
        x2,
        y2,
      });

      cursorY += child.subtreeHeight + rowGap;
    }
  }

  assignCoords(tree, 36, 36);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.w > maxX) maxX = n.x + n.w;
    if (n.y + n.h > maxY) maxY = n.y + n.h;
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 400;
    maxY = 240;
  }

  return {
    nodes,
    edges,
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      w: Math.max(200, maxX - minX),
      h: Math.max(160, maxY - minY),
    },
    matchIds,
  };
}
