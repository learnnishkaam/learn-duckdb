<script lang="ts">
  import type { TraceStep } from './tracer';

  interface Props {
    steps: TraceStep[];
    activeStepIndex: number;
    onSelectStep: (index: number) => void;
    isPlaying: boolean;
    onTogglePlay: () => void;
  }

  let {
    steps,
    activeStepIndex,
    onSelectStep,
    isPlaying,
    onTogglePlay,
  }: Props = $props();

  interface StageGroup {
    label: string;
    startIndex: number;
    endIndex: number;
    stepIndices: number[];
  }

  let stageGroups = $derived.by<StageGroup[]>(() => {
    if (!steps.some(s => Boolean(s.stageLabel))) return [];
    const groups: StageGroup[] = [];
    steps.forEach((st, idx) => {
      const lbl = st.stageLabel || 'Query';
      const last = groups[groups.length - 1];
      if (last && last.label === lbl) {
        last.endIndex = idx;
        last.stepIndices.push(idx);
      } else {
        groups.push({ label: lbl, startIndex: idx, endIndex: idx, stepIndices: [idx] });
      }
    });
    return groups;
  });

  let activeStageGroup = $derived.by<StageGroup | null>(() => {
    if (stageGroups.length === 0) return null;
    return (
      stageGroups.find(g => activeStepIndex >= g.startIndex && activeStepIndex <= g.endIndex) ??
      stageGroups[0]
    );
  });

  let isAtEnd = $derived(steps.length > 0 && activeStepIndex >= steps.length - 1);
</script>

<div class="flex flex-wrap items-center justify-between gap-2 border-b-2 border-ink bg-surface px-3 py-2">
  <div class="flex min-w-0 flex-1 flex-col gap-1.5">
    {#if stageGroups.length > 1 && activeStageGroup}
      <div class="flex flex-wrap items-center gap-1 border-b border-dashed border-ink/20 pb-1.5">
        <span class="mr-1 font-sans text-[11px] font-extrabold text-ink-muted">CTE pipeline</span>
        {#each stageGroups as grp, gIdx}
          {@const isCurrentStage = grp.label === activeStageGroup.label}
          {@const isPastStage = grp.endIndex < activeStepIndex}
          {#if gIdx > 0}
            <span class="text-[11px] text-slate-400 select-none" aria-hidden="true">→</span>
          {/if}
          <button
            type="button"
            onclick={() => onSelectStep(grp.endIndex)}
            title={`Jump to ${grp.label} (${grp.stepIndices.length} step${grp.stepIndices.length === 1 ? '' : 's'})`}
            class="inline-flex items-center gap-1 border-2 px-2 py-0.5 font-mono text-[11px] font-extrabold transition-colors cursor-pointer {isCurrentStage
              ? 'border-ink bg-ink text-duck shadow-[2px_2px_0_#fec62e]'
              : isPastStage
              ? 'border-emerald-700 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
              : 'border-slate-300 bg-[#f3efe6] text-ink-muted hover:border-ink hover:text-ink'}"
          >
            {grp.label}
            {#if grp.stepIndices.length > 1}
              <span class="border border-current/35 px-1 text-[9.5px] opacity-85">
                {grp.stepIndices.length}
              </span>
            {/if}
          </button>
        {/each}
      </div>

      <div class="flex flex-wrap items-center gap-1">
        <span class="mr-1 font-sans text-[11px] font-extrabold text-ink-muted">Execution order</span>
        {#each activeStageGroup.stepIndices as stepIdx, localIdx}
          {@const clause = steps[stepIdx].id}
          {@const isCurrent = stepIdx === activeStepIndex}
          {@const isPast = stepIdx < activeStepIndex}
          {#if localIdx > 0}
            <span class="text-[11px] text-slate-400 select-none" aria-hidden="true">→</span>
          {/if}
          <button
            type="button"
            onclick={() => onSelectStep(stepIdx)}
            class="border-2 px-2 py-0.5 font-mono text-[11px] font-extrabold transition-colors cursor-pointer {isCurrent
              ? 'border-ink bg-duck text-ink shadow-[2px_2px_0_#111827]'
              : isPast
              ? 'border-emerald-700 bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
              : 'border-slate-300 bg-surface text-ink-muted hover:border-ink hover:text-ink'}"
          >
            {clause}
          </button>
        {/each}
      </div>
    {:else}
      <div class="flex flex-wrap items-center gap-1">
        <span class="mr-1 font-sans text-[11px] font-extrabold text-ink-muted">Execution order</span>
        {#each steps as st, idx}
          {@const isCurrent = idx === activeStepIndex}
          {@const isPast = idx < activeStepIndex}
          {#if idx > 0}
            <span class="text-[11px] text-slate-400 select-none" aria-hidden="true">→</span>
          {/if}
          <button
            type="button"
            onclick={() => onSelectStep(idx)}
            class="border-2 px-2 py-0.5 font-mono text-[11px] font-extrabold transition-colors cursor-pointer {isCurrent
              ? 'border-ink bg-duck text-ink shadow-[2px_2px_0_#111827]'
              : isPast
              ? 'border-emerald-700 bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
              : 'border-slate-300 bg-surface text-ink-muted hover:border-ink hover:text-ink'}"
          >
            {st.id}
          </button>
        {/each}
      </div>
    {/if}
  </div>

  {#if steps.length > 1}
    <div class="flex shrink-0 items-center gap-1">
      <button
        type="button"
        disabled={activeStepIndex <= 0}
        onclick={() => onSelectStep(0)}
        title="Jump to start (original tables)"
        class="border-2 border-ink bg-surface px-2 py-0.5 font-mono text-[11px] font-extrabold text-ink shadow-[2px_2px_0_#111827] transition-colors hover:bg-duck disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none cursor-pointer"
      >
        Start
      </button>
      <button
        type="button"
        disabled={activeStepIndex <= 0}
        onclick={() => onSelectStep(Math.max(0, activeStepIndex - 1))}
        title="Previous step"
        aria-label="Previous step"
        class="border-2 border-ink bg-surface px-2 py-0.5 font-mono text-[11px] font-extrabold text-ink shadow-[2px_2px_0_#111827] transition-colors hover:bg-duck disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none cursor-pointer"
      >
        ←
      </button>
      <button
        type="button"
        onclick={onTogglePlay}
        title={isPlaying ? 'Pause playback' : isAtEnd ? 'Rewind and play from start to end' : 'Play forward'}
        class="border-2 border-ink px-2.5 py-0.5 font-mono text-[11px] font-extrabold shadow-[2px_2px_0_#111827] transition-colors cursor-pointer {isPlaying
          ? 'bg-amber-600 text-surface hover:bg-amber-700'
          : 'bg-duck text-ink hover:bg-[#eab308]'}"
      >
        {isPlaying ? 'Pause' : isAtEnd ? 'Rewind' : 'Play'}
      </button>
      <button
        type="button"
        disabled={isAtEnd}
        onclick={() => onSelectStep(Math.min(steps.length - 1, activeStepIndex + 1))}
        title="Next step"
        aria-label="Next step"
        class="border-2 border-ink bg-surface px-2 py-0.5 font-mono text-[11px] font-extrabold text-ink shadow-[2px_2px_0_#111827] transition-colors hover:bg-duck disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none cursor-pointer"
      >
        →
      </button>
      <button
        type="button"
        disabled={isAtEnd}
        onclick={() => onSelectStep(steps.length - 1)}
        title="Jump to end (final output)"
        class="border-2 border-ink bg-surface px-2 py-0.5 font-mono text-[11px] font-extrabold text-ink shadow-[2px_2px_0_#111827] transition-colors hover:bg-duck disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none cursor-pointer"
      >
        End
      </button>
    </div>
  {/if}
</div>
