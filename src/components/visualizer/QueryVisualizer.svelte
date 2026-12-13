<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import FullscreenFrame from '../common/canvas/FullscreenFrame.svelte';
  import { traceQuery, type QueryRunner, type QueryTraceResult } from './tracer';
  import { compileStepToScene } from './scene';
  import PipelineBar from './PipelineBar.svelte';
  import SceneCanvas from './SceneCanvas.svelte';

  interface Props {
    sql: string;
    getRunner: () => Promise<QueryRunner>;
    databaseKey?: string;
    traceTrigger?: number;
  }

  let { sql, getRunner, databaseKey = 'store', traceTrigger = 0 }: Props = $props();

  let trace = $state<QueryTraceResult | null>(null);
  let lastValidTrace = $state<QueryTraceResult | null>(null);
  let isTypingIncomplete = $state(false);
  let isTracing = $state(false);
  let activeStepIndex = $state(0);
  let isPlaying = $state(false);
  let isFullscreen = $state(false);

  let latestRequestId = 0;
  let hasMountedTrace = false;
  let lastHandledTrigger = untrack(() => traceTrigger);
  let lastDbKey = '';
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let playInterval: ReturnType<typeof setInterval> | null = null;

  function applyTraceError(querySql: string, rawMsg: string, isManualRun: boolean) {
    const looksComplete = querySql.trim().endsWith(';');
    const isParseIncomplete =
      !isManualRun &&
      Boolean(lastValidTrace) &&
      (/Parser Error|syntax error|unexpected end|unterminated/i.test(rawMsg) ||
        (!looksComplete && /_setThrew/i.test(rawMsg)));

    if (isParseIncomplete && lastValidTrace) {
      trace = lastValidTrace;
      isTypingIncomplete = true;
      return;
    }

    isTypingIncomplete = false;
    trace = {
      kind: 'error',
      sql: querySql,
      executionOrder: [],
      steps: [],
      errorMessage: rawMsg.includes('_setThrew')
        ? 'DuckDB could not execute this query. Check table/column names and SQL syntax.'
        : rawMsg,
      executionTimeMs: 0,
    };
  }

  async function runTrace(querySql: string, isManualRun = false) {
    const reqId = ++latestRequestId;
    if (!querySql.trim()) {
      trace = { kind: 'empty', sql: '', executionOrder: [], steps: [], executionTimeMs: 0 };
      lastValidTrace = null;
      isTypingIncomplete = false;
      isTracing = false;
      return;
    }

    isTracing = true;
    try {
      const runner = await getRunner();
      const result = await traceQuery(runner, querySql);
      if (reqId !== latestRequestId) return;

      if (result.kind === 'error') {
        applyTraceError(querySql, result.errorMessage || 'Failed to trace query', isManualRun);
        return;
      }

      isTypingIncomplete = false;
      trace = result;
      if (result.steps.length > 0) {
        lastValidTrace = result;
        activeStepIndex = result.steps.length - 1;
      } else {
        activeStepIndex = 0;
      }
      stopAutoplay();
    } catch (err) {
      if (reqId !== latestRequestId) return;
      const msg = err instanceof Error ? err.message : String(err);
      applyTraceError(querySql, msg, isManualRun);
    } finally {
      if (reqId === latestRequestId) {
        isTracing = false;
      }
    }
  }

  $effect(() => {
    const currentSql = sql;
    const dbk = databaseKey;
    untrack(() => {
      if (lastDbKey && lastDbKey !== dbk) {
        lastValidTrace = null;
      }
      lastDbKey = dbk;

      if (debounceTimer) clearTimeout(debounceTimer);
      if (!hasMountedTrace) {
        hasMountedTrace = true;
        runTrace(currentSql, false);
        return;
      }
      debounceTimer = setTimeout(() => runTrace(currentSql, false), 360);
    });

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  });

  $effect(() => {
    const trig = traceTrigger;
    if (trig > lastHandledTrigger) {
      lastHandledTrigger = trig;
      untrack(() => {
        if (debounceTimer) clearTimeout(debounceTimer);
        runTrace(sql, true);
      });
    }
  });

  function stopAutoplay() {
    isPlaying = false;
    if (playInterval) {
      clearInterval(playInterval);
      playInterval = null;
    }
  }

  function togglePlay() {
    if (isPlaying) {
      stopAutoplay();
      return;
    }
    if (!trace || trace.steps.length <= 1) return;
    stopAutoplay();
    activeStepIndex = activeStepIndex >= trace.steps.length - 1 ? 0 : activeStepIndex;
    isPlaying = true;
    playInterval = setInterval(() => {
      if (!trace || activeStepIndex >= trace.steps.length - 1) {
        stopAutoplay();
        return;
      }
      activeStepIndex += 1;
    }, 1650);
  }

  function handleSelectStep(idx: number) {
    stopAutoplay();
    activeStepIndex = idx;
  }

  onDestroy(() => {
    if (debounceTimer) clearTimeout(debounceTimer);
    stopAutoplay();
  });

  let activeStep = $derived(
    trace && trace.steps.length > 0
      ? trace.steps[Math.min(activeStepIndex, trace.steps.length - 1)]
      : null
  );
  let activeScene = $derived(activeStep ? compileStepToScene(activeStep) : null);
</script>

<FullscreenFrame
  {isFullscreen}
  onClose={() => (isFullscreen = false)}
  class="overflow-hidden border-[3px] border-ink bg-surface shadow-[4px_4px_0_#111827]"
>
  <div class="flex items-center justify-between gap-2 border-b-2 border-ink bg-[#f3efe6] px-3 py-2">
    <div class="flex min-w-0 items-center gap-2.5">
      <span class="shrink-0 text-xs font-extrabold uppercase tracking-wider text-ink">
        Query Visualizer
      </span>
      {#if isTracing}
        <span class="animate-pulse font-mono text-[11px] font-semibold text-ink-muted">Tracing...</span>
      {:else if isTypingIncomplete}
        <span class="border-[1.5px] border-amber-600 bg-[#fff9e6] px-2 py-0.5 text-[11px] font-bold text-ink">
          Typing — finish query to update
        </span>
      {:else if trace && trace.kind !== 'empty'}
        <span class="font-mono text-[11px] font-semibold tabular-nums text-ink-muted">
          {trace.executionTimeMs} ms
        </span>
      {/if}
    </div>

    <button
      type="button"
      onclick={() => (isFullscreen = !isFullscreen)}
      title={isFullscreen ? 'Exit Fullscreen (Esc)' : 'Fullscreen Visualizer'}
      class="shrink-0 border-2 border-ink bg-surface px-2.5 py-1 text-[11px] font-extrabold text-ink shadow-[2px_2px_0_#111827] transition-colors hover:bg-duck active:translate-x-px active:translate-y-px cursor-pointer"
    >
      {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
    </button>
  </div>

  {#if !trace || trace.kind === 'empty'}
    <div class="bg-[#fbf9f1] px-4 py-10 text-center text-[13px] text-ink-muted">
      Write a SQL query in the editor above to see how DuckDB scans, joins, filters, and groups your tables.
    </div>
  {:else if trace.kind === 'error'}
    <div class="bg-red-100 px-4 py-3.5 font-mono text-xs text-red-700">
      <div class="mb-1 text-[11px] font-extrabold uppercase">Query error</div>
      <div>{trace.errorMessage}</div>
    </div>
  {:else if activeStep && activeScene}
    <PipelineBar
      steps={trace.steps}
      {activeStepIndex}
      onSelectStep={handleSelectStep}
      {isPlaying}
      onTogglePlay={togglePlay}
    />

    <div class="flex flex-wrap items-center justify-between gap-2.5 border-b-2 border-ink bg-[#fff9e6] px-3 py-2.5">
      <div class="flex min-w-0 flex-col gap-0.5">
        <div class="flex flex-wrap items-center gap-2">
          <span class="border border-ink bg-ink px-1.5 py-px font-mono text-[10px] font-extrabold text-duck">
            {activeStep.badge}
          </span>
          <h3 class="m-0 text-[13px] font-extrabold text-ink">{activeStep.title}</h3>
        </div>
        <p class="m-0 text-xs leading-snug text-ink">{activeStep.explanation}</p>
      </div>

      {#if activeStep.activeSqlClause}
        <code
          class="w-full shrink-0 overflow-x-auto whitespace-nowrap border-2 border-ink border-l-4 border-l-duck bg-[#0f172a] px-2.5 py-1.5 font-mono text-[11px] text-slate-50 sm:w-auto sm:max-w-[380px] sm:overflow-hidden sm:text-ellipsis"
          title={activeStep.activeSqlClause}
        >
          {activeStep.activeSqlClause}
        </code>
      {/if}
    </div>

    <SceneCanvas frame={activeScene} {isFullscreen} />
  {/if}
</FullscreenFrame>
