import { describe, expect, it } from 'vitest';
import {
  SceneAnimator,
  anchorPoint,
  buildArrowHead,
  type SceneFrame,
} from '../src/components/visualizer/scene';

const sampleFrame = (xOffset = 0): SceneFrame => ({
  nodes: [
    {
      key: 'row:a:0',
      kind: 'row',
      x: 20 + xOffset,
      y: 60,
      w: 160,
      h: 30,
      z: 6,
      tone: 'a',
      groups: ['row:a:0', 'r:0'],
      delay: 0,
      status: 'match',
      cells: [{ col: 'id', text: '1', fullText: '1', isNull: false, isHighlight: false, isUpdated: false, width: 60 }],
    },
    {
      key: 'res:0',
      kind: 'seg',
      segPos: 'single',
      x: 320 + xOffset,
      y: 60,
      w: 160,
      h: 30,
      z: 7,
      tone: 'a',
      groups: ['r:0', 'row:a:0'],
      delay: 100,
      enterFrom: 'row:a:0',
      status: 'match',
      cells: [{ col: 'id', text: '1', fullText: '1', isNull: false, isHighlight: false, isUpdated: false, width: 60 }],
    },
  ],
  links: [
    {
      key: 'trace:row:a:0->res:0',
      kind: 'trace',
      fromKey: 'row:a:0',
      fromSide: 'r',
      toKey: 'res:0',
      toSide: 'l',
      bend: 40,
      arrow: true,
      draw: true,
      delay: 50,
      hoverOnly: false,
      groups: ['r:0'],
    },
  ],
  callouts: [
    {
      key: 'co:ok',
      anchorKey: 'row:a:0',
      side: 'r',
      text: 'kept ✓',
      tone: 'ok',
      delay: 0,
      groups: ['row:a:0'],
    },
  ],
  bounds: { minX: 0, minY: 0, maxX: 500, maxY: 120 },
});

describe('SceneAnimator pure tween & projection engine', () => {
  it('flies entering nodes from enterFrom source coordinates to target rect', () => {
    const animator = new SceneAnimator(400);
    animator.applyFrame(sampleFrame(), false, 1000);

    // At t=1000 (before res:0 delay of 100ms), res:0 starts at row:a:0's x=20
    const startSnap = animator.snapshot({ tx: 0, ty: 0, s: 1 }, 1000);
    const resStart = startSnap.nodes.find(n => n.key === 'res:0')!;
    expect(resStart.cur.x).toBeCloseTo(20, 1);

    // At t=1500 (past 100ms delay + 400ms duration), all nodes settle at target
    const stillRunning = animator.stepAt(1500);
    expect(stillRunning).toBe(false);

    const endSnap = animator.snapshot({ tx: 0, ty: 0, s: 1 }, 1500);
    const resEnd = endSnap.nodes.find(n => n.key === 'res:0')!;
    expect(resEnd.cur.x).toBeCloseTo(320, 1);
    expect(resEnd.cur.o).toBeCloseTo(1, 3);
    expect(endSnap.links).toHaveLength(1);
    expect(endSnap.links[0].showHead).toBe(true);
    expect(endSnap.links[0].headPath).toMatch(/^M /);
    expect(endSnap.callouts).toHaveLength(1);
    expect(endSnap.callouts[0].opacity).toBeCloseTo(1, 3);
  });

  it('removes exiting nodes once exit tween finishes and projects anchors accurately', () => {
    const animator = new SceneAnimator(200);
    animator.applyFrame(sampleFrame(), true, 0);
    expect(animator.nodeCount).toBe(2);

    // Replace with empty frame -> both nodes become exiting
    animator.applyFrame({ nodes: [], links: [], callouts: [], bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 } }, false, 100);
    expect(animator.stepAt(150)).toBe(true);
    expect(animator.nodeCount).toBe(2);

    expect(animator.stepAt(500)).toBe(false);
    expect(animator.nodeCount).toBe(0);

    expect(anchorPoint({ x: 10, y: 20, w: 100, h: 40, o: 1, s: 1 }, 'r')).toEqual([110, 40]);
    expect(buildArrowHead(100, 50, 60, 50)).toContain('100.0 50.0');
  });
});
