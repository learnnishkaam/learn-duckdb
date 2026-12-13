<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import Volume2 from '@lucide/svelte/icons/volume-2';
  import VolumeX from '@lucide/svelte/icons/volume-x';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import Download from '@lucide/svelte/icons/download';
  import CheckCircle2 from '@lucide/svelte/icons/check-circle-2';
  import AlertCircle from '@lucide/svelte/icons/alert-circle';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import Settings from '@lucide/svelte/icons/settings';
  import {
    isSoundEnabled,
    setSoundEnabled,
    getSoundVolume,
    setSoundVolume,
    playSound,
  } from '../../utils/sound';
  import {
    isAutoUpdateCheckEnabled,
    setAutoUpdateCheckEnabled,
    formatBytes,
    type StableUpdateInfo,
    type UpdateProgress,
  } from '../../utils/updater';

  interface Props {
    isOpen: boolean;
    onClose: () => void;
    currentVersion: string;
    isFlatpak: boolean;
    updateInfo: StableUpdateInfo | null;
    checkingUpdate: boolean;
    updating: boolean;
    updateProgress: UpdateProgress | null;
    updateError: string | null;
    checkedOnce: boolean;
    onCheckForUpdates: () => Promise<void>;
    onInstallUpdate: () => Promise<void>;
  }

  let {
    isOpen,
    onClose,
    currentVersion,
    isFlatpak,
    updateInfo,
    checkingUpdate,
    updating,
    updateProgress,
    updateError,
    checkedOnce,
    onCheckForUpdates,
    onInstallUpdate,
  }: Props = $props();

  let soundOn = $state(isSoundEnabled());
  let volumePct = $state(Math.round(getSoundVolume() * 100));
  let autoCheck = $state(isAutoUpdateCheckEnabled());

  $effect(() => {
    if (isOpen) {
      soundOn = isSoundEnabled();
      volumePct = Math.round(getSoundVolume() * 100);
      autoCheck = isAutoUpdateCheckEnabled();
    }
  });

  function toggleSound() {
    const next = !soundOn;
    soundOn = next;
    setSoundEnabled(next);
    if (next && volumePct > 0) {
      playSound('pop');
    }
  }

  function handleVolumeInput(e: Event) {
    const target = e.currentTarget as HTMLInputElement;
    const pct = Math.max(0, Math.min(100, Number(target.value) || 0));
    volumePct = pct;
    setSoundVolume(pct / 100);
  }

  function handleVolumeCommit() {
    if (soundOn && volumePct > 0) {
      playSound('tick');
    }
  }

  function toggleAutoCheck() {
    const next = !autoCheck;
    autoCheck = next;
    setAutoUpdateCheckEnabled(next);
    playSound(next ? 'pop' : 'tick');
  }

  function handleKeydown(e: KeyboardEvent) {
    if (isOpen && e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  }

  const progressStageLabel = $derived.by(() => {
    if (!updateProgress) return 'Preparing update...';
    if (updateProgress.stage === 'installing') return 'Installing Flatpak update...';
    if (updateProgress.stage === 'restarting') return 'Restarting Learn DuckDB...';
    return 'Downloading stable update...';
  });

  const progressPercent = $derived(
    updateProgress?.percent !== null && updateProgress?.percent !== undefined
      ? Math.max(0, Math.min(100, updateProgress.percent))
      : null
  );

  const shortNotes = $derived.by(() => {
    const raw = updateInfo?.notes?.trim() ?? '';
    if (!raw) return '';
    const firstLines = raw
      .split('\n')
      .map((line) => line.replace(/^#+\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 3)
      .join(' ');
    return firstLines.length > 180 ? `${firstLines.slice(0, 177)}...` : firstLines;
  });
</script>

<svelte:window onkeydown={handleKeydown} />

{#if isOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="fixed inset-0 z-50 bg-ink/50 backdrop-blur-[1px] flex items-center justify-center p-4"
    onclick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      class="w-full max-w-md bg-surface-card border-3 border-ink shadow-brutal-lg overflow-hidden"
    >
      <!-- Header -->
      <div class="bg-duck border-b-3 border-ink px-4 py-3 flex items-center justify-between">
        <div class="flex items-center gap-2">
          <Settings size={17} class="text-ink shrink-0" />
          <h2 id="settings-modal-title" class="font-extrabold text-base tracking-tight text-ink">
            Settings
          </h2>
        </div>
        <button
          type="button"
          data-sound="tick"
          onclick={onClose}
          class="w-7 h-7 inline-flex items-center justify-center bg-surface-card hover:bg-ink hover:text-white border-2 border-ink transition-colors cursor-pointer"
          title="Close settings"
          aria-label="Close settings"
        >
          <X size={15} />
        </button>
      </div>

      <!-- Body -->
      <div class="p-4 sm:p-5 space-y-5 max-h-[80vh] overflow-y-auto">
        <!-- Sound Section -->
        <section class="space-y-3">
          <div class="flex items-center justify-between">
            <h3 class="text-xs font-mono font-extrabold uppercase tracking-wider text-ink-muted">
              Sound Effects
            </h3>
            <span class="text-[11px] font-mono font-bold text-ink-muted">
              {soundOn && volumePct > 0 ? `${volumePct}%` : 'Muted'}
            </span>
          </div>

          <div class="border-2 border-ink bg-canvas p-3.5 space-y-3.5">
            <!-- Toggle row -->
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-2.5">
                {#if soundOn && volumePct > 0}
                  <Volume2 size={18} class="text-ink shrink-0" />
                {:else}
                  <VolumeX size={18} class="text-ink-muted shrink-0" />
                {/if}
                <div>
                  <div class="text-sm font-bold text-ink leading-tight">UI & Query Sounds</div>
                  <div class="text-[11px] text-ink-muted">
                    Clicks, query success, and feedback tones
                  </div>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={soundOn}
                aria-label="Toggle UI sound effects"
                data-sound="none"
                onclick={toggleSound}
                class={`relative w-12 h-7 border-2 border-ink transition-colors cursor-pointer shrink-0 ${
                  soundOn ? 'bg-duck' : 'bg-slate-200'
                }`}
              >
                <span
                  class={`block w-4 h-4 bg-ink transition-transform duration-150 ${
                    soundOn ? 'translate-x-6' : 'translate-x-1'
                  }`}
                ></span>
              </button>
            </div>

            <!-- Volume slider row -->
            <div class={`space-y-1.5 transition-opacity ${soundOn ? 'opacity-100' : 'opacity-45'}`}>
              <div class="flex items-center justify-between text-xs font-mono">
                <label for="sound-volume-slider" class="font-bold text-ink">
                  Sound Intensity
                </label>
                <span class="px-1.5 py-0.5 border border-ink bg-surface-card font-bold text-[11px]">
                  {volumePct}%
                </span>
              </div>

              <div class="relative flex items-center h-6">
                <div class="w-full h-3 border-2 border-ink bg-surface-card overflow-hidden pointer-events-none">
                  <div
                    class="h-full bg-duck transition-[width] duration-75"
                    style:width={`${volumePct}%`}
                  ></div>
                </div>
                <input
                  id="sound-volume-slider"
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  disabled={!soundOn}
                  value={volumePct}
                  oninput={handleVolumeInput}
                  onchange={handleVolumeCommit}
                  aria-label="Sound intensity percentage"
                  class="settings-volume-slider absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
                />
                <div
                  class="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-5 bg-ink border-2 border-surface-card shadow-brutal-xs"
                  style:left={`${volumePct}%`}
                ></div>
              </div>

              <div class="flex justify-between text-[10px] font-mono text-ink-muted">
                <span>0%</span>
                <span>50%</span>
                <span>100%</span>
              </div>
            </div>
          </div>
        </section>

        <!-- Updates Section -->
        <section class="space-y-3">
          <div class="flex items-center justify-between">
            <h3 class="text-xs font-mono font-extrabold uppercase tracking-wider text-ink-muted">
              App Updates
            </h3>
            <span class="text-[10px] font-mono font-bold px-1.5 py-0.5 border border-ink bg-surface-card">
              Stable releases only
            </span>
          </div>

          <div class="border-2 border-ink bg-canvas p-3.5 space-y-3">
            <!-- Current version + check button -->
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <div class="text-sm font-bold text-ink flex items-center gap-1.5">
                  <span>Current Version</span>
                  <span class="font-mono text-xs bg-duck px-1.5 py-0.5 border border-ink font-extrabold">
                    v{currentVersion}
                  </span>
                </div>
                <div class="text-[11px] text-ink-muted mt-0.5">
                  {isFlatpak ? 'Flatpak desktop package' : 'Web / browser runtime'}
                </div>
              </div>

              <button
                type="button"
                disabled={checkingUpdate || updating}
                onclick={onCheckForUpdates}
                class="h-8 px-3 inline-flex items-center gap-1.5 bg-surface-card hover:bg-duck disabled:opacity-50 border-2 border-ink shadow-brutal-xs text-xs font-extrabold cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                <RefreshCw size={13} class={checkingUpdate ? 'animate-spin' : ''} />
                <span>{checkingUpdate ? 'Checking...' : 'Check Now'}</span>
              </button>
            </div>

            <!-- Auto-notify toggle -->
            <div class="pt-2 border-t border-ink/15 flex items-center justify-between gap-3">
              <div>
                <div class="text-xs font-bold text-ink">Notify on new stable release</div>
                <div class="text-[11px] text-ink-muted">
                  Shows a bottom-right alert (skips beta/prereleases)
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoCheck}
                aria-label="Toggle automatic stable release notifications"
                data-sound="none"
                onclick={toggleAutoCheck}
                class={`relative w-11 h-6 border-2 border-ink transition-colors cursor-pointer shrink-0 ${
                  autoCheck ? 'bg-duck' : 'bg-slate-200'
                }`}
              >
                <span
                  class={`block w-3.5 h-3.5 bg-ink transition-transform duration-150 ${
                    autoCheck ? 'translate-x-5' : 'translate-x-0.5'
                  }`}
                ></span>
              </button>
            </div>

            <!-- Active Update Progress Bar -->
            {#if updating}
              <div class="border-2 border-ink bg-surface-card p-3 space-y-2">
                <div class="flex items-center justify-between gap-2 text-xs font-mono font-bold text-ink">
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
                  aria-label="Update installation progress"
                  class="w-full h-4 border-2 border-ink bg-canvas overflow-hidden"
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
                    Applying signed Flatpak bundle — app will restart automatically.
                  </div>
                {/if}
              </div>
            {:else if updateInfo?.available}
              <!-- Stable update available -->
              <div class="border-2 border-ink bg-duck-light p-3 space-y-2.5">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-1.5 font-extrabold text-xs text-ink">
                    <Download size={14} class="shrink-0" />
                    <span>Stable Update Available: v{updateInfo.latestVersion}</span>
                  </div>
                </div>

                {#if shortNotes}
                  <p class="text-[11px] text-ink/85 leading-relaxed">{shortNotes}</p>
                {/if}

                <div class="flex items-center gap-2 flex-wrap">
                  {#if isFlatpak && updateInfo.flatpakUrl}
                    <button
                      type="button"
                      onclick={onInstallUpdate}
                      class="h-8 px-3 inline-flex items-center gap-1.5 bg-duck hover:bg-duck-hover border-2 border-ink shadow-brutal-xs text-xs font-extrabold cursor-pointer transition-colors"
                    >
                      <Download size={13} />
                      <span>
                        Update & Restart
                        {#if updateInfo.flatpakSize}
                          ({formatBytes(updateInfo.flatpakSize)})
                        {/if}
                      </span>
                    </button>
                  {:else}
                    <a
                      href={updateInfo.releaseUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="h-8 px-3 inline-flex items-center gap-1.5 bg-duck hover:bg-duck-hover border-2 border-ink shadow-brutal-xs text-xs font-extrabold transition-colors"
                    >
                      <ExternalLink size={13} />
                      <span>Open Release v{updateInfo.latestVersion}</span>
                    </a>
                  {/if}
                </div>
              </div>
            {:else if checkedOnce && updateInfo && !checkingUpdate && !updateError}
              <div class="border-2 border-emerald-800 bg-emerald-50 px-3 py-2 flex items-center gap-2 text-xs font-bold text-emerald-950">
                <CheckCircle2 size={14} class="text-emerald-700 shrink-0" />
                <span>You're on the latest stable release (v{currentVersion}).</span>
              </div>
            {/if}

            {#if updateError}
              <div class="border-2 border-red-800 bg-red-50 px-3 py-2 flex items-start gap-2 text-xs text-red-950">
                <AlertCircle size={14} class="text-red-700 shrink-0 mt-0.5" />
                <span class="font-medium leading-snug">{updateError}</span>
              </div>
            {/if}
          </div>
        </section>
      </div>
    </div>
  </div>
{/if}
