<script lang="ts">
  import ZoomIn from '@lucide/svelte/icons/zoom-in';
  import ZoomOut from '@lucide/svelte/icons/zoom-out';

  interface Props {
    onZoomIn: () => void;
    onZoomOut: () => void;
    onFit: () => void;
    fitLabel?: string;
    scalePercent?: number | null;
    class?: string;
  }

  let {
    onZoomIn,
    onZoomOut,
    onFit,
    fitLabel = 'Fit',
    scalePercent = null,
    class: className = '',
  }: Props = $props();
</script>

<div
  class="absolute bottom-2.5 right-3 z-15 inline-flex items-stretch border-2 border-ink bg-surface shadow-[2px_2px_0_#111827] {className}"
  data-no-pan="true"
  role="toolbar"
  aria-label="Canvas zoom controls"
>
  <button
    type="button"
    onclick={onZoomOut}
    title="Zoom out"
    aria-label="Zoom out"
    class="inline-flex h-7 w-7 items-center justify-center border-r border-ink/20 bg-transparent text-ink transition-colors hover:bg-duck cursor-pointer"
  >
    <ZoomOut size={13} />
  </button>
  <button
    type="button"
    onclick={onFit}
    title="Fit diagram to viewport"
    class="inline-flex h-7 min-w-[44px] items-center justify-center border-r border-ink/20 bg-transparent px-2 font-mono text-[11px] font-bold text-ink transition-colors hover:bg-duck cursor-pointer"
  >
    {scalePercent !== null ? `${scalePercent}%` : fitLabel}
  </button>
  <button
    type="button"
    onclick={onZoomIn}
    title="Zoom in"
    aria-label="Zoom in"
    class="inline-flex h-7 w-7 items-center justify-center bg-transparent text-ink transition-colors hover:bg-duck cursor-pointer"
  >
    <ZoomIn size={13} />
  </button>
</div>
