<script lang="ts">
  import type { EngineCompatibility } from '../../types/curriculum';
  import Database from '@lucide/svelte/icons/database';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Check from '@lucide/svelte/icons/check';
  import X from '@lucide/svelte/icons/x';
  import AlertCircle from '@lucide/svelte/icons/alert-circle';
  import Info from '@lucide/svelte/icons/info';
  import Sparkles from '@lucide/svelte/icons/sparkles';

  interface Props {
    compatibility?: EngineCompatibility;
    isDuckDbFeature?: boolean;
  }

  let { compatibility, isDuckDbFeature = false }: Props = $props();
  let isOpen = $state(false);

  const duckStatus = 'native';
  const pgStatus = $derived(compatibility?.postgres ?? (isDuckDbFeature ? 'unsupported' : 'native'));
  const myStatus = $derived(compatibility?.mysql ?? (isDuckDbFeature ? 'unsupported' : 'native'));
  const sqStatus = $derived(compatibility?.sqlite ?? (isDuckDbFeature ? 'unsupported' : 'native'));

  function getStatusType(status: string | undefined): 'native' | 'unsupported' | 'alt' {
    if (!status) return 'unsupported';
    const lower = status.toLowerCase();
    if (lower.startsWith('native')) return 'native';
    if (lower.startsWith('unsupported')) return 'unsupported';
    return 'alt';
  }

  function extractNativeDetail(status: string | undefined, allNative: boolean): string | undefined {
    if (!status) return undefined;
    const detail = status.replace(/^native\s*(\((.*)\))?$/i, '$2').trim();
    return detail || (allNative ? 'ANSI standard SQL' : undefined);
  }

  function extractUnsupportedDetail(status: string | undefined): string {
    if (!status) return '';
    return status.replace(/^unsupported\s*(\((.*)\))?$/i, '$2').trim();
  }

  const isAllNative = $derived(
    !isDuckDbFeature &&
      getStatusType(duckStatus) === 'native' &&
      getStatusType(pgStatus) === 'native' &&
      getStatusType(myStatus) === 'native' &&
      getStatusType(sqStatus) === 'native'
  );

  const defaultNotes = $derived(
    isAllNative
      ? 'Standard ANSI SQL syntax supported identically across DuckDB, PostgreSQL, MySQL, and SQLite.'
      : isDuckDbFeature
      ? 'DuckDB analytical extension. Standard SQL engines (Postgres, MySQL, SQLite) require traditional ANSI syntax (e.g. explicit column lists, subqueries, or CTEs).'
      : undefined
  );

  const notesToDisplay = $derived(compatibility?.notes || defaultNotes);

  const engineRow = $derived([
    { label: 'DuckDB', status: duckStatus },
    { label: 'Postgres', status: pgStatus },
    { label: 'MySQL', status: myStatus },
    { label: 'SQLite', status: sqStatus },
  ]);

  const otherEngines = $derived([
    { label: 'PostgreSQL', status: pgStatus },
    { label: 'MySQL', status: myStatus },
    { label: 'SQLite', status: sqStatus },
  ]);
</script>

<div class="border-2 border-ink bg-white my-2.5 shadow-brutal-xs overflow-hidden">
  <!-- Clickable Header Bar -->
  <button
    type="button"
    onclick={() => (isOpen = !isOpen)}
    aria-expanded={isOpen}
    class="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left bg-surface-muted hover:bg-stone-200/70 border-b border-ink/20 transition-colors select-none cursor-pointer focus:outline-none"
  >
    <div class="flex items-center gap-1.5 min-w-0">
      <Database size={13} class="text-ink shrink-0" />
      <span class="font-mono text-[11px] font-extrabold text-ink uppercase tracking-wide whitespace-nowrap">
        Engine Portability
      </span>

      {#if isDuckDbFeature}
        <span class="text-[9px] font-mono font-extrabold bg-amber-200 text-amber-950 px-1.5 py-0.2 border border-amber-400 inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
          <Sparkles size={8} class="text-amber-800 shrink-0" /> DuckDB Only
        </span>
      {:else if isAllNative}
        <span class="text-[9px] font-mono font-extrabold bg-emerald-100 text-emerald-950 px-1.5 py-0.2 border border-emerald-300 inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
          <Check size={8} strokeWidth={3} class="text-emerald-800 shrink-0" /> All Engines
        </span>
      {:else if getStatusType(pgStatus) === 'native' && (getStatusType(myStatus) !== 'native' || getStatusType(sqStatus) !== 'native')}
        <span class="text-[9px] font-mono font-extrabold bg-sky-100 text-sky-950 px-1.5 py-0.2 border border-sky-300 inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
          Postgres & DuckDB
        </span>
      {:else}
        <span class="text-[9px] font-mono font-extrabold bg-stone-100 text-stone-900 px-1.5 py-0.2 border border-stone-300 inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
          Multi-Engine
        </span>
      {/if}
    </div>

    <div class="flex items-center shrink-0">
      <span class="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-1.5 py-0.5 bg-white border border-ink shadow-brutal-xs hover:bg-duck transition-all">
        <span>{isOpen ? 'Hide' : 'Compare'}</span>
        <ChevronDown
          size={11}
          class={`transition-transform duration-200 shrink-0 ${isOpen ? 'rotate-180' : ''}`}
        />
      </span>
    </div>
  </button>

  <!-- At-a-Glance 4-Engine Matrix Strip -->
  <div class="grid grid-cols-4 divide-x divide-ink/15 bg-stone-50/70 py-1 px-0.5 text-center items-center">
    {#each engineRow as item}
      {@const statusType = getStatusType(item.status)}
      <div class="flex flex-col items-center justify-center px-1 py-0.5">
        <span class="text-[9px] font-mono font-bold text-stone-600 uppercase mb-0.5">{item.label}</span>
        {#if statusType === 'native'}
          <span class="inline-flex items-center gap-0.5 text-[9px] font-mono font-bold text-emerald-800 bg-emerald-100/90 border border-emerald-300 px-1 py-0.2">
            <Check size={8} strokeWidth={3} /> Native
          </span>
        {:else if statusType === 'unsupported'}
          <span class="inline-flex items-center gap-0.5 text-[9px] font-mono font-bold text-rose-800 bg-rose-100/90 border border-rose-300 px-1 py-0.2">
            <X size={8} strokeWidth={3} /> No
          </span>
        {:else}
          <span class="inline-flex items-center gap-0.5 text-[9px] font-mono font-bold text-amber-900 bg-amber-100/90 border border-amber-300 px-1 py-0.2">
            <AlertCircle size={8} strokeWidth={2.5} /> Alt
          </span>
        {/if}
      </div>
    {/each}
  </div>

  <!-- Expanded Details Breakdown -->
  {#if isOpen}
    <div class="p-2.5 border-t border-ink/20 space-y-2 bg-white text-xs">
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <!-- DuckDB -->
        <div class="p-2 border border-amber-300 bg-amber-50/50 space-y-1">
          <span class="text-[10px] font-bold uppercase tracking-wider text-amber-950 block font-mono">
            DuckDB
          </span>
          <span class="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 bg-amber-100 text-amber-950 border border-amber-400">
            <Check size={10} class="shrink-0" /> Native analytical engine
          </span>
        </div>

        {#each otherEngines as eng}
          {@const type = getStatusType(eng.status)}
          <div class="p-2 border border-stone-200 bg-stone-50/60 space-y-1">
            <span class="text-[10px] font-bold uppercase tracking-wider text-stone-700 block font-mono">
              {eng.label}
            </span>
            {#if !eng.status}
              <span class="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 bg-rose-50 text-rose-700 border border-rose-300 w-fit">
                <X size={10} class="shrink-0" /> Unsupported
              </span>
            {:else if type === 'native'}
              {@const displayDetail = extractNativeDetail(eng.status, isAllNative)}
              <div class="flex flex-col gap-0.5">
                <span class="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 bg-emerald-50 text-emerald-800 border border-emerald-300 w-fit">
                  <Check size={10} class="shrink-0" /> Native
                </span>
                {#if displayDetail}
                  <span class="text-[10px] text-stone-600 font-mono mt-0.5 leading-snug break-words">
                    {displayDetail}
                  </span>
                {/if}
              </div>
            {:else if type === 'unsupported'}
              {@const detail = extractUnsupportedDetail(eng.status)}
              <div class="flex flex-col gap-0.5">
                <span class="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 bg-rose-50 text-rose-700 border border-rose-300 w-fit">
                  <X size={10} class="shrink-0" /> Unsupported
                </span>
                {#if detail}
                  <span class="text-[10px] text-stone-600 font-mono mt-0.5 leading-snug break-words">
                    {detail}
                  </span>
                {/if}
              </div>
            {:else}
              <div class="flex flex-col gap-0.5">
                <span class="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 bg-amber-50 text-amber-900 border border-amber-300 w-fit">
                  <AlertCircle size={10} class="shrink-0" /> Alternative
                </span>
                <span class="text-[10px] text-stone-600 font-mono mt-0.5 leading-snug break-words">
                  {eng.status}
                </span>
              </div>
            {/if}
          </div>
        {/each}
      </div>

      {#if notesToDisplay}
        <div class="flex items-start gap-1.5 text-[11px] text-sky-950 bg-sky-50 border border-sky-300 p-2 leading-relaxed">
          <Info size={13} class="text-sky-700 shrink-0 mt-0.5" />
          <span>{notesToDisplay}</span>
        </div>
      {/if}
    </div>
  {/if}
</div>
