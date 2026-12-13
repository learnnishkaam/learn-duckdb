<script lang="ts">
  import Search from '@lucide/svelte/icons/search';
  import X from '@lucide/svelte/icons/x';
  import Maximize2 from '@lucide/svelte/icons/maximize-2';
  import Minimize2 from '@lucide/svelte/icons/minimize-2';
  import GitBranch from '@lucide/svelte/icons/git-branch';

  interface Props {
    mapSearch: string;
    isFullscreen: boolean;
    onSearchChange: (value: string) => void;
    onDepthPreset: (mode: 'collapse' | 'overview' | 'expand') => void;
    onToggleFullscreen: () => void;
  }

  let {
    mapSearch,
    isFullscreen,
    onSearchChange,
    onDepthPreset,
    onToggleFullscreen,
  }: Props = $props();
</script>

<div
  class="flex flex-wrap items-center justify-between gap-2.5 border-b-2 border-ink bg-[#f3efe6] px-3 py-2.5"
>
  <div class="flex min-w-0 items-center gap-2">
    <span
      class="inline-flex h-7 w-7 shrink-0 items-center justify-center border-2 border-ink bg-duck text-ink shadow-[2px_2px_0_#111827]"
    >
      <GitBranch size={15} />
    </span>
    <div class="min-w-0">
      <h3 class="m-0 text-[13px] font-extrabold uppercase tracking-tight text-ink">
        Interactive SQL &amp; DuckDB Mind Map
      </h3>
      <p class="mt-0.5 hidden font-mono text-[10px] text-ink-muted sm:block">
        DQL · DDL · DML · Regex · Dates · Window · Nested Types — click branches to expand, click nodes to inspect
      </p>
    </div>
  </div>

  <div class="flex w-full flex-wrap items-center gap-2 sm:w-auto">
    <div class="relative flex h-7 w-full items-center sm:w-[215px]">
      <span
        class="pointer-events-none absolute left-2 inline-flex items-center text-ink-muted"
        aria-hidden="true"
      >
        <Search size={13} />
      </span>
      <input
        type="text"
        value={mapSearch}
        oninput={(e) => onSearchChange(e.currentTarget.value)}
        placeholder="Filter (regex, ddl, join)..."
        aria-label="Filter SQL Mind Map nodes"
        class="h-full w-full border-2 border-ink bg-surface pl-7 pr-6 font-mono text-[11px] text-ink outline-none focus:bg-[#fffef8]"
      />
      {#if mapSearch}
        <button
          type="button"
          onclick={() => onSearchChange('')}
          aria-label="Clear mind map filter"
          class="absolute right-1.5 inline-flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
        >
          <X size={12} />
        </button>
      {/if}
    </div>

    <div class="inline-flex flex-1 items-center border-2 border-ink bg-surface shadow-[2px_2px_0_#111827] sm:flex-none">
      <button
        type="button"
        onclick={() => onDepthPreset('collapse')}
        title="Collapse to top-level sublanguages"
        class="flex-1 border-r border-ink/20 bg-surface px-2.5 py-1 font-mono text-[11px] font-bold text-ink transition-colors hover:bg-duck cursor-pointer sm:flex-none"
      >
        Topics
      </button>
      <button
        type="button"
        onclick={() => onDepthPreset('overview')}
        title="Balanced overview (Groups)"
        class="flex-1 border-r border-ink/20 bg-surface px-2.5 py-1 font-mono text-[11px] font-bold text-ink transition-colors hover:bg-duck cursor-pointer sm:flex-none"
      >
        Overview
      </button>
      <button
        type="button"
        onclick={() => onDepthPreset('expand')}
        title="Expand every clause and method"
        class="flex-1 bg-surface px-2.5 py-1 font-mono text-[11px] font-bold text-ink transition-colors hover:bg-duck cursor-pointer sm:flex-none"
      >
        Expand All
      </button>
    </div>

    <button
      type="button"
      onclick={onToggleFullscreen}
      title={isFullscreen ? 'Exit Fullscreen (Esc)' : 'Fullscreen Mind Map'}
      class="inline-flex items-center gap-1 border-2 border-ink bg-surface px-2.5 py-1 font-mono text-[11px] font-bold text-ink shadow-[2px_2px_0_#111827] transition-colors hover:bg-duck cursor-pointer"
    >
      {#if isFullscreen}
        <Minimize2 size={12} />
        <span>Exit</span>
      {:else}
        <Maximize2 size={12} />
        <span>Fullscreen</span>
      {/if}
    </button>
  </div>
</div>
