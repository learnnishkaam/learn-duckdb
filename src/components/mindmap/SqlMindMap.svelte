<script lang="ts">
  import FullscreenFrame from '../common/canvas/FullscreenFrame.svelte';
  import { SQL_MIND_MAP_ROOT } from './mindMapData';
  import { collectIdsAtDepth, computeMindMapLayout } from './mindMapLayout';
  import MindMapToolbar from './MindMapToolbar.svelte';
  import MindMapCanvas from './MindMapCanvas.svelte';
  import MindMapInspector from './MindMapInspector.svelte';
  import type { MindMapNode } from './types';

  interface Props {
    onJumpToCard?: (cheatSheetId: string) => void;
    onOpenPlayground?: (sql: string) => void;
  }

  let { onJumpToCard, onOpenPlayground }: Props = $props();

  let collapsedIds = $state<Set<string>>(collectIdsAtDepth(SQL_MIND_MAP_ROOT, 2));
  let mapSearch = $state('');
  let selectedNode = $state<MindMapNode | null>(null);
  let isFullscreen = $state(false);
  let fitNonce = $state(0);

  const layout = $derived(computeMindMapLayout(SQL_MIND_MAP_ROOT, collapsedIds, mapSearch));

  function handleDepthPreset(mode: 'collapse' | 'overview' | 'expand') {
    if (mode === 'expand') {
      collapsedIds = new Set();
    } else if (mode === 'overview') {
      collapsedIds = collectIdsAtDepth(SQL_MIND_MAP_ROOT, 2);
    } else {
      collapsedIds = collectIdsAtDepth(SQL_MIND_MAP_ROOT, 1);
    }
    fitNonce += 1;
  }

  function handleToggleBranch(nodeId: string) {
    const next = new Set(collapsedIds);
    if (next.has(nodeId)) next.delete(nodeId);
    else next.add(nodeId);
    collapsedIds = next;
  }

  function handleOpenPlayground(sql: string) {
    isFullscreen = false;
    onOpenPlayground?.(sql);
  }

  function handleJumpToCard(cheatSheetId: string) {
    isFullscreen = false;
    onJumpToCard?.(cheatSheetId);
  }
</script>

<FullscreenFrame
  {isFullscreen}
  onClose={() => (isFullscreen = false)}
  class="overflow-hidden border-[3px] border-ink bg-surface shadow-[4px_4px_0_#111827]"
>
  <MindMapToolbar
    {mapSearch}
    {isFullscreen}
    onSearchChange={(val) => (mapSearch = val)}
    onDepthPreset={handleDepthPreset}
    onToggleFullscreen={() => (isFullscreen = !isFullscreen)}
  />

  <MindMapCanvas
    {layout}
    {mapSearch}
    {selectedNode}
    {isFullscreen}
    {fitNonce}
    onSelectNode={(node) => (selectedNode = node)}
    onToggleBranch={handleToggleBranch}
  />

  <MindMapInspector
    {selectedNode}
    visibleNodeCount={layout.nodes.length}
    onOpenPlayground={onOpenPlayground ? handleOpenPlayground : undefined}
    onJumpToCard={onJumpToCard ? handleJumpToCard : undefined}
  />
</FullscreenFrame>
