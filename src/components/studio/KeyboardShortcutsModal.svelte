<script lang="ts">
  import Keyboard from '@lucide/svelte/icons/keyboard';
  import X from '@lucide/svelte/icons/x';

  interface Props {
    isOpen: boolean;
    onClose: () => void;
  }

  let { isOpen, onClose }: Props = $props();

  const SHORTCUTS = [
    { keys: ['Shift', 'Enter'], desc: 'Run SQL query without checking answer' },
    { keys: ['Ctrl', 'Enter'], desc: 'Run SQL & Check Answer against solution (Mac: ⌘ + Enter)' },
    { keys: ['Esc'], desc: 'Unfocus code editor / Close dialogs' },
    { keys: ['Alt', '→'], desc: 'Go to Next Exercise' },
    { keys: ['Alt', '←'], desc: 'Go to Previous Exercise' },
    { keys: ['Ctrl', 'B'], desc: 'Toggle Curriculum Sidebar (Mac: ⌘ + B)' },
    { keys: ['Alt', 'Shift', 'F'], desc: 'Prettify & Format SQL Query (or Alt + F)' },
    { keys: ['Alt', 'H'], desc: 'Reveal Next Hint' },
    { keys: ['?'], desc: 'Toggle this Shortcuts Guide' },
  ];

  function handleWindowKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape' && isOpen) {
      onClose();
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

{#if isOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    onclick={onClose}
    class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink/50 backdrop-blur-xs"
  >
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      onclick={(e) => e.stopPropagation()}
      class="w-full max-w-md bg-white border-3 border-ink shadow-brutal-lg flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-dialog-title"
      tabindex="-1"
    >
      <!-- Header -->
      <div class="flex items-center justify-between px-4 py-3 bg-duck border-b-2 border-ink">
        <div
          class="flex items-center gap-2 font-black text-sm uppercase tracking-wider text-ink"
          id="shortcuts-dialog-title"
        >
          <Keyboard size={18} />
          <span>Keyboard Shortcuts</span>
        </div>
        <button
          type="button"
          onclick={onClose}
          class="p-1 hover:bg-ink hover:text-white border border-ink transition-colors cursor-pointer"
          aria-label="Close keyboard shortcuts dialog"
        >
          <X size={16} />
        </button>
      </div>

      <!-- Shortcuts list -->
      <div class="p-4 space-y-2.5 divide-y divide-slate-100 text-xs">
        {#each SHORTCUTS as item}
          <div class="flex items-center justify-between pt-2 first:pt-0">
            <span class="text-slate-700 font-medium">{item.desc}</span>
            <div class="flex items-center gap-1 shrink-0 ml-3">
              {#each item.keys as k}
                <kbd class="px-2 py-0.5 bg-slate-100 border-2 border-ink font-mono text-[11px] font-bold shadow-brutal-xs text-ink">
                  {k}
                </kbd>
              {/each}
            </div>
          </div>
        {/each}
      </div>

      <!-- Footer -->
      <div class="px-4 py-2.5 bg-slate-50 border-t-2 border-ink flex items-center justify-between">
        <span class="text-[11px] text-ink-muted">
          Press <kbd class="font-mono font-bold bg-white px-1 border border-ink/40">?</kbd> anytime to open
        </span>
        <button
          type="button"
          onclick={onClose}
          class="px-3 py-1 bg-ink text-white font-bold text-xs border border-ink shadow-brutal-sm hover:bg-slate-800 transition-colors cursor-pointer"
        >
          Got it (Esc)
        </button>
      </div>
    </div>
  </div>
{/if}
