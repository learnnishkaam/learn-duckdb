<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { createViewportCamera } from '../common/canvas/camera.svelte';
  import ZoomHud from '../common/canvas/ZoomHud.svelte';
  import {
    SceneAnimator,
    type ProjectedCallout,
    type ProjectedLink,
    type RenderedNode,
    type SceneFrame,
    type SelectedOperator,
  } from './scene';
  import SceneNodeItem from './SceneNodeItem.svelte';
  import SceneLinksLayer from './SceneLinksLayer.svelte';
  import './sceneCanvas.css';

  interface Props {
    frame: SceneFrame;
    isFullscreen?: boolean;
  }

  let { frame, isFullscreen = false }: Props = $props();

  let viewportEl = $state<HTMLElement | null>(null);
  let hoveredGroups = $state<Set<string> | null>(null);
  let selectedOp = $state<SelectedOperator | null>(null);

  let renderedNodes = $state.raw<RenderedNode[]>([]);
  let renderedLinks = $state.raw<ProjectedLink[]>([]);
  let renderedCallouts = $state.raw<ProjectedCallout[]>([]);

  const animator = new SceneAnimator();
  let rafId: number | null = null;

  function syncOverlay(now = performance.now()) {
    const overlay = animator.projectOverlay(camera.transform, now);
    renderedLinks = overlay.links;
    renderedCallouts = overlay.callouts;
  }

  const camera = createViewportCamera({
    initial: { tx: 24, ty: 24, s: 1 },
    minScale: 0.22,
    maxScale: 2.4,
    wheelSensitivity: 0.0015,
    ignorePointerSelector: 'button, [data-no-pan]',
    onChange: () => syncOverlay(),
    onTapEmpty: (e) => {
      if (!(e.target as HTMLElement | null)?.closest('.n--row, .n--slot, .n--token, .n--op')) {
        hoveredGroups = null;
        selectedOp = null;
      }
    },
  });

  function fitCamera(animate = true) {
    const isNarrow = camera.vpW < 640;
    camera.fitToBounds(
      frame.bounds,
      {
        padX: isNarrow ? 12 : 28,
        padTop: isNarrow ? 42 : 54,
        padBottom: isNarrow ? 48 : 52,
        minScale: isNarrow ? 0.2 : 0.25,
        maxScale: 1.18,
      },
      animate,
      520
    );
  }

  function tick(now: number) {
    rafId = null;
    const stillRunning = animator.stepAt(now);
    const snap = animator.snapshot(camera.transform, now);
    renderedNodes = snap.nodes;
    renderedLinks = snap.links;
    renderedCallouts = snap.callouts;
    if (stillRunning) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function scheduleTick() {
    if (rafId === null) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function applyScene(next: SceneFrame, instant = false) {
    const now = performance.now();
    const hadNodes = animator.nodeCount > 0;
    animator.applyFrame(next, instant, now);
    if (!camera.userMoved) {
      fitCamera(!instant && hadNodes);
    }
    const snap = animator.snapshot(camera.transform, now);
    renderedNodes = snap.nodes;
    renderedLinks = snap.links;
    renderedCallouts = snap.callouts;
    if (!instant) scheduleTick();
  }

  function handleHover(groups: string[] | null) {
    hoveredGroups = groups && groups.length > 0 ? new Set(groups) : null;
  }

  function handleTapTrace(groups: string[]) {
    if (camera.didDrag || groups.length === 0) return;
    if (hoveredGroups && groups.some(g => hoveredGroups!.has(g))) {
      hoveredGroups = null;
    } else {
      hoveredGroups = new Set(groups);
    }
  }

  function handleSelectOp(op: SelectedOperator) {
    if (camera.didDrag) return;
    selectedOp = selectedOp?.index === op.index ? null : op;
  }

  function matchesHover(groups: string[]): boolean {
    if (!hoveredGroups) return false;
    for (const g of groups) {
      if (hoveredGroups.has(g)) return true;
    }
    return false;
  }

  $effect(() => {
    const f = frame;
    untrack(() => {
      hoveredGroups = null;
      selectedOp = null;
      applyScene(f, false);
    });
  });

  $effect(() => {
    const el = viewportEl;
    if (!el) return;
    return camera.bindViewport(el, () => {
      if (!camera.userMoved) fitCamera(false);
    });
  });

  onDestroy(() => {
    if (rafId !== null) cancelAnimationFrame(rafId);
    camera.destroy();
  });
</script>

<div
  bind:this={viewportEl}
  class="sc-viewport {camera.dragging ? 'is-dragging' : ''} {hoveredGroups ? 'is-hovering' : ''} {isFullscreen ? 'is-fs' : ''}"
  style="--gs: {(24 * camera.s).toFixed(2)}px; --gx: {camera.tx.toFixed(1)}px; --gy: {camera.ty.toFixed(1)}px;"
  onpointerdown={camera.onPointerDown}
  onpointermove={camera.onPointerMove}
  onpointerup={camera.onPointerUp}
  onpointercancel={camera.onPointerUp}
  onwheel={(e) => camera.onWheel(e, isFullscreen)}
  ondblclick={() => fitCamera(true)}
  role="region"
  aria-label="Interactive SQL execution canvas"
>
  <div
    class="sc-world"
    style="transform: translate3d({camera.tx.toFixed(1)}px, {camera.ty.toFixed(1)}px, 0) scale({camera.s.toFixed(4)});"
  >
    {#each renderedNodes as item (item.key)}
      <SceneNodeItem
        {item}
        isHighlighted={matchesHover(item.node.groups)}
        selectedOpIndex={selectedOp?.index ?? null}
        onHover={handleHover}
        onTapTrace={handleTapTrace}
        onSelectOp={handleSelectOp}
      />
    {/each}
  </div>

  <SceneLinksLayer
    vpW={camera.vpW}
    vpH={camera.vpH}
    links={renderedLinks}
    callouts={renderedCallouts}
    {hoveredGroups}
  />

  <div
    class="pointer-events-none absolute right-2 top-2 z-40 flex items-center gap-2 border-2 border-ink bg-surface px-2 py-1 text-[10px] font-bold text-ink shadow-[2px_2px_0_#111827] sm:right-3 sm:top-2.5 sm:gap-2.5 sm:px-2.5 sm:text-[11px]"
    data-no-pan="true"
  >
    <span class="inline-flex items-center gap-1.5">
      <i class="inline-block h-[9px] w-[9px] border-[1.5px] border-ink bg-[#fec62e]"></i>Primary
    </span>
    <span class="inline-flex items-center gap-1.5">
      <i class="inline-block h-[9px] w-[9px] border-[1.5px] border-ink bg-[#0e7490]"></i>Joined
    </span>
    <span class="inline-flex items-center gap-1.5">
      <i class="inline-block h-[9px] w-[9px] border-[1.5px] border-ink bg-[#d97706]"></i>Grouped
    </span>
    <span class="hidden font-semibold text-ink-muted sm:inline">
      Drag to pan · Hover rows to trace
    </span>
  </div>

  {#if selectedOp}
    <div
      class="absolute bottom-2.5 left-3 z-[42] max-w-[min(460px,calc(100%-170px))] border-2 border-ink bg-surface px-2.5 py-2 font-mono text-ink shadow-[3px_3px_0_#111827]"
      role="status"
      data-no-pan="true"
    >
      <div class="mb-1 flex items-center justify-between gap-2.5">
        <span class="border-[1.5px] border-ink bg-duck px-1.5 py-px text-[10.5px] font-extrabold">
          #{selectedOp.index} {selectedOp.name}
        </span>
        <button
          type="button"
          onclick={() => (selectedOp = null)}
          aria-label="Close operator details"
          class="border-[1.5px] border-ink bg-transparent px-1.5 text-[10px] font-extrabold cursor-pointer hover:bg-duck"
        >
          ✕
        </button>
      </div>
      <div class="break-words text-[11px] leading-snug text-ink-muted">{selectedOp.detail}</div>
    </div>
  {/if}

  <ZoomHud
    class="z-40"
    onZoomOut={() => camera.zoomBy(0.84)}
    onFit={() => fitCamera(true)}
    onZoomIn={() => camera.zoomBy(1.18)}
  />
</div>
