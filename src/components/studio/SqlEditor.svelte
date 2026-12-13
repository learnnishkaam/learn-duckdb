<script lang="ts">
  import { keymap } from '@codemirror/view';
  import { Prec } from '@codemirror/state';
  import Play from '@lucide/svelte/icons/play';
  import CheckCircle2 from '@lucide/svelte/icons/check-circle-2';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import Lightbulb from '@lucide/svelte/icons/lightbulb';
  import Eye from '@lucide/svelte/icons/eye';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import Wand2 from '@lucide/svelte/icons/wand-2';
  import CodeMirrorSql from '../common/CodeMirrorSql.svelte';
  import { formatSql } from '../../utils/sqlFormatter';

  interface Props {
    value: string;
    onChange: (val: string) => void;
    onRun: () => void;
    onCheck?: () => void;
    onNext?: () => void;
    hasNext?: boolean;
    onPrev?: () => void;
    hasPrev?: boolean;
    onToggleSidebar?: () => void;
    onReset: () => void;
    onHint?: () => void;
    onShowSolution?: () => void;
    hintCount?: number;
    maxHints?: number;
    isChecking?: boolean;
    isRunning: boolean;
    isPlayground?: boolean;
  }

  let {
    value,
    onChange,
    onRun,
    onCheck,
    onNext,
    hasNext = false,
    onPrev,
    onToggleSidebar,
    onReset,
    onHint,
    onShowSolution,
    hintCount = 0,
    maxHints = 0,
    isChecking = false,
    isRunning,
    isPlayground = false,
  }: Props = $props();

  const safeValue = $derived(typeof value === 'string' ? value : '');

  function handleFormat() {
    if (!safeValue.trim()) return;
    const formatted = formatSql(safeValue);
    onChange(formatted);
  }

  function handleExecute() {
    if (onCheck) {
      onCheck();
    } else {
      onRun();
    }
  }

  // Intercept shortcuts inside CodeMirror with highest precedence so they never get swallowed by editor defaults
  const keymapExtension = Prec.highest(
    keymap.of([
      {
        key: 'Shift-Enter',
        run: () => {
          onRun();
          return true;
        },
      },
      {
        key: 'Escape',
        run: (view) => {
          view.contentDOM.blur();
          return true;
        },
      },
      {
        key: 'Ctrl-Enter',
        run: () => {
          handleExecute();
          return true;
        },
      },
      {
        key: 'Mod-Enter',
        run: () => {
          handleExecute();
          return true;
        },
      },
      {
        key: 'Alt-Shift-f',
        run: () => {
          handleFormat();
          return true;
        },
      },
      {
        key: 'Alt-Shift-F',
        run: () => {
          handleFormat();
          return true;
        },
      },
      {
        key: 'Alt-f',
        run: () => {
          handleFormat();
          return true;
        },
      },
      {
        key: 'Mod-b',
        run: () => {
          onToggleSidebar?.();
          return true;
        },
      },
      {
        key: 'Ctrl-b',
        run: () => {
          onToggleSidebar?.();
          return true;
        },
      },
      {
        key: 'Alt-ArrowRight',
        run: () => {
          onNext?.();
          return true;
        },
      },
      {
        key: 'Alt-ArrowLeft',
        run: () => {
          onPrev?.();
          return true;
        },
      },
      {
        key: 'Alt-h',
        run: () => {
          onHint?.();
          return true;
        },
      },
      {
        key: 'Alt-H',
        run: () => {
          onHint?.();
          return true;
        },
      },
    ])
  );

  function handleKeyDown(e: KeyboardEvent) {
    if (e.shiftKey && !e.metaKey && !e.ctrlKey && e.key === 'Enter') {
      e.preventDefault();
      onRun();
    } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      handleExecute();
    } else if (e.key === 'Escape') {
      (document.activeElement as HTMLElement)?.blur();
    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'B' || e.code === 'KeyB')) {
      e.preventDefault();
      onToggleSidebar?.();
    } else if (e.altKey && (e.key === 'f' || e.key === 'F' || e.code === 'KeyF')) {
      e.preventDefault();
      handleFormat();
    } else if (e.altKey && (e.key === 'ArrowLeft' || e.code === 'ArrowLeft')) {
      e.preventDefault();
      onPrev?.();
    } else if (e.altKey && (e.key === 'ArrowRight' || e.code === 'ArrowRight')) {
      e.preventDefault();
      onNext?.();
    } else if (e.altKey && (e.key === 'h' || e.key === 'H' || e.code === 'KeyH')) {
      e.preventDefault();
      onHint?.();
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="flex flex-col border-3 border-ink bg-code-bg rounded-none shadow-brutal overflow-hidden h-[460px] lg:h-[500px] shrink-0"
  onkeydown={handleKeyDown}
>
  <!-- Editor Toolbar -->
  <div class="flex items-center justify-between px-3 sm:px-4 py-2 sm:py-2.5 bg-[#1E293B] border-b-2 border-code-border text-white text-xs select-none">
    <div class="flex items-center gap-2">
      <div class="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-red-500 border border-black/20"></div>
      <div class="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-yellow-500 border border-black/20"></div>
      <div class="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-green-500 border border-black/20"></div>
      <span class="font-mono text-[11px] sm:text-xs text-slate-400 ml-1 sm:ml-2 truncate">
        {isPlayground ? 'playground.sql (DuckDB)' : 'editor.sql (DuckDB)'}
      </span>
    </div>
    <div class="hidden md:flex items-center gap-2.5 text-slate-400 font-mono text-[11px]">
      <span>
        Run:{' '}
        <kbd class="bg-slate-700 text-slate-200 px-1.5 py-0.5 rounded border border-slate-600">
          Shift+Enter
        </kbd>
      </span>
      {#if !isPlayground}
        <span>
          Check:{' '}
          <kbd class="bg-slate-700 text-slate-200 px-1.5 py-0.5 rounded border border-slate-600">
            Ctrl+Enter
          </kbd>
        </span>
      {/if}
      <span>
        Format:{' '}
        <kbd class="bg-slate-700 text-slate-200 px-1.5 py-0.5 rounded border border-slate-600">
          Alt+F
        </kbd>
      </span>
      {#if !isPlayground}
        <span>
          Prev:{' '}
          <kbd class="bg-slate-700 text-slate-200 px-1.5 py-0.5 rounded border border-slate-600">
            Alt+←
          </kbd>
        </span>
        <span>
          Next:{' '}
          <kbd class="bg-slate-700 text-slate-200 px-1.5 py-0.5 rounded border border-slate-600">
            Alt+→
          </kbd>
        </span>
      {/if}
    </div>
  </div>

  <!-- CodeMirror Surface -->
  <div class="flex-1 overflow-auto text-xs sm:text-sm font-mono min-h-[300px]">
    <CodeMirrorSql
      value={safeValue}
      {onChange}
      extensions={[keymapExtension]}
      className="h-full"
      height="100%"
    />
  </div>

  <!-- Action Footer Buttons -->
  <div class="p-2.5 sm:p-3 bg-[#131C2E] border-t-2 border-code-border flex flex-wrap items-center justify-between gap-2">
    <div class="flex flex-wrap items-center gap-1.5 sm:gap-2">
      {#if !isPlayground && onCheck}
        <button
          type="button"
          data-sound="none"
          onclick={onCheck}
          disabled={isChecking || isRunning || !safeValue.trim()}
          title="Check answer against exercise solution (Ctrl+Enter)"
          class="flex items-center gap-1.5 px-3 sm:px-4 py-1.5 sm:py-2 bg-duck text-ink font-bold border-2 border-ink shadow-brutal-sm hover:bg-duck-hover active:translate-x-0.5 active:translate-y-0.5 transition-all text-xs disabled:opacity-50 cursor-pointer"
        >
          <CheckCircle2 size={14} class="shrink-0" />
          <span>{isChecking ? 'Checking...' : 'Check Answer'}</span>
        </button>
      {/if}

      <button
        type="button"
        data-sound="none"
        onclick={onRun}
        disabled={isRunning || isChecking || !safeValue.trim()}
        title={isPlayground ? 'Execute SQL query (Ctrl+Enter)' : 'Run query without validating'}
        class={`flex items-center gap-1.5 px-3 sm:px-4 py-1.5 sm:py-2 font-bold border-2 border-ink shadow-brutal-sm active:translate-x-0.5 active:translate-y-0.5 transition-all text-xs disabled:opacity-50 cursor-pointer ${
          isPlayground
            ? 'bg-duck text-ink hover:bg-duck-hover'
            : 'bg-surface-card text-ink hover:bg-surface-muted'
        }`}
      >
        <Play size={13} class="fill-ink shrink-0" />
        <span>{isRunning ? 'Running...' : 'Run Query'}</span>
      </button>

      {#if hasNext && onNext}
        <button
          type="button"
          onclick={onNext}
          title="Next Exercise (Shortcut: Alt+→)"
          class="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 bg-emerald-400 text-ink font-bold border-2 border-ink shadow-brutal-sm hover:bg-emerald-300 active:translate-x-0.5 active:translate-y-0.5 transition-all text-xs cursor-pointer"
        >
          <span>Next</span>
          <kbd class="hidden sm:inline-block bg-emerald-600/30 text-emerald-950 px-1 py-0.2 rounded text-[10px] font-mono border border-emerald-600/40">
            Alt+→
          </kbd>
          <ArrowRight size={13} />
        </button>
      {/if}
    </div>

    <div class="flex items-center gap-1.5 sm:gap-2">
      {#if maxHints > 0 && hintCount < maxHints}
        <button
          type="button"
          data-sound="none"
          onclick={onHint}
          class="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 bg-slate-800 text-slate-200 border border-slate-600 hover:bg-slate-700 text-xs font-mono rounded-none cursor-pointer"
        >
          <Lightbulb size={13} class="text-yellow-400 shrink-0" />
          <span>Hint ({hintCount}/{maxHints})</span>
        </button>
      {/if}

      {#if maxHints > 0 && hintCount >= maxHints}
        <button
          type="button"
          onclick={onShowSolution}
          class="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 bg-slate-800 text-yellow-300 border border-yellow-600 hover:bg-slate-700 text-xs font-mono rounded-none cursor-pointer"
        >
          <Eye size={13} class="shrink-0" />
          <span>Solution</span>
        </button>
      {/if}

      <button
        type="button"
        data-sound="tick"
        onclick={handleFormat}
        disabled={!safeValue.trim()}
        title="Prettify SQL (Alt+Shift+F or Alt+F)"
        class="p-1.5 text-slate-400 hover:text-white transition-colors disabled:opacity-30 cursor-pointer"
      >
        <Wand2 size={15} />
      </button>

      <button
        type="button"
        data-sound="tick"
        onclick={onReset}
        title="Reset code"
        class="p-1.5 text-slate-400 hover:text-white transition-colors cursor-pointer"
      >
        <RotateCcw size={15} />
      </button>
    </div>
  </div>
</div>
