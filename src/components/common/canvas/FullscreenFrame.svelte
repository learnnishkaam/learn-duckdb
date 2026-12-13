<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    isFullscreen: boolean;
    onClose: () => void;
    class?: string;
    children: Snippet;
  }

  let { isFullscreen, onClose, class: className = '', children }: Props = $props();

  function handleWindowKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape' && isFullscreen) {
      e.preventDefault();
      onClose();
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

<div class="canvas-fullscreen-frame {className}" class:is-fullscreen={isFullscreen}>
  {@render children()}
</div>

<style>
  .canvas-fullscreen-frame {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .canvas-fullscreen-frame.is-fullscreen {
    position: fixed !important;
    inset: 0 !important;
    margin: 0 !important;
    width: 100vw !important;
    height: 100dvh !important;
    max-width: none !important;
    max-height: none !important;
    z-index: 60 !important;
    border: none !important;
    box-shadow: none !important;
    padding-top: env(safe-area-inset-top, 0px);
    padding-bottom: env(safe-area-inset-bottom, 0px);
    background: #ffffff;
  }
</style>
