<script lang="ts">
  import Minus from '@lucide/svelte/icons/minus';
  import Square from '@lucide/svelte/icons/square';
  import X from '@lucide/svelte/icons/x';
  import Settings from '@lucide/svelte/icons/settings';
  import { isTauriDesktop } from '../../utils/tauriDesktop';

  interface Props {
    onOpenSettings?: () => void;
    hasUpdate?: boolean;
  }

  let { onOpenSettings, hasUpdate = false }: Props = $props();

  const isTauri = isTauriDesktop();

  interface TauriWindow extends Window {
    __TAURI_INTERNALS__?: {
      invoke: (cmd: string, args: { label: string }) => Promise<void>;
    };
  }

  function invokeWindow(cmd: 'minimize' | 'toggle_maximize' | 'close') {
    const internals = (window as TauriWindow).__TAURI_INTERNALS__;
    internals?.invoke(`plugin:window|${cmd}`, { label: 'main' }).catch(() => {});
  }
</script>

<div class="flex items-center shrink-0">
  {#if onOpenSettings}
    <button
      type="button"
      onclick={onOpenSettings}
      class="relative w-8 h-8 inline-flex items-center justify-center bg-surface-card hover:bg-duck text-ink border-2 border-ink shadow-brutal-xs active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer shrink-0"
      title={hasUpdate ? 'Settings (Stable update available)' : 'Settings'}
      aria-label={hasUpdate ? 'Open settings — stable update available' : 'Open settings'}
    >
      <Settings size={15} />
      {#if hasUpdate}
        <span
          class="absolute -top-1 -right-1 w-2.5 h-2.5 bg-red-500 border border-ink rounded-full"
          aria-hidden="true"
        ></span>
      {/if}
    </button>
  {/if}

  {#if isTauri}
    <div
      class="ml-1.5 pl-2.5 border-l-2 border-ink/15 flex items-center gap-1 shrink-0"
      aria-label="Window controls"
    >
      <button
        type="button"
        data-sound="tick"
        onclick={() => invokeWindow('minimize')}
        class="w-8 h-8 inline-flex items-center justify-center bg-[#F3EFE6] hover:bg-duck text-ink border border-ink/20 hover:border-ink transition-colors cursor-pointer"
        title="Minimize"
        aria-label="Minimize window"
      >
        <Minus size={14} />
      </button>
      <button
        type="button"
        data-sound="tick"
        onclick={() => invokeWindow('toggle_maximize')}
        class="w-8 h-8 inline-flex items-center justify-center bg-[#F3EFE6] hover:bg-duck text-ink border border-ink/20 hover:border-ink transition-colors cursor-pointer"
        title="Maximize / Restore"
        aria-label="Maximize or restore window"
      >
        <Square size={11} />
      </button>
      <button
        type="button"
        data-sound="tick"
        onclick={() => invokeWindow('close')}
        class="w-8 h-8 inline-flex items-center justify-center bg-[#F3EFE6] hover:bg-red-600 hover:text-white hover:border-red-700 text-ink border border-ink/20 transition-colors cursor-pointer"
        title="Close"
        aria-label="Close window"
      >
        <X size={14} />
      </button>
    </div>
  {/if}
</div>
