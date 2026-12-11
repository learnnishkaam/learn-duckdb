<script lang="ts">
  import type { ClauseId, TraceStep } from '../../engine/queryTracer';

  interface Props {
    executionOrder: ClauseId[];
    steps: TraceStep[];
    activeStepIndex: number;
    onSelectStep: (index: number) => void;
    isPlaying: boolean;
    onTogglePlay: () => void;
  }

  let {
    executionOrder,
    steps,
    activeStepIndex,
    onSelectStep,
    isPlaying,
    onTogglePlay,
  }: Props = $props();

  function stepIndexForClause(clause: ClauseId): number {
    return steps.findIndex(s => s.id === clause);
  }

  let isAtEnd = $derived(steps.length > 0 && activeStepIndex >= steps.length - 1);
</script>

<div class="pb-bar">
  <div class="pb-clauses">
    <span class="pb-label">Execution order</span>
    {#each executionOrder as clause, idx}
      {@const targetIdx = stepIndexForClause(clause)}
      {@const isCurrent = targetIdx === activeStepIndex}
      {@const isPast = targetIdx !== -1 && targetIdx < activeStepIndex}
      {#if idx > 0}
        <span class="pb-sep" aria-hidden="true">→</span>
      {/if}
      <button
        type="button"
        disabled={targetIdx === -1}
        onclick={() => targetIdx !== -1 && onSelectStep(targetIdx)}
        class="pb-clause {isCurrent ? 'is-current' : isPast ? 'is-past' : ''}"
      >
        {clause}
      </button>
    {/each}
  </div>

  {#if steps.length > 1}
    <div class="pb-controls">
      <button
        type="button"
        disabled={activeStepIndex <= 0}
        onclick={() => onSelectStep(0)}
        class="pb-btn"
        title="Jump to start (original tables)"
      >
        Start
      </button>
      <button
        type="button"
        disabled={activeStepIndex <= 0}
        onclick={() => onSelectStep(Math.max(0, activeStepIndex - 1))}
        class="pb-btn"
        title="Previous step"
        aria-label="Previous step"
      >
        ←
      </button>
      <button
        type="button"
        onclick={onTogglePlay}
        class="pb-btn {isPlaying ? 'pb-pause' : 'pb-play'}"
        title={isPlaying ? 'Pause playback' : isAtEnd ? 'Rewind and play from start to end' : 'Play forward'}
      >
        {isPlaying ? 'Pause' : isAtEnd ? 'Rewind' : 'Play'}
      </button>
      <button
        type="button"
        disabled={isAtEnd}
        onclick={() => onSelectStep(Math.min(steps.length - 1, activeStepIndex + 1))}
        class="pb-btn"
        title="Next step"
        aria-label="Next step"
      >
        →
      </button>
      <button
        type="button"
        disabled={isAtEnd}
        onclick={() => onSelectStep(steps.length - 1)}
        class="pb-btn"
        title="Jump to end (final output)"
      >
        End
      </button>
    </div>
  {/if}
</div>

<style>
  .pb-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px;
    background: #ffffff;
    border-bottom: 2px solid #111827;
  }
  .pb-clauses {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
  }
  .pb-label {
    font-size: 11px;
    font-weight: 700;
    color: #4b5563;
    margin-right: 4px;
  }
  .pb-sep {
    color: #9ca3af;
    font-size: 11px;
    font-weight: 700;
    user-select: none;
  }
  .pb-clause {
    padding: 3px 8px;
    border-radius: 0;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 11px;
    font-weight: 700;
    border: 2px solid #d1d5db;
    background: #f3efe6;
    color: #4b5563;
    cursor: pointer;
    transition: background-color 0.12s, border-color 0.12s, color 0.12s;
  }
  .pb-clause:hover:not(:disabled) {
    border-color: #111827;
    color: #111827;
  }
  .pb-clause.is-past {
    background: #dcfce7;
    border-color: #15803d;
    color: #15803d;
  }
  .pb-clause.is-current {
    background: #fec62e;
    border-color: #111827;
    color: #111827;
    box-shadow: 2px 2px 0 #111827;
    font-weight: 800;
  }

  .pb-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
  }
  .pb-btn {
    padding: 3px 9px;
    border-radius: 0;
    font-size: 11px;
    font-weight: 700;
    border: 2px solid #111827;
    background: #ffffff;
    color: #111827;
    cursor: pointer;
    transition: background-color 0.12s, transform 0.1s;
  }
  .pb-btn:hover:not(:disabled) {
    background: #fff9e6;
  }
  .pb-btn:active:not(:disabled) {
    transform: translate(1px, 1px);
  }
  .pb-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
    border-color: #9ca3af;
  }
  .pb-play {
    background: #fec62e;
    color: #111827;
    box-shadow: 2px 2px 0 #111827;
    font-weight: 800;
  }
  .pb-play:hover:not(:disabled) {
    background: #e5b025;
  }
  .pb-pause {
    background: #fee2e2;
    color: #b91c1c;
    border-color: #111827;
    box-shadow: 2px 2px 0 #111827;
    font-weight: 800;
  }

  @media (max-width: 640px) {
    .pb-bar {
      padding: 8px 10px;
      gap: 8px;
    }

    .pb-clauses {
      width: 100%;
      flex-wrap: nowrap;
      overflow-x: auto;
      scrollbar-width: none;
      padding-bottom: 2px;
    }

    .pb-clauses::-webkit-scrollbar {
      display: none;
    }

    .pb-label {
      display: none;
    }

    .pb-clause {
      flex-shrink: 0;
      padding: 4px 8px;
      font-size: 10.5px;
    }

    .pb-controls {
      width: 100%;
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 5px;
    }

    .pb-btn {
      min-height: 32px;
      padding: 4px 6px;
      text-align: center;
      font-size: 11px;
    }
  }
</style>
