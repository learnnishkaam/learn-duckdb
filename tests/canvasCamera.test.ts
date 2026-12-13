import { describe, expect, it } from 'vitest';
import {
  computeFitTransform,
  computePinchTransform,
  computeZoomTransform,
} from '../src/components/common/canvas/camera.svelte';

describe('canvas camera math', () => {
  it('centers bounds within viewport and respects min/max scale caps', () => {
    const cam = computeFitTransform(
      { minX: 0, minY: 0, maxX: 400, maxY: 200 },
      800,
      500,
      { padX: 40, padTop: 50, padBottom: 50, minScale: 0.25, maxScale: 1.2 }
    );

    expect(cam.s).toBeCloseTo(1.2, 5);
    // Centered horizontally: availW = 720, scaled bw = 480 => left offset = 40 + 120 = 160
    expect(cam.tx).toBeCloseTo(160, 5);
    // Centered vertically: availH = 400, scaled bh = 240 => top offset = 50 + 80 = 130
    expect(cam.ty).toBeCloseTo(130, 5);
  });

  it('supports left-aligned fitting for wide trees like the SQL Mind Map', () => {
    const cam = computeFitTransform(
      { minX: 20, minY: 10, maxX: 1020, maxY: 410 },
      600,
      500,
      { padX: 24, padTop: 24, padBottom: 24, alignX: 'left', maxScale: 1.0 }
    );

    // availW = 552, bw = 1000 => s = 0.552
    expect(cam.s).toBeCloseTo(0.552, 5);
    expect(cam.tx).toBeCloseTo(24 - 20 * 0.552, 5);
  });

  it('keeps the world point under the zoom cursor invariant', () => {
    const initial = { tx: 100, ty: -40, s: 0.8 };
    const cursorX = 320;
    const cursorY = 180;
    const wxBefore = (cursorX - initial.tx) / initial.s;
    const wyBefore = (cursorY - initial.ty) / initial.s;

    const zoomed = computeZoomTransform(initial, 1.5, cursorX, cursorY, 0.2, 2.5);
    const wxAfter = (cursorX - zoomed.tx) / zoomed.s;
    const wyAfter = (cursorY - zoomed.ty) / zoomed.s;

    expect(zoomed.s).toBeCloseTo(1.2, 5);
    expect(wxAfter).toBeCloseTo(wxBefore, 5);
    expect(wyAfter).toBeCloseTo(wyBefore, 5);
  });

  it('tracks both midpoint translation and scale during two-finger pinch', () => {
    const startCam = { tx: 50, ty: 20, s: 1.0 };
    const startMid = { x: 200, y: 150 };
    const curMid = { x: 240, y: 170 };
    const next = computePinchTransform(startCam, startMid, curMid, 100, 150, 0.2, 2.5);

    expect(next.s).toBeCloseTo(1.5, 5);
    // World point at startMid is (150, 130); after pinch it maps to curMid (240, 170)
    expect(next.tx + 150 * next.s).toBeCloseTo(240, 5);
    expect(next.ty + 130 * next.s).toBeCloseTo(170, 5);
  });
});
