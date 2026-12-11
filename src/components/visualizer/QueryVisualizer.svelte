<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { traceStudioQuery } from '../../engine/duckdb';
  import { tracePlaygroundQuery } from '../../engine/playgroundDuckdb';
  import type { QueryTraceResult } from '../../engine/queryTracer';
  import { compileStepToScene } from './sceneLayout';
  import PipelineBar from './PipelineBar.svelte';
  import SceneCanvas from './SceneCanvas.svelte';

  interface Props {
    sql: string;
    mode: 'studio' | 'playground';
    databaseKey?: string;
    traceTrigger?: number;
  }

  let { sql, mode, databaseKey = 'store', traceTrigger = 0 }: Props = $props();

  let trace = $state<QueryTraceResult | null>(null);
  let lastValidTrace = $state<QueryTraceResult | null>(null);
  let isTypingIncomplete = $state(false);
  let isTracing = $state(false);
  let activeStepIndex = $state(0);
  let isPlaying = $state(false);
  let isFullscreen = $state(false);
  let replayNonce = $state(0);

  let latestRequestId = 0;
  let hasMountedTrace = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let playInterval: ReturnType<typeof setInterval> | null = null;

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
      const result =
        mode === 'playground'
          ? await tracePlaygroundQuery(querySql)
          : await traceStudioQuery(querySql);

      if (reqId !== latestRequestId) return;

      if (result.kind === 'error') {
        const msg = result.errorMessage || '';
        const isParseIncomplete =
          !isManualRun &&
          (/Parser Error|syntax error|_setThrew|unexpected end/i.test(msg) || Boolean(lastValidTrace));

        if (isParseIncomplete && lastValidTrace) {
          trace = lastValidTrace;
          isTypingIncomplete = true;
        } else {
          isTypingIncomplete = false;
          trace = {
            ...result,
            errorMessage: msg.includes('_setThrew')
              ? 'SQL syntax is incomplete. Finish the clause or check table and column names.'
              : msg,
          };
        }
        return;
      }

      isTypingIncomplete = false;
      trace = result;
      lastValidTrace = result;
      activeStepIndex = Math.max(0, result.steps.length - 1);
      isPlaying = false;
    } catch (err: any) {
      if (reqId !== latestRequestId) return;
      const msg = err?.message || String(err);
      if (!isManualRun && lastValidTrace) {
        trace = lastValidTrace;
        isTypingIncomplete = true;
      } else {
        isTypingIncomplete = false;
        trace = {
          kind: 'error',
          sql: querySql,
          executionOrder: [],
          steps: [],
          errorMessage: msg.includes('_setThrew')
            ? 'SQL syntax is incomplete. Finish the clause or check table and column names.'
            : msg,
          executionTimeMs: 0,
        };
      }
    } finally {
      if (reqId === latestRequestId) {
        isTracing = false;
      }
    }
  }

  $effect(() => {
    const currentSql = sql;
    const _dbk = databaseKey;
    untrack(() => {
      if (debounceTimer) clearTimeout(debounceTimer);
      if (!hasMountedTrace) {
        hasMountedTrace = true;
        runTrace(currentSql, false);
        return;
      }
      debounceTimer = setTimeout(() => {
        runTrace(currentSql, false);
      }, 360);
    });

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  });

  $effect(() => {
    const trig = traceTrigger;
    if (trig > 0) {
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

  function startAutoplayFrom(startIndex: number) {
    stopAutoplay();
    if (!trace || trace.steps.length <= 1) return;
    activeStepIndex = startIndex;
    isPlaying = true;
    playInterval = setInterval(() => {
      if (!trace || activeStepIndex >= trace.steps.length - 1) {
        stopAutoplay();
        return;
      }
      activeStepIndex += 1;
    }, 1650);
  }

  function togglePlay() {
    if (isPlaying) {
      stopAutoplay();
      return;
    }
    const startIdx = !trace || activeStepIndex >= trace.steps.length - 1 ? 0 : activeStepIndex;
    startAutoplayFrom(startIdx);
  }

  function handleRewind() {
    startAutoplayFrom(0);
  }

  function handleSelectStep(idx: number) {
    stopAutoplay();
    activeStepIndex = idx;
  }

  function handleReplayStep() {
    stopAutoplay();
    replayNonce += 1;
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

  let prevStep = $derived(
    trace && activeStepIndex > 0 && activeStepIndex < trace.steps.length
      ? trace.steps[activeStepIndex - 1]
      : null
  );

  let activeScene = $derived(activeStep ? compileStepToScene(activeStep) : null);
  let prevScene = $derived(prevStep ? compileStepToScene(prevStep) : null);
</script>

{#snippet visualizerContent()}
  <div class="qv-shell {isFullscreen ? 'is-fs' : ''}">
    <!-- Header Bar -->
    <div class="qv-topbar">
      <div class="qv-top-left">
        <span class="qv-title">Query Visualizer</span>
        {#if isTracing}
          <span class="qv-meta qv-pulse">Tracing...</span>
        {:else if isTypingIncomplete}
          <span class="qv-typing">Typing — finish query to update</span>
        {:else if trace && trace.kind !== 'empty'}
          <span class="qv-meta">{trace.executionTimeMs} ms</span>
        {/if}
      </div>

      <button
        type="button"
        onclick={() => (isFullscreen = !isFullscreen)}
        class="qv-fs-btn"
      >
        {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
      </button>
    </div>

    {#if !trace || trace.kind === 'empty'}
      <div class="qv-empty">
        Write a SQL query in the editor above to see how DuckDB scans, joins, filters, and groups your tables.
      </div>
    {:else if trace.kind === 'error'}
      <div class="qv-error">
        <div class="qv-error-title">Query error</div>
        <div>{trace.errorMessage}</div>
      </div>
    {:else if activeStep && activeScene}
      <PipelineBar
        executionOrder={trace.executionOrder}
        steps={trace.steps}
        {activeStepIndex}
        onSelectStep={handleSelectStep}
        {isPlaying}
        onTogglePlay={togglePlay}
      />

      <!-- Narration + Active SQL Clause -->
      <div class="qv-narration">
        <div class="qv-nar-left">
          <div class="qv-nar-head">
            <span class="qv-step-badge">{activeStep.badge}</span>
            <h3 class="qv-step-title">{activeStep.title}</h3>
          </div>
          <p class="qv-step-desc">{activeStep.explanation}</p>
        </div>

        {#if activeStep.activeSqlClause}
          <code class="qv-sql-chip" title={activeStep.activeSqlClause}>
            {activeStep.activeSqlClause}
          </code>
        {/if}
      </div>

      <!-- Flat World-Space Animated Canvas -->
      <SceneCanvas
        frame={activeScene}
        prevFrame={prevScene}
        {replayNonce}
        {isFullscreen}
        onReplayStep={handleReplayStep}
      />
    {/if}
  </div>
{/snippet}

{#if isFullscreen}
  <div class="qv-modal-backdrop">
    {@render visualizerContent()}
  </div>
{:else}
  {@render visualizerContent()}
{/if}

<style>
  .qv-modal-backdrop {
    position: fixed;
    inset: 0;
    margin: 0 !important;
    z-index: 60;
    background: rgba(17, 24, 39, 0.72);
    padding: 12px;
    display: flex;
    flex-direction: column;
  }

  .qv-shell {
    display: flex;
    flex-direction: column;
    border-radius: 0;
    border: 3px solid #111827;
    background: #ffffff;
    box-shadow: 4px 4px 0 #111827;
    overflow: hidden;
  }
  .qv-shell.is-fs {
    height: 100%;
  }

  .qv-topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px;
    background: #f3efe6;
    border-bottom: 2px solid #111827;
  }
  .qv-top-left {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .qv-title {
    font-size: 12px;
    font-weight: 800;
    color: #111827;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    flex-shrink: 0;
  }
  .qv-meta {
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 11px;
    font-weight: 600;
    color: #4b5563;
    font-variant-numeric: tabular-nums;
  }
  .qv-pulse {
    animation: qvPulse 1.2s ease-in-out infinite;
  }
  @keyframes qvPulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.4; }
  }
  .qv-typing {
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 700;
    background: #fff9e6;
    border: 1.5px solid #d97706;
    color: #111827;
  }
  .qv-fs-btn {
    padding: 3px 10px;
    border-radius: 0;
    font-size: 11px;
    font-weight: 800;
    border: 2px solid #111827;
    background: #ffffff;
    color: #111827;
    box-shadow: 2px 2px 0 #111827;
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color 0.12s, transform 0.1s;
  }
  .qv-fs-btn:hover {
    background: #fec62e;
  }
  .qv-fs-btn:active {
    transform: translate(1px, 1px);
  }

  .qv-empty {
    padding: 40px 16px;
    text-align: center;
    font-size: 13px;
    color: #4b5563;
    background: #fbf9f1;
  }

  .qv-error {
    padding: 14px 16px;
    background: #fee2e2;
    color: #b91c1c;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 12px;
  }
  .qv-error-title {
    font-weight: 800;
    font-size: 11px;
    text-transform: uppercase;
    margin-bottom: 4px;
  }

  .qv-narration {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px;
    background: #fff9e6;
    border-bottom: 2px solid #111827;
  }
  .qv-nar-left {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }
  .qv-nar-head {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .qv-step-badge {
    padding: 1px 6px;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 10px;
    font-weight: 800;
    background: #111827;
    color: #fec62e;
    border: 1px solid #111827;
  }
  .qv-step-title {
    margin: 0;
    font-size: 13px;
    font-weight: 800;
    color: #111827;
  }
  .qv-step-desc {
    margin: 0;
    font-size: 12px;
    color: #111827;
    line-height: 1.4;
  }
  .qv-sql-chip {
    padding: 6px 10px;
    border-radius: 0;
    background: #0f172a;
    color: #f8fafc;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 11px;
    border: 2px solid #111827;
    border-left: 4px solid #fec62e;
    max-width: 380px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex-shrink: 0;
  }

  @media (max-width: 640px) {
    .qv-modal-backdrop {
      height: 100dvh;
      padding: env(safe-area-inset-top, 0px) 0 env(safe-area-inset-bottom, 0px) 0;
    }

    .qv-shell.is-fs {
      border-left: 0;
      border-right: 0;
      box-shadow: none;
    }

    .qv-topbar {
      padding: 7px 10px;
    }

    .qv-fs-btn {
      padding: 5px 10px;
      min-height: 30px;
    }

    .qv-narration {
      padding: 8px 10px;
      gap: 6px;
    }

    .qv-step-title {
      font-size: 12px;
    }

    .qv-step-desc {
      font-size: 11px;
    }

    .qv-sql-chip {
      width: 100%;
      max-width: 100%;
      overflow-x: auto;
      text-overflow: clip;
      font-size: 10.5px;
      padding: 5px 8px;
    }
  }
</style>
