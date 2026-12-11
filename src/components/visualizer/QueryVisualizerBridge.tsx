import React, { useEffect, useRef } from 'react';
import { mountQueryVisualizer, type VisualizerProps } from '../../svelte/visualizer/mountVisualizer.svelte';

export const QueryVisualizerBridge: React.FC<VisualizerProps> = ({
  sql,
  mode,
  databaseKey,
  traceTrigger = 0,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<ReturnType<typeof mountQueryVisualizer> | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const ctrl = mountQueryVisualizer(containerRef.current, {
      sql,
      mode,
      databaseKey,
      traceTrigger,
    });
    controllerRef.current = ctrl;

    return () => {
      ctrl.destroy();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    controllerRef.current?.update({
      sql,
      mode,
      databaseKey,
      traceTrigger,
    });
  }, [sql, mode, databaseKey, traceTrigger]);

  return <div ref={containerRef} className="w-full" />;
};
