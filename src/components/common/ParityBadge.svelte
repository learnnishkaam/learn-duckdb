<script lang="ts">
  import BrandIcon from './BrandIcon.svelte';
  import { parseParityBadge } from './brandHelpers';

  interface Props {
    badge: string;
  }

  let { badge }: Props = $props();
  const parts = $derived(parseParityBadge(badge));
</script>

{#each parts as part}
  {#if part.brand}
    <span class="inline-flex items-center gap-1 font-bold">
      <span class="w-3 h-3 shrink-0 inline-flex items-center justify-center">
        <BrandIcon brand={part.brand} className="w-3 h-3 shrink-0" />
      </span>
      <span>{part.text}</span>
    </span>
  {:else}
    <span>{part.text}</span>
  {/if}
{/each}
