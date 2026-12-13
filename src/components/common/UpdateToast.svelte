<script lang="ts">
  import Download from '@lucide/svelte/icons/download';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import X from '@lucide/svelte/icons/x';
  import AlertCircle from '@lucide/svelte/icons/alert-circle';
  import {
    formatBytes,
    type StableUpdateInfo,
    type UpdateProgress,
  } from '../../utils/updater';

  interface Props {
    updateInfo: StableUpdateInfo | null;
    isFlatpak: boolean;
    dismissed: boolean;
    updating: boolean;
    updateProgress: UpdateProgress | null;
    updateError: string | null;
    onDismiss: () => void;
    onInstallUpdate: () => Promise<void>;
    onOpenSettings: () => void;
  }

  let {
    updateInfo,
    isFlatpak,
    dismissed,
    updating,
    updateProgress,
    updateError,
    onDismiss,
    onInstallUpdate,
    onOpenSettings,
  }: Props = $props();

  const visible = $derived(Boolean(updateInfo?.available && (!dismissed || updating)));

  const progressStageLabel = $derived.by(() => {
    if (!updateProgress) return 'Preparing update...';
    if (updateProgress.stage === 'installing') return 'Installing Flatpak update...';
    if (updateProgress.stage === 'restarting') return 'Restarting Learn DuckDB...';
    return 'Downloading update...';
  });

  const progressPercent = $derived(
    updateProgress?.percent !== null && updateProgress?.percent !== undefined
      ? Math.max(0, Math.min(100, updateProgress.percent))
      : null
  );
</script>

{#if visible && updateInfo}
  <aside
    role="status"
    aria-live="polite"
    class="fixed bottom-4 right-4 z-50 w-[min(22rem,calc(100vw-2rem))] bg-surface-card border-3 border-ink shadow-brutal-lg overflow-hidden"
  >
    <!-- Header -->
    <div class="bg-duck border-b-2 border-ink px-3 py-2 flex items-center justify-between gap-2">
      <div class="flex items-center gap-1.5 min-w-0">
        <Download size={14} class="text-ink shrink-0" />
        <span class="font-extrabold text-xs tracking-tight text-ink truncate">
          {updating ? 'Updating Learn DuckDB' : 'New Stable Release'}
        </span>
        <span class="font-mono text-[10px] font-extrabold bg-surface-card border border-ink px-1.5 py-0.2 shrink-0">
          v{updateInfo.latestVersion}
        </span>
      </div>

      {#if !updating}
        <button
          type="button"
          data-sound="tick"
          onclick={onDismiss}
          class="w-6 h-6 inline-flex items-center justify-center bg-surface-card hover:bg-ink hover:text-white border border-ink transition-colors cursor-pointer shrink-0"
          title="Dismiss notification"
          aria-label="Dismiss update notification"
        >
          <X size={12} />
        </button>
      {/if}
    </div>

    <!-- Body -->
    <div class="p-3 space-y-2.5">
      {#if updating}
        <div class="space-y-1.5">
          <div class="flex items-center justify-between gap-2 text-[11px] font-mono font-bold text-ink">
            <span class="truncate">{progressStageLabel}</span>
            <span class="shrink-0">
              {progressPercent !== null ? `${progressPercent}%` : '...'}
            </span>
          </div>

          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressPercent ?? undefined}
            aria-label="Update download and install progress"
            class="w-full h-3.5 border-2 border-ink bg-canvas overflow-hidden"
          >
            {#if progressPercent !== null}
              <div
                class="h-full bg-duck transition-[width] duration-150 ease-out"
                style:width={`${progressPercent}%`}
              ></div>
            {:else}
              <div class="h-full w-1/3 bg-duck animate-pulse"></div>
            {/if}
          </div>

          {#if updateProgress && updateProgress.stage === 'downloading'}
            <div class="flex items-center justify-between text-[10px] font-mono text-ink-muted">
              <span>{formatBytes(updateProgress.downloaded)}</span>
              <span>
                {updateProgress.total ? formatBytes(updateProgress.total) : 'Downloading...'}
              </span>
            </div>
          {:else if updateProgress?.stage === 'installing'}
            <div class="text-[10px] font-mono text-ink-muted">
              Installing signed Flatpak bundle...
            </div>
          {/if}
        </div>
      {:else}
        <p class="text-xs text-ink leading-snug">
          Stable version <span class="font-mono font-bold">v{updateInfo.latestVersion}</span> is
          ready (you have <span class="font-mono">v{updateInfo.currentVersion}</span>).
        </p>

        {#if updateError}
          <div class="border border-red-800 bg-red-50 px-2 py-1.5 flex items-start gap-1.5 text-[11px] text-red-950">
            <AlertCircle size={12} class="text-red-700 shrink-0 mt-0.5" />
            <span class="leading-snug">{updateError}</span>
          </div>
        {/if}

        <div class="flex items-center gap-2 pt-0.5">
          {#if isFlatpak && updateInfo.flatpakUrl}
            <button
              type="button"
              onclick={onInstallUpdate}
              class="flex-1 h-8 px-2.5 inline-flex items-center justify-center gap-1.5 bg-duck hover:bg-duck-hover border-2 border-ink shadow-brutal-xs text-xs font-extrabold cursor-pointer transition-colors"
            >
              <Download size={13} />
              <span>Update Now</span>
            </button>
          {:else}
            <a
              href={updateInfo.releaseUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="flex-1 h-8 px-2.5 inline-flex items-center justify-center gap-1.5 bg-duck hover:bg-duck-hover border-2 border-ink shadow-brutal-xs text-xs font-extrabold transition-colors"
            >
              <ExternalLink size={13} />
              <span>Download</span>
            </a>
          {/if}

          <button
            type="button"
            onclick={onOpenSettings}
            class="h-8 px-2.5 inline-flex items-center justify-center bg-surface-card hover:bg-slate-100 border-2 border-ink text-xs font-bold cursor-pointer transition-colors"
          >
            Details
          </button>
        </div>
      {/if}
    </div>
  </aside>
{/if}
