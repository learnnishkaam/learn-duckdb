<script lang="ts">
  import { tokenizeSql } from './sqlTokenizer';

  interface Props {
    code: string;
    className?: string;
  }

  let {
    code,
    className = 'p-3 bg-[#0B1120] border-2 border-ink font-mono text-xs overflow-x-auto overflow-y-hidden overscroll-x-contain overscroll-y-auto whitespace-pre-wrap break-words leading-relaxed select-text',
  }: Props = $props();

  const tokens = $derived(tokenizeSql(code));
</script>

<pre class={className}><code>{#each tokens as token}{#if token.type === 'keyword'}<span class="text-[#C678DD] font-semibold">{token.text}</span>{:else if token.type === 'type'}<span class="text-[#E5C07B] font-medium">{token.text}</span>{:else if token.type === 'func'}<span class="text-[#61AFEF] font-medium">{token.text}</span>{:else if token.type === 'string'}<span class="text-[#98C379]">{token.text}</span>{:else if token.type === 'number'}<span class="text-[#D19A66] font-medium">{token.text}</span>{:else if token.type === 'comment'}<span class="text-[#64748B] italic">{token.text}</span>{:else if token.type === 'punct'}<span class="text-slate-400">{token.text}</span>{:else if token.type === 'ident'}<span class="text-slate-100">{token.text}</span>{:else}{token.text}{/if}{/each}</code></pre>
