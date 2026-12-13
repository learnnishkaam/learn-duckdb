<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { createViewportCamera } from '../common/canvas/camera.svelte';
  import ZoomHud from '../common/canvas/ZoomHud.svelte';
  import { SQL_MIND_MAP_ROOT } from './mindMapData';
  import { ACCENT_THEME, type MindMapLayout, type MindMapNode, type PositionedMindMapNode } from './types';

  interface Props {
    layout: MindMapLayout;
    mapSearch: string;
    selectedNode: MindMapNode | null;
    isFullscreen: boolean;
    fitNonce: number;
    onSelectNode: (node: MindMapNode | null) => void;
    onToggleBranch: (nodeId: string) => void;
  }

  let {
    layout,
    mapSearch,
    selectedNode,
    isFullscreen,
    fitNonce,
    onSelectNode,
    onToggleBranch,
  }: Props = $props();

  const LEGEND_ITEMS = (SQL_MIND_MAP_ROOT.children ?? []).map(branch => ({
    id: branch.id,
    label: branch.label.split(/[·&]/)[0].trim(),
    dot: ACCENT_THEME[branch.accent ?? 'ink'].dot,
  }));

  let stageEl = $state<HTMLDivElement | null>(null);
  let hoveredId = $state<string | null>(null);
  let hasInitialFit = false;

  const camera = createViewportCamera({
    initial: { tx: 0, ty: 0, s: 1 },
    minScale: 0.24,
    maxScale: 2.2,
    wheelSensitivity: 0.0024,
    maxWheelDelta: 100,
    ignorePointerSelector: '[data-no-pan]',
    onTapEmpty: (e) => {
      if (!(e.target as HTMLElement | null)?.closest('.mm-node')) {
        onSelectNode(null);
      }
    },
  });

  const nodeById = $derived.by(() => {
    const m = new Map<string, PositionedMindMapNode>();
    for (const n of layout.nodes) m.set(n.id, n);
    return m;
  });

  const highlightNodeIds = $derived.by(() => {
    const activeSearch = mapSearch.trim().length > 0;
    if (activeSearch && layout.matchIds.size > 0) {
      const set = new Set<string>();
      for (const matchId of layout.matchIds) {
        const m = nodeById.get(matchId);
        if (!m) continue;
        set.add(m.id);
        for (const anc of m.ancestorIds) set.add(anc);
      }
      if (hoveredId) {
        const hov = nodeById.get(hoveredId);
        if (hov) {
          set.add(hov.id);
          for (const anc of hov.ancestorIds) set.add(anc);
        }
      }
      return set;
    }

    if (!hoveredId) return null;
    const focused = nodeById.get(hoveredId);
    if (!focused) return null;

    const set = new Set<string>([focused.id, ...focused.ancestorIds]);
    const descendants = layout.descendantIds.get(focused.id);
    if (descendants) {
      for (const id of descendants) set.add(id);
    }
    return set;
  });

  function fitToViewport(immediate = false) {
    const isNarrow = camera.vpW < 640;
    camera.fitToBounds(
      layout.bounds,
      {
        padX: isNarrow ? 16 : 32,
        padTop: isNarrow ? 20 : 36,
        padBottom: isNarrow ? 20 : 36,
        minScale: isNarrow ? 0.24 : 0.38,
        maxScale: 1.15,
        minBoundW: 200,
        minBoundH: 160,
      },
      !immediate,
      240
    );
  }

  function handleNodeClick(item: PositionedMindMapNode) {
    if (camera.didDrag) return;
    onSelectNode(item.node);
    if (item.hasChildren && item.depth > 0) {
      onToggleBranch(item.id);
    }
  }

  function handleToggleButtonClick(e: MouseEvent, nodeId: string) {
    e.stopPropagation();
    if (camera.didDrag) return;
    onToggleBranch(nodeId);
  }

  $effect(() => {
    const el = stageEl;
    if (!el) return;
    return camera.bindViewport(el, () => {
      if (!hasInitialFit) {
        hasInitialFit = true;
        fitToViewport(true);
      }
    });
  });

  $effect(() => {
    const _fs = isFullscreen;
    const _q = mapSearch.trim();
    const _n = fitNonce;
    void _fs;
    void _q;
    void _n;
    untrack(() => {
      if (hasInitialFit) {
        requestAnimationFrame(() => fitToViewport(false));
      }
    });
  });

  onDestroy(() => {
    camera.destroy();
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={stageEl}
  onpointerdown={camera.onPointerDown}
  onpointermove={camera.onPointerMove}
  onpointerup={camera.onPointerUp}
  onpointercancel={camera.onPointerUp}
  onpointerleave={() => (hoveredId = null)}
  onwheel={(e) => camera.onWheel(e, isFullscreen)}
  class="mm-stage"
  class:mm-stage-fullscreen={isFullscreen}
  class:mm-panning={camera.dragging}
>
  <div class="mm-legend" data-no-pan="true">
    {#each LEGEND_ITEMS as item (item.id)}
      <span class="inline-flex items-center gap-1">
        <span class="inline-block h-[9px] w-[9px] border border-ink" style="background:{item.dot}"></span>
        {item.label}
      </span>
    {/each}
    <span class="hidden border-l border-ink/20 pl-2 font-medium text-ink-muted md:inline">
      Drag to pan · Ctrl+Wheel to zoom
    </span>
  </div>

  {#if mapSearch.trim()}
    <div
      class="absolute left-3 top-3 z-20 border-2 border-ink bg-duck px-2.5 py-1 font-mono text-[11px] font-bold text-ink shadow-[2px_2px_0_#111827]"
      data-no-pan="true"
    >
      {layout.matchIds.size} {layout.matchIds.size === 1 ? 'match' : 'matches'} for "{mapSearch.trim()}"
    </div>
  {/if}

  <div
    class="mm-world"
    style="transform: translate({camera.tx}px, {camera.ty}px) scale({camera.s});"
  >
    <svg
      class="mm-edges"
      width={layout.bounds.maxX + 100}
      height={layout.bounds.maxY + 100}
    >
      {#each layout.edges as edge (edge.id)}
        {@const isHighlighted = !highlightNodeIds || (highlightNodeIds.has(edge.fromId) && highlightNodeIds.has(edge.toId))}
        {@const accentColor = ACCENT_THEME[edge.accent].stroke}
        <path
          d={edge.path}
          fill="none"
          stroke={isHighlighted ? accentColor : '#CBD5E1'}
          stroke-width={highlightNodeIds && isHighlighted ? 2.8 : 2}
          stroke-opacity={isHighlighted ? 0.92 : 0.45}
          stroke-linecap="round"
        />
        <circle
          cx={edge.x2}
          cy={edge.y2}
          r={isHighlighted ? 3.2 : 2.2}
          fill={isHighlighted ? accentColor : '#CBD5E1'}
          stroke="#111827"
          stroke-width={isHighlighted ? 1 : 0}
        />
      {/each}
    </svg>

    {#each layout.nodes as item (item.id)}
      {@const colors = ACCENT_THEME[item.accent]}
      {@const isRoot = item.depth === 0}
      {@const isSelected = selectedNode?.id === item.id}
      {@const isDimmed = Boolean(highlightNodeIds && !highlightNodeIds.has(item.id))}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        onmouseenter={() => (hoveredId = item.id)}
        onmouseleave={() => {
          if (hoveredId === item.id) hoveredId = null;
        }}
        onclick={() => handleNodeClick(item)}
        class="mm-node"
        class:mm-node-root={isRoot}
        class:mm-node-match={item.isMatch}
        class:mm-node-selected={isSelected && !isRoot}
        class:mm-node-d1={item.depth === 1}
        style="left: {item.x}px; top: {item.y}px; width: {item.w}px; height: {item.h}px; opacity: {isDimmed ? 0.32 : 1}; background-color: {!isRoot && !item.isMatch && !isSelected && item.depth === 1 ? colors.bg : ''}; border-left-width: {isRoot ? '2px' : '5px'}; border-left-color: {isRoot ? '#111827' : colors.stroke};"
      >
        <div class="flex min-w-0 items-center gap-1.5">
          <span
            class="truncate font-mono text-[11px] font-semibold"
            class:text-[13px]={isRoot}
            class:font-black={isRoot}
            class:text-[12px]={item.depth === 1}
            class:font-extrabold={item.depth === 1}
            class:font-bold={item.depth === 2}
          >
            {item.node.label}
          </span>

          {#if item.node.badge}
            <span
              class="shrink-0 border border-ink px-1 py-px font-mono text-[9px] font-extrabold uppercase leading-tight"
              style="background-color: {colors.badgeBg}; color: {colors.badgeText};"
            >
              {item.node.badge}
            </span>
          {/if}
        </div>

        {#if item.hasChildren && item.depth > 0}
          <button
            type="button"
            onclick={(e) => handleToggleButtonClick(e, item.id)}
            class="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center border border-ink px-1 font-mono text-[9px] font-extrabold text-ink cursor-pointer {item.isCollapsed ? 'bg-duck' : 'bg-surface'}"
            title={item.isCollapsed ? `Expand (${item.hiddenChildCount} items)` : 'Collapse branch'}
          >
            {item.isCollapsed ? `+${item.hiddenChildCount}` : '−'}
          </button>
        {/if}
      </div>
    {/each}
  </div>

  <ZoomHud
    onZoomOut={() => camera.zoomBy(0.82, camera.vpW / 2, camera.vpH / 2, true)}
    onFit={() => fitToViewport(false)}
    onZoomIn={() => camera.zoomBy(1.22, camera.vpW / 2, camera.vpH / 2, true)}
  />
</div>

<style>
  .mm-stage {
    position: relative;
    width: 100%;
    height: 580px;
    min-height: 460px;
    overflow: hidden;
    user-select: none;
    touch-action: none;
    cursor: grab;
    background-color: #fbf9f1;
    background-image:
      linear-gradient(to right, rgba(17, 24, 39, 0.055) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(17, 24, 39, 0.055) 1px, transparent 1px);
    background-size: 24px 24px;
  }

  .mm-stage-fullscreen {
    flex: 1;
    height: auto;
    min-height: 0;
  }

  .mm-panning {
    cursor: grabbing;
  }

  .mm-legend {
    position: absolute;
    top: 12px;
    right: 12px;
    z-index: 20;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    padding: 5px 10px;
    background: #ffffff;
    border: 2px solid #111827;
    box-shadow: 2px 2px 0px #111827;
    font-family: 'JetBrains Mono', monospace;
    font-size: 10px;
    font-weight: 700;
    color: #111827;
    pointer-events: none;
  }

  .mm-world {
    position: absolute;
    top: 0;
    left: 0;
    transform-origin: 0 0;
  }

  .mm-edges {
    position: absolute;
    top: 0;
    left: 0;
    overflow: visible;
    pointer-events: none;
  }

  .mm-node {
    position: absolute;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 0 10px;
    border: 2px solid #111827;
    background: #ffffff;
    color: #111827;
    box-shadow: 2px 2px 0px #111827;
    cursor: pointer;
    transition: opacity 0.14s ease, background-color 0.12s ease;
  }

  .mm-node:hover {
    background: #fff9e6;
  }

  .mm-node-d1 {
    box-shadow: 3px 3px 0px #111827;
  }

  .mm-node-root {
    background: #111827;
    color: #ffffff;
    box-shadow: 4px 4px 0px #fec62e;
  }

  .mm-node-root:hover {
    background: #1e293b;
  }

  .mm-node-selected,
  .mm-node-match {
    background: #fec62e !important;
    color: #111827 !important;
    box-shadow: 3px 3px 0px #111827;
  }

  @media (max-width: 640px) {
    .mm-stage {
      height: 440px;
      min-height: 360px;
    }

    .mm-stage-fullscreen {
      height: auto;
      min-height: 0;
    }

    .mm-legend {
      top: 8px;
      left: 8px;
      right: 8px;
      gap: 6px;
      padding: 4px 8px;
      font-size: 9px;
      overflow-x: auto;
      flex-wrap: nowrap;
      pointer-events: auto;
    }
  }
</style>
