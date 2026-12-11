<script module lang="ts">
  export type AppMode = 'exercises' | 'playground' | 'cheatsheet';
</script>

<script lang="ts">
  import BookOpen from '@lucide/svelte/icons/book-open';
  import Zap from '@lucide/svelte/icons/zap';
  import FileText from '@lucide/svelte/icons/file-text';

  interface Props {
    currentMode: AppMode;
    onSelectMode: (mode: AppMode) => void;
  }

  let { currentMode, onSelectMode }: Props = $props();

  const MODE_TABS = [
    {
      id: 'exercises' as const,
      label: 'Exercises',
      title: 'Interactive SQL Exercises',
      icon: BookOpen,
      labelClass: 'hidden sm:inline',
    },
    {
      id: 'cheatsheet' as const,
      label: 'Cheat Sheet',
      title: 'DuckDB SQL Cheat Sheet & Reference',
      icon: FileText,
      labelClass: 'hidden sm:inline',
    },
    {
      id: 'playground' as const,
      label: 'Playground',
      title: 'Analytical DuckDB SQL Playground',
      icon: Zap,
      labelClass: 'hidden xs:inline',
    },
  ];
</script>

<div
  class="h-8 inline-flex items-center border-2 border-ink bg-white p-0.5 text-xs font-bold shrink-0 shadow-brutal-xs"
  role="tablist"
  aria-label="Application View Mode"
>
  {#each MODE_TABS as tab (tab.id)}
    {@const isActive = currentMode === tab.id}
    {@const Icon = tab.icon}
    <button
      type="button"
      role="tab"
      aria-selected={isActive}
      onclick={() => {
        if (!isActive) onSelectMode(tab.id);
      }}
      class={`h-full inline-flex items-center justify-center gap-1 px-2 sm:px-2.5 text-xs leading-none transition-colors ${
        isActive
          ? 'bg-duck text-ink border border-ink shadow-brutal-xs font-black cursor-default'
          : 'text-ink-muted hover:text-ink hover:bg-slate-100 cursor-pointer font-bold'
      }`}
      title={tab.title}
    >
      <Icon size={13} class="shrink-0" />
      <span class={tab.labelClass}>{tab.label}</span>
    </button>
  {/each}
</div>
