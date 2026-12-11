<script lang="ts">
  import type { Snippet } from 'svelte';
  import AlertTriangle from '@lucide/svelte/icons/alert-triangle';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';

  interface Props {
    isOpen: boolean;
    title: string;
    message: string;
    detail?: string;
    messageSlot?: Snippet;
    detailSlot?: Snippet;
    iconSlot?: Snippet;
    confirmLabel?: string;
    cancelLabel?: string;
    variant?: 'danger' | 'warning';
    onConfirm: () => void;
    onCancel: () => void;
  }

  let {
    isOpen,
    title,
    message,
    detail,
    messageSlot,
    detailSlot,
    iconSlot,
    confirmLabel = 'Confirm',
    cancelLabel = 'Cancel',
    variant = 'danger',
    onConfirm,
    onCancel,
  }: Props = $props();

  const isDanger = $derived(variant === 'danger');

  function handleWindowKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape' && isOpen) {
      onCancel();
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

{#if isOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    onclick={onCancel}
    class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink/50 backdrop-blur-xs"
  >
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      onclick={(e) => e.stopPropagation()}
      class="w-full max-w-md bg-white border-3 border-ink shadow-brutal-lg flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-100"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      tabindex="-1"
    >
      <!-- Header -->
      <div
        class={`flex items-center justify-between px-4 py-3 border-b-2 border-ink ${
          isDanger ? 'bg-rose-100 text-rose-950' : 'bg-duck text-ink'
        }`}
      >
        <div
          class="flex items-center gap-2 font-black text-sm uppercase tracking-wider"
          id="confirm-modal-title"
        >
          {#if iconSlot}
            {@render iconSlot()}
          {:else if isDanger}
            <Trash2 size={18} class="text-rose-700 shrink-0" />
          {:else}
            <AlertTriangle size={18} class="text-ink shrink-0" />
          {/if}
          <span>{title}</span>
        </div>
        <button
          type="button"
          onclick={onCancel}
          class="p-1 hover:bg-ink hover:text-white border border-ink transition-colors cursor-pointer"
          aria-label="Close dialog"
        >
          <X size={16} />
        </button>
      </div>

      <!-- Content -->
      <div class="p-4 space-y-3 text-xs text-ink leading-relaxed">
        <div class="font-bold text-sm text-ink">
          {#if messageSlot}
            {@render messageSlot()}
          {:else}
            {message}
          {/if}
        </div>
        {#if detailSlot || detail}
          <div
            class={`p-3 border-2 text-[11px] leading-normal ${
              isDanger
                ? 'bg-rose-50 border-rose-300 text-rose-900'
                : 'bg-amber-50 border-amber-300 text-amber-900'
            }`}
          >
            {#if detailSlot}
              {@render detailSlot()}
            {:else}
              {detail}
            {/if}
          </div>
        {/if}
      </div>

      <!-- Footer -->
      <div class="px-4 py-3 bg-slate-50 border-t-2 border-ink flex items-center justify-end gap-2.5">
        <button
          type="button"
          onclick={onCancel}
          class="px-3.5 py-1.5 bg-white hover:bg-slate-100 text-ink font-bold text-xs border-2 border-ink shadow-brutal-xs transition-colors cursor-pointer"
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          onclick={onConfirm}
          class={`px-3.5 py-1.5 font-bold text-xs border-2 border-ink shadow-brutal-sm active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer ${
            isDanger
              ? 'bg-rose-600 hover:bg-rose-700 text-white'
              : 'bg-duck hover:bg-duck-hover text-ink'
          }`}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  </div>
{/if}
