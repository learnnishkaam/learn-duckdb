<script lang="ts">
  import { onMount } from 'svelte';
  import { slide } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { MODULES, EXERCISES } from '../../data/curriculum';
  import { executeQuery, type QueryResult } from '../../engine/duckdb';
  import { playSound } from '../../utils/sound';
  import BrandIcon from '../common/BrandIcon.svelte';
  import ParityBadge from '../common/ParityBadge.svelte';
  import CodeMirrorSql from '../common/CodeMirrorSql.svelte';
  import WindowControls from '../common/WindowControls.svelte';
  import logoUrl from '../../assets/logo.svg';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import Zap from '@lucide/svelte/icons/zap';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import Cpu from '@lucide/svelte/icons/cpu';
  import CheckCircle2 from '@lucide/svelte/icons/check-circle-2';
  import Terminal from '@lucide/svelte/icons/terminal';
  import Play from '@lucide/svelte/icons/play';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import FileText from '@lucide/svelte/icons/file-text';

  interface Props {
    onStartLearning: (moduleId?: string) => void;
    onOpenPlayground?: () => void;
    onOpenCheatSheet?: () => void;
    onOpenSettings?: () => void;
    hasUpdateAvailable?: boolean;
  }

  let {
    onStartLearning,
    onOpenPlayground,
    onOpenCheatSheet,
    onOpenSettings,
    hasUpdateAvailable = false,
  }: Props = $props();

  const SIMPLE_HERO_QUERY = `SELECT 
  category, 
  COUNT(*) AS total_items, 
  ROUND(AVG(price), 2) AS avg_price
FROM products
GROUP BY ALL
ORDER BY total_items DESC;`;

  const INITIAL_DEMO_RESULT: QueryResult = {
    columns: ['category', 'total_items', 'avg_price'],
    rows: [
      ['Electronics', 4, 404.99],
      ['Home', 3, 264.66],
      ['Sports', 3, 50.17],
      ['Stationery', 2, 23.50],
    ],
    rowCount: 4,
    executionTimeMs: 4.8,
  };

  const FAQS = [
    {
      q: 'Why DuckDB instead of SQLite or PostgreSQL for learning SQL?',
      a: 'DuckDB is the modern standard for fast analytical queries (OLAP) and enterprise data stack parity. It supports analytical features like `QUALIFY`, `GROUP BY ALL`, `SELECT * EXCLUDE / REPLACE`, and complex window frames that are identical to Snowflake and BigQuery, while traditional databases lack them or require cumbersome workarounds.',
    },
    {
      q: 'How does DuckDB help Data Analysts and Python practitioners?',
      a: 'DuckDB directly queries Pandas DataFrames, Polars, and local/remote Parquet files with zero memory duplication via Apache Arrow. It replaces multi-step 20-line Pandas wrangling scripts with clean, declarative, millisecond SQL.',
    },
    {
      q: 'Do I need to install anything or sign up?',
      a: 'Zero installation and zero sign-up required. The entire DuckDB engine compiles to WebAssembly and runs straight in your browser tab. Your progress is saved automatically to your browser.',
    },
    {
      q: 'Is my data or SQL query sent to any remote server?',
      a: 'No. Everything runs 100% locally on your machine via WebAssembly and Web Workers. Your data, code, and queries never leave your device.',
    },
    {
      q: 'How many exercises are included?',
      a: `${EXERCISES.length} exercises divided into ${MODULES.length} structured modules—spanning foundational SELECT and JOINs, subqueries, CTEs, window functions, DuckDB superpowers, and real-world data engineering interview challenges.`,
    },
    {
      q: 'What if I am already comfortable with basic SQL?',
      a: 'You can jump directly into any advanced module from the syllabus—including Window Functions, CTE hierarchies, Advanced Aggregations, or DuckDB-specific superpowers like `QUALIFY` and `PIVOT`.',
    },
  ];

  let demoQuery = $state(SIMPLE_HERO_QUERY);
  let demoResult = $state<QueryResult | null>(INITIAL_DEMO_RESULT);
  let isRunningDemo = $state(false);
  let openFaq = $state<number | null>(null);

  const faqCardRefs: (HTMLDivElement | null)[] = [];
  let faqScrollTimer: ReturnType<typeof setTimeout> | null = null;
  let scrollRafId: number | null = null;

  function prefersReducedMotion(): boolean {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function cancelSmoothScroll() {
    if (scrollRafId !== null) {
      cancelAnimationFrame(scrollRafId);
      scrollRafId = null;
    }
  }

  function smoothScrollTo(targetY: number, reduceMotion: boolean, durationMs = 550) {
    cancelSmoothScroll();
    const startY = window.scrollY;
    const distance = targetY - startY;
    if (Math.abs(distance) < 2) return;

    if (reduceMotion) {
      window.scrollTo(0, targetY);
      return;
    }

    const startTime = performance.now();
    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      window.scrollTo(0, startY + distance * eased);
      if (t < 1) {
        scrollRafId = requestAnimationFrame(step);
      } else {
        scrollRafId = null;
      }
    };
    scrollRafId = requestAnimationFrame(step);
  }

  function registerFaqCard(node: HTMLDivElement, idx: number) {
    faqCardRefs[idx] = node;
    return {
      destroy() {
        if (faqCardRefs[idx] === node) faqCardRefs[idx] = null;
      },
    };
  }

  onMount(() => {
    const handleUserInterrupt = () => {
      cancelSmoothScroll();
    };
    window.addEventListener('wheel', handleUserInterrupt, { passive: true });
    window.addEventListener('touchmove', handleUserInterrupt, { passive: true });

    return () => {
      if (faqScrollTimer) clearTimeout(faqScrollTimer);
      cancelSmoothScroll();
      window.removeEventListener('wheel', handleUserInterrupt);
      window.removeEventListener('touchmove', handleUserInterrupt);
    };
  });

  function handleToggleFaq(idx: number, e: MouseEvent) {
    const prevOpenIdx = openFaq;
    const isOpening = prevOpenIdx !== idx;
    const btn = e.currentTarget as HTMLButtonElement;
    const card = btn.parentElement;

    if (faqScrollTimer) {
      clearTimeout(faqScrollTimer);
      faqScrollTimer = null;
    }
    cancelSmoothScroll();

    let collapseShiftAbove = 0;
    if (isOpening && prevOpenIdx !== null && prevOpenIdx < idx) {
      const prevCard = faqCardRefs[prevOpenIdx];
      const prevBody = prevCard?.querySelector<HTMLElement>('[data-faq-body]');
      if (prevBody) {
        collapseShiftAbove = prevBody.getBoundingClientRect().height;
      }
    }

    openFaq = isOpening ? idx : null;

    if (isOpening && card) {
      faqScrollTimer = setTimeout(() => {
        const rect = card.getBoundingClientRect();
        const buttonEl = card.querySelector('button');
        const answerEl = card.querySelector<HTMLElement>('[data-faq-answer]');

        const buttonHeight = buttonEl?.offsetHeight || 48;
        const answerHeight = answerEl?.scrollHeight || answerEl?.offsetHeight || 0;
        const fullCardHeight = buttonHeight + answerHeight + 4;

        const stickyHeader = document.querySelector('header');
        const headerBottom = stickyHeader ? stickyHeader.getBoundingClientRect().bottom : 56;
        const headerOffset = headerBottom + 12;
        const bottomPadding = 24;

        const projectedTop = rect.top - collapseShiftAbove;

        const isFullyInView =
          projectedTop >= headerOffset &&
          projectedTop + fullCardHeight <= window.innerHeight - bottomPadding;

        if (!isFullyInView) {
          const currentScrollY = window.scrollY;
          const cardCenterY = currentScrollY + projectedTop + fullCardHeight / 2;
          const targetScrollY = cardCenterY - window.innerHeight / 2;
          const maxScrollToClearHeader = currentScrollY + projectedTop - headerOffset;
          const targetY = Math.min(targetScrollY, maxScrollToClearHeader);
          const maxDocScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
          const clampedY = Math.max(0, Math.min(targetY, maxDocScroll));

          smoothScrollTo(clampedY, prefersReducedMotion(), 550);
        }
      }, 32);
    }
  }

  async function runDemo(queryToRun?: string) {
    isRunningDemo = true;
    try {
      const res = await executeQuery(queryToRun || demoQuery);
      demoResult = res;
      playSound('pop');
    } catch (err: unknown) {
      console.error(err);
      playSound('error');
    } finally {
      isRunningDemo = false;
    }
  }
</script>

<div class="min-h-screen bg-canvas text-ink flex flex-col font-sans">
  <!-- Top Banner & Header -->
  <header data-tauri-drag-region class="h-14 border-b-3 border-ink bg-surface-card sticky top-0 z-30 shadow-brutal-sm flex items-center">
    <div data-tauri-drag-region class="w-full px-3 sm:px-5 flex items-center justify-between gap-2">
      <div class="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
        <img src={logoUrl} alt="Learn DuckDB" class="w-6 h-6 sm:w-7 sm:h-7 object-contain shrink-0" />
        <span class="font-extrabold text-base sm:text-xl tracking-tight">Learn Duckdb</span>
        <span class="hidden xs:inline-block text-[10px] sm:text-[11px] font-mono font-bold bg-duck px-1.5 sm:px-2 py-0.5 border border-ink ml-0.5">
          v3.2.0 WASM
        </span>
      </div>

      <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {#if onOpenCheatSheet}
          <button
            type="button"
            onclick={onOpenCheatSheet}
            class="h-8 flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 bg-duck text-ink font-extrabold text-xs sm:text-sm border-2 border-ink shadow-brutal-xs hover:bg-duck-hover active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer"
            title="DuckDB Cheat Sheet & Reference"
          >
            <FileText size={14} class="text-ink" />
            <span class="hidden xs:inline">Cheat Sheet</span>
          </button>
        {/if}

        <a
          href="https://github.com/learnnishkaam/learn-duckdb"
          target="_blank"
          rel="noreferrer"
          class="h-8 flex items-center gap-1 sm:gap-2 px-2.5 sm:px-3 bg-surface-card font-extrabold text-xs sm:text-sm border-2 border-ink shadow-brutal-xs hover:bg-slate-100 active:translate-x-0.5 active:translate-y-0.5 transition-all"
          title="GitHub repository"
        >
          <svg class="w-4 h-4 fill-current shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path fill-rule="evenodd" clip-rule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
          </svg>
          <span class="hidden xs:inline">GitHub</span>
        </a>

        <a
          href="https://buymeacoffee.com/haydermuhib"
          target="_blank"
          rel="noreferrer"
          class="h-8 flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 bg-[#FFDD00] text-ink font-extrabold text-xs sm:text-sm border-2 border-ink shadow-brutal-xs hover:bg-[#FFEA4D] active:translate-x-0.5 active:translate-y-0.5 transition-all"
        >
          <BrandIcon brand="buymeacoffee" className="w-4 h-4 fill-current shrink-0" />
          <span class="hidden sm:inline">Buy Me a Coffee</span>
          <span class="sm:hidden text-xs">Coffee</span>
        </a>

        <WindowControls {onOpenSettings} hasUpdate={hasUpdateAvailable} />
      </div>
    </div>
  </header>

  <!-- Hero Section -->
  <section class="py-10 sm:py-16 md:py-20 px-4 sm:px-6 border-b-3 border-ink relative overflow-hidden bg-gradient-to-b from-canvas via-[#FAF6E9] to-[#F5EEDD]">
    <div class="max-w-5xl mx-auto text-center space-y-5 sm:space-y-6">
      <div class="space-y-5 sm:space-y-6">
        <h1 class="text-3xl sm:text-5xl md:text-6xl lg:text-7xl font-extrabold tracking-tight leading-[1.06] text-ink uppercase font-sans break-words max-w-4xl mx-auto">
          Enterprise SQL for Modern Data Analysts.
        </h1>

        <p class="text-base sm:text-xl text-ink-muted max-w-3xl mx-auto leading-relaxed px-1">
          Master the advanced analytical SQL used in <strong class="text-ink font-bold">Snowflake, BigQuery, and Databricks</strong>.
          {' '}{EXERCISES.length} interactive exercises powered by real <span class="font-bold text-ink underline decoration-duck decoration-4">DuckDB-Wasm</span>—zero cloud bills, zero setup, and native Python data stack portability.
        </p>

        <div class="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 sm:gap-4 max-w-md sm:max-w-none mx-auto">
          <button
            type="button"
            onclick={() => onStartLearning()}
            class="px-6 sm:px-8 py-3.5 sm:py-4 bg-duck text-ink font-extrabold text-sm sm:text-base border-3 border-ink shadow-brutal hover:bg-duck-hover hover:shadow-brutal-lg active:translate-x-1 active:translate-y-1 transition-all flex items-center justify-center gap-2 cursor-pointer"
          >
            <span>Start Learning Free</span>
            <ArrowRight size={18} />
          </button>
          {#if onOpenPlayground}
            <button
              type="button"
              onclick={() => onOpenPlayground?.()}
              class="px-5 sm:px-6 py-3.5 sm:py-4 bg-white text-ink font-extrabold text-sm sm:text-base border-3 border-ink shadow-brutal hover:bg-duck-light active:translate-x-1 active:translate-y-1 transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <Zap size={18} class="fill-duck" />
              <span>Open SQL Playground</span>
            </button>
          {/if}
          <a
            href="#syllabus"
            class="px-5 sm:px-6 py-3.5 sm:py-4 bg-surface-card text-ink font-bold text-sm sm:text-base border-3 border-ink shadow-brutal hover:bg-surface-muted active:translate-x-1 active:translate-y-1 transition-all flex items-center justify-center"
          >
            Browse {MODULES.length} Modules
          </a>
        </div>
      </div>

      <!-- Dual Pillar Value Grid -->
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-5xl mx-auto mt-6 text-left">
        <!-- Pillar 1 -->
        <div class="p-4 sm:p-5 border-3 border-ink bg-surface-card shadow-brutal flex flex-col justify-between">
          <div>
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2 mb-2.5">
              <div class="flex items-center gap-2 sm:gap-2.5">
                <span class="w-8 h-8 bg-blue-50/80 border-2 border-ink flex items-center justify-center p-1.5 shrink-0">
                  <BrandIcon brand="snowflake" className="w-full h-full" />
                </span>
                <span class="font-extrabold text-xs sm:text-sm uppercase tracking-tight">Enterprise Warehouse Parity</span>
              </div>
              <div class="pl-10.5 sm:pl-0">
                <span class="text-[10px] font-mono font-bold bg-blue-50 text-blue-900 border border-blue-400 px-2 py-0.5 whitespace-nowrap inline-block">
                  Snowflake • BigQuery
                </span>
              </div>
            </div>
            <p class="text-xs text-ink-muted leading-relaxed">
              Learn the exact modern analytical SQL that cloud warehouses rely on—without paying for cloud compute or waiting for cluster cold starts:
            </p>
            <div class="mt-3 space-y-1.5 font-mono text-[11px]">
              <div class="p-1.5 bg-slate-50 border border-ink flex items-center justify-between">
                <span><code class="font-bold text-ink">QUALIFY</code> window filtering</span>
                <span class="text-emerald-700 font-bold inline-flex items-center gap-1"><ParityBadge badge="Snowflake 1:1" /></span>
              </div>
              <div class="p-1.5 bg-slate-50 border border-ink flex items-center justify-between">
                <span><code class="font-bold text-ink">GROUP BY ALL</code></span>
                <span class="text-emerald-700 font-bold inline-flex items-center gap-1"><ParityBadge badge="Snowflake & DuckDB" /></span>
              </div>
              <div class="p-1.5 bg-slate-50 border border-ink flex items-center justify-between">
                <span><code class="font-bold text-ink">SELECT * EXCLUDE / REPLACE</code></span>
                <span class="text-emerald-700 font-bold inline-flex items-center gap-1"><ParityBadge badge="BigQuery & Snowflake" /></span>
              </div>
            </div>
          </div>
          <div class="mt-3 pt-2.5 border-t border-slate-200 text-[11px] font-bold text-blue-800 flex items-center gap-1">
            <span>Build muscle memory that transfers directly to enterprise jobs</span>
          </div>
        </div>

        <!-- Pillar 2 -->
        <div class="p-4 sm:p-5 border-3 border-ink bg-surface-card shadow-brutal flex flex-col justify-between">
          <div>
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2 mb-2.5">
              <div class="flex items-center gap-2 sm:gap-2.5">
                <span class="w-8 h-8 bg-emerald-50/80 border-2 border-ink flex items-center justify-center p-1.5 shrink-0">
                  <BrandIcon brand="python" className="w-full h-full" />
                </span>
                <span class="font-extrabold text-xs sm:text-sm uppercase tracking-tight">Data Analyst & Python Native</span>
              </div>
              <div class="pl-10.5 sm:pl-0">
                <span class="text-[10px] font-mono font-bold bg-emerald-50 text-emerald-900 border border-emerald-400 px-2 py-0.5 whitespace-nowrap inline-block">
                  Pandas • Arrow • Polars
                </span>
              </div>
            </div>
            <p class="text-xs text-ink-muted leading-relaxed">
              DuckDB is the analyst's secret weapon for Python. Query DataFrames and local Parquet files directly with blazing speed and zero memory bloat:
            </p>
            <div class="mt-3 space-y-1.5 font-mono text-[11px]">
              <div class="p-1.5 bg-slate-50 border border-ink flex items-center justify-between">
                <span>Query Pandas & Polars DataFrames</span>
                <span class="text-emerald-700 font-bold">Zero-Copy Arrow</span>
              </div>
              <div class="p-1.5 bg-slate-50 border border-ink flex items-center justify-between">
                <span>Query 10M+ Parquet / CSV rows</span>
                <span class="text-emerald-700 font-bold">No DB Import Needed</span>
              </div>
              <div class="p-1.5 bg-slate-50 border border-ink flex items-center justify-between">
                <span>Speed vs Pandas aggregations</span>
                <span class="text-emerald-700 font-bold">10x - 75x Faster</span>
              </div>
            </div>
          </div>
          <div class="mt-3 pt-2.5 border-t border-slate-200 text-[11px] font-bold text-emerald-800 flex items-center gap-1">
            <span>Replace 20 lines of pandas wrangling with declarative SQL</span>
          </div>
        </div>
      </div>

      <!-- Proof Strip -->
      <div class="pt-2 flex flex-wrap items-center justify-center gap-3 sm:gap-6 text-xs font-mono text-ink-muted">
        <span class="flex items-center gap-1.5">
          <Zap size={14} class="text-amber-500 fill-amber-400" /> Multi-threaded WASM
        </span>
        <span class="hidden sm:inline">•</span>
        <span class="flex items-center gap-1.5">
          <ShieldCheck size={14} class="text-emerald-600" /> 100% Private (No Telemetry)
        </span>
        <span class="hidden sm:inline">•</span>
        <span class="flex items-center gap-1.5">
          <Cpu size={14} class="text-blue-600" /> Vectorized Columnar Engine
        </span>
        <span class="hidden sm:inline">•</span>
        <span class="flex items-center gap-1.5">
          <CheckCircle2 size={14} class="text-ink" /> {EXERCISES.length} Interactive Challenges
        </span>
      </div>
    </div>

    <!-- Live Interactive Hero Sandbox -->
    <div class="max-w-3xl mx-auto mt-8 sm:mt-12 border-3 border-ink bg-code-bg shadow-brutal text-left overflow-hidden">
      <div class="px-3 sm:px-4 py-2.5 bg-[#1E293B] border-b-2 border-code-border flex items-center justify-between text-white text-xs select-none gap-2">
        <div class="flex items-center gap-2">
          <div class="flex items-center gap-1.5">
            <div class="w-2.5 h-2.5 rounded-full bg-red-500 border border-black/20"></div>
            <div class="w-2.5 h-2.5 rounded-full bg-yellow-500 border border-black/20"></div>
            <div class="w-2.5 h-2.5 rounded-full bg-green-500 border border-black/20"></div>
          </div>
          <span class="font-mono text-[11px] text-slate-300 ml-1.5 flex items-center gap-1.5 font-bold">
            <Terminal size={13} class="text-duck" />
            <span>duckdb-interactive.sql</span>
          </span>
        </div>

        <button
          type="button"
          onclick={() => runDemo()}
          disabled={isRunningDemo}
          class="flex items-center gap-1.5 px-3 py-1 bg-duck text-ink font-extrabold text-xs border border-ink shadow-brutal-xs hover:bg-duck-hover active:translate-x-0.5 active:translate-y-0.5 transition-all shrink-0 cursor-pointer"
        >
          <Play size={12} class="fill-ink" />
          <span>{isRunningDemo ? 'Running...' : 'Execute Query'}</span>
        </button>
      </div>

      <div class="bg-[#0F172A] border-b-2 border-code-border text-xs">
        <CodeMirrorSql
          value={demoQuery}
          onChange={(val) => (demoQuery = val)}
          height="auto"
          className="font-mono text-xs leading-relaxed"
        />
      </div>

      {#if demoResult}
        <div class="bg-[#0B1120] p-3 sm:p-4 text-xs font-mono text-slate-200 overflow-x-auto overflow-y-hidden overscroll-x-contain overscroll-y-auto">
          <div class="flex items-center justify-between mb-2 text-[11px] text-slate-400">
            <span class="text-emerald-400 font-bold flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-emerald-500 inline-block animate-pulse"></span>
              Executed in DuckDB-Wasm ({demoResult.rowCount} rows)
            </span>
            <span class="bg-slate-800 text-duck px-2 py-0.5 border border-slate-700 font-bold">
              ⚡ {demoResult.executionTimeMs} ms
            </span>
          </div>
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="border-b border-slate-700 text-slate-400 text-[10px] uppercase">
                {#each demoResult.columns as c}
                  <th class="py-1 px-2.5 whitespace-nowrap">{c}</th>
                {/each}
              </tr>
            </thead>
            <tbody>
              {#each demoResult.rows as r}
                <tr class="border-b border-slate-800/60 hover:bg-slate-800/30">
                  {#each r as val}
                    <td class="py-1.5 px-2.5 text-slate-300 whitespace-nowrap">
                      {String(val)}
                    </td>
                  {/each}
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>
  </section>

  <!-- Feature Value Props -->
  <section class="py-10 sm:py-16 px-4 sm:px-6 border-b-3 border-ink bg-surface-card">
    <div class="max-w-5xl mx-auto">
      <div class="text-center max-w-xl mx-auto mb-8 sm:mb-12">
        <span class="text-xs font-bold uppercase font-mono tracking-wider text-duck-dark bg-duck/20 px-2.5 py-1 border border-duck-dark">
          Why learn with DuckDB?
        </span>
        <h2 class="text-2xl sm:text-4xl font-extrabold tracking-tight mt-3">
          The Analytical SQL Stack of the Future
        </h2>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6">
        <div class="p-4 sm:p-6 border-3 border-ink bg-canvas shadow-brutal flex flex-col justify-between">
          <div>
            <div class="w-9 h-9 sm:w-10 sm:h-10 bg-duck border-2 border-ink flex items-center justify-center font-bold text-base sm:text-lg mb-3 sm:mb-4">
              01
            </div>
            <h3 class="text-lg sm:text-xl font-bold mb-2">Modern SQL Dialect</h3>
            <p class="text-xs text-ink-muted leading-relaxed">
              Learn modern dialect syntax like <code class="bg-white px-1 py-0.5 border border-ink text-ink font-mono font-bold">GROUP BY ALL</code>,{' '}
              <code class="bg-white px-1 py-0.5 border border-ink text-ink font-mono font-bold">SELECT * EXCLUDE</code>, and{' '}
              <code class="bg-white px-1 py-0.5 border border-ink text-ink font-mono font-bold">QUALIFY</code> that modern data teams use daily.
            </p>
          </div>
        </div>

        <div class="p-4 sm:p-6 border-3 border-ink bg-canvas shadow-brutal flex flex-col justify-between">
          <div>
            <div class="w-9 h-9 sm:w-10 sm:h-10 bg-duck border-2 border-ink flex items-center justify-center font-bold text-base sm:text-lg mb-3 sm:mb-4">
              02
            </div>
            <h3 class="text-lg sm:text-xl font-bold mb-2">Instant Wasm Sandbox</h3>
            <p class="text-xs text-ink-muted leading-relaxed">
              No remote servers or spin-up delays. DuckDB executes in a background Web Worker right inside your browser, completing queries in milliseconds.
            </p>
          </div>
        </div>

        <div class="p-4 sm:p-6 border-3 border-ink bg-canvas shadow-brutal flex flex-col justify-between">
          <div>
            <div class="w-9 h-9 sm:w-10 sm:h-10 bg-duck border-2 border-ink flex items-center justify-center font-bold text-base sm:text-lg mb-3 sm:mb-4">
              03
            </div>
            <h3 class="text-lg sm:text-xl font-bold mb-2">Interview-Grade Challenges</h3>
            <p class="text-xs text-ink-muted leading-relaxed">
              Progress through {EXERCISES.length} exercises across realistic store, corporate, and academic schemas, culminating in retention cohorts and ranking challenges.
            </p>
          </div>
        </div>
      </div>
    </div>
  </section>

  <!-- Curriculum Syllabus Section -->
  <section id="syllabus" class="py-10 sm:py-16 px-4 sm:px-6 border-b-3 border-ink bg-canvas">
    <div class="max-w-6xl mx-auto">
      <div class="flex flex-col sm:flex-row sm:items-end justify-between mb-8 sm:mb-10 gap-4">
        <div>
          <span class="text-xs font-bold uppercase font-mono tracking-wider text-duck-dark bg-duck/20 px-2.5 py-1 border border-duck-dark">
            Curriculum Map
          </span>
          <h2 class="text-2xl sm:text-4xl font-extrabold tracking-tight mt-3">
            {MODULES.length} Structured Modules • {EXERCISES.length} Exercises
          </h2>
        </div>
        <button
          type="button"
          onclick={() => onStartLearning()}
          class="w-full sm:w-auto px-4 py-2.5 bg-duck font-bold text-xs sm:text-sm border-2 border-ink shadow-brutal hover:bg-duck-hover transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <span>Start from Module 1</span>
          <ArrowRight size={14} />
        </button>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
        {#each MODULES as mod, index (mod.id)}
          {@const modExercises = EXERCISES.filter(e => e.module === mod.id)}
          {@const hasDuckDb = modExercises.some(e => e.isDuckDbFeature)}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            onclick={() => onStartLearning(modExercises[0]?.id)}
            class="p-4 sm:p-5 border-3 border-ink bg-surface-card shadow-brutal hover:shadow-brutal-lg hover:border-black cursor-pointer group transition-[box-shadow,border-color,transform] hover:scale-[1.01] active:scale-[0.99] flex flex-col justify-between"
          >
            <div>
              <div class="flex items-center justify-between mb-2">
                <span class="font-mono text-xs font-bold px-2 py-0.5 bg-slate-100 border border-ink">
                  Module {index + 1}
                </span>
                <span class="font-mono text-xs font-bold text-ink-muted">
                  {modExercises.length} tasks
                </span>
              </div>

              <h3 class="font-extrabold text-base text-ink group-hover:text-amber-600 transition-colors">
                {mod.title}
              </h3>

              <p class="text-xs text-ink-muted mt-2 leading-relaxed">
                {mod.description}
              </p>
            </div>

            <div class="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-bold">
              <span class="text-ink group-hover:translate-x-1 transition-transform flex items-center gap-1">
                Start Module <ArrowRight size={13} />
              </span>
              {#if hasDuckDb}
                <span class="inline-flex items-center gap-1 text-[10px] bg-amber-100 text-amber-900 px-1.5 py-0.2 border border-amber-300">
                  <Sparkles size={10} /> DuckDB
                </span>
              {/if}
            </div>
          </div>
        {/each}
      </div>
    </div>
  </section>

  <!-- FAQ Section -->
  <section class="py-10 sm:py-16 px-4 sm:px-6 border-b-3 border-ink bg-surface-card">
    <div class="max-w-3xl mx-auto">
      <div class="text-center mb-8 sm:mb-10">
        <h2 class="text-2xl sm:text-3xl font-extrabold tracking-tight">
          Frequently Asked Questions
        </h2>
        <p class="text-xs text-ink-muted mt-1">
          Everything you need to know about the platform.
        </p>
      </div>

      <div class="space-y-3">
        {#each FAQS as faq, idx}
          {@const isOpen = openFaq === idx}
          <div
            use:registerFaqCard={idx}
            class="border-2 border-ink bg-canvas scroll-mt-24 scroll-mb-6"
          >
            <button
              type="button"
              aria-expanded={isOpen}
              onclick={(e) => handleToggleFaq(idx, e)}
              class="w-full text-left p-3.5 sm:p-4 font-bold text-xs sm:text-sm flex items-center justify-between hover:bg-duck-light/60 active:bg-duck-light transition-colors select-none cursor-pointer"
            >
              <span class="pr-2 leading-snug">{faq.q}</span>
              <span
                class={`shrink-0 ml-1 inline-flex items-center justify-center transition-transform duration-300 ${
                  isOpen ? 'rotate-180' : ''
                }`}
              >
                <ChevronDown size={16} />
              </span>
            </button>
            {#if isOpen}
              <div
                data-faq-body
                transition:slide={{ duration: prefersReducedMotion() ? 0 : 280, easing: cubicOut }}
                class="overflow-hidden"
              >
                <div
                  data-faq-answer
                  class="px-3.5 sm:px-4 pb-3.5 sm:pb-4 text-xs text-ink-muted leading-relaxed border-t border-ink/10 pt-2 font-sans"
                >
                  {faq.a}
                </div>
              </div>
            {/if}
          </div>
        {/each}
      </div>
    </div>
  </section>

  <!-- Final Call to Action -->
  <section class="py-12 sm:py-16 px-4 sm:px-6 bg-duck text-center border-b-3 border-ink">
    <div class="max-w-xl mx-auto space-y-4 flex flex-col items-center">
      <img
        src={logoUrl}
        alt="Learn DuckDB"
        class="w-12 h-12 sm:w-14 sm:h-14 object-contain"
      />
      <div class="space-y-4">
        <h2 class="text-2xl sm:text-4xl font-extrabold tracking-tight text-ink uppercase">
          Start Writing DuckDB SQL Today
        </h2>
        <p class="text-xs sm:text-sm font-bold text-ink/80">
          No signup. No configuration. Runs completely in your browser.
        </p>
        <div class="pt-2">
          <button
            type="button"
            onclick={() => onStartLearning()}
            class="w-full sm:w-auto px-8 py-3.5 sm:py-4 bg-ink text-white font-extrabold text-sm sm:text-base border-3 border-ink shadow-brutal hover:bg-slate-800 active:translate-x-1 active:translate-y-1 transition-all inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <span>Start Learning Free</span>
            <ArrowRight size={18} />
          </button>
        </div>
      </div>
    </div>
  </section>

  <!-- Footer -->
  <footer class="py-6 px-4 sm:px-6 bg-surface-card text-center text-[11px] sm:text-xs text-ink-muted font-mono">
    <p class="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 leading-relaxed">
      <span>Learn Duckdb • GPLv3 License</span>
      <span>•</span>
      <a
        href="https://github.com/learnnishkaam/learn-duckdb"
        target="_blank"
        rel="noreferrer"
        class="underline font-bold text-ink hover:text-amber-600"
      >
        GitHub
      </a>
      <span>•</span>
      <a
        href="https://buymeacoffee.com/haydermuhib"
        target="_blank"
        rel="noreferrer"
        class="underline font-bold text-ink hover:text-amber-600 inline-flex items-center gap-1"
      >
        <BrandIcon brand="buymeacoffee" className="w-3.5 h-3.5 fill-current shrink-0" />
        <span>Coffee</span>
      </a>
      <span>•</span>
      <span>
        Powered by{' '}
        <a
          href="https://duckdb.org"
          target="_blank"
          rel="noreferrer"
          class="underline font-bold text-ink hover:text-amber-600"
        >
          DuckDB-Wasm
        </a>
      </span>
    </p>
  </footer>
</div>
