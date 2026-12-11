<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { EditorView } from '@codemirror/view';
  import { EditorState, type Extension } from '@codemirror/state';
  import { basicSetup } from 'codemirror';
  import { sql } from '@codemirror/lang-sql';
  import { oneDark } from '@codemirror/theme-one-dark';

  interface Props {
    value: string;
    onChange?: (val: string) => void;
    extensions?: Extension[];
    className?: string;
    height?: string;
    readOnly?: boolean;
  }

  let {
    value,
    onChange,
    extensions = [],
    className = 'h-full',
    height = '100%',
    readOnly = false,
  }: Props = $props();

  let hostEl: HTMLDivElement | undefined = $state();
  let view: EditorView | null = null;
  let internalSyncing = false;

  onMount(() => {
    if (!hostEl) return;

    const layoutTheme = EditorView.theme({
      '&': {
        height,
      },
      '.cm-scroller': {
        overflow: 'auto',
      },
    });

    const updateListener = EditorView.updateListener.of((update) => {
      if (update.docChanged && !internalSyncing) {
        const nextVal = update.state.doc.toString();
        onChange?.(nextVal);
      }
    });

    const state = EditorState.create({
      doc: typeof value === 'string' ? value : '',
      extensions: [
        basicSetup,
        oneDark,
        sql(),
        layoutTheme,
        EditorState.readOnly.of(readOnly),
        updateListener,
        ...extensions,
      ],
    });

    view = new EditorView({
      state,
      parent: hostEl,
    });

    return () => {
      view?.destroy();
      view = null;
    };
  });

  $effect(() => {
    const nextVal = typeof value === 'string' ? value : '';
    untrack(() => {
      if (!view) return;
      const currentVal = view.state.doc.toString();
      if (nextVal !== currentVal) {
        internalSyncing = true;
        view.dispatch({
          changes: { from: 0, to: currentVal.length, insert: nextVal },
        });
        internalSyncing = false;
      }
    });
  });
</script>

<div bind:this={hostEl} class={className}></div>
