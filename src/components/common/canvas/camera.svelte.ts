import { untrack } from 'svelte';
import { listenToNativeZoom } from '../../../utils/tauriDesktop';

export interface CanvasBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface CameraTransform {
  tx: number;
  ty: number;
  s: number;
}

export interface FitOptions {
  padX?: number;
  padTop?: number;
  padBottom?: number;
  minScale?: number;
  maxScale?: number;
  alignX?: 'center' | 'left';
  minBoundW?: number;
  minBoundH?: number;
}

export interface ViewportCameraOptions {
  initial?: CameraTransform;
  minScale?: number;
  maxScale?: number;
  wheelSensitivity?: number;
  maxWheelDelta?: number;
  ignorePointerSelector?: string;
  onChange?: (cam: CameraTransform) => void;
  onTapEmpty?: (e: PointerEvent) => void;
}

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function computeFitTransform(
  bounds: CanvasBounds,
  vpW: number,
  vpH: number,
  opts: FitOptions = {}
): CameraTransform {
  const padX = opts.padX ?? 28;
  const padTop = opts.padTop ?? 40;
  const padBottom = opts.padBottom ?? 40;
  const minScale = opts.minScale ?? 0.22;
  const maxScale = opts.maxScale ?? 1.2;
  const alignX = opts.alignX ?? 'center';

  const bw = Math.max(opts.minBoundW ?? 120, bounds.maxX - bounds.minX);
  const bh = Math.max(opts.minBoundH ?? 120, bounds.maxY - bounds.minY);
  const availW = Math.max(120, vpW - padX * 2);
  const availH = Math.max(120, vpH - padTop - padBottom);

  const s = clamp(Math.min(availW / bw, availH / bh), minScale, maxScale);
  const tx =
    alignX === 'left'
      ? padX - bounds.minX * s
      : padX + (availW - bw * s) / 2 - bounds.minX * s;
  const ty = padTop + (availH - bh * s) / 2 - bounds.minY * s;

  return { tx, ty, s };
}

export function computeZoomTransform(
  cam: CameraTransform,
  factor: number,
  centerX: number,
  centerY: number,
  minScale = 0.22,
  maxScale = 2.4
): CameraTransform {
  const nextS = clamp(cam.s * factor, minScale, maxScale);
  const wx = (centerX - cam.tx) / cam.s;
  const wy = (centerY - cam.ty) / cam.s;
  return {
    s: nextS,
    tx: centerX - wx * nextS,
    ty: centerY - wy * nextS,
  };
}

export function computePinchTransform(
  startCam: CameraTransform,
  startMid: { x: number; y: number },
  curMid: { x: number; y: number },
  startDist: number,
  curDist: number,
  minScale = 0.22,
  maxScale = 2.4
): CameraTransform {
  const safeStart = startDist || 1;
  const nextS = clamp(startCam.s * ((curDist || 1) / safeStart), minScale, maxScale);
  const wx = (startMid.x - startCam.tx) / startCam.s;
  const wy = (startMid.y - startCam.ty) / startCam.s;
  return {
    s: nextS,
    tx: curMid.x - wx * nextS,
    ty: curMid.y - wy * nextS,
  };
}

export function createViewportCamera(options: ViewportCameraOptions = {}) {
  const minScale = options.minScale ?? 0.22;
  const maxScale = options.maxScale ?? 2.4;
  const wheelSensitivity = options.wheelSensitivity ?? 0.0018;
  const maxWheelDelta = options.maxWheelDelta ?? 120;
  const ignoreSelector = options.ignorePointerSelector ?? '[data-no-pan]';

  let cam = $state<CameraTransform>(options.initial ?? { tx: 24, ty: 24, s: 1 });
  let vpW = $state(800);
  let vpH = $state(460);
  let dragging = $state(false);

  let userMoved = false;
  let didDrag = false;
  let viewportEl: HTMLElement | null = null;
  let capturedEl: HTMLElement | null = null;
  let capturedPointerIds = new Set<number>();

  const activePointers = new Map<number, { x: number; y: number }>();
  let dragStart = { px: 0, py: 0, tx: 0, ty: 0 };
  let pinchStartDist = 1;
  let pinchStartMid = { x: 0, y: 0 };
  let pinchStartCam: CameraTransform = { tx: 0, ty: 0, s: 1 };

  let rafId: number | null = null;
  let anim: {
    startAt: number;
    dur: number;
    from: CameraTransform;
    to: CameraTransform;
  } | null = null;

  function emitChange() {
    options.onChange?.(cam);
  }

  function cancelAnim() {
    anim = null;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function tickAnim(now: number) {
    rafId = null;
    if (!anim) return;
    const t = clamp((now - anim.startAt) / anim.dur, 0, 1);
    const e = easeInOutCubic(t);
    cam = {
      tx: lerp(anim.from.tx, anim.to.tx, e),
      ty: lerp(anim.from.ty, anim.to.ty, e),
      s: lerp(anim.from.s, anim.to.s, e),
    };
    emitChange();
    if (t < 1) {
      rafId = requestAnimationFrame(tickAnim);
    } else {
      anim = null;
    }
  }

  function setTransform(next: CameraTransform) {
    cancelAnim();
    cam = next;
    emitChange();
  }

  function animateTo(target: CameraTransform, durMs = 360) {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || durMs <= 0) {
      setTransform(target);
      return;
    }
    cancelAnim();
    anim = {
      startAt: performance.now(),
      dur: durMs,
      from: { ...cam },
      to: target,
    };
    rafId = requestAnimationFrame(tickAnim);
  }

  function fitToBounds(bounds: CanvasBounds, opts: FitOptions = {}, animate = true, durMs = 360) {
    userMoved = false;
    const target = computeFitTransform(bounds, vpW, vpH, {
      minScale,
      maxScale: opts.maxScale ?? 1.18,
      ...opts,
    });
    if (animate) {
      animateTo(target, durMs);
    } else {
      setTransform(target);
    }
  }

  function zoomBy(factor: number, cx = vpW / 2, cy = vpH / 2, smooth = false) {
    userMoved = true;
    const next = computeZoomTransform(cam, factor, cx, cy, minScale, maxScale);
    if (smooth) {
      animateTo(next, 220);
    } else {
      setTransform(next);
    }
  }

  function capturePointer(el: HTMLElement, pointerId: number) {
    if (capturedPointerIds.has(pointerId)) return;
    try {
      el.setPointerCapture(pointerId);
      capturedEl = el;
      capturedPointerIds.add(pointerId);
    } catch {
      // Ignore synthetic events without active pointer capture support
    }
  }

  function releasePointer(el: HTMLElement, pointerId: number) {
    if (!capturedPointerIds.has(pointerId)) return;
    capturedPointerIds.delete(pointerId);
    try {
      el.releasePointerCapture(pointerId);
    } catch {
      // Ignore if pointer already released
    }
  }

  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (ignoreSelector && (e.target as HTMLElement | null)?.closest(ignoreSelector)) return;

    cancelAnim();
    const targetEl = e.currentTarget as HTMLElement;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2 && viewportEl) {
      const pts = Array.from(activePointers.values());
      const rect = viewportEl.getBoundingClientRect();
      pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      pinchStartMid = {
        x: (pts[0].x + pts[1].x) / 2 - rect.left,
        y: (pts[0].y + pts[1].y) / 2 - rect.top,
      };
      pinchStartCam = { ...cam };
      userMoved = true;
      didDrag = true;
      dragging = true;
      for (const pid of activePointers.keys()) capturePointer(targetEl, pid);
      return;
    }

    dragging = true;
    didDrag = false;
    dragStart = { px: e.clientX, py: e.clientY, tx: cam.tx, ty: cam.ty };
  }

  function onPointerMove(e: PointerEvent) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2 && viewportEl) {
      const pts = Array.from(activePointers.values());
      const rect = viewportEl.getBoundingClientRect();
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const mid = {
        x: (pts[0].x + pts[1].x) / 2 - rect.left,
        y: (pts[0].y + pts[1].y) / 2 - rect.top,
      };
      cam = computePinchTransform(pinchStartCam, pinchStartMid, mid, pinchStartDist, dist, minScale, maxScale);
      userMoved = true;
      didDrag = true;
      emitChange();
      return;
    }

    if (!dragging) return;
    const dx = e.clientX - dragStart.px;
    const dy = e.clientY - dragStart.py;
    if (!didDrag && Math.hypot(dx, dy) > 4) {
      didDrag = true;
      userMoved = true;
      capturePointer(e.currentTarget as HTMLElement, e.pointerId);
    }
    if (didDrag) {
      cam = { ...cam, tx: dragStart.tx + dx, ty: dragStart.ty + dy };
      emitChange();
    }
  }

  function onPointerUp(e: PointerEvent) {
    const targetEl = (e.currentTarget as HTMLElement | null) ?? capturedEl;
    activePointers.delete(e.pointerId);
    if (targetEl) releasePointer(targetEl, e.pointerId);

    if (activePointers.size === 1) {
      const [rem] = activePointers.values();
      dragStart = { px: rem.x, py: rem.y, tx: cam.tx, ty: cam.ty };
      return;
    }

    if (!dragging) return;
    dragging = false;
    if (!didDrag) {
      options.onTapEmpty?.(e);
    }
  }

  function onWheel(e: WheelEvent, allowUnmodifiedWheel = false) {
    if (!viewportEl) return;
    if (!allowUnmodifiedWheel && !e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const rect = viewportEl.getBoundingClientRect();
    const clampedDelta = clamp(e.deltaY, -maxWheelDelta, maxWheelDelta);
    const factor = Math.exp(-clampedDelta * wheelSensitivity);
    zoomBy(factor, e.clientX - rect.left, e.clientY - rect.top, false);
  }

  function bindViewport(el: HTMLElement | null, onResize?: (w: number, h: number) => void) {
    viewportEl = el;
    if (!el) return () => {};
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 16 && rect.height > 16) {
        vpW = rect.width;
        vpH = rect.height;
        onResize?.(rect.width, rect.height);
      }
    };
    untrack(update);
    const ro = new ResizeObserver(() => untrack(update));
    ro.observe(el);

    let pointerInside = false;
    let cursorX = vpW / 2;
    let cursorY = vpH / 2;

    const onEnter = (e: PointerEvent) => {
      pointerInside = true;
      const rect = el.getBoundingClientRect();
      cursorX = e.clientX - rect.left;
      cursorY = e.clientY - rect.top;
    };
    const onMoveTrack = (e: PointerEvent) => {
      pointerInside = true;
      const rect = el.getBoundingClientRect();
      cursorX = e.clientX - rect.left;
      cursorY = e.clientY - rect.top;
    };
    const onLeave = () => {
      pointerInside = false;
    };

    el.addEventListener('pointerenter', onEnter);
    el.addEventListener('pointermove', onMoveTrack);
    el.addEventListener('pointerleave', onLeave);

    let disposed = false;
    let unlistenZoom: (() => void) | null = null;
    void listenToNativeZoom((factor) => {
      if (disposed || el.offsetParent === null || vpW <= 16 || vpH <= 16) return;
      const isFs = Boolean(el.closest('.is-fullscreen'));
      if (!pointerInside && !isFs) return;
      const zx = pointerInside ? cursorX : vpW / 2;
      const zy = pointerInside ? cursorY : vpH / 2;
      zoomBy(factor, zx, zy, false);
    }).then((unlisten) => {
      if (disposed) {
        unlisten();
      } else {
        unlistenZoom = unlisten;
      }
    });

    return () => {
      disposed = true;
      unlistenZoom?.();
      el.removeEventListener('pointerenter', onEnter);
      el.removeEventListener('pointermove', onMoveTrack);
      el.removeEventListener('pointerleave', onLeave);
      ro.disconnect();
      if (viewportEl === el) viewportEl = null;
    };
  }

  function destroy() {
    cancelAnim();
    activePointers.clear();
    capturedPointerIds.clear();
    capturedEl = null;
    viewportEl = null;
  }

  return {
    get transform() {
      return cam;
    },
    get tx() {
      return cam.tx;
    },
    get ty() {
      return cam.ty;
    },
    get s() {
      return cam.s;
    },
    get vpW() {
      return vpW;
    },
    get vpH() {
      return vpH;
    },
    get dragging() {
      return dragging;
    },
    get didDrag() {
      return didDrag;
    },
    get userMoved() {
      return userMoved;
    },
    set userMoved(val: boolean) {
      userMoved = val;
    },
    setTransform,
    animateTo,
    fitToBounds,
    zoomBy,
    cancelAnim,
    bindViewport,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onWheel,
    destroy,
  };
}

export type ViewportCamera = ReturnType<typeof createViewportCamera>;
