import type { ColumnTone } from '../tracer';

export type Tone = ColumnTone;
export type AnchorSide = 'l' | 'r' | 't' | 'b';
export type RowVisualStatus = 'idle' | 'match' | 'out' | 'nomatch' | 'inserted' | 'deleted' | 'updated';

export interface SceneCell {
  col: string;
  text: string;
  fullText: string;
  oldText?: string;
  isNull: boolean;
  isHighlight: boolean;
  isUpdated: boolean;
  keyBadge?: number;
  width: number;
}

export interface SlabColumnHeader {
  name: string;
  width: number;
  isHighlight: boolean;
  tone?: Tone;
}

export interface SceneNodeBase {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  tone: Tone;
  groups: string[];
  delay: number;
  enterFrom?: string;
  enterMode?: 'drop' | 'rise';
}

export interface ZoneNode extends SceneNodeBase {
  kind: 'zone';
  label: string;
}

export interface SlabNode extends SceneNodeBase {
  kind: 'slab';
  slabKind: 'table' | 'result' | 'aside';
  label: string;
  sublabel?: string;
  emptyMessage?: string;
  columns?: SlabColumnHeader[];
}

export interface RowNode extends SceneNodeBase {
  kind: 'row';
  status: RowVisualStatus;
  cells: SceneCell[];
}

export interface SegNode extends SceneNodeBase {
  kind: 'seg';
  segPos: 'single' | 'first' | 'last';
  status: RowVisualStatus;
  isNullSeg?: boolean;
  cells: SceneCell[];
}

export interface SlotNode extends SceneNodeBase {
  kind: 'slot';
  slotTitle: string;
  slotCount: string;
  slotOk: boolean;
}

export interface TokenNode extends SceneNodeBase {
  kind: 'token';
  tokenText: string;
  tokenOk: boolean;
}

export interface OpNode extends SceneNodeBase {
  kind: 'op';
  opName: string;
  opDetail?: string;
  opIndex: number;
}

export type SceneNode =
  | ZoneNode
  | SlabNode
  | RowNode
  | SegNode
  | SlotNode
  | TokenNode
  | OpNode;

export interface SceneLink {
  key: string;
  kind: 'match' | 'trace';
  fromKey: string;
  fromSide: AnchorSide;
  toKey: string;
  toSide: AnchorSide;
  bend: number;
  arrow: boolean;
  draw: boolean;
  delay: number;
  hoverOnly: boolean;
  groups: string[];
}

export interface SceneCallout {
  key: string;
  anchorKey: string;
  side: 'l' | 'r';
  text: string;
  tone: 'ok' | 'warn' | 'info';
  delay: number;
  groups: string[];
}

export interface SceneFrame {
  nodes: SceneNode[];
  links: SceneLink[];
  callouts: SceneCallout[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

export interface RectState {
  x: number;
  y: number;
  w: number;
  h: number;
  o: number;
  s: number;
}

export interface RenderedNode {
  key: string;
  node: SceneNode;
  cur: RectState;
}

export interface ProjectedLink {
  key: string;
  kind: SceneLink['kind'];
  d: string;
  x1: number;
  y1: number;
  headPath: string;
  showHead: boolean;
  drawDash: string | null;
  hoverOnly: boolean;
  groups: string[];
  p: number;
}

export interface ProjectedCallout {
  key: string;
  x: number;
  y: number;
  ax: number;
  ay: number;
  side: 'l' | 'r';
  text: string;
  tone: SceneCallout['tone'];
  opacity: number;
  groups: string[];
}

export interface SelectedOperator {
  index: number;
  name: string;
  detail: string;
}
