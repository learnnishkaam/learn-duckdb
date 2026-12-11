<script lang="ts">
  import { onMount } from 'svelte';
  import {
    DUCKDB_CHEAT_SHEET_CATEGORIES,
    DUCKDB_CHEAT_SHEET_ITEMS,
    STRFTIME_SPECIFIERS,
    PRINTF_SPECIFIERS,
    REGEX_SPECIFIERS,
    DUCKDB_DATA_TYPES,
    DUCKDB_CLI_COMMANDS,
    DUCKDB_EXTENSIONS,
    searchCheatSheet,
  } from '../../data/duckdbCheatSheetData';
  import type { CheatSheetCategory, CheatSheetItem } from '../../types/cheatsheet';
  import { executeQuery, type QueryResult } from '../../engine/duckdb';
  import BrandIcon from '../common/BrandIcon.svelte';
  import ParityBadge from '../common/ParityBadge.svelte';
  import ModeSwitcher from '../common/ModeSwitcher.svelte';
  import SqlCodeBlock from '../common/SqlCodeBlock.svelte';
  import SqlMindMap from './SqlMindMap.svelte';
  import logoUrl from '../../assets/logo.svg';
  import Search from '@lucide/svelte/icons/search';
  import X from '@lucide/svelte/icons/x';
  import Copy from '@lucide/svelte/icons/copy';
  import Check from '@lucide/svelte/icons/check';
  import Zap from '@lucide/svelte/icons/zap';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Calendar from '@lucide/svelte/icons/calendar';
  import Type from '@lucide/svelte/icons/type';
  import Layers from '@lucide/svelte/icons/layers';
  import Database from '@lucide/svelte/icons/database';
  import BarChart2 from '@lucide/svelte/icons/bar-chart-2';
  import LayoutGrid from '@lucide/svelte/icons/layout-grid';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronUp from '@lucide/svelte/icons/chevron-up';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import Play from '@lucide/svelte/icons/play';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
  import Code2 from '@lucide/svelte/icons/code-2';
  import Tag from '@lucide/svelte/icons/tag';
  import Terminal from '@lucide/svelte/icons/terminal';
  import Boxes from '@lucide/svelte/icons/boxes';
  import GitBranch from '@lucide/svelte/icons/git-branch';

  interface Props {
    onBackToHome: () => void;
    onOpenPlayground?: (initialQuery?: string) => void;
    onStartLearning?: () => void;
  }

  type ReferenceTab = 'strftime' | 'printf' | 'regex' | 'types' | 'cli' | 'extensions' | null;
  type WorkflowPreset =
    | 'all'
    | 'duckdb'
    | 'snowflake'
    | 'postgres'
    | 'bigquery'
    | 'python'
    | 'exclusive'
    | 'cli'
    | 'ingestion'
    | 'dates'
    | 'strings'
    | 'window'
    | 'nested';

  let { onBackToHome, onOpenPlayground, onStartLearning }: Props = $props();

  let searchQuery = $state(
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('q') || '' : ''
  );
  let activeCategory = $state<CheatSheetCategory | 'all'>('all');
  let activePreset = $state<WorkflowPreset>('all');
  let cheatView = $state<'cards' | 'mindmap'>('cards');
  let expandedReference = $state<ReferenceTab>('strftime');
  let copiedId = $state<string | null>(null);
  let showBackToTop = $state(false);

  let inlineResults = $state<Record<string, QueryResult>>({});
  let runningItems = $state<Record<string, boolean>>({});
  let inlineErrors = $state<Record<string, string>>({});

  let searchInputEl: HTMLInputElement | undefined = $state();

  onMount(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement !== searchInputEl) {
        e.preventDefault();
        searchInputEl?.focus();
      } else if (e.key === 'Escape' && document.activeElement === searchInputEl) {
        searchQuery = '';
        searchInputEl?.blur();
      }
    };

    const handleScroll = () => {
      showBackToTop = window.scrollY > 400;
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll);
    };
  });

  const filteredItems = $derived.by(() => {
    let items = searchCheatSheet(
      searchQuery,
      activeCategory === 'all' ? undefined : activeCategory
    );

    if (activePreset === 'duckdb' || activePreset === 'exclusive') {
      items = items.filter(
        i =>
          i.parityBadge?.toLowerCase().includes('exclusive') ||
          i.parityBadge?.toLowerCase().includes('superpower') ||
          i.tags.includes('duckdb superpower')
      );
    } else if (activePreset === 'snowflake') {
      items = items.filter(
        i => i.parityBadge?.toLowerCase().includes('snowflake') || i.tags.includes('snowflake')
      );
    } else if (activePreset === 'postgres') {
      items = items.filter(
        i => i.parityBadge?.toLowerCase().includes('postgres') || i.tags.includes('postgres')
      );
    } else if (activePreset === 'bigquery') {
      items = items.filter(
        i => i.parityBadge?.toLowerCase().includes('bigquery') || i.tags.includes('bigquery')
      );
    } else if (activePreset === 'python') {
      items = items.filter(
        i =>
          i.parityBadge?.toLowerCase().includes('python') ||
          i.parityBadge?.toLowerCase().includes('arrow') ||
          i.tags.includes('arrow') ||
          i.tags.includes('parquet')
      );
    } else if (activePreset === 'cli') {
      items = items.filter(
        i => i.tags.includes('cli') || i.tags.includes('terminal') || i.tags.includes('pragma')
      );
    } else if (activePreset === 'ingestion') {
      items = items.filter(
        i =>
          i.category === 'ingestion' ||
          i.tags.includes('parquet') ||
          i.tags.includes('csv') ||
          i.tags.includes('json')
      );
    } else if (activePreset === 'dates') {
      items = items.filter(i => i.category === 'dates');
    } else if (activePreset === 'strings') {
      items = items.filter(i => i.category === 'strings');
    } else if (activePreset === 'window') {
      items = items.filter(i => i.category === 'window');
    } else if (activePreset === 'nested') {
      items = items.filter(i => i.category === 'nested');
    }

    return items;
  });

  function handleCopy(text: string, id: string) {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
      copiedId = id;
      setTimeout(() => {
        if (copiedId === id) copiedId = null;
      }, 2000);
    }
  }

  async function handleRunInline(item: CheatSheetItem) {
    if (inlineResults[item.id]) {
      const next = { ...inlineResults };
      delete next[item.id];
      inlineResults = next;
      return;
    }

    runningItems = { ...runningItems, [item.id]: true };
    const nextErrs = { ...inlineErrors };
    delete nextErrs[item.id];
    inlineErrors = nextErrs;

    try {
      const res = await executeQuery(item.exampleSql);
      inlineResults = { ...inlineResults, [item.id]: res };
    } catch (err: any) {
      console.error(err);
      inlineErrors = {
        ...inlineErrors,
        [item.id]: err.message || 'Error executing query in DuckDB-Wasm',
      };
    } finally {
      runningItems = { ...runningItems, [item.id]: false };
    }
  }

  function togglePreset(preset: WorkflowPreset) {
    activePreset = activePreset === preset ? 'all' : preset;
    activeCategory = 'all';
  }

  function toggleReference(tab: Exclude<ReferenceTab, null>) {
    expandedReference = expandedReference === tab ? null : tab;
  }

  function handleJumpToCard(cheatSheetId: string) {
    cheatView = 'cards';
    searchQuery = '';
    activeCategory = 'all';
    activePreset = 'all';
    requestAnimationFrame(() => {
      setTimeout(() => {
        const el = document.getElementById(cheatSheetId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 40);
    });
  }
</script>

{#snippet categoryIcon(category: CheatSheetCategory)}
  {#if category === 'superpowers'}
    <Zap size={14} class="text-amber-500 fill-amber-400" />
  {:else if category === 'strings'}
    <Type size={14} class="text-blue-600" />
  {:else if category === 'dates'}
    <Calendar size={14} class="text-rose-600" />
  {:else if category === 'window'}
    <LayoutGrid size={14} class="text-purple-600" />
  {:else if category === 'nested'}
    <Layers size={14} class="text-emerald-600" />
  {:else if category === 'aggregates'}
    <BarChart2 size={14} class="text-cyan-600" />
  {:else if category === 'ingestion'}
    <Database size={14} class="text-indigo-600" />
  {/if}
{/snippet}

<div class="min-h-screen bg-canvas text-ink flex flex-col font-sans selection:bg-duck selection:text-ink">
  <!-- Top Navigation Bar -->
  <header class="relative h-14 border-b-3 border-ink bg-surface-card px-2 sm:px-4 flex items-center justify-between shadow-brutal-sm sticky top-0 z-40">
    <div class="flex items-center gap-1.5 sm:gap-2 shrink-0 z-10">
      <button
        type="button"
        onclick={onBackToHome}
        class="h-8 px-2.5 inline-flex items-center justify-center gap-1 text-xs font-bold border-2 border-ink bg-white hover:bg-duck shadow-brutal-xs active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer shrink-0 leading-none"
        title="Back to Home"
      >
        <ArrowLeft size={14} class="shrink-0" />
        <span class="hidden sm:inline">Home</span>
      </button>

      <ModeSwitcher
        currentMode="cheatsheet"
        onSelectMode={(mode) => {
          if (mode === 'exercises') onStartLearning?.();
          if (mode === 'playground') onOpenPlayground?.();
        }}
      />
    </div>

    <!-- Center Title -->
    <div class="hidden lg:flex absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 sm:gap-2 text-center pointer-events-none z-0">
      <img src={logoUrl} alt="Learn DuckDB" class="w-5 h-5 sm:w-6 sm:h-6 object-contain shrink-0" />
      <span class="font-extrabold text-xs sm:text-sm tracking-tight uppercase truncate">
        DuckDB Cheat Sheet
      </span>
      <span class="hidden sm:inline-block text-[10px] bg-duck px-1.5 py-0.2 font-mono font-bold border border-ink">
        v3.0.0 Reference
      </span>
    </div>

    <div class="flex items-center gap-1 sm:gap-2 shrink-0 z-10"></div>
  </header>

  <!-- Hero Header -->
  <section class="bg-gradient-to-b from-[#FFFDF5] to-[#F5EEDD] border-b-3 border-ink py-8 sm:py-12 px-4 sm:px-6">
    <div class="max-w-5xl mx-auto text-center space-y-4">
      <h1 class="text-3xl sm:text-5xl font-extrabold tracking-tight text-ink uppercase">
        The Complete DuckDB Cheat{' '}
        <span class="relative inline-block whitespace-nowrap">
          Sheet
          <Sparkles
            aria-hidden="true"
            class="absolute -top-2.5 -right-6 sm:-top-3.5 sm:-right-8 w-6 h-6 sm:w-8 sm:h-8 text-duck fill-duck stroke-ink stroke-2 drop-shadow-[2px_2px_0px_#1E293B] pointer-events-none"
          />
        </span>
      </h1>

      <p class="text-xs sm:text-base text-ink-muted max-w-3xl mx-auto leading-relaxed">
        Instant reference for all DuckDB clauses (<code class="bg-duck/40 px-1 py-0.5 font-mono text-ink font-bold">QUALIFY</code>, <code class="bg-duck/40 px-1 py-0.5 font-mono text-ink font-bold">GROUP BY ALL</code>, <code class="bg-duck/40 px-1 py-0.5 font-mono text-ink font-bold">UNION BY NAME</code>), analytical functions, complete format parameters (<code class="bg-duck/40 px-1 py-0.5 font-mono text-ink font-bold">%m</code>, <code class="bg-duck/40 px-1 py-0.5 font-mono text-ink font-bold">%Y</code>, <code class="bg-duck/40 px-1 py-0.5 font-mono text-ink font-bold">%s</code>, <code class="bg-duck/40 px-1 py-0.5 font-mono text-ink font-bold">%.2f</code>, regex <code class="bg-duck/40 px-1 py-0.5 font-mono text-ink font-bold">\d+</code>), and native data types (<code class="bg-duck/40 px-1 py-0.5 font-mono text-ink font-bold">HUGEINT</code>, <code class="bg-duck/40 px-1 py-0.5 font-mono text-ink font-bold">TRY_CAST</code>).
      </p>

      <!-- Omnibar Search -->
      <div class="pt-2 max-w-3xl mx-auto">
        <div class="relative">
          <Search
            size={18}
            class="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none"
          />
          <input
            bind:this={searchInputEl}
            type="text"
            bind:value={searchQuery}
            placeholder="Search 60+ functions, clauses, types, or format codes (%m, %d, \d, qualify, summarize)..."
            class="w-full pl-10 pr-20 py-3 bg-surface-card border-3 border-ink shadow-brutal text-xs sm:text-sm font-sans focus:outline-none focus:bg-duck-light/40 transition-colors"
          />
          <div class="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
            {#if searchQuery}
              <button
                type="button"
                onclick={() => (searchQuery = '')}
                class="p-1 hover:bg-slate-200 text-ink-muted cursor-pointer"
                title="Clear search (Esc)"
              >
                <X size={16} />
              </button>
            {:else}
              <kbd class="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono text-ink-muted bg-slate-100 border border-slate-300 shadow-xs">
                /
              </kbd>
            {/if}
          </div>
        </div>

        <!-- Quick Ecosystem & Parity Filter Chips -->
        <div class="flex flex-wrap items-center justify-center gap-2 pt-3">
          <span class="text-[11px] font-mono font-bold text-ink-muted">Quick filters:</span>
          <button
            type="button"
            onclick={() => togglePreset('duckdb')}
            class={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono font-bold border border-ink cursor-pointer transition-all ${
              activePreset === 'duckdb' ? 'bg-duck text-ink font-black shadow-brutal-xs' : 'bg-white hover:bg-duck-light'
            }`}
            title="Filter by DuckDB exclusive superpowers"
          >
            <span class="w-3.5 h-3.5 shrink-0 inline-flex items-center justify-center">
              <BrandIcon brand="duckdb" className="w-full h-full" />
            </span>
            <span>DuckDB Superpowers</span>
          </button>
          <button
            type="button"
            onclick={() => togglePreset('snowflake')}
            class={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono font-bold border border-ink cursor-pointer transition-all ${
              activePreset === 'snowflake' ? 'bg-blue-100 text-blue-950 font-black shadow-brutal-xs' : 'bg-white hover:bg-blue-50'
            }`}
            title="Filter by Snowflake 1:1 parity syntax"
          >
            <span class="w-3.5 h-3.5 shrink-0 inline-flex items-center justify-center">
              <BrandIcon brand="snowflake" className="w-full h-full" />
            </span>
            <span>Snowflake 1:1</span>
          </button>
          <button
            type="button"
            onclick={() => togglePreset('postgres')}
            class={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono font-bold border border-ink cursor-pointer transition-all ${
              activePreset === 'postgres' ? 'bg-indigo-100 text-indigo-950 font-black shadow-brutal-xs' : 'bg-white hover:bg-indigo-50'
            }`}
            title="Filter by PostgreSQL 1:1 parity syntax"
          >
            <span class="w-3.5 h-3.5 shrink-0 inline-flex items-center justify-center">
              <BrandIcon brand="postgres" className="w-full h-full" />
            </span>
            <span>Postgres 1:1</span>
          </button>
          <button
            type="button"
            onclick={() => togglePreset('bigquery')}
            class={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono font-bold border border-ink cursor-pointer transition-all ${
              activePreset === 'bigquery' ? 'bg-sky-100 text-sky-950 font-black shadow-brutal-xs' : 'bg-white hover:bg-sky-50'
            }`}
            title="Filter by BigQuery 1:1 parity syntax"
          >
            <span class="w-3.5 h-3.5 shrink-0 inline-flex items-center justify-center">
              <BrandIcon brand="bigquery" className="w-full h-full" />
            </span>
            <span>BigQuery 1:1</span>
          </button>
          <button
            type="button"
            onclick={() => togglePreset('python')}
            class={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono font-bold border border-ink cursor-pointer transition-all ${
              activePreset === 'python' ? 'bg-emerald-100 text-emerald-950 font-black shadow-brutal-xs' : 'bg-white hover:bg-emerald-50'
            }`}
            title="Filter by Python & Arrow ecosystem features"
          >
            <span class="w-3.5 h-3.5 shrink-0 inline-flex items-center justify-center">
              <BrandIcon brand="python" className="w-full h-full" />
            </span>
            <span>Python / Arrow</span>
          </button>
        </div>

        <div class="flex items-center justify-between text-xs font-mono text-ink-muted mt-2 px-1">
          <span>Showing {filteredItems.length} matching items</span>
          {#if searchQuery || activePreset !== 'all' || activeCategory !== 'all'}
            <button
              type="button"
              onclick={() => {
                searchQuery = '';
                activePreset = 'all';
                activeCategory = 'all';
              }}
              class="text-duck-dark hover:underline font-bold cursor-pointer"
            >
              Reset all filters
            </button>
          {/if}
        </div>
      </div>
    </div>
  </section>

  <!-- Main Body -->
  <main class="max-w-7xl mx-auto w-full px-3 sm:px-6 py-6 sm:py-8 flex-1 space-y-8">
    <!-- View Mode Switcher: Reference Cards vs Interactive SQL Mind Map -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div
        class="inline-flex border-2 border-ink bg-white p-0.5 shadow-brutal-xs"
        role="tablist"
        aria-label="Cheat Sheet View Mode"
      >
        <button
          type="button"
          role="tab"
          aria-selected={cheatView === 'cards'}
          onclick={() => (cheatView = 'cards')}
          class={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-extrabold transition-colors cursor-pointer ${
            cheatView === 'cards'
              ? 'bg-duck text-ink border border-ink'
              : 'text-ink-muted hover:text-ink hover:bg-slate-100'
          }`}
        >
          <LayoutGrid size={14} />
          <span>Reference Cards</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={cheatView === 'mindmap'}
          onclick={() => (cheatView = 'mindmap')}
          class={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-extrabold transition-colors cursor-pointer ${
            cheatView === 'mindmap'
              ? 'bg-duck text-ink border border-ink'
              : 'text-ink-muted hover:text-ink hover:bg-slate-100'
          }`}
        >
          <GitBranch size={14} />
          <span>SQL Mind Map</span>
        </button>
      </div>

      <span class="text-[11px] font-mono text-ink-muted">
        {#if cheatView === 'mindmap'}
          Explore DQL, DDL, DML, Regex, Dates, Window &amp; Nested SQL interactively
        {:else}
          Switch to <button type="button" onclick={() => (cheatView = 'mindmap')} class="font-bold text-ink underline hover:text-amber-700 cursor-pointer">SQL Mind Map</button> for a visual map of clauses &amp; methods
        {/if}
      </span>
    </div>

    {#if cheatView === 'mindmap'}
      <SqlMindMap
        onJumpToCard={handleJumpToCard}
        onOpenPlayground={(sql) => onOpenPlayground?.(sql)}
      />
    {:else}
    <!-- Format Specifiers & Data Types Drawer -->
    <div class="border-3 border-ink bg-surface-card shadow-brutal overflow-hidden">
      <div class="p-3 sm:p-4 bg-amber-50/70 border-b-2 border-ink flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <span class="w-7 h-7 bg-duck border-2 border-ink flex items-center justify-center font-mono font-black text-xs shadow-brutal-xs">
            %
          </span>
          <div>
            <h3 class="font-extrabold text-sm sm:text-base text-ink">
              Format Specifiers & Data Types Catalog
            </h3>
            <p class="text-[11px] text-ink-muted">
              Parameters used in <code class="font-mono font-bold bg-white px-1 border border-ink/20">strftime</code>, <code class="font-mono font-bold bg-white px-1 border border-ink/20">printf</code>, <code class="font-mono font-bold bg-white px-1 border border-ink/20">regex</code>, and <code class="font-mono font-bold bg-white px-1 border border-ink/20">CAST</code>
            </p>
          </div>
        </div>

        <!-- 6 Interactive Reference Tab Selectors -->
        <div class="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 w-full sm:w-auto">
          <button
            type="button"
            onclick={() => toggleReference('strftime')}
            class={`h-9 sm:h-auto sm:py-1.5 px-2 sm:px-2.5 text-[11px] sm:text-xs font-bold font-mono border-2 border-ink shadow-brutal-xs transition-colors cursor-pointer flex items-center justify-between sm:justify-center gap-1 ${
              expandedReference === 'strftime' ? 'bg-duck text-ink font-black' : 'bg-white hover:bg-duck-light text-ink'
            }`}
            title="Date formatting strftime parameters"
          >
            <span class="flex items-center gap-1 min-w-0">
              <Calendar size={12} class="shrink-0 text-ink" />
              <span class="truncate"><span class="hidden sm:inline">Date </span>strftime</span>
            </span>
            <span class="flex items-center gap-0.5 shrink-0 opacity-80">
              <span class="text-[10px] font-mono">({STRFTIME_SPECIFIERS.length})</span>
              {#if expandedReference === 'strftime'}<ChevronUp size={11} class="shrink-0" />{:else}<ChevronDown size={11} class="shrink-0" />{/if}
            </span>
          </button>

          <button
            type="button"
            onclick={() => toggleReference('printf')}
            class={`h-9 sm:h-auto sm:py-1.5 px-2 sm:px-2.5 text-[11px] sm:text-xs font-bold font-mono border-2 border-ink shadow-brutal-xs transition-colors cursor-pointer flex items-center justify-between sm:justify-center gap-1 ${
              expandedReference === 'printf' ? 'bg-duck text-ink font-black' : 'bg-white hover:bg-duck-light text-ink'
            }`}
            title="Text formatting printf parameters"
          >
            <span class="flex items-center gap-1 min-w-0">
              <Type size={12} class="shrink-0 text-ink" />
              <span class="truncate"><span class="hidden sm:inline">Text </span>printf</span>
            </span>
            <span class="flex items-center gap-0.5 shrink-0 opacity-80">
              <span class="text-[10px] font-mono">({PRINTF_SPECIFIERS.length})</span>
              {#if expandedReference === 'printf'}<ChevronUp size={11} class="shrink-0" />{:else}<ChevronDown size={11} class="shrink-0" />{/if}
            </span>
          </button>

          <button
            type="button"
            onclick={() => toggleReference('regex')}
            class={`h-9 sm:h-auto sm:py-1.5 px-2 sm:px-2.5 text-[11px] sm:text-xs font-bold font-mono border-2 border-ink shadow-brutal-xs transition-colors cursor-pointer flex items-center justify-between sm:justify-center gap-1 ${
              expandedReference === 'regex' ? 'bg-duck text-ink font-black' : 'bg-white hover:bg-duck-light text-ink'
            }`}
            title="Regular expression syntax and character classes"
          >
            <span class="flex items-center gap-1 min-w-0">
              <Code2 size={12} class="shrink-0 text-ink" />
              <span class="truncate">Regex</span>
            </span>
            <span class="flex items-center gap-0.5 shrink-0 opacity-80">
              <span class="text-[10px] font-mono">({REGEX_SPECIFIERS.length})</span>
              {#if expandedReference === 'regex'}<ChevronUp size={11} class="shrink-0" />{:else}<ChevronDown size={11} class="shrink-0" />{/if}
            </span>
          </button>

          <button
            type="button"
            onclick={() => toggleReference('types')}
            class={`h-9 sm:h-auto sm:py-1.5 px-2 sm:px-2.5 text-[11px] sm:text-xs font-bold font-mono border-2 border-ink shadow-brutal-xs transition-colors cursor-pointer flex items-center justify-between sm:justify-center gap-1 ${
              expandedReference === 'types' ? 'bg-duck text-ink font-black' : 'bg-white hover:bg-duck-light text-ink'
            }`}
            title="DuckDB native data types"
          >
            <span class="flex items-center gap-1 min-w-0">
              <Tag size={12} class="shrink-0 text-ink" />
              <span class="truncate"><span class="hidden sm:inline">Data </span>Types</span>
            </span>
            <span class="flex items-center gap-0.5 shrink-0 opacity-80">
              <span class="text-[10px] font-mono">({DUCKDB_DATA_TYPES.length})</span>
              {#if expandedReference === 'types'}<ChevronUp size={11} class="shrink-0" />{:else}<ChevronDown size={11} class="shrink-0" />{/if}
            </span>
          </button>

          <button
            type="button"
            onclick={() => toggleReference('cli')}
            class={`h-9 sm:h-auto sm:py-1.5 px-2 sm:px-2.5 text-[11px] sm:text-xs font-bold font-mono border-2 border-ink shadow-brutal-xs transition-colors cursor-pointer flex items-center justify-between sm:justify-center gap-1 ${
              expandedReference === 'cli' ? 'bg-duck text-ink font-black' : 'bg-white hover:bg-duck-light text-ink'
            }`}
            title="DuckDB CLI dot-commands and PRAGMA statements"
          >
            <span class="flex items-center gap-1 min-w-0">
              <Terminal size={12} class="shrink-0 text-ink" />
              <span class="truncate">CLI <span class="hidden sm:inline">& PRAGMA</span></span>
            </span>
            <span class="flex items-center gap-0.5 shrink-0 opacity-80">
              <span class="text-[10px] font-mono">({DUCKDB_CLI_COMMANDS.length})</span>
              {#if expandedReference === 'cli'}<ChevronUp size={11} class="shrink-0" />{:else}<ChevronDown size={11} class="shrink-0" />{/if}
            </span>
          </button>

          <button
            type="button"
            onclick={() => toggleReference('extensions')}
            class={`h-9 sm:h-auto sm:py-1.5 px-2 sm:px-2.5 text-[11px] sm:text-xs font-bold font-mono border-2 border-ink shadow-brutal-xs transition-colors cursor-pointer flex items-center justify-between sm:justify-center gap-1 ${
              expandedReference === 'extensions' ? 'bg-duck text-ink font-black' : 'bg-white hover:bg-duck-light text-ink'
            }`}
            title="DuckDB core and official extensions"
          >
            <span class="flex items-center gap-1 min-w-0">
              <Boxes size={12} class="shrink-0 text-ink" />
              <span class="truncate">Extensions</span>
            </span>
            <span class="flex items-center gap-0.5 shrink-0 opacity-80">
              <span class="text-[10px] font-mono">({DUCKDB_EXTENSIONS.length})</span>
              {#if expandedReference === 'extensions'}<ChevronUp size={11} class="shrink-0" />{:else}<ChevronDown size={11} class="shrink-0" />{/if}
            </span>
          </button>
        </div>
      </div>

      <!-- Expanded strftime Table -->
      {#if expandedReference === 'strftime'}
        <div class="p-3 sm:p-5">
          <div class="mb-3 text-xs text-ink-muted font-sans flex items-center justify-between">
            <span>Pass these format codes to <code class="font-mono font-bold text-ink">strftime(date, '%format')</code> or <code class="font-mono font-bold text-ink">strptime(str, '%format')</code>:</span>
            <span class="text-[10px] font-mono font-bold text-duck-dark">Click code to copy</span>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3">
            {#each STRFTIME_SPECIFIERS as spec (spec.code)}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div
                onclick={() => handleCopy(spec.code, `spec-${spec.code}`)}
                class="p-2.5 border-2 border-ink bg-[#FFFDF8] hover:bg-duck-light hover:shadow-brutal-xs transition-all cursor-pointer flex items-center justify-between group"
              >
                <div class="min-w-0 pr-2 flex-1">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="px-1.5 py-0.5 bg-duck text-ink font-mono font-black text-xs border border-ink shrink-0">
                      {spec.code}
                    </span>
                    <div class="text-xs font-bold text-ink overflow-x-auto whitespace-nowrap scrollbar-none flex-1" title={spec.meaning}>
                      {spec.meaning}
                    </div>
                  </div>
                  <div class="text-[10px] font-mono text-ink-muted mt-1 overflow-x-auto whitespace-nowrap scrollbar-none" title={spec.example}>
                    Example: <span class="text-ink font-semibold">{spec.example}</span>
                  </div>
                </div>
                <div class="shrink-0 text-ink-muted group-hover:text-ink">
                  {#if copiedId === `spec-${spec.code}`}
                    <Check size={14} class="text-emerald-600 stroke-[3]" />
                  {:else}
                    <Copy size={13} />
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Expanded printf Table -->
      {#if expandedReference === 'printf'}
        <div class="p-3 sm:p-5">
          <div class="mb-3 text-xs text-ink-muted font-sans flex items-center justify-between">
            <span>Pass these format specifiers to <code class="font-mono font-bold text-ink">printf(format, args...)</code> or <code class="font-mono font-bold text-ink">format()</code>:</span>
            <span class="text-[10px] font-mono font-bold text-duck-dark">Click code to copy</span>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3">
            {#each PRINTF_SPECIFIERS as spec (spec.code)}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div
                onclick={() => handleCopy(spec.code, `spec-${spec.code}`)}
                class="p-2.5 border-2 border-ink bg-[#FFFDF8] hover:bg-duck-light hover:shadow-brutal-xs transition-all cursor-pointer flex items-center justify-between group"
              >
                <div class="min-w-0 pr-2 flex-1">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="px-1.5 py-0.5 bg-duck text-ink font-mono font-black text-xs border border-ink shrink-0">
                      {spec.code}
                    </span>
                    <div class="text-xs font-bold text-ink overflow-x-auto whitespace-nowrap scrollbar-none flex-1" title={spec.meaning}>
                      {spec.meaning}
                    </div>
                  </div>
                  <div class="text-[10px] font-mono text-ink-muted mt-1 overflow-x-auto whitespace-nowrap scrollbar-none" title={spec.example}>
                    {spec.example}
                  </div>
                </div>
                <div class="shrink-0 text-ink-muted group-hover:text-ink">
                  {#if copiedId === `spec-${spec.code}`}
                    <Check size={14} class="text-emerald-600 stroke-[3]" />
                  {:else}
                    <Copy size={13} />
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Expanded Regex Table -->
      {#if expandedReference === 'regex'}
        <div class="p-3 sm:p-5">
          <div class="mb-3 text-xs text-ink-muted font-sans flex items-center justify-between">
            <span>Patterns and flags used in <code class="font-mono font-bold text-ink">regexp_extract()</code>, <code class="font-mono font-bold text-ink">regexp_replace()</code>, and <code class="font-mono font-bold text-ink">regexp_matches()</code>:</span>
            <span class="text-[10px] font-mono font-bold text-duck-dark">Click code to copy</span>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3">
            {#each REGEX_SPECIFIERS as spec (spec.code)}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div
                onclick={() => handleCopy(spec.code, `spec-${spec.code}`)}
                class="p-2.5 border-2 border-ink bg-[#FFFDF8] hover:bg-duck-light hover:shadow-brutal-xs transition-all cursor-pointer flex items-center justify-between group"
              >
                <div class="min-w-0 pr-2 flex-1">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="px-1.5 py-0.5 bg-duck text-ink font-mono font-black text-xs border border-ink shrink-0">
                      {spec.code}
                    </span>
                    <div class="text-xs font-bold text-ink overflow-x-auto whitespace-nowrap scrollbar-none flex-1" title={spec.meaning}>
                      {spec.meaning}
                    </div>
                  </div>
                  <div class="text-[10px] font-mono text-ink-muted mt-1 overflow-x-auto whitespace-nowrap scrollbar-none" title={spec.example}>
                    {spec.example}
                  </div>
                </div>
                <div class="shrink-0 text-ink-muted group-hover:text-ink">
                  {#if copiedId === `spec-${spec.code}`}
                    <Check size={14} class="text-emerald-600 stroke-[3]" />
                  {:else}
                    <Copy size={13} />
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Expanded Data Types Table -->
      {#if expandedReference === 'types'}
        <div class="p-3 sm:p-5">
          <div class="mb-3 text-xs text-ink-muted font-sans flex items-center justify-between">
            <span>Native DuckDB data types for table schemas, <code class="font-mono font-bold text-ink">::TYPE</code> casts, and <code class="font-mono font-bold text-ink">TRY_CAST()</code>:</span>
            <span class="text-[10px] font-mono font-bold text-duck-dark">Click type to copy</span>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3">
            {#each DUCKDB_DATA_TYPES as dt (dt.name)}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div
                onclick={() => handleCopy(dt.name, `type-${dt.name}`)}
                class="p-2.5 border-2 border-ink bg-[#FFFDF8] hover:bg-duck-light hover:shadow-brutal-xs transition-all cursor-pointer flex items-center justify-between group"
              >
                <div class="min-w-0 pr-2 flex-1">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="px-1.5 py-0.5 bg-duck text-ink font-mono font-black text-xs border border-ink shrink-0">
                      {dt.name}
                    </span>
                    {#if dt.storageSize}
                      <span class="text-[10px] font-mono text-ink-muted shrink-0">
                        ({dt.storageSize})
                      </span>
                    {/if}
                  </div>
                  <div class="text-xs text-ink font-medium mt-1 overflow-x-auto whitespace-nowrap scrollbar-none" title={dt.description}>
                    {dt.description}
                  </div>
                  <div class="text-[10px] font-mono text-ink-muted mt-0.5 overflow-x-auto whitespace-nowrap scrollbar-none" title={dt.exampleValue}>
                    Ex: <span class="text-ink font-semibold">{dt.exampleValue}</span>
                  </div>
                </div>
                <div class="shrink-0 text-ink-muted group-hover:text-ink">
                  {#if copiedId === `type-${dt.name}`}
                    <Check size={14} class="text-emerald-600 stroke-[3]" />
                  {:else}
                    <Copy size={13} />
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Expanded CLI & PRAGMA Table -->
      {#if expandedReference === 'cli'}
        <div class="p-3 sm:p-5">
          <div class="mb-3 text-xs text-ink-muted font-sans flex items-center justify-between">
            <span>Terminal dot-commands, engine pragmas, and execution settings:</span>
            <span class="text-[10px] font-mono font-bold text-duck-dark">Click command to copy</span>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3">
            {#each DUCKDB_CLI_COMMANDS as cmd (cmd.command)}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div
                onclick={() => handleCopy(cmd.command, `cli-${cmd.command}`)}
                class="p-2.5 border-2 border-ink bg-[#FFFDF8] hover:bg-duck-light hover:shadow-brutal-xs transition-all cursor-pointer flex items-center justify-between group"
              >
                <div class="min-w-0 pr-2 flex-1">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="px-1.5 py-0.5 bg-slate-900 text-duck font-mono font-black text-xs border border-ink shrink-0">
                      {cmd.command}
                    </span>
                    <span class="text-[10px] font-mono px-1 border border-ink/20 bg-white text-ink-muted uppercase shrink-0">
                      {cmd.category}
                    </span>
                  </div>
                  <div class="text-xs text-ink font-medium mt-1 overflow-x-auto whitespace-nowrap scrollbar-none" title={cmd.description}>
                    {cmd.description}
                  </div>
                  <div class="text-[10px] font-mono text-ink-muted mt-0.5 overflow-x-auto whitespace-nowrap scrollbar-none" title={cmd.example}>
                    Usage: <span class="text-ink font-semibold">{cmd.example}</span>
                  </div>
                </div>
                <div class="shrink-0 text-ink-muted group-hover:text-ink">
                  {#if copiedId === `cli-${cmd.command}`}
                    <Check size={14} class="text-emerald-600 stroke-[3]" />
                  {:else}
                    <Copy size={13} />
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Expanded Extensions Table -->
      {#if expandedReference === 'extensions'}
        <div class="p-3 sm:p-5">
          <div class="mb-3 text-xs text-ink-muted font-sans flex items-center justify-between">
            <span>Official and community extensions for cloud lakes, GIS, vector search, and databases:</span>
            <span class="text-[10px] font-mono font-bold text-duck-dark">Click install command to copy</span>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3">
            {#each DUCKDB_EXTENSIONS as ext (ext.name)}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div
                onclick={() => handleCopy(ext.installCommand, `ext-${ext.name}`)}
                class="p-2.5 border-2 border-ink bg-[#FFFDF8] hover:bg-duck-light hover:shadow-brutal-xs transition-all cursor-pointer flex items-center justify-between group"
              >
                <div class="min-w-0 pr-2 flex-1">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="px-1.5 py-0.5 bg-duck text-ink font-mono font-black text-xs border border-ink shrink-0">
                      {ext.name}
                    </span>
                    <span class="text-[10px] font-mono px-1 border border-ink/20 bg-white text-ink-muted uppercase shrink-0">
                      {ext.category}
                    </span>
                  </div>
                  <div class="text-xs text-ink font-medium mt-1 overflow-x-auto whitespace-nowrap scrollbar-none" title={ext.description}>
                    {ext.description}
                  </div>
                  <div class="text-[10px] font-mono text-ink-muted mt-0.5 overflow-x-auto whitespace-nowrap scrollbar-none" title={ext.installCommand}>
                    Install: <span class="text-ink font-semibold font-mono">{ext.installCommand}</span>
                  </div>
                </div>
                <div class="shrink-0 text-ink-muted group-hover:text-ink">
                  {#if copiedId === `ext-${ext.name}`}
                    <Check size={14} class="text-emerald-600 stroke-[3]" />
                  {:else}
                    <Copy size={13} />
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </div>

    <!-- Category Pills Navigation -->
    <div class="space-y-2">
      <div class="flex items-center justify-between">
        <span class="text-xs font-extrabold uppercase tracking-wider text-ink-muted font-mono flex items-center gap-1.5">
          <SlidersHorizontal size={13} />
          <span>Browse by Category</span>
        </span>
        <span class="text-xs font-mono font-bold text-ink-muted">
          {filteredItems.length} of {DUCKDB_CHEAT_SHEET_ITEMS.length} items
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          onclick={() => (activeCategory = 'all')}
          class={`h-8 sm:h-9 px-3 inline-flex items-center gap-1.5 text-xs font-bold font-mono border-2 border-ink transition-all cursor-pointer ${
            activeCategory === 'all'
              ? 'bg-duck text-ink shadow-brutal-xs font-black active:translate-x-0.5 active:translate-y-0.5'
              : 'bg-white hover:bg-duck-light text-ink shadow-brutal-xs/50 hover:shadow-brutal-xs'
          }`}
        >
          <LayoutGrid size={13} class="shrink-0" />
          <span>All Categories</span>
          <span class="font-mono text-[10px] ml-0.5 px-1.5 py-0.2 bg-black/10 border border-ink/30 font-bold">
            {DUCKDB_CHEAT_SHEET_ITEMS.length}
          </span>
        </button>

        {#each DUCKDB_CHEAT_SHEET_CATEGORIES as cat (cat.id)}
          {@const count = DUCKDB_CHEAT_SHEET_ITEMS.filter(i => i.category === cat.id).length}
          {@const isSelected = activeCategory === cat.id}
          <button
            type="button"
            onclick={() => {
              activeCategory = cat.id;
              activePreset = 'all';
            }}
            class={`h-8 sm:h-9 px-3 inline-flex items-center gap-1.5 text-xs font-bold font-mono border-2 border-ink transition-all cursor-pointer ${
              isSelected
                ? 'bg-duck text-ink shadow-brutal-xs font-black active:translate-x-0.5 active:translate-y-0.5'
                : 'bg-white hover:bg-duck-light text-ink shadow-brutal-xs/50 hover:shadow-brutal-xs'
            }`}
          >
            <span class="shrink-0">{@render categoryIcon(cat.id)}</span>
            <span>{cat.shortTitle}</span>
            <span class="font-mono text-[10px] ml-0.5 px-1.5 py-0.2 bg-black/10 border border-ink/30 font-bold">
              {count}
            </span>
          </button>
        {/each}
      </div>
    </div>

    <!-- Cheat Sheet Item Cards Grid -->
    <div class="space-y-4">
      {#if filteredItems.length === 0}
        <div class="border-3 border-ink bg-surface-card p-12 text-center shadow-brutal space-y-3">
          <p class="text-base font-bold text-ink">No functions or clauses found matching "{searchQuery}"</p>
          <p class="text-xs text-ink-muted">
            Try searching for keywords like <code class="bg-slate-100 px-1 font-mono">printf</code>, <code class="bg-slate-100 px-1 font-mono">%m</code>, <code class="bg-slate-100 px-1 font-mono">lambda</code>, <code class="bg-slate-100 px-1 font-mono">qualify</code>, or <code class="bg-slate-100 px-1 font-mono">summarize</code>.
          </p>
          <button
            type="button"
            onclick={() => {
              searchQuery = '';
              activeCategory = 'all';
              activePreset = 'all';
            }}
            class="px-4 py-2 bg-duck text-ink font-bold text-xs border-2 border-ink shadow-brutal-xs hover:bg-duck-hover cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      {:else}
        {#each filteredItems as item (item.id)}
          <div
            id={item.id}
            class="border-3 border-ink bg-surface-card shadow-brutal hover:shadow-brutal-lg transition-all"
          >
            <!-- Item Header -->
            <div class="p-3 sm:p-4 bg-surface-muted/60 border-b-2 border-ink flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-2">
                {@render categoryIcon(item.category)}
                <h2 class="font-extrabold text-sm sm:text-base text-ink font-mono tracking-tight">
                  {item.name}
                </h2>
                {#if item.parityBadge}
                  <span class="inline-flex items-center gap-1.5 px-2 py-0.5 bg-blue-50 border border-blue-400 text-blue-900 font-mono text-[10px] font-bold">
                    <ParityBadge badge={item.parityBadge} />
                  </span>
                {/if}
              </div>

              <div class="flex items-center gap-2 self-end sm:self-auto shrink-0">
                <button
                  type="button"
                  onclick={() => handleRunInline(item)}
                  disabled={runningItems[item.id]}
                  class="h-7 px-2.5 inline-flex items-center gap-1.5 bg-duck hover:bg-duck-hover border-2 border-ink text-xs font-black shadow-brutal-xs cursor-pointer active:translate-x-0.5 active:translate-y-0.5 transition-all shrink-0 leading-none"
                  title="Execute directly in live DuckDB-Wasm"
                >
                  <Play size={11} class="fill-ink shrink-0" />
                  <span>{runningItems[item.id] ? 'Running...' : inlineResults[item.id] ? 'Hide Output' : 'Test Live'}</span>
                </button>

                {#if onOpenPlayground}
                  <button
                    type="button"
                    onclick={() => onOpenPlayground?.(item.exampleSql)}
                    class="h-7 px-2.5 inline-flex items-center gap-1.5 bg-white hover:bg-slate-100 border-2 border-ink text-xs font-extrabold shadow-brutal-xs cursor-pointer active:translate-x-0.5 active:translate-y-0.5 transition-all shrink-0 leading-none"
                    title="Open in dedicated SQL Playground"
                  >
                    <Zap size={11} class="fill-duck shrink-0" />
                    <span>Playground</span>
                  </button>
                {/if}
              </div>
            </div>

            <!-- Item Body -->
            <div class="p-3 sm:p-5 space-y-4">
              <div class="p-2 sm:p-3 bg-[#0F172A] border-2 border-ink text-emerald-400 font-mono text-xs overflow-x-auto overflow-y-hidden overscroll-x-contain overscroll-y-auto whitespace-pre-wrap break-words">
                <code>{item.signature}</code>
              </div>

              <p class="text-xs sm:text-sm text-ink leading-relaxed">
                {item.summary}
              </p>

              {#if item.parameters && item.parameters.length > 0}
                <div class="space-y-1.5 pt-1">
                  <span class="text-[11px] font-mono font-bold uppercase tracking-wider text-ink-muted block">
                    Parameters & Arguments:
                  </span>
                  <div class="border-2 border-ink divide-y divide-ink/10 text-xs font-sans bg-slate-50/60">
                    {#each item.parameters as param}
                      <div class="p-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[11px]">
                        <div class="flex items-center gap-2">
                          <span class="font-mono font-extrabold text-ink bg-white px-1.5 py-0.5 border border-ink/30">
                            {param.name}
                          </span>
                          <span class="font-mono text-ink-muted text-[10px]">
                            {param.type}
                          </span>
                          {#if param.optional}
                            <span class="text-[9px] bg-slate-200 px-1 text-slate-600 font-bold">
                              optional
                            </span>
                          {/if}
                        </div>
                        <span class="text-ink-muted sm:text-right">
                          {param.description}
                        </span>
                      </div>
                    {/each}
                  </div>
                </div>
              {/if}

              {#if item.formatSpecifiers && item.formatSpecifiers.length > 0}
                <div class="flex flex-wrap items-center gap-1.5 pt-1">
                  <span class="text-[10px] font-mono font-bold text-ink-muted mr-1">
                    Supported Specifiers:
                  </span>
                  {#each item.formatSpecifiers as code}
                    <button
                      type="button"
                      onclick={() => {
                        searchQuery = code;
                        window.scrollTo({ top: 300, behavior: 'smooth' });
                      }}
                      class="px-1.5 py-0.5 bg-amber-100 hover:bg-duck border border-amber-400 text-ink font-mono text-[10px] font-bold cursor-pointer transition-colors"
                      title={`Click to search specifier ${code}`}
                    >
                      {code}
                    </button>
                  {/each}
                </div>
              {/if}

              <div class="flex items-center justify-between gap-2 pt-1">
                <div class="inline-flex items-center gap-1.5 px-2.5 py-1 bg-duck/30 border-2 border-ink text-ink font-mono text-[11px] font-black shadow-brutal-xs select-none">
                  <span class="w-2 h-2 rounded-full bg-duck-dark animate-pulse shrink-0"></span>
                  <span>Executable DuckDB SQL Example:</span>
                </div>

                <button
                  type="button"
                  onclick={() => handleCopy(item.exampleSql, `sql-${item.id}`)}
                  class="h-7 px-2.5 inline-flex items-center gap-1.5 bg-surface-card hover:bg-slate-100 border-2 border-ink text-xs font-bold shadow-brutal-xs cursor-pointer active:translate-x-0.5 active:translate-y-0.5 transition-all shrink-0 leading-none"
                  title="Copy SQL example"
                >
                  {#if copiedId === `sql-${item.id}`}
                    <Check size={13} class="text-emerald-600 stroke-[3]" />
                    <span class="text-emerald-700 font-extrabold">Copied!</span>
                  {:else}
                    <Copy size={12} />
                    <span>Copy</span>
                  {/if}
                </button>
              </div>

              <SqlCodeBlock code={item.exampleSql} />

              {#if inlineResults[item.id]}
                {@const res = inlineResults[item.id]}
                <div class="border-2 border-emerald-500 bg-[#0B1120] p-3 text-xs font-mono text-slate-200 overflow-x-auto overflow-y-hidden overscroll-x-contain overscroll-y-auto animate-fadeIn">
                  <div class="flex items-center justify-between mb-2 text-[11px] text-slate-400 border-b border-slate-700 pb-1.5">
                    <span class="text-emerald-400 font-bold flex items-center gap-1.5">
                      <span class="w-2 h-2 rounded-full bg-emerald-500 inline-block animate-pulse"></span>
                      Executed in DuckDB-Wasm ({res.rowCount} rows)
                    </span>
                    <span class="bg-slate-800 text-duck px-2 py-0.5 border border-slate-700 font-bold">
                      ⚡ {res.executionTimeMs} ms
                    </span>
                  </div>
                  <table class="w-full text-left border-collapse">
                    <thead>
                      <tr class="border-b border-slate-700 text-slate-400 text-[10px] uppercase">
                        {#each res.columns as c}
                          <th class="py-1 px-2.5 whitespace-nowrap">{c}</th>
                        {/each}
                      </tr>
                    </thead>
                    <tbody>
                      {#each res.rows as r}
                        <tr class="border-b border-slate-800/60 hover:bg-slate-800/30">
                          {#each r as val}
                            <td class="py-1.5 px-2.5 text-slate-300 whitespace-nowrap">
                              {#if val === null}
                                <span class="text-slate-500 italic">NULL</span>
                              {:else}
                                {String(val)}
                              {/if}
                            </td>
                          {/each}
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              {/if}

              {#if inlineErrors[item.id]}
                <div class="p-2.5 bg-rose-50 border-2 border-rose-400 text-rose-900 text-xs font-mono">
                  Execution Error: {inlineErrors[item.id]}
                </div>
              {/if}

              {#if item.notes}
                <div class="p-2 bg-amber-50 border-l-4 border-l-duck text-[11px] text-amber-950 font-sans">
                  <span class="font-bold">Pro Tip: </span>
                  {item.notes}
                </div>
              {/if}
            </div>
          </div>
        {/each}
      {/if}
    </div>
    {/if}
  </main>

  {#if showBackToTop}
    <button
      type="button"
      onclick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      class="fixed bottom-6 right-6 p-2.5 bg-duck text-ink font-bold border-2 border-ink shadow-brutal hover:bg-duck-hover active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer z-40"
      title="Back to Top"
    >
      <ArrowUp size={18} />
    </button>
  {/if}

  <footer class="border-t-3 border-ink bg-surface-muted py-8 px-4 text-center mt-12 space-y-3 font-mono text-xs text-ink-muted">
    <p class="font-bold text-ink">
      DuckDB Cheat Sheet • Offline Analytical SQL Reference
    </p>
    <p class="text-[11px]">
      All examples run 100% in-browser on DuckDB-Wasm without external servers.
    </p>
    <div class="flex items-center justify-center gap-4 pt-2 font-bold">
      <button type="button" onclick={onBackToHome} class="hover:underline cursor-pointer">Home</button>
      <span>•</span>
      {#if onOpenPlayground}
        <button type="button" onclick={() => onOpenPlayground?.()} class="hover:underline cursor-pointer">Playground</button>
      {/if}
      <span>•</span>
      {#if onStartLearning}
        <button type="button" onclick={onStartLearning} class="hover:underline cursor-pointer">151 Exercises</button>
      {/if}
    </div>
  </footer>
</div>
