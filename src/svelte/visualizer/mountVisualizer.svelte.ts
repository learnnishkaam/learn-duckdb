import { mount, unmount } from 'svelte';
import QueryVisualizer from './QueryVisualizer.svelte';

export interface VisualizerProps {
  sql: string;
  mode: 'studio' | 'playground';
  databaseKey?: string;
  traceTrigger?: number;
}

export function mountQueryVisualizer(target: HTMLElement, initialProps: VisualizerProps) {
  const reactiveProps = $state<VisualizerProps>({ ...initialProps });
  const instance = mount(QueryVisualizer, {
    target,
    props: reactiveProps,
  });

  return {
    update(nextProps: Partial<VisualizerProps>) {
      Object.assign(reactiveProps, nextProps);
    },
    destroy() {
      unmount(instance);
    },
  };
}
