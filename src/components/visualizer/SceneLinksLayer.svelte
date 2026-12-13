<script lang="ts">
  import type { ProjectedCallout, ProjectedLink } from './scene';

  interface Props {
    vpW: number;
    vpH: number;
    links: ProjectedLink[];
    callouts: ProjectedCallout[];
    hoveredGroups: Set<string> | null;
  }

  let { vpW, vpH, links, callouts, hoveredGroups }: Props = $props();

  function matchesHover(groups: string[]): boolean {
    if (!hoveredGroups) return false;
    for (const g of groups) {
      if (hoveredGroups.has(g)) return true;
    }
    return false;
  }
</script>

<svg class="sc-links" width={vpW} height={vpH} aria-hidden="true">
  <g class="sc-leaders">
    {#each callouts as co (co.key)}
      <line
        x1={co.ax}
        y1={co.ay}
        x2={co.x}
        y2={co.y}
        class="co-leader tone-{co.tone}"
        opacity={co.opacity}
      />
    {/each}
  </g>

  <g class="sc-linkg">
    {#each links as lk (lk.key)}
      {@const hl = matchesHover(lk.groups)}
      {#if !lk.hoverOnly || hl}
        <g class="lk lk--{lk.kind} {hl ? 'is-hl' : ''}">
          {#if lk.kind === 'match'}
            <path
              class="lk-halo"
              d={lk.d}
              pathLength="1"
              stroke-dasharray={lk.drawDash ?? undefined}
            />
          {/if}
          <path
            class="lk-line {hl ? 'is-flow' : ''}"
            d={lk.d}
            pathLength="1"
            stroke-dasharray={lk.drawDash ?? undefined}
          />
          <circle class="lk-dot" cx={lk.x1} cy={lk.y1} r={hl ? 4 : 3} />
          {#if lk.showHead && lk.headPath}
            <path class="lk-head" d={lk.headPath} />
          {/if}
        </g>
      {/if}
    {/each}
  </g>
</svg>

<div class="sc-callouts">
  {#each callouts as co (co.key)}
    <div
      class="co-pill tone-{co.tone} side-{co.side}"
      style="left: {co.x.toFixed(1)}px; top: {co.y.toFixed(1)}px; opacity: {co.opacity.toFixed(3)};"
    >
      {co.text}
    </div>
  {/each}
</div>
