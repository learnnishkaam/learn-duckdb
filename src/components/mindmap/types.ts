export type MindMapAccent =
  | 'duck'
  | 'teal'
  | 'amber'
  | 'blue'
  | 'rose'
  | 'purple'
  | 'emerald'
  | 'ink';

export interface MindMapNode {
  id: string;
  label: string;
  badge?: string;
  accent?: MindMapAccent;
  syntax?: string;
  summary?: string;
  exampleSql?: string;
  cheatSheetId?: string;
  children?: MindMapNode[];
}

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
  descendantIds: Map<string, string[]>;
}

export interface AccentThemeToken {
  stroke: string;
  dot: string;
  bg: string;
  badgeBg: string;
  badgeText: string;
}

export const ACCENT_THEME: Record<MindMapAccent, AccentThemeToken> = {
  ink: { stroke: '#111827', dot: '#111827', bg: '#111827', badgeBg: '#FEC62E', badgeText: '#111827' },
  duck: { stroke: '#D97706', dot: '#FEC62E', bg: '#FEF3C7', badgeBg: '#FEC62E', badgeText: '#111827' },
  teal: { stroke: '#0E7490', dot: '#0E7490', bg: '#ECFEFF', badgeBg: '#0E7490', badgeText: '#FFFFFF' },
  amber: { stroke: '#EA580C', dot: '#EA580C', bg: '#FFF7ED', badgeBg: '#EA580C', badgeText: '#FFFFFF' },
  blue: { stroke: '#2563EB', dot: '#2563EB', bg: '#EFF6FF', badgeBg: '#2563EB', badgeText: '#FFFFFF' },
  rose: { stroke: '#E11D48', dot: '#E11D48', bg: '#FFF1F2', badgeBg: '#E11D48', badgeText: '#FFFFFF' },
  purple: { stroke: '#7C3AED', dot: '#7C3AED', bg: '#F5F3FF', badgeBg: '#7C3AED', badgeText: '#FFFFFF' },
  emerald: { stroke: '#059669', dot: '#059669', bg: '#ECFDF5', badgeBg: '#059669', badgeText: '#FFFFFF' },
};
