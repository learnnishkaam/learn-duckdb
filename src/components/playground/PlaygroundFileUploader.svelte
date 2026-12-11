<script lang="ts">
  import FileUp from '@lucide/svelte/icons/file-up';
  import Loader2 from '@lucide/svelte/icons/loader-2';
  import AlertCircle from '@lucide/svelte/icons/alert-circle';

  interface Props {
    onFilesUploaded: (files: File[]) => Promise<void>;
    isUploading: boolean;
  }

  let { onFilesUploaded, isUploading }: Props = $props();

  let isDragging = $state(false);
  let errorMessage = $state<string | null>(null);
  let fileInputEl: HTMLInputElement | undefined = $state();

  function handleDragOver(e: DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    isDragging = true;
  }

  function handleDragLeave(e: DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    isDragging = false;
  }

  async function handleDrop(e: DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    isDragging = false;
    errorMessage = null;

    const droppedFiles = e.dataTransfer ? Array.from(e.dataTransfer.files) : [];
    if (droppedFiles.length === 0) return;

    await processFiles(droppedFiles);
  }

  async function handleFileInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    errorMessage = null;
    const selectedFiles = input.files ? Array.from(input.files) : [];
    if (selectedFiles.length === 0) return;

    await processFiles(selectedFiles);
    input.value = '';
  }

  async function processFiles(files: File[]) {
    const validExtensions = ['.csv', '.parquet', '.json'];
    const validFiles = files.filter(f =>
      validExtensions.some(ext => f.name.toLowerCase().endsWith(ext))
    );

    if (validFiles.length === 0) {
      errorMessage = 'Please select CSV, Parquet, or JSON files (.csv, .parquet, .json).';
      return;
    }

    try {
      await onFilesUploaded(validFiles);
    } catch (err: any) {
      errorMessage = err.message || 'Failed to import one or more files.';
    }
  }
</script>

<div class="flex flex-col border-3 border-ink bg-white shadow-brutal p-3">
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    ondragover={handleDragOver}
    ondragleave={handleDragLeave}
    ondrop={handleDrop}
    onclick={() => !isUploading && fileInputEl?.click()}
    class={`border-2 border-dashed p-4 text-center cursor-pointer transition-all ${
      isDragging
        ? 'border-ink bg-duck-light shadow-inner'
        : 'border-slate-300 hover:border-ink hover:bg-slate-50'
    } ${isUploading ? 'pointer-events-none opacity-60' : ''}`}
  >
    <input
      bind:this={fileInputEl}
      type="file"
      accept=".csv,.parquet,.json"
      multiple
      onchange={handleFileInputChange}
      class="hidden"
    />

    <div class="flex flex-col items-center justify-center gap-1.5 text-xs text-ink">
      {#if isUploading}
        <Loader2 size={24} class="text-amber-600 animate-spin" />
        <span class="font-bold text-xs mt-1">Importing into DuckDB-Wasm...</span>
        <span class="text-[11px] text-ink-muted">Parsing and creating tables</span>
      {:else}
        <FileUp size={22} class="text-ink-muted" />
        <p class="font-extrabold text-xs">
          Drag & Drop or <span class="underline decoration-2 text-ink">Browse Files</span>
        </p>
        <p class="text-[10px] text-ink-muted font-mono">
          Supports .csv, .parquet, .json (multi-file)
        </p>
      {/if}
    </div>
  </div>

  {#if errorMessage}
    <div class="mt-2 p-2 bg-rose-50 border border-rose-300 text-rose-800 text-[11px] flex items-start gap-1.5">
      <AlertCircle size={14} class="shrink-0 mt-0.5 text-rose-600" />
      <span>{errorMessage}</span>
    </div>
  {/if}
</div>
