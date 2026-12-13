<script lang="ts">
  import type { RenderedNode, SelectedOperator } from './scene';

  interface Props {
    item: RenderedNode;
    isHighlighted: boolean;
    selectedOpIndex: number | null;
    onHover: (groups: string[] | null) => void;
    onTapTrace: (groups: string[]) => void;
    onSelectOp: (op: SelectedOperator) => void;
  }

  let {
    item,
    isHighlighted,
    selectedOpIndex,
    onHover,
    onTapTrace,
    onSelectOp,
  }: Props = $props();

  const n = $derived(item.node);
  const styleStr = $derived(
    `transform: translate3d(${item.cur.x.toFixed(1)}px, ${item.cur.y.toFixed(1)}px, 0) scale(${item.cur.s.toFixed(3)}); width: ${item.cur.w.toFixed(1)}px; height: ${item.cur.h.toFixed(1)}px; opacity: ${item.cur.o.toFixed(3)}; z-index: ${isHighlighted ? 45 : n.z};`
  );
</script>

{#if n.kind === 'zone'}
  <div class="sc-node n--zone" style={styleStr}>
    <span class="zone-lbl">{n.label}</span>
  </div>
{:else if n.kind === 'slab'}
  <div class="sc-node n--slab slab--{n.slabKind} tone-{n.tone}" style={styleStr}>
    <div class="slab-head">
      <div class="slab-title">
        <span class="slab-icon">
          {#if n.slabKind === 'result'}≡{:else if n.slabKind === 'aside'}⫶{:else}⊞{/if}
        </span>
        <span class="slab-name">{n.label}</span>
      </div>
      {#if n.sublabel}
        <span class="slab-count">{n.sublabel}</span>
      {/if}
    </div>
    {#if n.columns && n.columns.length > 0}
      <div class="slab-cols">
        {#each n.columns as col}
          <span
            class="slab-col {col.isHighlight ? 'hl' : ''} {col.tone ? `tone-txt-${col.tone}` : ''}"
            style="width: {col.width}px;"
            title={col.name}
          >
            {col.name}
          </span>
        {/each}
      </div>
    {/if}
    {#if n.emptyMessage}
      <div class="slab-empty">{n.emptyMessage}</div>
    {/if}
  </div>
{:else if n.kind === 'row' || n.kind === 'seg'}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="sc-node n--row {n.kind === 'seg' ? `seg seg-${n.segPos}` : ''} tone-{n.tone} st-{n.status} {n.kind === 'seg' && n.isNullSeg ? 'is-null' : ''} {isHighlighted ? 'is-hl' : ''}"
    style={styleStr}
    onmouseenter={() => onHover(n.groups)}
    onmouseleave={() => onHover(null)}
    onclick={() => onTapTrace(n.groups)}
  >
    {#each n.cells as cell}
      <span
        class="cell {cell.isHighlight ? 'hl' : ''} {cell.isUpdated ? 'is-upd' : ''}"
        style="width: {cell.width}px;"
        title={cell.fullText}
      >
        {#if cell.isUpdated && cell.oldText}
          <span class="upd-old">{cell.oldText}</span>
          <span class="upd-new">→{cell.text}</span>
        {:else if cell.isNull}
          <i class="null-pill">NULL</i>
        {:else if cell.keyBadge !== undefined}
          <b class="key-badge k{cell.keyBadge}">{cell.text}</b>
        {:else}
          {cell.text}
        {/if}
      </span>
    {/each}
  </div>
{:else if n.kind === 'slot'}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="sc-node n--slot {n.slotOk ? 'is-ok' : 'is-no'} {isHighlighted ? 'is-hl' : ''}"
    style={styleStr}
    onmouseenter={() => onHover(n.groups)}
    onmouseleave={() => onHover(null)}
    onclick={() => onTapTrace(n.groups)}
  >
    <span class="slot-lbl">
      <code class="slot-key">{n.slotTitle}</code>
      <span class="slot-arrow">→</span>
      <span class="slot-out {n.slotOk ? 'is-ok' : 'is-no'}">{n.slotCount}</span>
    </span>
  </div>
{:else if n.kind === 'token'}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="sc-node n--token tone-{n.tone} {n.tokenOk ? '' : 'is-no'} {isHighlighted ? 'is-hl' : ''}"
    style={styleStr}
    onmouseenter={() => onHover(n.groups)}
    onmouseleave={() => onHover(null)}
    onclick={() => onTapTrace(n.groups)}
  >
    {n.tokenText}
  </div>
{:else if n.kind === 'op'}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="sc-node n--op tone-{n.tone} {selectedOpIndex === n.opIndex ? 'is-selected' : ''}"
    style={styleStr}
    title={n.opDetail ? `${n.opName} — ${n.opDetail}` : n.opName}
    onclick={() =>
      onSelectOp({
        index: n.opIndex,
        name: n.opName,
        detail: n.opDetail || 'Physical execution operator in DuckDB query plan.',
      })
    }
  >
    <span class="op-num">{n.opIndex}</span>
    <span class="op-name">{n.opName}</span>
  </div>
{/if}
