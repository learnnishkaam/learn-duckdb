<script module lang="ts">
  export type AppView = 'landing' | 'studio' | 'playground' | 'cheatsheet';
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import LandingPage from './components/landing/LandingPage.svelte';
  import StudioLayout from './components/studio/StudioLayout.svelte';
  import PlaygroundLayout from './components/playground/PlaygroundLayout.svelte';
  import CheatSheetPage from './components/cheatsheet/CheatSheetPage.svelte';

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

  let cheatSheetScrollY = 0;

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
    return () => window.removeEventListener('hashchange', handleHashChange);
  });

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
    />
  {/if}

  {#if view === 'studio'}
    <StudioLayout
      onBackToLanding={handleBackToLanding}
      initialExerciseId={selectedExerciseId}
      onSwitchToPlayground={() => handleOpenPlayground()}
      onSwitchToCheatSheet={handleOpenCheatSheet}
    />
  {/if}

  {#if view === 'playground'}
    <PlaygroundLayout
      onBackToLanding={handleBackToLanding}
      onSwitchToExercises={() => handleStartLearning()}
      onOpenCheatSheet={returnToCheatSheet ? handleBackToCheatSheet : handleOpenCheatSheet}
      initialQuery={playgroundInitialQuery}
    />
  {/if}

  {#if hasVisitedCheatSheet}
    <div style:display={view === 'cheatsheet' ? 'block' : 'none'}>
      <CheatSheetPage
        onBackToHome={handleBackToLanding}
        onOpenPlayground={(query) => handleOpenPlayground(query, true)}
        onStartLearning={() => handleStartLearning()}
      />
    </div>
  {/if}
</div>
