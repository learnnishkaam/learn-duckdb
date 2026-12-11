<script lang="ts">
  import { untrack } from 'svelte';
  import type { DatabaseDef } from '../../types/curriculum';
  import Database from '@lucide/svelte/icons/database';
  import Table from '@lucide/svelte/icons/table';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Eye from '@lucide/svelte/icons/eye';
  import Key from '@lucide/svelte/icons/key';
  import ChevronsUpDown from '@lucide/svelte/icons/chevrons-up-down';
  import Copy from '@lucide/svelte/icons/copy';
  import Check from '@lucide/svelte/icons/check';

  interface Props {
    database: DatabaseDef;
    onPreviewTable: (tableName: string) => void;
    onInsertText?: (text: string) => void;
  }

  let { database, onPreviewTable, onInsertText }: Props = $props();

  let expandedTables = $state<Record<string, boolean>>({});
  let copiedIdentifier = $state<string | null>(null);

  $effect(() => {
    const firstTable = database.tables[0]?.name || '';
    const _dbId = database.id;
    void _dbId;
    untrack(() => {
      expandedTables = { [firstTable]: true };
    });
  });

  const allExpanded = $derived(
    database.tables.length > 0 && database.tables.every(t => !!expandedTables[t.name])
  );

  function toggleAll() {
    if (allExpanded) {
      expandedTables = {};
    } else {
      const next: Record<string, boolean> = {};
      for (const t of database.tables) {
        next[t.name] = true;
      }
      expandedTables = next;
    }
  }

  function toggleTable(tableName: string) {
    expandedTables = {
      ...expandedTables,
      [tableName]: !expandedTables[tableName],
    };
  }

  function handleCopyIdentifier(e: MouseEvent, text: string) {
    e.stopPropagation();
    navigator.clipboard.writeText(text);
    copiedIdentifier = text;
    setTimeout(() => {
      if (copiedIdentifier === text) copiedIdentifier = null;
    }, 1500);
    onInsertText?.(text);
  }
</script>

<div class="flex flex-col border-3 border-ink bg-surface-card shadow-brutal overflow-hidden">
  <!-- Header -->
  <div class="flex items-center justify-between px-3 py-2 bg-surface-muted border-b-2 border-ink min-w-0">
    <div class="flex items-center gap-2 min-w-0">
      <Database size={15} class="text-ink shrink-0" />
      <span class="font-extrabold text-xs tracking-wide uppercase truncate">
        DB: {database.title}
      </span>
    </div>

    <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
      <button
        type="button"
        onclick={toggleAll}
        class="flex items-center gap-1 text-[11px] font-bold text-ink hover:text-amber-700 bg-white hover:bg-slate-100 border border-ink/40 px-2 py-0.5 transition-colors cursor-pointer"
        title={allExpanded ? 'Collapse all tables' : 'Expand all tables'}
      >
        <ChevronsUpDown size={11} />
        <span class="hidden xs:inline">{allExpanded ? 'Collapse All' : 'Expand All'}</span>
        <span class="xs:hidden">{allExpanded ? 'Collapse' : 'Expand'}</span>
      </button>
      <span class="text-[10px] bg-duck px-2 py-0.5 font-bold border border-ink">
        {database.tables.length} tables
      </span>
    </div>
  </div>

  <!-- Table list -->
  <div class="p-2 space-y-1.5">
    {#each database.tables as table (table.name)}
      {@const isExpanded = !!expandedTables[table.name]}
      {@const isTableCopied = copiedIdentifier === table.name}
      <div class="border-2 border-ink bg-white">
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          onclick={() => toggleTable(table.name)}
          class="flex items-center justify-between px-2.5 py-2 cursor-pointer hover:bg-duck-light/60 transition-colors select-none group min-h-[38px]"
        >
          <div class="flex items-center gap-1.5 font-mono text-xs font-bold text-ink min-w-0">
            {#if isExpanded}
              <ChevronDown size={14} class="shrink-0" />
            {:else}
              <ChevronRight size={14} class="shrink-0" />
            {/if}
            <Table size={13} class="text-ink-muted shrink-0" />
            <span class="truncate">{table.name}</span>

            <button
              type="button"
              onclick={(e) => handleCopyIdentifier(e, table.name)}
              title={`Copy "${table.name}" to clipboard`}
              class="opacity-70 sm:opacity-0 group-hover:opacity-100 p-1 text-ink-muted hover:text-ink hover:bg-slate-200 transition-opacity ml-1 rounded shrink-0"
            >
              {#if isTableCopied}
                <Check size={11} class="text-emerald-700" />
              {:else}
                <Copy size={11} />
              {/if}
            </button>
          </div>

          <div class="flex items-center gap-1.5 sm:gap-2 shrink-0 ml-1">
            <span class="text-[10px] text-ink-subtle font-mono">
              {table.rows.length} rows
            </span>
            <button
              type="button"
              onclick={(e) => {
                e.stopPropagation();
                onPreviewTable(table.name);
              }}
              title={`Preview rows from ${table.name} without changing your editor query`}
              class="flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 hover:bg-duck hover:text-ink border border-slate-300 hover:border-ink transition-colors cursor-pointer bg-slate-50"
            >
              <Eye size={11} />
              <span class="hidden xs:inline">Preview</span>
            </button>
          </div>
        </div>

        {#if isExpanded}
          <div class="px-2.5 py-1.5 border-t border-slate-200 bg-slate-50 font-mono text-[11px] space-y-1">
            {#each table.columns as [colName, colType] (colName)}
              {@const isPk = colType.toUpperCase().includes('PRIMARY KEY')}
              {@const cleanType = colType.replace(/PRIMARY KEY/i, '').trim()}
              {@const isColCopied = copiedIdentifier === colName}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div
                onclick={(e) => handleCopyIdentifier(e, colName)}
                title={`Click to copy "${colName}"`}
                class="flex items-center justify-between py-0.5 px-1 hover:bg-duck-light/60 cursor-pointer rounded text-slate-700 group transition-colors"
              >
                <div class="flex items-center gap-1.5">
                  {#if isPk}
                    <Key size={11} class="text-amber-600 font-bold shrink-0" />
                  {:else}
                    <span class="w-2.5 text-center text-slate-300 shrink-0">•</span>
                  {/if}
                  <span class={isPk ? 'font-bold text-ink' : ''}>{colName}</span>
                  {#if isPk}
                    <span class="text-[9px] bg-amber-100 text-amber-800 px-1 py-0.2 border border-amber-300 font-sans font-bold">
                      PK
                    </span>
                  {/if}
                  <span class="opacity-70 sm:opacity-0 group-hover:opacity-100 text-[9px] text-ink-muted flex items-center gap-0.5 ml-1 shrink-0">
                    {#if isColCopied}
                      <span class="text-emerald-700 font-bold flex items-center gap-0.5">
                        <Check size={10} /> Copied
                      </span>
                    {:else}
                      <Copy size={10} />
                    {/if}
                  </span>
                </div>
                <span class="text-[10px] text-slate-400 font-normal">{cleanType || colType}</span>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    {/each}
  </div>
</div>
