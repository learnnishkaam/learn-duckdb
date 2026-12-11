<script lang="ts">
  import { untrack } from 'svelte';
  import type { QueryResult } from '../../engine/duckdb';
  import type { ValidationFeedback } from '../../engine/validator';
  import CheckCircle2 from '@lucide/svelte/icons/check-circle-2';
  import AlertTriangle from '@lucide/svelte/icons/alert-triangle';
  import Clock from '@lucide/svelte/icons/clock';
  import Database from '@lucide/svelte/icons/database';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import Download from '@lucide/svelte/icons/download';
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronUp from '@lucide/svelte/icons/chevron-up';
  import X from '@lucide/svelte/icons/x';
  import Copy from '@lucide/svelte/icons/copy';

  interface Props {
    result: QueryResult | null;
    feedback: ValidationFeedback | null;
    onNextExercise?: () => void;
    hasNextExercise?: boolean;
  }

  let { result, feedback, onNextExercise, hasNextExercise = false }: Props = $props();

  let activeTab = $state<'user' | 'expected'>('user');
  let copiedCsv = $state(false);
  let isCollapsed = $state(false);
  let inspectCell = $state<{ colName: string; rowIdx: number; rawValue: string } | null>(null);
  let copiedInspect = $state(false);

  function parseJsonPreview(val: unknown): { isJson: boolean; preview?: string; summary?: string } {
    if (typeof val !== 'string' || (!val.startsWith('{') && !val.startsWith('['))) {
      return { isJson: false };
    }
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) {
        return {
          isJson: true,
          summary: `[${parsed.length} items]`,
          preview: val.length > 50 ? val.substring(0, 47) + '...' : val,
        };
      }
      if (typeof parsed === 'object' && parsed !== null) {
        const keys = Object.keys(parsed);
        return {
          isJson: true,
          summary: `{${keys.length} fields}`,
          preview: val.length > 50 ? val.substring(0, 47) + '...' : val,
        };
      }
    } catch {
      // not valid JSON
    }
    return { isJson: false };
  }

  function formatPrettyJson(raw: string): string {
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  }

  // Reset tab to user and ensure results are visible whenever feedback or result arrives
  $effect(() => {
    const r = result;
    const f = feedback;
    untrack(() => {
      activeTab = 'user';
      if (r || f) {
        isCollapsed = false;
      }
    });
  });

  const hasExpected = $derived(
    Boolean(feedback?.expectedResult && feedback.expectedResult.columns.length > 0)
  );
  const displayResult = $derived(
    activeTab === 'expected' && feedback?.expectedResult ? feedback.expectedResult : result
  );

  function handleExportCsv() {
    if (!displayResult || displayResult.columns.length === 0) return;

    const header = displayResult.columns.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',');
    const rows = displayResult.rows.map(row =>
      row
        .map(cell => (cell === null || cell === undefined ? '' : `"${String(cell).replace(/"/g, '""')}"`))
        .join(',')
    );

    const csvContent = [header, ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `${activeTab === 'expected' ? 'expected' : 'duckdb'}_results.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    copiedCsv = true;
    setTimeout(() => {
      copiedCsv = false;
    }, 2000);
  }
</script>

<div
  class={`flex flex-col border-3 border-ink bg-surface-card shadow-brutal overflow-hidden transition-all ${
    isCollapsed ? 'shrink-0' : 'min-h-[140px]'
  }`}
>
  <!-- Header bar -->
  <div
    class={`flex flex-wrap items-center justify-between px-3 py-2 bg-surface-muted text-xs font-bold gap-2 ${
      isCollapsed ? '' : 'border-b-2 border-ink'
    }`}
  >
    <div class="flex flex-wrap items-center gap-1.5 sm:gap-2">
      <div class="flex items-center gap-1.5">
        <Database size={14} class="text-ink-muted shrink-0" />
        <span class="hidden xs:inline">Results & Output</span>
        <span class="xs:hidden">Results</span>
      </div>

      {#if isCollapsed && feedback}
        <span
          class={`text-[10px] font-bold px-1.5 py-0.2 border ml-1 ${
            feedback.pass
              ? 'bg-emerald-100 border-emerald-500 text-emerald-800'
              : 'bg-rose-100 border-rose-500 text-rose-800'
          }`}
        >
          {feedback.pass ? '✓ Pass' : '✕ Try Again'}
        </span>
      {/if}

      {#if !isCollapsed && hasExpected}
        <div class="flex items-center ml-0 sm:ml-2 border border-ink bg-white p-0.5 text-[10px] sm:text-[11px]">
          <button
            type="button"
            onclick={() => (activeTab = 'user')}
            class={`px-1.5 sm:px-2 py-0.5 font-bold transition-colors cursor-pointer ${
              activeTab === 'user'
                ? 'bg-ink text-white'
                : 'text-ink-muted hover:text-ink hover:bg-slate-100'
            }`}
          >
            <span>Mine {result ? `(${result.rowCount})` : ''}</span>
          </button>
          <button
            type="button"
            onclick={() => (activeTab = 'expected')}
            class={`px-1.5 sm:px-2 py-0.5 font-bold transition-colors cursor-pointer ${
              activeTab === 'expected'
                ? 'bg-duck text-ink border border-ink shadow-sm'
                : 'text-ink-muted hover:text-ink hover:bg-slate-100'
            }`}
          >
            <span>Expected ({feedback?.expectedResult?.rowCount})</span>
          </button>
        </div>
      {/if}
    </div>

    <div class="flex items-center gap-1.5 sm:gap-2 ml-auto">
      {#if !isCollapsed && displayResult}
        <div class="flex items-center gap-1.5 sm:gap-2.5 text-ink-muted font-mono text-[11px]">
          {#if activeTab === 'user' && typeof displayResult.executionTimeMs === 'number'}
            <span class="hidden sm:flex items-center gap-1">
              <Clock size={12} /> {displayResult.executionTimeMs} ms
            </span>
          {/if}
          <span class="hidden sm:inline">•</span>
          <span>
            {displayResult.rowCount} {displayResult.rowCount === 1 ? 'row' : 'rows'}
          </span>

          {#if displayResult.columns.length > 0}
            <button
              type="button"
              onclick={handleExportCsv}
              class="flex items-center gap-1 text-[11px] font-sans font-bold px-1.5 sm:px-2 py-0.5 bg-white hover:bg-duck border border-ink shadow-brutal-xs transition-colors text-ink cursor-pointer ml-1 active:scale-[0.99]"
              title="Download this table as a CSV file"
            >
              {#if copiedCsv}
                <Check size={11} class="text-emerald-700" />
                <span class="hidden xs:inline">Exported</span>
              {:else}
                <Download size={11} />
                <span class="hidden xs:inline">CSV</span>
              {/if}
            </button>
          {/if}
        </div>
      {/if}

      <button
        type="button"
        onclick={() => (isCollapsed = !isCollapsed)}
        class="flex items-center gap-1 text-[11px] font-sans font-bold px-2 py-0.5 bg-white hover:bg-duck border border-ink shadow-brutal-xs transition-colors text-ink cursor-pointer ml-1 active:scale-[0.99]"
        title={isCollapsed ? 'Expand and show query results' : 'Collapse and hide query results'}
      >
        {#if isCollapsed}
          <ChevronDown size={13} />
        {:else}
          <ChevronUp size={13} />
        {/if}
        <span class="hidden xs:inline">{isCollapsed ? 'Show Results' : 'Hide'}</span>
      </button>
    </div>
  </div>

  {#if !isCollapsed}
    <!-- Validation Banner -->
    {#if feedback}
      <div
        class={`px-3 sm:px-4 py-2.5 sm:py-3 border-b-2 border-ink flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 transition-all ${
          feedback.pass
            ? 'bg-success-bg text-success-text'
            : 'bg-failure-bg text-failure-text'
        }`}
      >
        <div class="flex items-start gap-2.5 min-w-0">
          {#if feedback.pass}
            <CheckCircle2 size={18} class="text-emerald-700 shrink-0 mt-0.5" />
          {:else}
            <AlertTriangle size={18} class="text-red-700 shrink-0 mt-0.5" />
          {/if}
          <div class="min-w-0">
            <p class="font-bold text-sm leading-tight">
              {feedback.pass ? 'Success!' : 'Not Quite Right'}
            </p>
            <p class="text-xs mt-0.5 opacity-90 break-words">{feedback.message}</p>
          </div>
        </div>

        {#if feedback.pass && hasNextExercise && onNextExercise}
          <button
            type="button"
            onclick={onNextExercise}
            class="flex items-center justify-center gap-1.5 px-3 py-1.5 bg-ink text-white font-bold border-2 border-ink shadow-brutal-sm hover:bg-slate-800 text-xs shrink-0 cursor-pointer active:scale-[0.99] transition-transform"
          >
            <span>Next Exercise</span>
            <ArrowRight size={14} />
          </button>
        {/if}
      </div>
    {/if}

    <!-- Table Content -->
    <div class="overflow-x-auto overflow-y-auto max-h-[400px] sm:max-h-[600px] min-h-[140px] custom-scrollbar w-full">
      {#if !displayResult && !feedback}
        <div class="py-10 px-4 flex flex-col items-center justify-center text-center text-ink-muted">
          <span class="text-3xl mb-2">⚡</span>
          <p class="font-bold text-sm text-ink">Ready to execute</p>
          <p class="text-xs max-w-xs mt-1">
            Write your query above and press "Check Answer" or "Run Query" to see instant live DuckDB results.
          </p>
        </div>
      {:else if displayResult && displayResult.columns.length === 0}
        <div class="p-6 text-center text-ink-muted text-xs font-mono">
          Statement executed successfully. (0 columns returned)
        </div>
      {:else if displayResult && displayResult.columns.length > 0}
        <table class="w-full min-w-full text-left border-collapse font-mono text-xs">
          <thead>
            <tr class="bg-slate-100 border-b-2 border-ink sticky top-0 z-10">
              <th class="py-2 px-3 text-[10px] uppercase text-ink-muted font-bold border-r border-slate-200 w-10 text-center">
                #
              </th>
              {#each displayResult.columns as col, idx}
                <th class="py-2 px-3 tracking-wider text-ink font-bold border-r border-slate-200 last:border-r-0 whitespace-nowrap">
                  <div class="flex flex-col gap-0.5">
                    <span>{col}</span>
                    {#if displayResult.columnTypes && displayResult.columnTypes[idx]}
                      <span class="inline-block text-[9px] font-mono font-medium text-ink-muted uppercase tracking-wider">
                        {displayResult.columnTypes[idx]}
                      </span>
                    {/if}
                  </div>
                </th>
              {/each}
            </tr>
          </thead>
          <tbody>
            {#if displayResult.rows.length === 0}
              <tr>
                <td
                  colspan={displayResult.columns.length + 1}
                  class="py-8 text-center text-ink-muted italic font-sans text-xs"
                >
                  Query returned 0 rows.
                </td>
              </tr>
            {:else}
              {#each displayResult.rows as row, rIdx}
                <tr class="border-b border-slate-200 hover:bg-duck-light/60 transition-colors">
                  <td class="py-1.5 px-3 text-[10px] text-ink-subtle border-r border-slate-200 text-center select-none bg-slate-50">
                    {rIdx + 1}
                  </td>
                  {#each row as cell, cIdx}
                    {@const jsonInfo = parseJsonPreview(cell)}
                    <td
                      class={`py-1.5 px-3 border-r border-slate-200 last:border-r-0 whitespace-nowrap ${
                        cell === null
                          ? 'text-slate-400 italic'
                          : typeof cell === 'number'
                          ? 'text-right'
                          : ''
                      }`}
                    >
                      {#if cell === null || cell === undefined}
                        <span class="text-slate-400 italic">NULL</span>
                      {:else if typeof cell === 'boolean'}
                        <span
                          class={`font-bold px-1 py-0.5 text-[10px] border ${
                            cell
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                              : 'bg-rose-50 text-rose-800 border-rose-300'
                          }`}
                        >
                          {cell ? 'TRUE' : 'FALSE'}
                        </span>
                      {:else if jsonInfo.isJson}
                        <div class="flex items-center gap-1.5">
                          <span class="text-[10px] font-bold px-1.5 py-0.5 bg-duck/80 border border-ink text-ink font-mono shrink-0">
                            {jsonInfo.summary}
                          </span>
                          <span class="text-ink-muted truncate max-w-[220px] text-[11px] font-mono">
                            {jsonInfo.preview}
                          </span>
                          <button
                            type="button"
                            onclick={() => {
                              inspectCell = {
                                colName: displayResult.columns[cIdx],
                                rowIdx: rIdx + 1,
                                rawValue: String(cell),
                              };
                            }}
                            class="ml-auto text-[10px] font-bold px-1.5 py-0.5 bg-white hover:bg-slate-100 border border-slate-300 hover:border-ink transition-colors cursor-pointer shrink-0"
                            title="Inspect full JSON structure"
                          >
                            View
                          </button>
                        </div>
                      {:else}
                        {String(cell)}
                      {/if}
                    </td>
                  {/each}
                </tr>
              {/each}
            {/if}
          </tbody>
        </table>
      {/if}
    </div>
  {/if}

  <!-- Complex Struct / List Value Inspector Modal -->
  {#if inspectCell}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-ink/60"
      onclick={() => (inspectCell = null)}
    >
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="w-full max-w-2xl bg-white border-3 border-ink shadow-brutal flex flex-col max-h-[85vh] overflow-hidden"
        onclick={(e) => e.stopPropagation()}
      >
        <div class="p-3 border-b-2 border-ink bg-surface-muted flex items-center justify-between">
          <div class="flex items-center gap-2 min-w-0">
            <Database size={15} class="text-ink shrink-0" />
            <span class="font-extrabold text-xs sm:text-sm uppercase truncate">
              {inspectCell.colName}{' '}
              <span class="font-mono text-ink-muted text-xs font-normal">
                (Row #{inspectCell.rowIdx})
              </span>
            </span>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              onclick={() => {
                if (!inspectCell) return;
                navigator.clipboard.writeText(inspectCell.rawValue);
                copiedInspect = true;
                setTimeout(() => {
                  copiedInspect = false;
                }, 2000);
              }}
              class="flex items-center gap-1 text-[11px] font-bold px-2 py-1 bg-white hover:bg-duck border border-ink shadow-brutal-xs cursor-pointer"
            >
              {#if copiedInspect}
                <Check size={12} class="text-emerald-700" />
                <span>Copied!</span>
              {:else}
                <Copy size={12} />
                <span>Copy JSON</span>
              {/if}
            </button>
            <button
              type="button"
              onclick={() => (inspectCell = null)}
              class="p-1 hover:bg-slate-200 border border-ink cursor-pointer"
              title="Close Inspector"
            >
              <X size={16} />
            </button>
          </div>
        </div>
        <div class="p-3 sm:p-4 overflow-auto flex-1 bg-slate-900 text-slate-100 font-mono text-xs custom-scrollbar">
          <pre class="whitespace-pre-wrap break-words">{formatPrettyJson(inspectCell.rawValue)}</pre>
        </div>
      </div>
    </div>
  {/if}
</div>
