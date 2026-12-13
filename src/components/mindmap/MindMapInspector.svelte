<script lang="ts">
  import { onDestroy } from 'svelte';
  import Copy from '@lucide/svelte/icons/copy';
  import Check from '@lucide/svelte/icons/check';
  import Zap from '@lucide/svelte/icons/zap';
  import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
  import { DUCKDB_CHEAT_SHEET_ITEMS } from '../../data/duckdbCheatSheetData';
  import type { CheatSheetItem } from '../../types/cheatsheet';
  import type { MindMapNode } from './types';
  import { playSound } from '../../utils/sound';

  interface Props {
    selectedNode: MindMapNode | null;
    visibleNodeCount: number;
    onOpenPlayground?: (sql: string) => void;
    onJumpToCard?: (cheatSheetId: string) => void;
  }

  let { selectedNode, visibleNodeCount, onOpenPlayground, onJumpToCard }: Props = $props();

  const CHEAT_SHEET_BY_ID = new Map<string, CheatSheetItem>(
    DUCKDB_CHEAT_SHEET_ITEMS.map(item => [item.id, item])
  );

  let copiedSelection = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;

  const selectedCheatSheetItem = $derived(
    selectedNode?.cheatSheetId ? CHEAT_SHEET_BY_ID.get(selectedNode.cheatSheetId) ?? null : null
  );

  const selectedSqlToRun = $derived(
    selectedNode?.exampleSql || selectedCheatSheetItem?.exampleSql || null
  );

  function handleCopySyntax() {
    const text = selectedSqlToRun || selectedNode?.syntax;
    if (!text || !navigator.clipboard) return;
    navigator.clipboard.writeText(text);
    playSound('pop');
    copiedSelection = true;
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copiedSelection = false;
      copyTimer = null;
    }, 1800);
  }

  onDestroy(() => {
    if (copyTimer) clearTimeout(copyTimer);
  });
</script>

<div class="border-t-2 border-ink bg-surface px-3.5 py-3">
  {#if selectedNode}
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex min-w-[220px] flex-1 flex-col gap-1.5">
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-mono text-[13px] font-black text-ink">{selectedNode.label}</span>
          {#if selectedNode.badge}
            <span class="border border-ink bg-duck px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-ink">
              {selectedNode.badge}
            </span>
          {/if}
          {#if selectedNode.summary}
            <span class="text-xs text-ink-muted">{selectedNode.summary}</span>
          {/if}
        </div>

        {#if selectedNode.syntax}
          <div class="overflow-x-auto whitespace-nowrap border-2 border-ink bg-[#0f172a] px-2.5 py-1.5 font-mono text-[11px] text-emerald-400">
            <code>{selectedNode.syntax}</code>
          </div>
        {/if}
      </div>

      <div class="flex flex-wrap items-center gap-2 shrink-0">
        {#if selectedNode.syntax || selectedSqlToRun}
          <button
            type="button"
            data-sound="none"
            onclick={handleCopySyntax}
            class="inline-flex items-center gap-1.5 border-2 border-ink bg-surface px-2.5 py-1.5 font-mono text-[11px] font-bold text-ink shadow-[2px_2px_0_#111827] transition-colors hover:bg-duck cursor-pointer"
          >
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
            onclick={() => onOpenPlayground(selectedSqlToRun)}
            class="inline-flex items-center gap-1.5 border-2 border-ink bg-duck px-2.5 py-1.5 font-mono text-[11px] font-bold text-ink shadow-[2px_2px_0_#111827] transition-colors hover:bg-[#eab308] cursor-pointer"
          >
            <Zap size={13} />
            <span>Try in Playground</span>
          </button>
        {/if}

        {#if selectedNode.cheatSheetId && onJumpToCard}
          <button
            type="button"
            onclick={() => onJumpToCard(selectedNode.cheatSheetId!)}
            class="inline-flex items-center gap-1.5 border-2 border-ink bg-ink px-2.5 py-1.5 font-mono text-[11px] font-bold text-surface shadow-[2px_2px_0_#fec62e] transition-colors hover:bg-slate-800 cursor-pointer"
          >
            <span>View Cheat Sheet Card</span>
            <ArrowUpRight size={13} />
          </button>
        {/if}
      </div>
    </div>
  {:else}
    <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
      <span>
        Click any <strong class="text-ink">+N</strong> branch to expand its SQL clauses &amp; methods. Click any node to inspect syntax, copy SQL, or jump straight to its Cheat Sheet card.
      </span>
      <span class="font-mono text-[11px] font-bold text-ink">{visibleNodeCount} nodes shown</span>
    </div>
  {/if}
</div>
