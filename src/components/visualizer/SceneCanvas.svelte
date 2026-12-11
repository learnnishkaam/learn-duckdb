<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import type { SceneCallout, SceneFrame, SceneLink, SceneNode } from './sceneLayout';

  interface Props {
    frame: SceneFrame;
    prevFrame?: SceneFrame | null;
    replayNonce?: number;
    isFullscreen?: boolean;
    onReplayStep?: () => void;
  }

  let {
    frame,
    prevFrame = null,
    replayNonce = 0,
    isFullscreen = false,
    onReplayStep,
  }: Props = $props();

  interface RectState {
    x: number;
    y: number;
    w: number;
    h: number;
    o: number;
    s: number;
  }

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

  interface ProjectedLink {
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

  interface ProjectedCallout {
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

  let viewportEl = $state<HTMLElement | null>(null);
  let vpSize = $state({ w: 800, h: 460 });

  // Camera (tx, ty, scale)
  let cam = $state({ tx: 24, ty: 24, s: 1 });
  let userMovedCam = false;
  let dragging = $state(false);
  let dragStart = { px: 0, py: 0, tx: 0, ty: 0 };
  let didDrag = false;
  const activePointers = new Map<number, { x: number; y: number }>();
  let pinchStartDist = 0;
  let pinchStartScale = 1;
  let pinchStartMid = { x: 0, y: 0 };
  let pinchStartCam = { tx: 0, ty: 0 };

  // Hover / tap focus groups
  let hoveredGroups = $state<Set<string> | null>(null);

  // Internal animation state (non-reactive maps updated in rAF, pushed to render arrays)
  const animNodes = new Map<string, AnimNode>();
  const animLinks = new Map<string, AnimLink>();
  let activeCallouts: { co: SceneCallout; startAt: number; dur: number }[] = [];
  let rafId: number | null = null;
  let camAnim: {
    startAt: number;
    dur: number;
    from: { tx: number; ty: number; s: number };
    to: { tx: number; ty: number; s: number };
  } | null = null;

  interface RenderedNode {
    key: string;
    node: SceneNode;
    cur: RectState;
  }

  let renderedNodes = $state.raw<RenderedNode[]>([]);
  let renderedLinks = $state.raw<ProjectedLink[]>([]);
  let renderedCallouts = $state.raw<ProjectedCallout[]>([]);

  function snapshotRenderedNodes(): RenderedNode[] {
    return Array.from(animNodes.values())
      .sort((a, b) => a.node.z - b.node.z)
      .map(an => ({
        key: an.key,
        node: an.node,
        cur: { ...an.cur },
      }));
  }

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const STEP_DUR = prefersReducedMotion ? 160 : 760;

  function easeInOutCubic(t: number): number {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function easeOutCubic(t: number): number {
    return 1 - Math.pow(1 - t, 3);
  }

  function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
  }

  function computeFitCamera(bounds: SceneFrame['bounds']) {
    const isNarrow = vpSize.w < 640;
    const padX = isNarrow ? 12 : 28;
    const padTop = isNarrow ? 42 : 54;
    const padBottom = isNarrow ? 48 : 52;
    const bw = Math.max(120, bounds.maxX - bounds.minX);
    const bh = Math.max(120, bounds.maxY - bounds.minY);
    const availW = Math.max(160, vpSize.w - padX * 2);
    const availH = Math.max(160, vpSize.h - padTop - padBottom);
    const minScale = isNarrow ? 0.22 : 0.38;
    const s = Math.min(1.18, Math.max(minScale, Math.min(availW / bw, availH / bh)));
    const tx = padX + (availW - bw * s) / 2 - bounds.minX * s;
    const ty = padTop + (availH - bh * s) / 2 - bounds.minY * s;
    return { tx, ty, s };
  }

  function fitCamera(animate = true) {
    userMovedCam = false;
    const target = computeFitCamera(frame.bounds);
    if (!animate) {
      camAnim = null;
      cam = target;
      syncProjected();
      return;
    }
    camAnim = {
      startAt: performance.now(),
      dur: 520,
      from: { ...cam },
      to: target,
    };
    scheduleTick();
  }

  function zoomBy(factor: number, cx?: number, cy?: number) {
    userMovedCam = true;
    camAnim = null;
    const oldS = cam.s;
    const newS = Math.min(2.4, Math.max(0.22, oldS * factor));
    const px = cx ?? vpSize.w / 2;
    const py = cy ?? vpSize.h / 2;
    const wx = (px - cam.tx) / oldS;
    const wy = (py - cam.ty) / oldS;
    cam = {
      s: newS,
      tx: px - wx * newS,
      ty: py - wy * newS,
    };
    syncProjected();
  }

  function anchorPoint(rect: RectState, side: 'l' | 'r' | 't' | 'b'): [number, number] {
    if (side === 'l') return [rect.x, rect.y + rect.h / 2];
    if (side === 'r') return [rect.x + rect.w, rect.y + rect.h / 2];
    if (side === 't') return [rect.x + rect.w / 2, rect.y];
    return [rect.x + rect.w / 2, rect.y + rect.h];
  }

  function normalVec(side: 'l' | 'r' | 't' | 'b'): [number, number] {
    if (side === 'l') return [-1, 0];
    if (side === 'r') return [1, 0];
    if (side === 't') return [0, -1];
    return [0, 1];
  }

  function project(wx: number, wy: number): [number, number] {
    return [cam.tx + cam.s * wx, cam.ty + cam.s * wy];
  }

  function buildArrowHead(x2: number, y2: number, cpx: number, cpy: number): string {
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

  function syncProjected(now = performance.now()) {
    const nextLinks: ProjectedLink[] = [];
    for (const al of animLinks.values()) {
      const fromNode = animNodes.get(al.link.fromKey);
      const toNode = animNodes.get(al.link.toKey);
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

      nextLinks.push({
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
    renderedLinks = nextLinks;

    const nextCallouts: ProjectedCallout[] = [];
    for (const item of activeCallouts) {
      const anchor = animNodes.get(item.co.anchorKey);
      if (!anchor) continue;
      const elapsed = now - item.startAt;
      const t = Math.max(0, Math.min(1, elapsed / item.dur));
      const opacity = easeOutCubic(t);
      if (opacity <= 0.01) continue;

      const [awx, awy] = anchorPoint(anchor.cur, item.co.side);
      const [ax, ay] = project(awx, awy);
      const offset = 18 * Math.max(0.75, cam.s);
      const x = item.co.side === 'r' ? ax + offset : ax - offset;

      nextCallouts.push({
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
    renderedCallouts = nextCallouts;
  }

  function tick(now: number) {
    rafId = null;
    let stillRunning = false;

    // 1. Camera fit animation
    if (camAnim) {
      const rawT = (now - camAnim.startAt) / camAnim.dur;
      const t = Math.max(0, Math.min(1, rawT));
      const e = easeInOutCubic(t);
      cam = {
        tx: lerp(camAnim.from.tx, camAnim.to.tx, e),
        ty: lerp(camAnim.from.ty, camAnim.to.ty, e),
        s: lerp(camAnim.from.s, camAnim.to.s, e),
      };
      if (t >= 1) camAnim = null;
      else stillRunning = true;
    }

    // 2. Node flights & transitions
    const toDelete: string[] = [];
    for (const [k, an] of animNodes.entries()) {
      const elapsed = now - an.startAt;
      if (elapsed < 0) {
        stillRunning = true;
        continue;
      }
      const t = Math.max(0, Math.min(1, elapsed / an.dur));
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

      if (t < 1) {
        stillRunning = true;
      } else if (an.exiting) {
        toDelete.push(k);
      }
    }
    for (const k of toDelete) animNodes.delete(k);

    // 3. Link draw-in progress
    for (const al of animLinks.values()) {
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
      const t = Math.max(0, Math.min(1, elapsed / al.dur));
      al.p = easeInOutCubic(t);
      if (t < 1) stillRunning = true;
    }

    // 4. Callouts fade-in
    for (const item of activeCallouts) {
      if (now < item.startAt + item.dur) stillRunning = true;
    }

    // Snapshot sorted list for Svelte render (fresh objects for $state.raw)
    renderedNodes = snapshotRenderedNodes();
    syncProjected(now);

    if (stillRunning) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function scheduleTick() {
    if (rafId === null) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function applyFrame(next: SceneFrame, instant = false) {
    const now = performance.now();
    const nextKeys = new Set(next.nodes.map(n => n.key));
    const nextNodeByKey = new Map(next.nodes.map(n => [n.key, n]));

    // Mark removed nodes as exiting
    for (const [k, existing] of animNodes.entries()) {
      if (!nextKeys.has(k)) {
        if (instant) {
          animNodes.delete(k);
        } else if (!existing.exiting) {
          const backTarget = existing.node.enterFrom
            ? animNodes.get(existing.node.enterFrom)?.cur
            : null;
          existing.from = { ...existing.cur };
          existing.to = backTarget
            ? { ...backTarget, o: 0, s: 0.92 }
            : { ...existing.cur, y: existing.cur.y - 10, o: 0, s: 0.94 };
          existing.startAt = now;
          existing.dur = STEP_DUR * 0.65;
          existing.exiting = true;
        }
      }
    }

    // Add or update nodes
    for (const n of next.nodes) {
      const targetRect: RectState = { x: n.x, y: n.y, w: n.w, h: n.h, o: 1, s: 1 };
      const existing = animNodes.get(n.key);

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
          existing.dur = STEP_DUR;
        }
      } else {
        let startRect: RectState;
        if (instant) {
          startRect = { ...targetRect };
        } else if (n.enterFrom) {
          const srcAnim = animNodes.get(n.enterFrom);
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
        } else if (n.enterMode === 'pop') {
          startRect = { x: n.x, y: n.y, w: n.w, h: n.h, o: 0, s: 0.88 };
        } else {
          startRect = { x: n.x, y: n.y + 10, w: n.w, h: n.h, o: 0, s: 1 };
        }

        animNodes.set(n.key, {
          key: n.key,
          node: n,
          from: startRect,
          to: targetRect,
          cur: { ...startRect },
          startAt: instant ? now : now + n.delay,
          dur: instant ? 1 : STEP_DUR,
          exiting: false,
        });
      }
    }

    // Rebuild links
    animLinks.clear();
    for (const lk of next.links) {
      animLinks.set(lk.key, {
        link: lk,
        startAt: instant ? now : now + lk.delay,
        dur: instant ? 1 : STEP_DUR * 0.9,
        p: instant || !lk.draw ? 1 : 0,
      });
    }

    // Callouts
    activeCallouts = next.callouts.map(co => ({
      co,
      startAt: instant ? now : now + co.delay,
      dur: instant ? 1 : 420,
    }));

    if (!userMovedCam) {
      fitCamera(!instant && animNodes.size > 0);
    }

    renderedNodes = snapshotRenderedNodes();
    syncProjected(now);
    if (!instant) scheduleTick();
  }

  // React to frame changes (untracked so internal cam/vpSize reads never re-trigger!)
  $effect(() => {
    const f = frame;
    untrack(() => {
      hoveredGroups = null;
      applyFrame(f, false);
    });
  });

  // Replay current step cleanly: snap to prevFrame (or empty), then animate into current frame!
  $effect(() => {
    const n = replayNonce;
    if (n > 0) {
      untrack(() => {
        hoveredGroups = null;
        const baseFrame: SceneFrame = prevFrame || {
          nodes: [],
          links: [],
          callouts: [],
          bounds: frame.bounds,
        };
        applyFrame(baseFrame, true);
        requestAnimationFrame(() => {
          applyFrame(frame, false);
        });
      });
    }
  });

  // Track viewport size via ResizeObserver
  $effect(() => {
    const el = viewportEl;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        vpSize = { w: rect.width, h: rect.height };
        if (!userMovedCam) fitCamera(false);
      }
    };
    untrack(updateSize);
    const ro = new ResizeObserver(() => untrack(updateSize));
    ro.observe(el);
    return () => ro.disconnect();
  });

  onDestroy(() => {
    if (rafId !== null) cancelAnimationFrame(rafId);
  });

  // Pointer pan + two-finger pinch-to-zoom handlers
  function onPointerDown(e: PointerEvent) {
    if ((e.target as HTMLElement)?.closest('button')) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {}
    camAnim = null;

    if (activePointers.size === 2 && viewportEl) {
      const pts = Array.from(activePointers.values());
      const rect = viewportEl.getBoundingClientRect();
      pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      pinchStartScale = cam.s;
      pinchStartMid = {
        x: (pts[0].x + pts[1].x) / 2 - rect.left,
        y: (pts[0].y + pts[1].y) / 2 - rect.top,
      };
      pinchStartCam = { tx: cam.tx, ty: cam.ty };
      userMovedCam = true;
      didDrag = true;
      dragging = true;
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
      const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
      const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
      const nextS = Math.min(2.4, Math.max(0.22, pinchStartScale * (dist / pinchStartDist)));
      const wx = (pinchStartMid.x - pinchStartCam.tx) / pinchStartScale;
      const wy = (pinchStartMid.y - pinchStartCam.ty) / pinchStartScale;
      cam = {
        s: nextS,
        tx: midX - wx * nextS,
        ty: midY - wy * nextS,
      };
      userMovedCam = true;
      didDrag = true;
      syncProjected();
      return;
    }

    if (!dragging) return;
    const dx = e.clientX - dragStart.px;
    const dy = e.clientY - dragStart.py;
    if (Math.hypot(dx, dy) > 4) {
      userMovedCam = true;
      didDrag = true;
    }
    cam = { ...cam, tx: dragStart.tx + dx, ty: dragStart.ty + dy };
    syncProjected();
  }

  function onPointerUp(e: PointerEvent) {
    activePointers.delete(e.pointerId);
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {}

    if (activePointers.size === 1) {
      const [rem] = activePointers.values();
      dragStart = { px: rem.x, py: rem.y, tx: cam.tx, ty: cam.ty };
      return;
    }

    if (!dragging) return;
    dragging = false;
    if (!didDrag && !(e.target as HTMLElement)?.closest('.n--row, .n--slot, .n--token')) {
      hoveredGroups = null;
    }
  }

  function handleTapTrace(groups: string[]) {
    if (didDrag) return;
    if (!groups || groups.length === 0) return;
    if (hoveredGroups && groups.some(g => hoveredGroups!.has(g))) {
      hoveredGroups = null;
    } else {
      hoveredGroups = new Set(groups);
    }
  }

  function onWheel(e: WheelEvent) {
    if (!isFullscreen && !e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    if (!viewportEl) return;
    const rect = viewportEl.getBoundingClientRect();
    const factor = Math.exp(-e.deltaY * 0.0015);
    zoomBy(factor, e.clientX - rect.left, e.clientY - rect.top);
  }

  function setHover(groups: string[] | null) {
    if (!groups || groups.length === 0) {
      hoveredGroups = null;
      return;
    }
    hoveredGroups = new Set(groups);
  }

  function matchesHover(groups: string[]): boolean {
    if (!hoveredGroups) return false;
    for (const g of groups) {
      if (hoveredGroups.has(g)) return true;
    }
    return false;
  }
</script>

<div
  bind:this={viewportEl}
  class="sc-viewport {dragging ? 'is-dragging' : ''} {hoveredGroups ? 'is-hovering' : ''} {isFullscreen ? 'is-fs' : ''}"
  style="--gs: {(24 * cam.s).toFixed(2)}px; --gx: {cam.tx.toFixed(1)}px; --gy: {cam.ty.toFixed(1)}px;"
  onpointerdown={onPointerDown}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  onpointercancel={onPointerUp}
  onwheel={onWheel}
  ondblclick={() => fitCamera(true)}
  role="region"
  aria-label="Interactive SQL execution canvas"
>
  <!-- Layer 1: Flat world-space nodes (zones, slabs, rows, glued segments, bucket slots, flying tokens) -->
  <div
    class="sc-world"
    style="transform: translate3d({cam.tx.toFixed(1)}px, {cam.ty.toFixed(1)}px, 0) scale({cam.s.toFixed(4)});"
  >
    {#each renderedNodes as an (an.key)}
      {@const n = an.node}
      {@const hl = matchesHover(n.groups)}
      {@const styleStr = `transform: translate3d(${an.cur.x.toFixed(1)}px, ${an.cur.y.toFixed(1)}px, 0) scale(${an.cur.s.toFixed(3)}); width: ${an.cur.w.toFixed(1)}px; height: ${an.cur.h.toFixed(1)}px; opacity: ${an.cur.o.toFixed(3)}; z-index: ${hl ? 45 : n.z};`}

      {#if n.kind === 'zone'}
        <div class="sc-node n--zone" style={styleStr}>
          <span class="zone-lbl">{n.label}</span>
        </div>
      {:else if n.kind === 'slab'}
        <div
          class="sc-node n--slab slab--{n.slabKind} tone-{n.tone}"
          style={styleStr}
        >
          <div class="slab-head">
            <div class="slab-title">
              <span class="slab-icon">
                {#if n.slabKind === 'result'}≡{:else if n.slabKind === 'aside'}⫶{:else}⊞{/if}
              </span>
              <span class="slab-name">{n.label}</span>
            </div>
            {#if n.sublabel}
              <span class="slab-count">{n.sublabel}</span>
            {/if}
          </div>
          {#if n.columns && n.columns.length > 0}
            <div class="slab-cols">
              {#each n.columns as col}
                <span
                  class="slab-col {col.isHighlight ? 'hl' : ''} {col.tone ? `tone-txt-${col.tone}` : ''}"
                  style="width: {col.width}px;"
                  title={col.name}
                >
                  {col.name}
                </span>
              {/each}
            </div>
          {/if}
        </div>
      {:else if n.kind === 'row' || n.kind === 'seg'}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="sc-node n--row {n.kind === 'seg' ? `seg seg-${n.segPos || 'single'}` : ''} tone-{n.tone} st-{n.status || 'idle'} {n.isNullSeg ? 'is-null' : ''} {hl ? 'is-hl' : ''}"
          style={styleStr}
          onmouseenter={() => setHover(n.groups)}
          onmouseleave={() => setHover(null)}
          onclick={() => handleTapTrace(n.groups)}
        >
          {#if n.cells}
            {#each n.cells as cell}
              <span
                class="cell {cell.isHighlight ? 'hl' : ''} {cell.isUpdated ? 'is-upd' : ''}"
                style="width: {cell.width}px;"
                title={cell.oldText ? `${cell.oldText} → ${cell.text}` : cell.text}
              >
                {#if cell.isUpdated && cell.oldText}
                  <span class="upd-old">{cell.oldText}</span>
                  <span class="upd-new">→{cell.text}</span>
                {:else if cell.isNull}
                  <i class="null-pill">NULL</i>
                {:else if cell.keyBadge !== undefined}
                  <b class="key-badge k{cell.keyBadge}">{cell.text}</b>
                {:else}
                  {cell.text}
                {/if}
              </span>
            {/each}
          {/if}
        </div>
      {:else if n.kind === 'slot'}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="sc-node n--slot {n.slotOk ? 'is-ok' : 'is-no'} {hl ? 'is-hl' : ''}"
          style={styleStr}
          onmouseenter={() => setHover(n.groups)}
          onmouseleave={() => setHover(null)}
          onclick={() => handleTapTrace(n.groups)}
        >
          <span class="slot-lbl">
            <code class="slot-key">{n.slotTitle}</code>
            <span class="slot-arrow">→</span>
            <span class="slot-out {n.slotOk ? 'is-ok' : 'is-no'}">{n.slotCount}</span>
          </span>
        </div>
      {:else if n.kind === 'token'}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="sc-node n--token tone-{n.tone} {n.tokenOk ? '' : 'is-no'} {hl ? 'is-hl' : ''}"
          style={styleStr}
          onmouseenter={() => setHover(n.groups)}
          onmouseleave={() => setHover(null)}
          onclick={() => handleTapTrace(n.groups)}
        >
          {n.tokenText}
        </div>
      {:else if n.kind === 'op'}
        <div class="sc-node n--op tone-{n.tone}" style={styleStr}>
          <span class="op-num">{n.opIndex}</span>
          <span class="op-name">{n.opName}</span>
        </div>
      {/if}
    {/each}
  </div>

  <!-- Layer 2: Unscaled Screen-Space SVG Bezier Cords & Callout Leaders -->
  <svg class="sc-links" width={vpSize.w} height={vpSize.h} aria-hidden="true">
    <g class="sc-leaders">
      {#each renderedCallouts as co (co.key)}
        <line
          x1={co.ax}
          y1={co.ay}
          x2={co.x}
          y2={co.y}
          class="co-leader tone-{co.tone}"
          opacity={co.opacity}
        />
      {/each}
    </g>

    <g class="sc-linkg">
      {#each renderedLinks as lk (lk.key)}
        {@const hl = matchesHover(lk.groups)}
        {@const visible = !lk.hoverOnly || hl}
        {#if visible}
          <g class="lk lk--{lk.kind} {hl ? 'is-hl' : ''}">
            {#if lk.kind === 'match'}
              <path
                class="lk-halo"
                d={lk.d}
                pathLength="1"
                stroke-dasharray={lk.drawDash ?? undefined}
              />
            {/if}
            <path
              class="lk-line {hl ? 'is-flow' : ''}"
              d={lk.d}
              pathLength="1"
              stroke-dasharray={lk.drawDash ?? undefined}
            />
            <circle class="lk-dot" cx={lk.x1} cy={lk.y1} r={hl ? 4 : 3} />
            {#if lk.showHead && lk.headPath}
              <path class="lk-head" d={lk.headPath} />
            {/if}
          </g>
        {/if}
      {/each}
    </g>
  </svg>

  <!-- Layer 3: Screen-Space Floating Predicate / Status Callout Pills -->
  <div class="sc-callouts">
    {#each renderedCallouts as co (co.key)}
      <div
        class="co-pill tone-{co.tone} side-{co.side}"
        style="left: {co.x.toFixed(1)}px; top: {co.y.toFixed(1)}px; opacity: {co.opacity.toFixed(3)};"
      >
        {co.text}
      </div>
    {/each}
  </div>

  <!-- Top-Right Legend -->
  <div class="sc-legend">
    <span><i class="dot dot-a"></i>Primary</span>
    <span><i class="dot dot-b"></i>Joined</span>
    <span><i class="dot dot-c"></i>Grouped</span>
    <span class="sc-legend-hint">Drag to pan · Hover rows to trace</span>
  </div>

  <!-- Bottom-Right Canvas Controls HUD -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="sc-hud" onpointerdown={(e) => e.stopPropagation()}>
    <button type="button" onclick={() => zoomBy(0.84)} title="Zoom out">−</button>
    <button type="button" onclick={() => fitCamera(true)} title="Fit scene">Fit</button>
    <button type="button" onclick={() => zoomBy(1.18)} title="Zoom in">+</button>
  </div>
</div>

<style>
  .sc-viewport {
    /* Learn DuckDB Neo-Brutalist Tokens */
    --bg: #fbf9f1;
    --surface: #ffffff;
    --surface-2: #fbf9f1;
    --surface-3: #f3efe6;
    --line: #d1d5db;
    --line-2: #9ca3af;
    --ink: #111827;
    --ink-2: #4b5563;
    --muted: #6b7280;
    --faint: #9ca3af;
    --face: #ffffff;
    --edge: #111827;
    --row-idle: #fbf9f1;
    --halo: #fbf9f1;
    --accent: #d97706;
    --a: #fec62e;
    --a-soft: #fff9e6;
    --a-ink: #b45309;
    --b: #0e7490;
    --b-soft: #ecfeff;
    --b-ink: #0e7490;
    --c: #d97706;
    --c-soft: #fef3c7;
    --c-ink: #92400e;
    --ok: #15803d;
    --ok-soft: #dcfce7;
    --warn: #b91c1c;
    --warn-soft: #fee2e2;
    --null: #6b7280;

    background-color: var(--surface-2);
    background-image:
      linear-gradient(to right, rgba(17, 24, 39, 0.08) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(17, 24, 39, 0.08) 1px, transparent 1px),
      linear-gradient(to right, rgba(17, 24, 39, 0.035) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(17, 24, 39, 0.035) 1px, transparent 1px);
    background-size:
      calc(var(--gs) * 5) calc(var(--gs) * 5),
      calc(var(--gs) * 5) calc(var(--gs) * 5),
      var(--gs) var(--gs),
      var(--gs) var(--gs);
    background-position: var(--gx) var(--gy);
    font-family: 'Space Grotesk', system-ui, -apple-system, sans-serif;
    position: relative;
    width: 100%;
    height: 460px;
    min-height: 440px;
    overflow: hidden;
    user-select: none;
    touch-action: none;
    cursor: grab;
  }
  .sc-viewport.is-dragging {
    cursor: grabbing;
  }
  .sc-viewport.is-fs {
    flex: 1;
    height: auto;
    min-height: 480px;
  }

  .sc-world {
    position: absolute;
    inset: 0;
    transform-origin: 0 0;
    pointer-events: none;
  }

  .sc-node {
    position: absolute;
    top: 0;
    left: 0;
    transform-origin: center center;
    box-sizing: border-box;
  }

  /* Zones — Square Neo-Brutalist */
  .n--zone {
    border: 2px dashed var(--line-2);
    background: rgba(255, 255, 255, 0.55);
    border-radius: 0;
  }
  .zone-lbl {
    position: absolute;
    top: 10px;
    left: 16px;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.08em;
    color: var(--ink-2);
    text-transform: uppercase;
  }

  /* Slabs — Sharp Corners & Brutal Hard Shadows */
  .n--slab {
    background: var(--face);
    border: 2px solid var(--edge);
    border-radius: 0;
    overflow: hidden;
  }
  .slab--table.tone-a {
    --tone: var(--a);
    box-shadow: 4px 4px 0 var(--a);
  }
  .slab--table.tone-b {
    --tone: var(--b);
    box-shadow: 4px 4px 0 var(--b);
  }
  .slab--result {
    --tone: var(--edge);
    box-shadow: 4px 4px 0 var(--edge);
  }
  .slab--aside {
    border-style: dashed;
    box-shadow: none;
  }

  .slab-head {
    height: 44px;
    padding: 0 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    background: var(--surface-3);
    border-bottom: 2px solid var(--edge);
  }
  .slab-title {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .slab-icon {
    width: 24px;
    height: 24px;
    border-radius: 0;
    border: 2px solid var(--edge);
    background: var(--tone, var(--a));
    color: var(--ink);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 13px;
    font-weight: 800;
    flex-shrink: 0;
  }
  .slab--table.tone-b .slab-icon {
    color: #ffffff;
  }
  .slab--result .slab-icon {
    color: #fec62e;
  }
  .slab-name {
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 13.5px;
    font-weight: 800;
    color: var(--ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .slab-count {
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 11px;
    font-weight: 700;
    color: var(--ink);
    background: #ffffff;
    border: 1.5px solid var(--edge);
    border-radius: 0;
    padding: 1px 7px;
    white-space: nowrap;
  }

  .slab-cols {
    height: 26px;
    padding: 0 12px;
    display: flex;
    align-items: center;
    border-bottom: 1.5px solid var(--line);
    background: #ffffff;
  }
  .slab-col {
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 10.5px;
    font-weight: 800;
    color: var(--ink-2);
    padding: 0 6px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .slab-col.tone-txt-a { color: var(--a-ink); }
  .slab-col.tone-txt-b { color: var(--b-ink); }
  .slab-col.tone-txt-c { color: var(--c-ink); }
  .slab-col.hl {
    color: var(--ink);
    background: var(--a);
    text-decoration: underline 2px;
    text-underline-offset: 2px;
  }

  /* Rows & Glued Segments */
  .n--row {
    pointer-events: auto;
    display: flex;
    align-items: center;
    border-radius: 0;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 12.5px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--ink);
    border: 1px solid var(--line);
    background: var(--row-idle);
    cursor: default;
    transition: background-color 0.2s, border-color 0.2s, color 0.2s, box-shadow 0.2s, opacity 0.18s;
  }
  .n--row.tone-a { --tone-soft: var(--a-soft); --tone-ink: var(--a-ink); }
  .n--row.tone-b { --tone-soft: var(--b-soft); --tone-ink: var(--b-ink); }
  .n--row.tone-c { --tone-soft: var(--c-soft); --tone-ink: var(--c-ink); }

  .n--row.st-match,
  .n--row.seg {
    background: var(--tone-soft, var(--a-soft));
    border: 2px solid var(--edge);
    box-shadow: 2px 2px 0 var(--edge);
  }
  .n--row.st-out,
  .n--row.st-nomatch {
    background: transparent;
    border: 1px solid #e5e7eb;
    box-shadow: none;
    color: var(--faint);
  }
  .n--row.st-out .cell {
    text-decoration-line: line-through;
    text-decoration-color: rgba(185, 28, 28, 0.7);
  }
  .n--row.st-inserted {
    background: var(--ok-soft);
    border: 2px solid var(--ok);
    box-shadow: 2px 2px 0 var(--ok);
  }
  .n--row.st-deleted {
    background: var(--warn-soft);
    border: 2px dashed var(--warn);
    box-shadow: none;
    color: var(--warn);
    text-decoration: line-through;
  }
  .n--row.st-updated {
    background: var(--c-soft);
    border: 2px solid var(--edge);
    box-shadow: 2px 2px 0 var(--edge);
  }

  .seg-first,
  .seg-last {
    border-radius: 0;
  }
  .n--row.is-null {
    background: repeating-linear-gradient(
      -45deg,
      rgba(107, 114, 128, 0.1),
      rgba(107, 114, 128, 0.1) 5px,
      transparent 5px,
      transparent 10px
    );
    border: 1.5px dashed var(--null);
    box-shadow: none;
  }

  .cell {
    padding: 0 6px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex-shrink: 0;
  }
  .cell.hl {
    color: var(--ink);
    font-weight: 800;
  }
  .cell.is-upd {
    background: #fec62e;
    font-weight: 800;
  }
  .upd-old {
    text-decoration: line-through;
    color: var(--warn);
    margin-right: 3px;
    font-size: 11px;
  }
  .upd-new {
    color: var(--ok);
  }

  .null-pill {
    font-style: normal;
    font-size: 10px;
    color: var(--null);
    border: 1px dashed var(--null);
    padding: 1px 4px;
    letter-spacing: 0.05em;
  }

  /* 6 High-Contrast Square Join Key Badges (Zero violet/indigo) */
  .key-badge {
    display: inline-block;
    min-width: 22px;
    text-align: center;
    padding: 0 5px;
    line-height: 18px;
    border-radius: 0;
    font-weight: 800;
    color: var(--ink);
    border: 1.5px solid var(--k);
    background: color-mix(in srgb, var(--k) 24%, #ffffff);
  }
  .k0 { --k: #0e7490; }
  .k1 { --k: #d97706; }
  .k2 { --k: #0369a1; }
  .k3 { --k: #be123c; }
  .k4 { --k: #15803d; }
  .k5 { --k: #475569; }
  .st-nomatch .key-badge,
  .st-out .key-badge {
    opacity: 0.45;
  }

  /* GROUP BY Bucket Slots & Flying Tokens */
  .n--slot {
    pointer-events: auto;
    border-radius: 0;
    border: 2px solid var(--edge);
    background: #ffffff;
    display: flex;
    align-items: center;
    padding: 0 10px;
    transition: opacity 0.2s, box-shadow 0.2s;
  }
  .n--slot.is-no {
    border-style: dashed;
    border-color: var(--warn);
    background: var(--warn-soft);
    opacity: 0.65;
  }
  .slot-lbl {
    display: flex;
    align-items: center;
    gap: 6px;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 12px;
    font-weight: 700;
  }
  .slot-key {
    color: var(--ink);
    max-width: 110px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .slot-arrow {
    color: var(--muted);
    font-size: 11px;
  }
  .slot-out {
    padding: 1px 6px;
    font-size: 11px;
    font-weight: 800;
    border: 1.5px solid var(--edge);
  }
  .slot-out.is-ok { background: var(--a); color: var(--ink); }
  .slot-out.is-no { background: var(--warn); color: #ffffff; border-color: var(--warn); }

  .n--token {
    pointer-events: auto;
    border-radius: 0;
    border: 2px solid var(--edge);
    background: var(--a-soft);
    box-shadow: 2px 2px 0 var(--edge);
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 10.5px;
    font-weight: 700;
    color: var(--ink);
    padding: 0 4px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .n--token.is-no {
    background: var(--surface-3);
    box-shadow: none;
    color: var(--muted);
    opacity: 0.55;
  }

  /* DuckDB Physical Plan Operator Nodes (CTE / Window / Subquery fallback) */
  .n--op {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 10px;
    background: #ffffff;
    border: 2px solid var(--edge);
    box-shadow: 3px 3px 0 var(--edge);
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 11px;
    font-weight: 800;
    color: var(--ink);
  }
  .n--op.tone-a {
    background: var(--a-soft);
    box-shadow: 3px 3px 0 var(--a);
  }
  .op-num {
    width: 20px;
    height: 20px;
    background: var(--edge);
    color: var(--a);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 10px;
    flex-shrink: 0;
  }
  .op-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Group-indexed Hover Focus */
  .sc-viewport.is-hovering .n--row:not(.is-hl),
  .sc-viewport.is-hovering .n--slot:not(.is-hl),
  .sc-viewport.is-hovering .n--token:not(.is-hl) {
    opacity: 0.25 !important;
  }
  .sc-viewport.is-hovering .is-hl {
    outline: 3px solid var(--a);
    outline-offset: 1px;
  }

  /* Screen-Space SVG Cords */
  .sc-links {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 30;
  }
  .lk-halo {
    fill: none;
    stroke: var(--halo);
    stroke-width: 6px;
    stroke-linecap: square;
    opacity: 0.92;
  }
  .lk-line {
    fill: none;
    stroke-width: 2px;
    stroke-linecap: round;
    transition: stroke-width 0.15s, opacity 0.2s;
  }
  .lk--match .lk-line { stroke: var(--ink); }
  .lk--match .lk-dot { fill: var(--ink); }
  .lk--trace .lk-line {
    stroke: var(--accent);
    stroke-dasharray: 4, 4;
    opacity: 0.65;
  }
  .lk--trace .lk-dot { fill: var(--ink); opacity: 0.8; }
  .lk--trace .lk-head { fill: var(--accent); opacity: 0.85; }

  .sc-viewport.is-hovering .lk:not(.is-hl) {
    opacity: 0.1 !important;
  }
  .lk.is-hl .lk-line {
    stroke-width: 2.8px;
    opacity: 1 !important;
  }
  .lk.is-hl .lk-dot,
  .lk.is-hl .lk-head {
    opacity: 1 !important;
  }
  .lk--trace.is-hl .lk-line.is-flow {
    stroke-dasharray: 5, 5;
    animation: lk-flow 0.7s linear infinite;
  }
  @keyframes lk-flow {
    to { stroke-dashoffset: -10px; }
  }

  /* Callout Leaders & Square Tags */
  .co-leader {
    stroke-width: 1.5px;
    stroke-dasharray: 2, 3;
  }
  .co-leader.tone-ok { stroke: var(--ok); }
  .co-leader.tone-warn { stroke: var(--warn); }
  .co-leader.tone-info { stroke: var(--ink); }

  .sc-callouts {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 35;
  }
  .co-pill {
    position: absolute;
    transform: translateY(-50%);
    padding: 2px 8px;
    border-radius: 0;
    border: 1.5px solid var(--edge);
    box-shadow: 2px 2px 0 var(--edge);
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 11px;
    font-weight: 800;
    white-space: nowrap;
  }
  .co-pill.side-l { transform: translate(-100%, -50%); }
  .co-pill.tone-ok { background: var(--ok-soft); color: var(--ok); border-color: var(--ok); }
  .co-pill.tone-warn { background: var(--warn-soft); color: var(--warn); border-color: var(--warn); }
  .co-pill.tone-info { background: var(--a); color: var(--ink); }

  /* Floating Legend & HUD — Sharp Neo-Brutalist */
  .sc-legend {
    position: absolute;
    top: 10px;
    right: 12px;
    z-index: 40;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 4px 10px;
    border-radius: 0;
    background: #ffffff;
    border: 2px solid var(--edge);
    box-shadow: 2px 2px 0 var(--edge);
    font-size: 11px;
    font-weight: 700;
    color: var(--ink);
    pointer-events: none;
  }
  .sc-legend span { display: inline-flex; align-items: center; gap: 5px; }
  .sc-legend-hint { color: var(--muted); font-weight: 600; }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: 0;
    border: 1.5px solid var(--edge);
    display: inline-block;
  }
  .dot-a { background: var(--a); }
  .dot-b { background: var(--b); }
  .dot-c { background: var(--c); }

  .sc-hud {
    position: absolute;
    bottom: 10px;
    right: 12px;
    z-index: 40;
    display: flex;
    align-items: center;
    gap: 3px;
    padding: 3px;
    border-radius: 0;
    background: #ffffff;
    border: 2px solid var(--edge);
    box-shadow: 3px 3px 0 var(--edge);
  }
  .sc-hud button {
    padding: 3px 9px;
    border-radius: 0;
    border: 1.5px solid transparent;
    background: transparent;
    font-family: 'Space Grotesk', sans-serif;
    font-size: 11px;
    font-weight: 800;
    color: var(--ink);
    cursor: pointer;
    transition: background-color 0.12s, border-color 0.12s;
  }
  .sc-hud button:hover {
    background: var(--a);
    border-color: var(--edge);
  }

  @media (max-width: 640px) {
    .sc-viewport {
      height: 360px;
      min-height: 320px;
    }

    .sc-viewport.is-fs {
      height: auto;
      min-height: 0;
    }

    .sc-legend {
      top: 6px;
      right: 6px;
      gap: 7px;
      padding: 3px 7px;
      font-size: 10px;
    }

    .sc-legend .sc-legend-hint {
      display: none;
    }

    .sc-callouts,
    .sc-leaders {
      display: none;
    }

    .sc-hud {
      bottom: 8px;
      right: 8px;
    }

    .sc-hud button {
      min-width: 34px;
      min-height: 32px;
      padding: 4px 10px;
      font-size: 13px;
    }
  }
</style>
