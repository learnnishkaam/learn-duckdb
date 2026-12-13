<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import {
    DUCKDB_CLI_COMMANDS,
    DUCKDB_DATA_TYPES,
    DUCKDB_EXTENSIONS,
    PRINTF_SPECIFIERS,
    REGEX_SPECIFIERS,
    STRFTIME_SPECIFIERS,
  } from '../../data/duckdbCheatSheetData';

  export type ReferenceKind = 'strftime' | 'printf' | 'regex' | 'types' | 'cli' | 'extensions';

  interface Props {
    kind: ReferenceKind;
    copiedId: string | null;
    onCopy: (text: string, id: string) => void;
  }

  let { kind, copiedId, onCopy }: Props = $props();

  interface DrawerItem {
    copyId: string;
    copyText: string;
    badge: string;
    badgeDark?: boolean;
    metaTag?: string;
    metaParen?: string;
    title: string;
    subtitlePrefix?: string;
    subtitleValue: string;
    inlineHeader?: boolean;
  }

  interface DrawerConfig {
    copyHint: string;
    items: DrawerItem[];
  }

  const config = $derived.by<DrawerConfig>(() => {
    switch (kind) {
      case 'strftime':
        return {
          copyHint: 'Click code to copy',
          items: STRFTIME_SPECIFIERS.map(s => ({
            copyId: `spec-${s.code}`,
            copyText: s.code,
            badge: s.code,
            title: s.meaning,
            subtitlePrefix: 'Example:',
            subtitleValue: s.example,
            inlineHeader: true,
          })),
        };
      case 'printf':
        return {
          copyHint: 'Click code to copy',
          items: PRINTF_SPECIFIERS.map(s => ({
            copyId: `spec-${s.code}`,
            copyText: s.code,
            badge: s.code,
            title: s.meaning,
            subtitleValue: s.example,
            inlineHeader: true,
          })),
        };
      case 'regex':
        return {
          copyHint: 'Click code to copy',
          items: REGEX_SPECIFIERS.map(s => ({
            copyId: `spec-${s.code}`,
            copyText: s.code,
            badge: s.code,
            title: s.meaning,
            subtitleValue: s.example,
            inlineHeader: true,
          })),
        };
      case 'types':
        return {
          copyHint: 'Click type to copy',
          items: DUCKDB_DATA_TYPES.map(dt => ({
            copyId: `type-${dt.name}`,
            copyText: dt.name,
            badge: dt.name,
            metaParen: dt.storageSize,
            title: dt.description,
            subtitlePrefix: 'Ex:',
            subtitleValue: dt.exampleValue,
          })),
        };
      case 'cli':
        return {
          copyHint: 'Click command to copy',
          items: DUCKDB_CLI_COMMANDS.map(cmd => ({
            copyId: `cli-${cmd.command}`,
            copyText: cmd.command,
            badge: cmd.command,
            badgeDark: true,
            metaTag: cmd.category,
            title: cmd.description,
            subtitlePrefix: 'Usage:',
            subtitleValue: cmd.example,
          })),
        };
      case 'extensions':
        return {
          copyHint: 'Click install command to copy',
          items: DUCKDB_EXTENSIONS.map(ext => ({
            copyId: `ext-${ext.name}`,
            copyText: ext.installCommand,
            badge: ext.name,
            metaTag: ext.category,
            title: ext.description,
            subtitlePrefix: 'Install:',
            subtitleValue: ext.installCommand,
          })),
        };
    }
  });
</script>

<div class="p-3 sm:p-5">
  <div class="mb-3 flex items-center justify-between font-sans text-xs text-ink-muted">
    <span>
      {#if kind === 'strftime'}
        Pass these format codes to <code class="font-mono font-bold text-ink">strftime(date, '%format')</code> or <code class="font-mono font-bold text-ink">strptime(str, '%format')</code>:
      {:else if kind === 'printf'}
        Pass these format specifiers to <code class="font-mono font-bold text-ink">printf(format, args...)</code> or <code class="font-mono font-bold text-ink">format()</code>:
      {:else if kind === 'regex'}
        Patterns and flags used in <code class="font-mono font-bold text-ink">regexp_extract()</code>, <code class="font-mono font-bold text-ink">regexp_replace()</code>, and <code class="font-mono font-bold text-ink">regexp_matches()</code>:
      {:else if kind === 'types'}
        Native DuckDB data types for table schemas, <code class="font-mono font-bold text-ink">::TYPE</code> casts, and <code class="font-mono font-bold text-ink">TRY_CAST()</code>:
      {:else if kind === 'cli'}
        Terminal dot-commands, engine pragmas, and execution settings:
      {:else}
        Official and community extensions for cloud lakes, GIS, vector search, and databases:
      {/if}
    </span>
    <span class="font-mono text-[10px] font-bold text-duck-dark">{config.copyHint}</span>
  </div>

  <div class="grid grid-cols-1 gap-2 sm:gap-3 md:grid-cols-2 lg:grid-cols-3">
    {#each config.items as item (item.copyId)}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        onclick={() => onCopy(item.copyText, item.copyId)}
        class="group flex cursor-pointer items-center justify-between border-2 border-ink bg-[#FFFDF8] p-2.5 transition-all hover:bg-duck-light hover:shadow-brutal-xs"
      >
        <div class="min-w-0 flex-1 pr-2">
          <div class="flex min-w-0 items-center gap-2">
            <span
              class="shrink-0 border border-ink px-1.5 py-0.5 font-mono text-xs font-black {item.badgeDark
                ? 'bg-slate-900 text-duck'
                : 'bg-duck text-ink'}"
            >
              {item.badge}
            </span>
            {#if item.metaParen}
              <span class="shrink-0 font-mono text-[10px] text-ink-muted">({item.metaParen})</span>
            {/if}
            {#if item.metaTag}
              <span class="shrink-0 border border-ink/20 bg-white px-1 font-mono text-[10px] uppercase text-ink-muted">
                {item.metaTag}
              </span>
            {/if}
            {#if item.inlineHeader}
              <div
                class="flex-1 overflow-x-auto whitespace-nowrap text-xs font-bold text-ink scrollbar-none"
                title={item.title}
              >
                {item.title}
              </div>
            {/if}
          </div>

          {#if !item.inlineHeader}
            <div
              class="mt-1 overflow-x-auto whitespace-nowrap text-xs font-medium text-ink scrollbar-none"
              title={item.title}
            >
              {item.title}
            </div>
          {/if}

          <div
            class="mt-1 overflow-x-auto whitespace-nowrap font-mono text-[10px] text-ink-muted scrollbar-none"
            title={item.subtitleValue}
          >
            {#if item.subtitlePrefix}
              {item.subtitlePrefix} <span class="font-semibold text-ink">{item.subtitleValue}</span>
            {:else}
              {item.subtitleValue}
            {/if}
          </div>
        </div>

        <div class="shrink-0 text-ink-muted group-hover:text-ink">
          {#if copiedId === item.copyId}
            <Check size={14} class="stroke-[3] text-emerald-600" />
          {:else}
            <Copy size={13} />
          {/if}
        </div>
      </div>
    {/each}
  </div>
</div>
