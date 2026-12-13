<script module lang="ts">
  export type AppView = 'landing' | 'studio' | 'playground' | 'cheatsheet';
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import LandingPage from './components/landing/LandingPage.svelte';
  import StudioLayout from './components/studio/StudioLayout.svelte';
  import PlaygroundLayout from './components/playground/PlaygroundLayout.svelte';
  import CheatSheetPage from './components/cheatsheet/CheatSheetPage.svelte';
  import SettingsModal from './components/common/SettingsModal.svelte';
  import UpdateToast from './components/common/UpdateToast.svelte';
  import { installButtonSoundListener, playSound } from './utils/sound';
  import {
    CURRENT_WEB_VERSION,
    checkStableUpdate,
    dismissUpdateVersion,
    getAppVersion,
    installFlatpakUpdate,
    isAutoUpdateCheckEnabled,
    isDismissedUpdateVersion,
    isFlatpakDesktop,
    listenToUpdateProgress,
    type StableUpdateInfo,
    type UpdateProgress,
  } from './utils/updater';

  function getInitialView(): AppView {
    if (typeof window !== 'undefined') {
      if (window.location.hash === '#cheatsheet' || window.location.hash === '#cheat-sheet') return 'cheatsheet';
      if (window.location.hash === '#playground') return 'playground';
      if (window.location.hash === '#studio') return 'studio';
    }
    return 'landing';
  }

  let view = $state<AppView>(getInitialView());
  let selectedExerciseId = $state<string | undefined>(undefined);
  let playgroundInitialQuery = $state<string | undefined>(undefined);
  let returnToCheatSheet = $state(false);
  let hasVisitedCheatSheet = $state(
    typeof window !== 'undefined' &&
      (window.location.hash === '#cheatsheet' || window.location.hash === '#cheat-sheet')
  );

  // Settings & Stable-Only Updater State
  let isSettingsOpen = $state(false);
  let currentVersion = $state(CURRENT_WEB_VERSION);
  let isFlatpak = $state(false);
  let updateInfo = $state<StableUpdateInfo | null>(null);
  let checkingUpdate = $state(false);
  let checkedOnce = $state(false);
  let updating = $state(false);
  let updateProgress = $state<UpdateProgress | null>(null);
  let updateError = $state<string | null>(null);
  let updateDismissed = $state(false);

  const hasAvailableUpdate = $derived(Boolean(updateInfo?.available));

  let cheatSheetScrollY = 0;

  async function runUpdateCheck(silent: boolean) {
    if (checkingUpdate || updating) return;
    if (!silent) {
      updateError = null;
    }
    checkingUpdate = true;
    try {
      const info = await checkStableUpdate();
      currentVersion = info.currentVersion;
      updateInfo = info;
      checkedOnce = true;

      if (info.available) {
        updateDismissed = silent ? isDismissedUpdateVersion(info.latestVersion) : false;
        if (!silent) playSound('pop');
      } else if (!silent) {
        playSound('tick');
      }
    } catch (err: unknown) {
      if (!silent) {
        updateError =
          err instanceof Error ? err.message : 'Unable to reach GitHub releases right now.';
        playSound('error');
      }
    } finally {
      checkingUpdate = false;
    }
  }

  async function handleInstallUpdate() {
    if (updating || !updateInfo?.available || !updateInfo.flatpakUrl) return;
    updating = true;
    updateError = null;
    updateDismissed = false;
    updateProgress = {
      stage: 'downloading',
      percent: 0,
      downloaded: 0,
      total: updateInfo.flatpakSize,
    };

    try {
      await installFlatpakUpdate(updateInfo.flatpakUrl, updateInfo.flatpakSize);
    } catch (err: unknown) {
      updating = false;
      updateProgress = null;
      updateError =
        err instanceof Error ? err.message : 'Flatpak update installation failed.';
      playSound('error');
    }
  }

  function handleDismissUpdate() {
    updateDismissed = true;
    if (updateInfo?.latestVersion) {
      dismissUpdateVersion(updateInfo.latestVersion);
    }
  }

  onMount(() => {
    const handleHashChange = () => {
      const hash = window.location.hash;
      if (hash === '#cheatsheet' || hash === '#cheat-sheet') {
        hasVisitedCheatSheet = true;
        view = 'cheatsheet';
        requestAnimationFrame(() => {
          if (cheatSheetScrollY > 0) {
            window.scrollTo({ top: cheatSheetScrollY, behavior: 'instant' });
          }
        });
      } else if (hash === '#playground') {
        view = 'playground';
      } else if (hash === '#studio') {
        view = 'studio';
      } else if (!hash || hash === '#') {
        view = 'landing';
      }
    };

    window.addEventListener('hashchange', handleHashChange);
    const uninstallButtonSounds = installButtonSoundListener();

    let unlistenProgress = () => {};
    let disposed = false;

    void getAppVersion().then((v) => {
      if (!disposed) currentVersion = v;
    });
    void isFlatpakDesktop().then((flag) => {
      if (!disposed) isFlatpak = flag;
    });
    void listenToUpdateProgress((progress) => {
      if (!disposed) updateProgress = progress;
    }).then((unlisten) => {
      if (disposed) {
        unlisten();
      } else {
        unlistenProgress = unlisten;
      }
    });

    const startupCheckTimer = isAutoUpdateCheckEnabled()
      ? setTimeout(() => {
          if (!disposed) void runUpdateCheck(true);
        }, 2200)
      : null;

    return () => {
      disposed = true;
      window.removeEventListener('hashchange', handleHashChange);
      uninstallButtonSounds();
      unlistenProgress();
      if (startupCheckTimer !== null) clearTimeout(startupCheckTimer);
    };
  });

  function handleOpenSettings() {
    isSettingsOpen = true;
  }

  function handleStartLearning(exerciseId?: string) {
    selectedExerciseId = exerciseId;
    view = 'studio';
    window.location.hash = '#studio';
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function handleOpenPlayground(query?: string, fromCheatSheet = false) {
    const safeQuery = query && query.trim().length > 0 ? query : undefined;

    if (view === 'cheatsheet' || fromCheatSheet) {
      cheatSheetScrollY = window.scrollY;
      returnToCheatSheet = true;
    } else {
      returnToCheatSheet = false;
    }

    playgroundInitialQuery = safeQuery;
    view = 'playground';
    window.location.hash = '#playground';
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function handleBackToCheatSheet() {
    hasVisitedCheatSheet = true;
    view = 'cheatsheet';
    window.location.hash = '#cheatsheet';
    returnToCheatSheet = false;
    requestAnimationFrame(() => {
      window.scrollTo({ top: cheatSheetScrollY, behavior: 'instant' });
    });
  }

  function handleOpenCheatSheet() {
    hasVisitedCheatSheet = true;
    view = 'cheatsheet';
    window.location.hash = '#cheatsheet';
    returnToCheatSheet = false;
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function handleBackToLanding() {
    view = 'landing';
    window.location.hash = '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
</script>

<div class="min-h-screen bg-canvas text-ink selection:bg-duck selection:text-ink">
  {#if view === 'landing'}
    <LandingPage
      onStartLearning={handleStartLearning}
      onOpenPlayground={() => handleOpenPlayground()}
      onOpenCheatSheet={handleOpenCheatSheet}
      onOpenSettings={handleOpenSettings}
      hasUpdateAvailable={hasAvailableUpdate}
    />
  {/if}

  {#if view === 'studio'}
    <StudioLayout
      onBackToLanding={handleBackToLanding}
      initialExerciseId={selectedExerciseId}
      onSwitchToPlayground={() => handleOpenPlayground()}
      onSwitchToCheatSheet={handleOpenCheatSheet}
      onOpenSettings={handleOpenSettings}
      hasUpdateAvailable={hasAvailableUpdate}
    />
  {/if}

  {#if view === 'playground'}
    <PlaygroundLayout
      onBackToLanding={handleBackToLanding}
      onSwitchToExercises={() => handleStartLearning()}
      onOpenCheatSheet={returnToCheatSheet ? handleBackToCheatSheet : handleOpenCheatSheet}
      initialQuery={playgroundInitialQuery}
      onOpenSettings={handleOpenSettings}
      hasUpdateAvailable={hasAvailableUpdate}
    />
  {/if}

  {#if hasVisitedCheatSheet}
    <div style:display={view === 'cheatsheet' ? 'block' : 'none'}>
      <CheatSheetPage
        onBackToHome={handleBackToLanding}
        onOpenPlayground={(query) => handleOpenPlayground(query, true)}
        onStartLearning={() => handleStartLearning()}
        onOpenSettings={handleOpenSettings}
        hasUpdateAvailable={hasAvailableUpdate}
      />
    </div>
  {/if}

  <SettingsModal
    isOpen={isSettingsOpen}
    onClose={() => (isSettingsOpen = false)}
    {currentVersion}
    {isFlatpak}
    {updateInfo}
    {checkingUpdate}
    {updating}
    {updateProgress}
    {updateError}
    {checkedOnce}
    onCheckForUpdates={() => runUpdateCheck(false)}
    onInstallUpdate={handleInstallUpdate}
  />

  <UpdateToast
    {updateInfo}
    {isFlatpak}
    dismissed={updateDismissed}
    {updating}
    {updateProgress}
    {updateError}
    onDismiss={handleDismissUpdate}
    onInstallUpdate={handleInstallUpdate}
    onOpenSettings={handleOpenSettings}
  />
</div>
