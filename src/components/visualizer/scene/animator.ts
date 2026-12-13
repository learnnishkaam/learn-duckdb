import {
  clamp,
  easeInOutCubic,
  easeOutCubic,
  lerp,
  type CameraTransform,
} from '../../common/canvas/camera.svelte';
import type {
  AnchorSide,
  ProjectedCallout,
  ProjectedLink,
  RectState,
  RenderedNode,
  SceneCallout,
  SceneFrame,
  SceneLink,
  SceneNode,
} from './types';

interface AnimNode {
  key: string;
  node: SceneNode;
  from: RectState;
  to: RectState;
  cur: RectState;
  startAt: number;
  dur: number;
  exiting: boolean;
}

interface AnimLink {
  link: SceneLink;
  startAt: number;
  dur: number;
  p: number;
}

interface ActiveCallout {
  co: SceneCallout;
  startAt: number;
  dur: number;
}

export interface ProjectedSceneSnapshot {
  nodes: RenderedNode[];
  links: ProjectedLink[];
  callouts: ProjectedCallout[];
}

export function anchorPoint(rect: RectState, side: AnchorSide): [number, number] {
  if (side === 'l') return [rect.x, rect.y + rect.h / 2];
  if (side === 'r') return [rect.x + rect.w, rect.y + rect.h / 2];
  if (side === 't') return [rect.x + rect.w / 2, rect.y];
  return [rect.x + rect.w / 2, rect.y + rect.h];
}

export function normalVec(side: AnchorSide): [number, number] {
  if (side === 'l') return [-1, 0];
  if (side === 'r') return [1, 0];
  if (side === 't') return [0, -1];
  return [0, 1];
}

export function buildArrowHead(x2: number, y2: number, cpx: number, cpy: number): string {
  const dx = x2 - cpx;
  const dy = y2 - cpy;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const size = 7;
  const hw = size * 0.52;
  const bx = x2 - ux * size;
  const by = y2 - uy * size;
  const lx = bx - uy * hw;
  const ly = by + ux * hw;
  const rx = bx + uy * hw;
  const ry = by - ux * hw;
  return `M ${x2.toFixed(1)} ${y2.toFixed(1)} L ${lx.toFixed(1)} ${ly.toFixed(1)} L ${rx.toFixed(1)} ${ry.toFixed(1)} Z`;
}

/**
 * Pure TypeScript tween & screen-space projection engine for SceneCanvas.
 * Decoupled from Svelte runes so animation math & projection can be unit-tested in Node.
 */
export class SceneAnimator {
  private animNodes = new Map<string, AnimNode>();
  private animLinks = new Map<string, AnimLink>();
  private activeCallouts: ActiveCallout[] = [];
  private readonly stepDuration: number;

  constructor(stepDuration?: number) {
    if (stepDuration !== undefined) {
      this.stepDuration = stepDuration;
    } else {
      const reduced =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      this.stepDuration = reduced ? 160 : 760;
    }
  }

  get nodeCount(): number {
    return this.animNodes.size;
  }

  applyFrame(next: SceneFrame, instant = false, now = performance.now()): void {
    const nextKeys = new Set(next.nodes.map(n => n.key));
    const nextNodeByKey = new Map(next.nodes.map(n => [n.key, n]));

    for (const [k, existing] of this.animNodes.entries()) {
      if (!nextKeys.has(k)) {
        if (instant) {
          this.animNodes.delete(k);
        } else if (!existing.exiting) {
          const backTarget = existing.node.enterFrom
            ? this.animNodes.get(existing.node.enterFrom)?.cur
            : null;
          existing.from = { ...existing.cur };
          existing.to = backTarget
            ? { ...backTarget, o: 0, s: 0.92 }
            : { ...existing.cur, y: existing.cur.y - 10, o: 0, s: 0.94 };
          existing.startAt = now;
          existing.dur = this.stepDuration * 0.65;
          existing.exiting = true;
        }
      }
    }

    for (const n of next.nodes) {
      const targetRect: RectState = { x: n.x, y: n.y, w: n.w, h: n.h, o: 1, s: 1 };
      const existing = this.animNodes.get(n.key);

      if (existing) {
        existing.node = n;
        existing.exiting = false;
        if (instant) {
          existing.from = { ...targetRect };
          existing.to = { ...targetRect };
          existing.cur = { ...targetRect };
          existing.startAt = now;
          existing.dur = 1;
        } else {
          existing.from = { ...existing.cur };
          existing.to = targetRect;
          existing.startAt = now;
          existing.dur = this.stepDuration;
        }
      } else {
        let startRect: RectState;
        if (instant) {
          startRect = { ...targetRect };
        } else if (n.enterFrom) {
          const srcAnim = this.animNodes.get(n.enterFrom);
          const srcRaw = nextNodeByKey.get(n.enterFrom);
          if (srcAnim) {
            startRect = { ...srcAnim.cur, o: 0.05, s: 1 };
          } else if (srcRaw) {
            startRect = { x: srcRaw.x, y: srcRaw.y, w: srcRaw.w, h: srcRaw.h, o: 0.05, s: 1 };
          } else {
            startRect = { x: n.x, y: n.y + 10, w: n.w, h: n.h, o: 0, s: 0.96 };
          }
        } else if (n.enterMode === 'drop') {
          startRect = { x: n.x, y: n.y - 14, w: n.w, h: n.h, o: 0, s: 1 };
        } else {
          startRect = { x: n.x, y: n.y + 10, w: n.w, h: n.h, o: 0, s: 1 };
        }

        this.animNodes.set(n.key, {
          key: n.key,
          node: n,
          from: startRect,
          to: targetRect,
          cur: { ...startRect },
          startAt: instant ? now : now + n.delay,
          dur: instant ? 1 : this.stepDuration,
          exiting: false,
        });
      }
    }

    this.animLinks.clear();
    for (const lk of next.links) {
      this.animLinks.set(lk.key, {
        link: lk,
        startAt: instant ? now : now + lk.delay,
        dur: instant ? 1 : this.stepDuration * 0.9,
        p: instant || !lk.draw ? 1 : 0,
      });
    }

    this.activeCallouts = next.callouts.map(co => ({
      co,
      startAt: instant ? now : now + co.delay,
      dur: instant ? 1 : 420,
    }));
  }

  /**
   * Advances node, link, and callout tweens to timestamp `now`.
   * Returns true while any animation is still in flight.
   */
  stepAt(now: number): boolean {
    let stillRunning = false;

    const toDelete: string[] = [];
    for (const [k, an] of this.animNodes.entries()) {
      const elapsed = now - an.startAt;
      if (elapsed < 0) {
        stillRunning = true;
        continue;
      }
      const t = clamp(elapsed / an.dur, 0, 1);
      const ep = easeInOutCubic(t);
      const eo = easeOutCubic(t);
      an.cur = {
        x: lerp(an.from.x, an.to.x, ep),
        y: lerp(an.from.y, an.to.y, ep),
        w: lerp(an.from.w, an.to.w, ep),
        h: lerp(an.from.h, an.to.h, ep),
        s: lerp(an.from.s, an.to.s, ep),
        o: lerp(an.from.o, an.to.o, eo),
      };
      if (t < 1) stillRunning = true;
      else if (an.exiting) toDelete.push(k);
    }
    for (const k of toDelete) this.animNodes.delete(k);

    for (const al of this.animLinks.values()) {
      if (!al.link.draw) {
        al.p = 1;
        continue;
      }
      const elapsed = now - al.startAt;
      if (elapsed < 0) {
        al.p = 0;
        stillRunning = true;
        continue;
      }
      const t = clamp(elapsed / al.dur, 0, 1);
      al.p = easeInOutCubic(t);
      if (t < 1) stillRunning = true;
    }

    for (const item of this.activeCallouts) {
      if (now < item.startAt + item.dur) stillRunning = true;
    }

    return stillRunning;
  }

  snapshotNodes(): RenderedNode[] {
    return Array.from(this.animNodes.values())
      .sort((a, b) => a.node.z - b.node.z)
      .map(an => ({
        key: an.key,
        node: an.node,
        cur: { ...an.cur },
      }));
  }

  projectOverlay(cam: CameraTransform, now = performance.now()): {
    links: ProjectedLink[];
    callouts: ProjectedCallout[];
  } {
    const project = (wx: number, wy: number): [number, number] => [
      cam.tx + cam.s * wx,
      cam.ty + cam.s * wy,
    ];

    const links: ProjectedLink[] = [];
    for (const al of this.animLinks.values()) {
      const fromNode = this.animNodes.get(al.link.fromKey);
      const toNode = this.animNodes.get(al.link.toKey);
      if (!fromNode || !toNode) continue;

      const [wx1, wy1] = anchorPoint(fromNode.cur, al.link.fromSide);
      const [wx2, wy2] = anchorPoint(toNode.cur, al.link.toSide);
      const [x1, y1] = project(wx1, wy1);
      const [x2, y2] = project(wx2, wy2);

      const [nx1, ny1] = normalVec(al.link.fromSide);
      const [nx2, ny2] = normalVec(al.link.toSide);
      const bendPx = al.link.bend * cam.s;
      const cp1x = x1 + nx1 * bendPx;
      const cp1y = y1 + ny1 * bendPx;
      const cp2x = x2 + nx2 * bendPx;
      const cp2y = y2 + ny2 * bendPx;

      const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      const headPath = al.link.arrow ? buildArrowHead(x2, y2, cp2x, cp2y) : '';

      links.push({
        key: al.link.key,
        kind: al.link.kind,
        d,
        x1,
        y1,
        headPath,
        showHead: al.link.arrow && al.p > 0.96,
        drawDash: al.link.draw && al.link.kind === 'match' ? `${al.p.toFixed(3)} 2` : null,
        hoverOnly: al.link.hoverOnly,
        groups: al.link.groups,
        p: al.p,
      });
    }

    const callouts: ProjectedCallout[] = [];
    for (const item of this.activeCallouts) {
      const anchor = this.animNodes.get(item.co.anchorKey);
      if (!anchor) continue;
      const t = clamp((now - item.startAt) / item.dur, 0, 1);
      const opacity = easeOutCubic(t);
      if (opacity <= 0.01) continue;

      const [awx, awy] = anchorPoint(anchor.cur, item.co.side);
      const [ax, ay] = project(awx, awy);
      const offset = 18 * Math.max(0.75, cam.s);
      const x = item.co.side === 'r' ? ax + offset : ax - offset;

      callouts.push({
        key: item.co.key,
        x,
        y: ay,
        ax,
        ay,
        side: item.co.side,
        text: item.co.text,
        tone: item.co.tone,
        opacity,
        groups: item.co.groups,
      });
    }

    return { links, callouts };
  }

  snapshot(cam: CameraTransform, now = performance.now()): ProjectedSceneSnapshot {
    const overlay = this.projectOverlay(cam, now);
    return {
      nodes: this.snapshotNodes(),
      links: overlay.links,
      callouts: overlay.callouts,
    };
  }
}
