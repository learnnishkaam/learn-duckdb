<script lang="ts">
  import { untrack } from 'svelte';
  import type { PlaygroundTableSchema } from '../../engine/playgroundDuckdb';
  import ConfirmModal from '../common/ConfirmModal.svelte';
  import Database from '@lucide/svelte/icons/database';
  import Table from '@lucide/svelte/icons/table';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Eye from '@lucide/svelte/icons/eye';
  import Key from '@lucide/svelte/icons/key';
  import ChevronsUpDown from '@lucide/svelte/icons/chevrons-up-down';
  import Copy from '@lucide/svelte/icons/copy';
  import Check from '@lucide/svelte/icons/check';
  import Trash2 from '@lucide/svelte/icons/trash-2';

  interface Props {
    tables: PlaygroundTableSchema[];
    onPreviewTable: (tableName: string) => void;
    onDeleteTable?: (tableName: string, fileName?: string) => void;
  }

  let { tables, onPreviewTable, onDeleteTable }: Props = $props();

  let expandedTables = $state<Record<string, boolean>>({});
  let copiedIdentifier = $state<string | null>(null);
  let tableToDelete = $state<{
    name: string;
    fileName?: string;
    isDefault?: boolean;
  } | null>(null);

  $effect(() => {
    const first = tables[0]?.name;
    untrack(() => {
      if (first && Object.keys(expandedTables).length === 0) {
        expandedTables = { [first]: true };
      }
    });
  });

  const allExpanded = $derived(
    tables.length > 0 && tables.every(t => !!expandedTables[t.name])
  );

  function toggleAll() {
    if (allExpanded) {
      expandedTables = {};
    } else {
      const next: Record<string, boolean> = {};
      for (const t of tables) next[t.name] = true;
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
  }

  function formatFileSize(bytes?: number): string | null {
    if (!bytes) return null;
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
</script>

<div class="flex flex-col border-3 border-ink bg-surface-card shadow-brutal overflow-hidden">
  <!-- Header -->
  <div class="flex items-center justify-between px-3 py-2 bg-surface-muted border-b-2 border-ink min-w-0">
    <div class="flex items-center gap-2 min-w-0">
      <Database size={15} class="text-ink shrink-0" />
      <span class="font-extrabold text-xs tracking-wide uppercase truncate">
        Active Tables ({tables.length})
      </span>
    </div>

    <div class="flex items-center gap-2 shrink-0">
      <button
        type="button"
        onclick={toggleAll}
        class="flex items-center gap-1 text-[11px] font-bold text-ink hover:text-amber-700 bg-white hover:bg-slate-100 border border-ink/40 px-2 py-0.5 transition-colors cursor-pointer"
        title={allExpanded ? 'Collapse all tables' : 'Expand all tables'}
      >
        <ChevronsUpDown size={11} />
        <span class="hidden xs:inline">{allExpanded ? 'Collapse' : 'Expand'}</span>
      </button>
    </div>
  </div>

  <!-- Table list -->
  <div class="p-2 space-y-2">
    {#if tables.length === 0}
      <div class="p-4 text-center text-xs text-ink-muted">
        <p>No tables loaded.</p>
        <p class="text-[11px] mt-1">Import a CSV, Parquet, or JSON file above.</p>
      </div>
    {:else}
      {#each tables as table (table.name)}
        {@const isExpanded = !!expandedTables[table.name]}
        {@const isTableCopied = copiedIdentifier === table.name}
        {@const fileSizeStr = formatFileSize(table.fileSize)}
        <div class="border-2 border-ink bg-white">
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            onclick={() => toggleTable(table.name)}
            class="flex items-center justify-between px-2.5 py-2 cursor-pointer hover:bg-duck-light/60 transition-colors select-none group min-h-[38px]"
          >
            <div class="flex items-center gap-1.5 font-mono text-xs font-bold text-ink truncate pr-1 min-w-0">
              {#if isExpanded}
                <ChevronDown size={14} class="shrink-0" />
              {:else}
                <ChevronRight size={14} class="shrink-0" />
              {/if}
              <Table size={13} class="text-ink-muted shrink-0" />
              <span class="truncate">{table.name}</span>

              {#if table.isDefault}
                <span class="text-[9px] font-sans font-extrabold bg-duck border border-ink px-1 shrink-0">
                  DEFAULT
                </span>
              {/if}

              <button
                type="button"
                onclick={(e) => handleCopyIdentifier(e, table.name)}
                title={`Copy table name "${table.name}"`}
                class="opacity-70 sm:opacity-0 group-hover:opacity-100 p-0.5 text-ink-muted hover:text-ink hover:bg-slate-200 transition-opacity ml-1 rounded shrink-0 cursor-pointer"
              >
                {#if isTableCopied}
                  <Check size={11} class="text-emerald-700" />
                {:else}
                  <Copy size={11} />
                {/if}
              </button>
            </div>

            <div class="flex items-center gap-1.5 shrink-0">
              <span class="text-[10px] text-ink-subtle font-mono">
                {table.rowCount} {table.rowCount === 1 ? 'row' : 'rows'}
              </span>

              {#if fileSizeStr}
                <span class="hidden sm:inline text-[9px] bg-slate-100 border border-slate-300 text-slate-600 px-1 font-mono">
                  {fileSizeStr}
                </span>
              {/if}

              <button
                type="button"
                onclick={(e) => {
                  e.stopPropagation();
                  onPreviewTable(table.name);
                }}
                title={`Preview first 10 rows of ${table.name}`}
                class="flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 hover:bg-duck hover:text-ink border border-slate-300 hover:border-ink transition-colors cursor-pointer bg-slate-50"
              >
                <Eye size={11} />
                <span class="hidden xs:inline">Preview</span>
              </button>

              {#if onDeleteTable}
                <button
                  type="button"
                  onclick={(e) => {
                    e.stopPropagation();
                    tableToDelete = {
                      name: table.name,
                      fileName: table.fileName,
                      isDefault: table.isDefault,
                    };
                  }}
                  title={`Delete table "${table.name}"`}
                  class="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                >
                  <Trash2 size={12} />
                </button>
              {/if}
            </div>
          </div>

          {#if isExpanded}
            <div class="px-2.5 py-1.5 border-t border-slate-200 bg-slate-50 font-mono text-[11px] space-y-1">
              {#each table.columns as col (col.name)}
                {@const isColCopied = copiedIdentifier === col.name}
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div
                  onclick={(e) => handleCopyIdentifier(e, col.name)}
                  title={`Click to copy column "${col.name}"`}
                  class="flex items-center justify-between py-0.5 px-1 hover:bg-duck-light/60 cursor-pointer rounded text-slate-700 group transition-colors"
                >
                  <div class="flex items-center gap-1.5 truncate pr-1">
                    {#if col.isPk}
                      <Key size={11} class="text-amber-600 font-bold shrink-0" />
                    {:else}
                      <span class="w-2.5 text-center text-slate-300 shrink-0">•</span>
                    {/if}
                    <span class={col.isPk ? 'font-bold text-ink' : ''}>{col.name}</span>
                    {#if col.isPk}
                      <span class="text-[9px] bg-amber-100 text-amber-800 px-1 font-sans font-bold border border-amber-300">
                        PK
                      </span>
                    {/if}
                    <span class="opacity-70 sm:opacity-0 group-hover:opacity-100 text-[9px] text-ink-muted flex items-center gap-0.5 ml-1">
                      {#if isColCopied}
                        <span class="text-emerald-700 font-bold flex items-center gap-0.5">
                          <Check size={10} /> Copied
                        </span>
                      {:else}
                        <Copy size={10} />
                      {/if}
                    </span>
                  </div>
                  <span class="text-[10px] text-slate-400 font-normal shrink-0">
                    {col.type}
                  </span>
                </div>
              {/each}
            </div>
          {/if}
        </div>
      {/each}
    {/if}
  </div>

  <ConfirmModal
    isOpen={!!tableToDelete}
    title={`Delete Table "${tableToDelete?.name}"?`}
    message={`Are you sure you want to delete table ${tableToDelete?.name}?`}
    detail={
      tableToDelete?.isDefault
        ? 'This is a default table. Deleting it will drop it from your current session. You can restore all default tables anytime by clicking Reset Playground or reloading the page.'
        : 'This table and its loaded data will be dropped from your current DuckDB session. You can re-upload your file at any time.'
    }
    confirmLabel="Delete Table"
    cancelLabel="Keep Table"
    variant="danger"
    onConfirm={() => {
      if (tableToDelete && onDeleteTable) {
        onDeleteTable(tableToDelete.name, tableToDelete.fileName);
      }
      tableToDelete = null;
    }}
    onCancel={() => (tableToDelete = null)}
  >
    {#snippet messageSlot()}
      <span>
        Are you sure you want to delete table <strong class="font-mono bg-slate-100 px-1 py-0.5 border border-slate-300">{tableToDelete?.name}</strong>?
      </span>
    {/snippet}
  </ConfirmModal>
</div>
