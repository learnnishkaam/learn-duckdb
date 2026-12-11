<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import {
    SQL_MIND_MAP_ROOT,
    collectIdsAtDepth,
    type MindMapAccent,
    type MindMapNode,
  } from '../../data/sqlMindMapData';
  import { DUCKDB_CHEAT_SHEET_ITEMS } from '../../data/duckdbCheatSheetData';
  import { computeMindMapLayout, type PositionedMindMapNode } from './mindMapLayout';
  import Search from '@lucide/svelte/icons/search';
  import X from '@lucide/svelte/icons/x';
  import Copy from '@lucide/svelte/icons/copy';
  import Check from '@lucide/svelte/icons/check';
  import Zap from '@lucide/svelte/icons/zap';
  import Maximize2 from '@lucide/svelte/icons/maximize-2';
  import Minimize2 from '@lucide/svelte/icons/minimize-2';
  import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
  import GitBranch from '@lucide/svelte/icons/git-branch';

  interface Props {
    onJumpToCard?: (cheatSheetId: string) => void;
    onOpenPlayground?: (sql: string) => void;
  }

  let { onJumpToCard, onOpenPlayground }: Props = $props();

  const ACCENT_HEX: Record<MindMapAccent, { stroke: string; bg: string; badgeBg: string; badgeText: string }> = {
    ink: { stroke: '#111827', bg: '#111827', badgeBg: '#FEC62E', badgeText: '#111827' },
    duck: { stroke: '#D97706', bg: '#FEF3C7', badgeBg: '#FEC62E', badgeText: '#111827' },
    teal: { stroke: '#0E7490', bg: '#ECFEFF', badgeBg: '#0E7490', badgeText: '#FFFFFF' },
    amber: { stroke: '#EA580C', bg: '#FFF7ED', badgeBg: '#EA580C', badgeText: '#FFFFFF' },
    blue: { stroke: '#2563EB', bg: '#EFF6FF', badgeBg: '#2563EB', badgeText: '#FFFFFF' },
    rose: { stroke: '#E11D48', bg: '#FFF1F2', badgeBg: '#E11D48', badgeText: '#FFFFFF' },
    purple: { stroke: '#7C3AED', bg: '#F5F3FF', badgeBg: '#7C3AED', badgeText: '#FFFFFF' },
    emerald: { stroke: '#059669', bg: '#ECFDF5', badgeBg: '#059669', badgeText: '#FFFFFF' },
  };

  let collapsedIds = $state<Set<string>>(collectIdsAtDepth(SQL_MIND_MAP_ROOT, 2));
  let mapSearch = $state('');
  let hoveredId = $state<string | null>(null);
  let selectedNode = $state<MindMapNode | null>(null);
  let isFullscreen = $state(false);
  let copiedSelection = $state(false);

  let stageEl: HTMLDivElement | undefined = $state();
  let vpW = $state(960);
  let vpH = $state(580);
  let camX = $state(0);
  let camY = $state(0);
  let camScale = $state(1);

  let isPanning = $state(false);
  let panStartX = 0;
  let panStartY = 0;
  let camStartX = 0;
  let camStartY = 0;
  let didDrag = false;
  const activePointers = new Map<number, { x: number; y: number }>();
  let pinchStartDist = 0;
  let pinchStartScale = 1;
  let pinchStartMid = { x: 0, y: 0 };
  let pinchStartCam = { x: 0, y: 0 };
  let resizeObserver: ResizeObserver | null = null;
  let animRaf: number | null = null;

  const layout = $derived(computeMindMapLayout(SQL_MIND_MAP_ROOT, collapsedIds, mapSearch));

  const nodeById = $derived.by(() => {
    const m = new Map<string, PositionedMindMapNode>();
    for (const n of layout.nodes) m.set(n.id, n);
    return m;
  });

  // Only highlight/dim lineage while actively hovering a node or filtering by search.
  // Never leave the rest of the mind map dimmed when the pointer isn't hovering anything!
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
    for (const n of layout.nodes) {
      if (n.ancestorIds.includes(focused.id)) {
        set.add(n.id);
      }
    }
    return set;
  });

  const selectedCheatSheetItem = $derived.by(() => {
    if (!selectedNode?.cheatSheetId) return null;
    return DUCKDB_CHEAT_SHEET_ITEMS.find(i => i.id === selectedNode!.cheatSheetId) ?? null;
  });

  const selectedSqlToRun = $derived(
    selectedNode?.exampleSql || selectedCheatSheetItem?.exampleSql || null
  );

  function cancelCamAnim() {
    if (animRaf !== null) {
      cancelAnimationFrame(animRaf);
      animRaf = null;
    }
  }

  function animateCameraTo(targetX: number, targetY: number, targetScale: number, immediate = false) {
    cancelCamAnim();
    if (immediate) {
      camX = targetX;
      camY = targetY;
      camScale = targetScale;
      return;
    }
    const sx = camX;
    const sy = camY;
    const ss = camScale;
    const start = performance.now();
    const dur = 240;

    const step = (now: number) => {
      const t = Math.min(1, (now - start) / dur);
      const ease = 1 - Math.pow(1 - t, 3);
      camX = sx + (targetX - sx) * ease;
      camY = sy + (targetY - sy) * ease;
      camScale = ss + (targetScale - ss) * ease;
      if (t < 1) {
        animRaf = requestAnimationFrame(step);
      } else {
        animRaf = null;
      }
    };
    animRaf = requestAnimationFrame(step);
  }

  function fitToViewport(immediate = false) {
    const b = layout.bounds;
    const isNarrow = vpW < 640;
    const padX = isNarrow ? 16 : 32;
    const padY = isNarrow ? 20 : 36;
    const availW = Math.max(160, vpW - padX * 2);
    const availH = Math.max(160, vpH - padY * 2);
    const minScale = isNarrow ? 0.24 : 0.38;
    const nextScale = Math.max(minScale, Math.min(1.15, Math.min(availW / b.w, availH / b.h)));
    const cx = b.minX + b.w / 2;
    const cy = b.minY + b.h / 2;
    const nextX = vpW / 2 - cx * nextScale;
    const nextY = vpH / 2 - cy * nextScale;
    animateCameraTo(nextX, nextY, nextScale, immediate);
  }

  function zoomBy(factor: number, centerX = vpW / 2, centerY = vpH / 2, smooth = false) {
    const nextScale = Math.max(0.24, Math.min(2.2, camScale * factor));
    const wx = (centerX - camX) / camScale;
    const wy = (centerY - camY) / camScale;
    const nextX = centerX - wx * nextScale;
    const nextY = centerY - wy * nextScale;
    if (smooth) {
      animateCameraTo(nextX, nextY, nextScale, false);
    } else {
      cancelCamAnim();
      camScale = nextScale;
      camX = nextX;
      camY = nextY;
    }
  }

  function setDepthPreset(mode: 'collapse' | 'overview' | 'expand') {
    if (mode === 'expand') {
      collapsedIds = new Set();
    } else if (mode === 'overview') {
      collapsedIds = collectIdsAtDepth(SQL_MIND_MAP_ROOT, 2);
    } else {
      collapsedIds = collectIdsAtDepth(SQL_MIND_MAP_ROOT, 1);
    }
    requestAnimationFrame(() => fitToViewport(false));
  }

  function toggleBranch(nodeId: string) {
    const next = new Set(collapsedIds);
    if (next.has(nodeId)) {
      next.delete(nodeId);
    } else {
      next.add(nodeId);
    }
    collapsedIds = next;
  }

  function handleNodeClick(item: PositionedMindMapNode) {
    if (didDrag) return;
    selectedNode = item.node;
    if (item.hasChildren && item.depth > 0) {
      toggleBranch(item.id);
    }
  }

  function handleToggleButtonClick(e: MouseEvent, nodeId: string) {
    e.stopPropagation();
    toggleBranch(nodeId);
  }

  function handlePointerDown(e: PointerEvent) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    cancelCamAnim();
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {}

    if (activePointers.size === 2 && stageEl) {
      const pts = Array.from(activePointers.values());
      const rect = stageEl.getBoundingClientRect();
      pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      pinchStartScale = camScale;
      pinchStartMid = {
        x: (pts[0].x + pts[1].x) / 2 - rect.left,
        y: (pts[0].y + pts[1].y) / 2 - rect.top,
      };
      pinchStartCam = { x: camX, y: camY };
      didDrag = true;
      isPanning = true;
      return;
    }

    isPanning = true;
    didDrag = false;
    panStartX = e.clientX;
    panStartY = e.clientY;
    camStartX = camX;
    camStartY = camY;
  }

  function handlePointerMove(e: PointerEvent) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2 && stageEl) {
      const pts = Array.from(activePointers.values());
      const rect = stageEl.getBoundingClientRect();
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
      const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
      const nextScale = Math.max(0.24, Math.min(2.2, pinchStartScale * (dist / pinchStartDist)));
      const wx = (pinchStartMid.x - pinchStartCam.x) / pinchStartScale;
      const wy = (pinchStartMid.y - pinchStartCam.y) / pinchStartScale;
      camScale = nextScale;
      camX = midX - wx * nextScale;
      camY = midY - wy * nextScale;
      didDrag = true;
      return;
    }

    if (!isPanning) return;
    const dx = e.clientX - panStartX;
    const dy = e.clientY - panStartY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      didDrag = true;
    }
    camX = camStartX + dx;
    camY = camStartY + dy;
  }

  function handlePointerUp(e: PointerEvent) {
    activePointers.delete(e.pointerId);
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {}

    if (activePointers.size === 1) {
      const [remaining] = activePointers.values();
      panStartX = remaining.x;
      panStartY = remaining.y;
      camStartX = camX;
      camStartY = camY;
      return;
    }

    if (!isPanning) return;
    isPanning = false;
    if (!didDrag) {
      selectedNode = null;
    }
  }

  function handleWheel(e: WheelEvent) {
    if (!stageEl) return;
    if (e.ctrlKey || e.metaKey || isFullscreen) {
      e.preventDefault();
      const rect = stageEl.getBoundingClientRect();
      const clampedDelta = Math.max(-100, Math.min(100, e.deltaY));
      const factor = Math.exp(-clampedDelta * 0.0024);
      zoomBy(factor, e.clientX - rect.left, e.clientY - rect.top, false);
    }
  }

  function handleCopySyntax() {
    const text = selectedSqlToRun || selectedNode?.syntax;
    if (!text || !navigator.clipboard) return;
    navigator.clipboard.writeText(text);
    copiedSelection = true;
    setTimeout(() => {
      copiedSelection = false;
    }, 1800);
  }

  let hasInitialFit = false;
  $effect(() => {
    const el = stageEl;
    if (!el) return;

    untrack(() => {
      resizeObserver?.disconnect();
      resizeObserver = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (!rect || rect.width < 20 || rect.height < 20) return;
        vpW = rect.width;
        vpH = rect.height;
        if (!hasInitialFit) {
          hasInitialFit = true;
          fitToViewport(true);
        }
      });
      resizeObserver.observe(el);
    });

    return () => {
      resizeObserver?.disconnect();
      resizeObserver = null;
    };
  });

  $effect(() => {
    const _fs = isFullscreen;
    const _q = mapSearch.trim();
    void _fs;
    void _q;
    untrack(() => {
      if (hasInitialFit) {
        requestAnimationFrame(() => fitToViewport(false));
      }
    });
  });

  function handleWindowKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape' && isFullscreen) {
      isFullscreen = false;
    }
  }

  onDestroy(() => {
    cancelCamAnim();
    resizeObserver?.disconnect();
  });
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

<div class="mm-shell" class:mm-fullscreen={isFullscreen}>
  <!-- Top Toolbar -->
  <div class="mm-toolbar">
    <div class="mm-title-block">
      <span class="mm-title-icon">
        <GitBranch size={15} />
      </span>
      <div class="mm-title-text">
        <h3 class="mm-heading">Interactive SQL &amp; DuckDB Mind Map</h3>
        <p class="mm-sub">
          DQL · DDL · DML · Regex · Dates · Window · Nested Types — click branches to expand, click nodes to inspect
        </p>
      </div>
    </div>

    <div class="mm-controls">
      <!-- Mind Map Search -->
      <div class="mm-search-wrap">
        <span class="mm-search-icon" aria-hidden="true">
          <Search size={13} />
        </span>
        <input
          type="text"
          bind:value={mapSearch}
          placeholder="Filter (regex, ddl, join)..."
          class="mm-search-input"
          aria-label="Filter SQL Mind Map nodes"
        />
        {#if mapSearch}
          <button
            type="button"
            onclick={() => (mapSearch = '')}
            class="mm-search-clear"
            aria-label="Clear mind map filter"
          >
            <X size={12} />
          </button>
        {/if}
      </div>

      <!-- Depth Presets -->
      <div class="mm-btn-group">
        <button
          type="button"
          onclick={() => setDepthPreset('collapse')}
          class="mm-group-btn"
          title="Collapse to top-level sublanguages"
        >
          Topics
        </button>
        <button
          type="button"
          onclick={() => setDepthPreset('overview')}
          class="mm-group-btn"
          title="Balanced overview (Groups)"
        >
          Overview
        </button>
        <button
          type="button"
          onclick={() => setDepthPreset('expand')}
          class="mm-group-btn mm-group-btn-last"
          title="Expand every clause and method"
        >
          Expand All
        </button>
      </div>

      <!-- Fullscreen Toggle -->
      <button
        type="button"
        onclick={() => (isFullscreen = !isFullscreen)}
        class="mm-action-btn"
        title={isFullscreen ? 'Exit Fullscreen (Esc)' : 'Fullscreen Mind Map'}
      >
        {#if isFullscreen}
          <Minimize2 size={12} />
          <span>Exit</span>
        {:else}
          <Maximize2 size={12} />
          <span>Fullscreen</span>
        {/if}
      </button>
    </div>
  </div>

  <!-- Interactive Drafting Grid Canvas -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    bind:this={stageEl}
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={handlePointerUp}
    onpointercancel={handlePointerUp}
    onpointerleave={() => (hoveredId = null)}
    onwheel={handleWheel}
    class="mm-stage"
    class:mm-stage-fullscreen={isFullscreen}
    class:mm-panning={isPanning}
  >
    <!-- Top-right Legend Pill -->
    <div class="mm-legend">
      <span class="mm-legend-item"><span class="mm-dot" style="background:#FEC62E"></span>DQL</span>
      <span class="mm-legend-item"><span class="mm-dot" style="background:#0E7490"></span>DDL</span>
      <span class="mm-legend-item"><span class="mm-dot" style="background:#EA580C"></span>DML</span>
      <span class="mm-legend-item"><span class="mm-dot" style="background:#2563EB"></span>Regex</span>
      <span class="mm-legend-item"><span class="mm-dot" style="background:#E11D48"></span>Dates</span>
      <span class="mm-legend-item"><span class="mm-dot" style="background:#7C3AED"></span>Window</span>
      <span class="mm-legend-item"><span class="mm-dot" style="background:#059669"></span>Nested</span>
      <span class="mm-legend-hint">Drag to pan · Ctrl+Wheel to zoom</span>
    </div>

    {#if mapSearch.trim()}
      <div class="mm-match-pill">
        {layout.matchIds.size} {layout.matchIds.size === 1 ? 'match' : 'matches'} for "{mapSearch.trim()}"
      </div>
    {/if}

    <!-- Transformed World Layer -->
    <div
      class="mm-world"
      style="transform: translate({camX}px, {camY}px) scale({camScale});"
    >
      <!-- Curved Bezier Connectors SVG -->
      <svg
        class="mm-edges"
        width={layout.bounds.maxX + 100}
        height={layout.bounds.maxY + 100}
      >
        {#each layout.edges as edge (edge.id)}
          {@const isHighlighted = !highlightNodeIds || (highlightNodeIds.has(edge.fromId) && highlightNodeIds.has(edge.toId))}
          {@const accentColor = ACCENT_HEX[edge.accent].stroke}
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

      <!-- Mind Map Nodes -->
      {#each layout.nodes as item (item.id)}
        {@const colors = ACCENT_HEX[item.accent]}
        {@const isRoot = item.depth === 0}
        {@const isSelected = selectedNode?.id === item.id}
        {@const isDimmed = Boolean(highlightNodeIds && !highlightNodeIds.has(item.id))}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          onpointerdown={(e) => e.stopPropagation()}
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
          <div class="mm-node-left">
            <span
              class="mm-node-label"
              class:mm-label-root={isRoot}
              class:mm-label-d1={item.depth === 1}
              class:mm-label-d2={item.depth === 2}
            >
              {item.node.label}
            </span>

            {#if item.node.badge}
              <span
                class="mm-badge"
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
              class="mm-toggle"
              class:mm-toggle-collapsed={item.isCollapsed}
              title={item.isCollapsed ? `Expand (${item.hiddenChildCount} items)` : 'Collapse branch'}
            >
              {item.isCollapsed ? `+${item.hiddenChildCount}` : '−'}
            </button>
          {/if}
        </div>
      {/each}
    </div>

    <!-- Bottom-Right Zoom Pill -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="mm-zoom" onpointerdown={(e) => e.stopPropagation()}>
      <button type="button" onclick={() => zoomBy(0.82, vpW / 2, vpH / 2, true)} class="mm-zoom-btn" title="Zoom out">−</button>
      <button type="button" onclick={() => fitToViewport(false)} class="mm-zoom-btn mm-zoom-fit" title="Fit mind map to view">Fit</button>
      <button type="button" onclick={() => zoomBy(1.22, vpW / 2, vpH / 2, true)} class="mm-zoom-btn mm-zoom-last" title="Zoom in">+</button>
    </div>
  </div>

  <!-- Bottom Node Inspector Bar -->
  <div class="mm-inspector">
    {#if selectedNode}
      <div class="mm-inspector-row">
        <div class="mm-inspector-info">
          <div class="mm-inspector-head">
            <span class="mm-inspector-title">{selectedNode.label}</span>
            {#if selectedNode.badge}
              <span class="mm-inspector-badge">{selectedNode.badge}</span>
            {/if}
            {#if selectedNode.summary}
              <span class="mm-inspector-summary">{selectedNode.summary}</span>
            {/if}
          </div>

          {#if selectedNode.syntax}
            <div class="mm-inspector-code">
              <code>{selectedNode.syntax}</code>
            </div>
          {/if}
        </div>

        <div class="mm-inspector-actions">
          {#if selectedNode.syntax || selectedSqlToRun}
            <button type="button" onclick={handleCopySyntax} class="mm-btn-white">
              {#if copiedSelection}
                <Check size={13} />
                <span>Copied</span>
              {:else}
                <Copy size={13} />
                <span>Copy SQL</span>
              {/if}
            </button>
          {/if}

          {#if selectedSqlToRun && onOpenPlayground}
            <button
              type="button"
              onclick={() => {
                isFullscreen = false;
                onOpenPlayground?.(selectedSqlToRun);
              }}
              class="mm-btn-duck"
            >
              <Zap size={13} />
              <span>Try in Playground</span>
            </button>
          {/if}

          {#if selectedNode.cheatSheetId && onJumpToCard}
            <button
              type="button"
              onclick={() => {
                isFullscreen = false;
                onJumpToCard?.(selectedNode!.cheatSheetId!);
              }}
              class="mm-btn-ink"
            >
              <span>View Cheat Sheet Card</span>
              <ArrowUpRight size={13} />
            </button>
          {/if}
        </div>
      </div>
    {:else}
      <div class="mm-inspector-empty">
        <span>
          Click any <strong>+N</strong> branch to expand its SQL clauses &amp; methods. Click any node to inspect syntax, copy SQL, or jump straight to its Cheat Sheet card.
        </span>
        <span class="mm-inspector-count">{layout.nodes.length} nodes shown</span>
      </div>
    {/if}
  </div>
</div>

<style>
  .mm-shell {
    border: 3px solid #111827;
    background: #ffffff;
    box-shadow: 4px 4px 0px #111827;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .mm-fullscreen {
    position: fixed;
    inset: 0;
    margin: 0 !important;
    z-index: 60;
    height: 100dvh;
    padding-top: env(safe-area-inset-top, 0px);
    padding-bottom: env(safe-area-inset-bottom, 0px);
    border: 0;
    box-shadow: none;
    background: #fbf9f1;
  }

  .mm-toolbar {
    padding: 10px 12px;
    background: #f3efe6;
    border-bottom: 2px solid #111827;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .mm-title-block {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .mm-title-icon {
    width: 28px;
    height: 28px;
    background: #fec62e;
    border: 2px solid #111827;
    box-shadow: 2px 2px 0px #111827;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: #111827;
    flex-shrink: 0;
  }

  .mm-title-text {
    min-width: 0;
  }

  .mm-heading {
    margin: 0;
    font-size: 13px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: -0.01em;
    color: #111827;
  }

  .mm-sub {
    margin: 2px 0 0;
    font-family: 'JetBrains Mono', monospace;
    font-size: 10px;
    color: #4b5563;
  }

  .mm-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .mm-search-wrap {
    position: relative;
    width: 215px;
    height: 28px;
    display: flex;
    align-items: center;
  }

  .mm-search-icon {
    position: absolute;
    left: 8px;
    top: 50%;
    transform: translateY(-50%);
    color: #4b5563;
    pointer-events: none;
    display: inline-flex;
    align-items: center;
  }

  .mm-search-input {
    width: 100%;
    height: 100%;
    padding: 0 24px 0 28px;
    font-family: 'JetBrains Mono', monospace;
    font-size: 11px;
    color: #111827;
    background: #ffffff;
    border: 2px solid #111827;
    outline: none;
    box-sizing: border-box;
  }

  .mm-search-input:focus {
    background: #fff9e6;
  }

  .mm-search-clear {
    position: absolute;
    right: 6px;
    top: 50%;
    transform: translateY(-50%);
    background: transparent;
    border: 0;
    padding: 2px;
    color: #4b5563;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
  }

  .mm-search-clear:hover {
    color: #111827;
  }

  .mm-btn-group {
    display: inline-flex;
    border: 2px solid #111827;
    background: #ffffff;
    box-shadow: 2px 2px 0px #111827;
  }

  .mm-group-btn {
    height: 26px;
    padding: 0 8px;
    border: 0;
    border-right: 1px solid rgba(17, 24, 39, 0.25);
    background: #ffffff;
    color: #111827;
    font-family: 'JetBrains Mono', monospace;
    font-size: 11px;
    font-weight: 700;
    cursor: pointer;
  }

  .mm-group-btn:hover {
    background: #fff9e6;
  }

  .mm-group-btn-last {
    border-right: 0;
  }

  .mm-group-btn-last:hover {
    background: #fec62e;
  }

  .mm-action-btn {
    height: 30px;
    padding: 0 9px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    background: #ffffff;
    color: #111827;
    border: 2px solid #111827;
    box-shadow: 2px 2px 0px #111827;
    font-family: 'JetBrains Mono', monospace;
    font-size: 11px;
    font-weight: 700;
    cursor: pointer;
  }

  .mm-action-btn:hover {
    background: #fec62e;
  }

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

  .mm-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .mm-dot {
    width: 9px;
    height: 9px;
    border: 1px solid #111827;
    display: inline-block;
  }

  .mm-legend-hint {
    color: #4b5563;
    font-weight: 500;
    border-left: 1px solid rgba(17, 24, 39, 0.2);
    padding-left: 8px;
  }

  .mm-match-pill {
    position: absolute;
    top: 12px;
    left: 12px;
    z-index: 20;
    padding: 4px 10px;
    background: #fec62e;
    border: 2px solid #111827;
    box-shadow: 2px 2px 0px #111827;
    font-family: 'JetBrains Mono', monospace;
    font-size: 11px;
    font-weight: 700;
    color: #111827;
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

  .mm-node-left {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .mm-node-label {
    font-family: 'JetBrains Mono', monospace;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .mm-label-root {
    font-size: 13px;
    font-weight: 900;
    letter-spacing: -0.01em;
  }

  .mm-label-d1 {
    font-size: 12px;
    font-weight: 800;
  }

  .mm-label-d2 {
    font-size: 11px;
    font-weight: 700;
  }

  .mm-badge {
    font-family: 'JetBrains Mono', monospace;
    font-size: 9px;
    font-weight: 800;
    padding: 1px 4px;
    border: 1px solid #111827;
    text-transform: uppercase;
    line-height: 1.1;
    flex-shrink: 0;
  }

  .mm-toggle {
    flex-shrink: 0;
    height: 18px;
    min-width: 18px;
    padding: 0 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-family: 'JetBrains Mono', monospace;
    font-size: 9px;
    font-weight: 800;
    border: 1px solid #111827;
    background: #ffffff;
    color: #111827;
    cursor: pointer;
  }

  .mm-toggle-collapsed {
    background: #fec62e;
  }

  .mm-zoom {
    position: absolute;
    bottom: 12px;
    right: 12px;
    z-index: 20;
    display: inline-flex;
    align-items: center;
    border: 2px solid #111827;
    background: #ffffff;
    box-shadow: 2px 2px 0px #111827;
  }

  .mm-zoom-btn {
    padding: 4px 10px;
    border: 0;
    border-right: 1px solid rgba(17, 24, 39, 0.2);
    background: #ffffff;
    color: #111827;
    font-family: 'JetBrains Mono', monospace;
    font-size: 12px;
    font-weight: 700;
    cursor: pointer;
  }

  .mm-zoom-btn:hover {
    background: #fec62e;
  }

  .mm-zoom-fit {
    font-size: 11px;
  }

  .mm-zoom-last {
    border-right: 0;
  }

  .mm-inspector {
    padding: 12px 14px;
    background: #ffffff;
    border-top: 2px solid #111827;
  }

  .mm-inspector-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .mm-inspector-info {
    flex: 1;
    min-width: 240px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .mm-inspector-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .mm-inspector-title {
    font-family: 'JetBrains Mono', monospace;
    font-size: 13px;
    font-weight: 900;
    color: #111827;
  }

  .mm-inspector-badge {
    font-family: 'JetBrains Mono', monospace;
    font-size: 10px;
    font-weight: 700;
    padding: 1px 6px;
    background: #fec62e;
    border: 1px solid #111827;
    color: #111827;
    text-transform: uppercase;
  }

  .mm-inspector-summary {
    font-size: 12px;
    color: #4b5563;
  }

  .mm-inspector-code {
    padding: 6px 10px;
    background: #0f172a;
    border: 2px solid #111827;
    color: #34d399;
    font-family: 'JetBrains Mono', monospace;
    font-size: 11px;
    overflow-x: auto;
    white-space: nowrap;
  }

  .mm-inspector-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .mm-btn-white,
  .mm-btn-duck,
  .mm-btn-ink {
    height: 32px;
    padding: 0 10px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 2px solid #111827;
    box-shadow: 2px 2px 0px #111827;
    font-size: 12px;
    font-weight: 700;
    cursor: pointer;
  }

  .mm-btn-white {
    background: #ffffff;
    color: #111827;
  }

  .mm-btn-white:hover {
    background: #f1f5f9;
  }

  .mm-btn-duck {
    background: #fec62e;
    color: #111827;
    font-weight: 800;
  }

  .mm-btn-duck:hover {
    background: #e5b025;
  }

  .mm-btn-ink {
    background: #111827;
    color: #ffffff;
  }

  .mm-btn-ink:hover {
    background: #1e293b;
  }

  .mm-inspector-empty {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-family: 'JetBrains Mono', monospace;
    font-size: 11px;
    color: #4b5563;
  }

  .mm-inspector-empty strong {
    color: #111827;
  }

  .mm-inspector-count {
    font-weight: 800;
    color: #111827;
  }

  @media (max-width: 768px) {
    .mm-sub,
    .mm-legend {
      display: none;
    }

    .mm-toolbar {
      padding: 8px 10px;
      gap: 8px;
    }

    .mm-controls {
      width: 100%;
      gap: 6px;
    }

    .mm-search-wrap {
      flex: 1 1 100%;
      width: 100%;
      height: 34px;
    }

    .mm-search-input {
      font-size: 13px;
    }

    .mm-btn-group {
      flex: 1;
      display: flex;
    }

    .mm-group-btn {
      flex: 1;
      height: 32px;
      font-size: 11px;
      padding: 0 6px;
    }

    .mm-action-btn {
      height: 36px;
      padding: 0 10px;
    }

    .mm-stage {
      height: 430px;
      min-height: 360px;
    }

    .mm-stage-fullscreen {
      flex: 1;
      height: auto;
      min-height: 0;
    }

    .mm-zoom {
      bottom: 10px;
      right: 10px;
    }

    .mm-zoom-btn {
      min-width: 36px;
      min-height: 34px;
      padding: 4px 10px;
      font-size: 14px;
    }

    .mm-inspector {
      padding: 10px;
      max-height: 36vh;
      overflow-y: auto;
    }

    .mm-inspector-info {
      min-width: 0;
      width: 100%;
    }

    .mm-inspector-actions {
      width: 100%;
    }

    .mm-btn-white,
    .mm-btn-duck,
    .mm-btn-ink {
      flex: 1;
      justify-content: center;
      min-height: 34px;
      font-size: 11px;
    }
  }
</style>
