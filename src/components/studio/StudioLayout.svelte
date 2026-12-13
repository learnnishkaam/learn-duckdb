<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import confetti from 'canvas-confetti';
  import { EXERCISES, MODULES, DATABASES } from '../../data/curriculum';
  import { executeQuery, initDuckDB, type QueryResult, resetDatabase, switchDatabase } from '../../engine/duckdb';
  import { validateUserQuery, type ValidationFeedback } from '../../engine/validator';
  import { playSound } from '../../utils/sound';
  import SqlEditor from './SqlEditor.svelte';
  import ResultsTable from './ResultsTable.svelte';
  import SchemaExplorer from './SchemaExplorer.svelte';
  import CurriculumSidebar from './CurriculumSidebar.svelte';
  import KeyboardShortcutsModal from './KeyboardShortcutsModal.svelte';
  import ConfirmModal from '../common/ConfirmModal.svelte';
  import DialectCompatibility from './DialectCompatibility.svelte';
  import ModeSwitcher from '../common/ModeSwitcher.svelte';
  import QueryVisualizer from '../visualizer/QueryVisualizer.svelte';
  import WindowControls from '../common/WindowControls.svelte';
  import logoUrl from '../../assets/logo.svg';
  import BookOpen from '@lucide/svelte/icons/book-open';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import HelpCircle from '@lucide/svelte/icons/help-circle';
  import Keyboard from '@lucide/svelte/icons/keyboard';
  import Zap from '@lucide/svelte/icons/zap';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import AlertTriangle from '@lucide/svelte/icons/alert-triangle';
  import Table2 from '@lucide/svelte/icons/table-2';
  import Workflow from '@lucide/svelte/icons/workflow';

  interface Props {
    onBackToLanding: () => void;
    initialExerciseId?: string;
    onSwitchToPlayground?: () => void;
    onSwitchToCheatSheet?: () => void;
    onOpenSettings?: () => void;
    hasUpdateAvailable?: boolean;
  }

  let {
    onBackToLanding,
    initialExerciseId,
    onSwitchToPlayground,
    onSwitchToCheatSheet,
    onOpenSettings,
    hasUpdateAvailable = false,
  }: Props = $props();

  const STORAGE_KEY_COMPLETED = 'learn_duckdb_completed_exercises';
  const STORAGE_KEY_COMPLETED_VERSIONS = 'learn_duckdb_completed_versions';
  const STORAGE_KEY_ASSISTED = 'learn_duckdb_assisted_exercises';
  const STORAGE_KEY_CURRENT = 'learn_duckdb_current_id';
  const STORAGE_KEY_DRAFTS = 'learn_duckdb_drafts';
  const MAX_SAVED_DRAFTS = 50;

  function loadJsonSet(key: string): Set<string> {
    try {
      const saved = localStorage.getItem(key);
      return saved ? new Set(JSON.parse(saved)) : new Set();
    } catch {
      return new Set();
    }
  }

  function loadJsonRecord<T>(key: string): Record<string, T> {
    try {
      const saved = localStorage.getItem(key);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  }

  function getInitialCurrentId(): string {
    if (initialExerciseId) return initialExerciseId;
    try {
      return localStorage.getItem(STORAGE_KEY_CURRENT) || EXERCISES[0].id;
    } catch {
      return EXERCISES[0].id;
    }
  }

  // 1. Progress State
  let completedIds = $state<Set<string>>(loadJsonSet(STORAGE_KEY_COMPLETED));
  let completedVersions = $state<Record<string, number>>(loadJsonRecord<number>(STORAGE_KEY_COMPLETED_VERSIONS));
  let assistedIds = $state<Set<string>>(loadJsonSet(STORAGE_KEY_ASSISTED));

  // 2. Current Exercise
  let currentId = $state<string>(getInitialCurrentId());

  const currentExercise = $derived(EXERCISES.find(e => e.id === currentId) || EXERCISES[0]);
  const currentDb = $derived(DATABASES[currentExercise.db] || DATABASES.store);
  const currentModule = $derived(MODULES.find(m => m.id === currentExercise.module) || MODULES[0]);

  // 3. Drafts State
  let drafts = $state<Record<string, string>>(loadJsonRecord<string>(STORAGE_KEY_DRAFTS));
  let editorSql = $state<string>(untrack(() => drafts[currentExercise.id] || ''));

  // 4. Execution State
  let queryResult = $state<QueryResult | null>(null);
  let feedback = $state<ValidationFeedback | null>(null);
  let isRunning = $state(false);
  let isChecking = $state(false);
  let resultViewTab = $state<'results' | 'visualize'>('results');
  let traceTrigger = $state(0);
  let revealedHints = $state<number>(0);
  let solutionViewed = $state<boolean>(false);
  let mobileTab = $state<'editor' | 'task' | 'schema'>('editor');

  let sidebarOpen = $state<boolean>(
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  let isShortcutsOpen = $state(false);
  let isResetConfirmOpen = $state(false);
  let resultsEl: HTMLDivElement | undefined = $state();

  // Sync external initialExerciseId prop
  $effect(() => {
    const extId = initialExerciseId;
    if (extId) {
      untrack(() => {
        currentId = extId;
      });
    }
  });

  // Sync editor SQL & DB when switching exercises
  $effect(() => {
    const exId = currentExercise.id;
    const exDb = currentExercise.db;
    untrack(() => {
      editorSql = drafts[exId] || '';
      queryResult = null;
      feedback = null;
      revealedHints = 0;
      solutionViewed = false;
      switchDatabase(exDb).catch(console.error);
      try {
        localStorage.setItem(STORAGE_KEY_CURRENT, exId);
      } catch {}
    });
  });

  // Debounce persisting drafts (300ms) with LRU eviction capped at MAX_SAVED_DRAFTS
  $effect(() => {
    const sqlVal = editorSql;
    const exId = currentExercise.id;
    const timer = setTimeout(() => {
      untrack(() => {
        if (drafts[exId] === sqlVal) return;
        const next = { ...drafts };
        delete next[exId];

        if (sqlVal.trim()) {
          next[exId] = sqlVal;
        }

        const keys = Object.keys(next);
        if (keys.length > MAX_SAVED_DRAFTS) {
          const toEvict = keys.slice(0, keys.length - MAX_SAVED_DRAFTS);
          for (const k of toEvict) delete next[k];
        }

        drafts = next;
        try {
          localStorage.setItem(STORAGE_KEY_DRAFTS, JSON.stringify(next));
        } catch {}
      });
    }, 300);

    return () => clearTimeout(timer);
  });

  function handleEditorChange(newVal: string) {
    editorSql = newVal;
  }

  async function handleRunQuery() {
    if (!editorSql.trim()) return;
    isRunning = true;
    feedback = null;

    try {
      await switchDatabase(currentExercise.db);
      const res = await executeQuery(editorSql.trim());
      queryResult = res;
      playSound('pop');
    } catch (err: any) {
      playSound('error');
      feedback = {
        pass: false,
        message: `Query Error: ${err.message || String(err)}`,
        error: err.message,
      };
    } finally {
      traceTrigger += 1;
      isRunning = false;
    }
  }

  async function handleCheckAnswer() {
    if (!editorSql.trim()) return;
    isChecking = true;

    try {
      const validation = await validateUserQuery(currentExercise, 0, editorSql);
      feedback = validation;

      if (validation.userResult) {
        queryResult = validation.userResult;
      }

      if (validation.pass) {
        const usedAssistance = revealedHints > 0 || solutionViewed;
        playSound('success');

        confetti({
          particleCount: 80,
          spread: 60,
          origin: { y: 0.7 },
        });

        const nextCompleted = new Set(completedIds);
        nextCompleted.add(currentExercise.id);
        completedIds = nextCompleted;
        try {
          localStorage.setItem(STORAGE_KEY_COMPLETED, JSON.stringify([...nextCompleted]));
        } catch {}

        const exerciseVersion = currentExercise.version || 1;
        const nextVersions = { ...completedVersions, [currentExercise.id]: exerciseVersion };
        completedVersions = nextVersions;
        try {
          localStorage.setItem(STORAGE_KEY_COMPLETED_VERSIONS, JSON.stringify(nextVersions));
        } catch {}

        const nextAssisted = new Set(assistedIds);
        if (usedAssistance) {
          nextAssisted.add(currentExercise.id);
        } else {
          nextAssisted.delete(currentExercise.id);
        }
        assistedIds = nextAssisted;
        try {
          localStorage.setItem(STORAGE_KEY_ASSISTED, JSON.stringify([...nextAssisted]));
        } catch {}

        if (usedAssistance) {
          feedback = {
            ...validation,
            message: 'Exercise completed with hints. Solve independently anytime to earn full mastery!',
          };
        }
      } else {
        playSound('error');
      }
    } catch (err: any) {
      playSound('error');
      feedback = {
        pass: false,
        message: err.message || 'Execution error during verification.',
      };
    } finally {
      isChecking = false;
    }
  }

  async function handlePreviewTable(tableName: string) {
    const previewSql = `SELECT * FROM ${tableName};`;
    isRunning = true;
    feedback = null;

    try {
      await switchDatabase(currentExercise.db);
      const res = await executeQuery(previewSql);
      queryResult = res;
      mobileTab = 'editor';
      setTimeout(() => {
        resultsEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 50);
    } catch (err: any) {
      feedback = {
        pass: false,
        message: `Failed to preview table ${tableName}: ${err.message}`,
      };
      mobileTab = 'editor';
    } finally {
      isRunning = false;
    }
  }

  async function handleResetDb() {
    try {
      await resetDatabase(currentExercise.db);
      feedback = {
        pass: true,
        message: `Database "${currentDb.title}" has been reset to its initial seed data.`,
      };
    } catch (err: any) {
      feedback = {
        pass: false,
        message: `Failed to reset: ${err.message}`,
      };
    }
  }

  function handleExportProgress() {
    let assistedCount = 0;
    completedIds.forEach(id => {
      if (assistedIds.has(id)) assistedCount++;
    });
    const masteredCount = completedIds.size - assistedCount;

    const backupData = {
      version: 1,
      exportedAt: new Date().toISOString(),
      completedIds: Array.from(completedIds),
      completedVersions,
      assistedIds: Array.from(assistedIds),
      drafts,
      stats: {
        total: EXERCISES.length,
        completed: completedIds.size,
        mastered: masteredCount,
        withHints: assistedCount,
        draftCount: Object.keys(drafts).length,
      },
    };

    const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `learn-duckdb-progress-${new Date().toISOString().split('T')[0]}.json`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  function handleImportProgress(
    completed: string[],
    assisted: string[],
    importedDrafts?: Record<string, string>,
    importedVersions?: Record<string, number>
  ) {
    const nextCompleted = new Set(completed);
    const nextAssisted = new Set(assisted);
    const nextVersions = importedVersions || {};
    completedIds = nextCompleted;
    assistedIds = nextAssisted;
    completedVersions = nextVersions;

    try {
      localStorage.setItem(STORAGE_KEY_COMPLETED, JSON.stringify(Array.from(nextCompleted)));
      localStorage.setItem(STORAGE_KEY_ASSISTED, JSON.stringify(Array.from(nextAssisted)));
      localStorage.setItem(STORAGE_KEY_COMPLETED_VERSIONS, JSON.stringify(nextVersions));
    } catch {}

    if (importedDrafts && typeof importedDrafts === 'object') {
      const mergedDrafts = { ...drafts, ...importedDrafts };
      drafts = mergedDrafts;
      if (mergedDrafts[currentExercise.id]) {
        editorSql = mergedDrafts[currentExercise.id];
      }
      try {
        localStorage.setItem(STORAGE_KEY_DRAFTS, JSON.stringify(mergedDrafts));
      } catch {}
    }

    feedback = {
      pass: true,
      message: `Successfully restored progress (${nextCompleted.size} exercises, ${
        importedDrafts ? Object.keys(importedDrafts).length : 0
      } drafts)!`,
    };
  }

  function handleOpenResetConfirm() {
    isResetConfirmOpen = true;
  }

  function handleConfirmReset() {
    completedIds = new Set();
    assistedIds = new Set();
    completedVersions = {};
    drafts = {};

    try {
      localStorage.removeItem(STORAGE_KEY_COMPLETED);
      localStorage.removeItem(STORAGE_KEY_ASSISTED);
      localStorage.removeItem(STORAGE_KEY_COMPLETED_VERSIONS);
      localStorage.removeItem(STORAGE_KEY_DRAFTS);
    } catch {}

    isResetConfirmOpen = false;
    feedback = {
      pass: true,
      message: 'All learning progress has been reset. You now have a clean slate!',
    };
  }

  const currentIndex = $derived(EXERCISES.findIndex(e => e.id === currentExercise.id));
  const hasNext = $derived(currentIndex < EXERCISES.length - 1);
  const hasPrev = $derived(currentIndex > 0);

  function handleNext() {
    if (currentIndex < EXERCISES.length - 1) {
      currentId = EXERCISES[currentIndex + 1].id;
    } else {
      currentId = EXERCISES[0].id;
    }
  }

  function handlePrev() {
    if (currentIndex > 0) {
      currentId = EXERCISES[currentIndex - 1].id;
    } else {
      currentId = EXERCISES[EXERCISES.length - 1].id;
    }
  }

  const currentStep = $derived(currentExercise.steps[0]);
  const maxHints = $derived(currentStep?.hints?.length || 0);
  const isExerciseUpdated = $derived(
    completedIds.has(currentExercise.id) &&
      (completedVersions[currentExercise.id] || 1) < (currentExercise.version || 1)
  );

  function handleHint() {
    revealedHints = Math.min(revealedHints + 1, maxHints);
    playSound('pop');
  }

  function handleShowSolution() {
    if (currentStep?.solution) {
      editorSql = currentStep.solution;
      solutionViewed = true;
    }
  }

  onMount(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;

      const isNextKey = e.altKey && (e.key === 'ArrowRight' || e.code === 'ArrowRight');
      const isPrevKey = e.altKey && (e.key === 'ArrowLeft' || e.code === 'ArrowLeft');
      const isToggleSidebar = (e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'B' || e.code === 'KeyB');
      const isHintKey = e.altKey && (e.key === 'h' || e.key === 'H' || e.code === 'KeyH');

      if (isNextKey) {
        e.preventDefault();
        e.stopPropagation();
        handleNext();
      } else if (isPrevKey) {
        e.preventDefault();
        e.stopPropagation();
        handlePrev();
      } else if (isToggleSidebar) {
        e.preventDefault();
        e.stopPropagation();
        sidebarOpen = !sidebarOpen;
      } else if (isHintKey) {
        e.preventDefault();
        e.stopPropagation();
        handleHint();
      } else if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const active = document.activeElement;
        const isEditing =
          active?.tagName === 'INPUT' ||
          active?.tagName === 'TEXTAREA' ||
          active?.closest('.cm-editor');

        if (!isEditing) {
          e.preventDefault();
          isShortcutsOpen = !isShortcutsOpen;
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown, true);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown, true);
  });
</script>

<div class="min-h-screen flex flex-col bg-canvas text-ink">
  <!-- Studio Top Navigation Bar -->
  <header data-tauri-drag-region class="relative h-14 border-b-3 border-ink bg-surface-card px-2 sm:px-4 flex items-center justify-between shadow-brutal-sm sticky top-0 z-40">
    <div class="flex items-center gap-1.5 sm:gap-2 shrink-0 z-10">
      <button
        type="button"
        onclick={onBackToLanding}
        class="h-8 px-2.5 inline-flex items-center justify-center gap-1 text-xs font-bold border-2 border-ink bg-white hover:bg-duck shadow-brutal-xs active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer shrink-0 leading-none"
        title="Back to Home"
      >
        <ArrowLeft size={14} class="shrink-0" />
        <span class="hidden sm:inline">Home</span>
      </button>

      <ModeSwitcher
        currentMode="exercises"
        onSelectMode={(mode) => {
          if (mode === 'playground') onSwitchToPlayground?.();
          if (mode === 'cheatsheet') onSwitchToCheatSheet?.();
        }}
      />

      <button
        type="button"
        onclick={() => (sidebarOpen = !sidebarOpen)}
        title="Toggle Curriculum Syllabus (Ctrl+B)"
        class="h-8 px-2 sm:px-2.5 inline-flex items-center justify-center gap-1 sm:gap-1.5 bg-duck text-ink text-xs font-bold border-2 border-ink shadow-brutal-xs hover:bg-duck-hover active:translate-x-0.5 active:translate-y-0.5 transition-all cursor-pointer shrink-0 leading-none"
      >
        <BookOpen size={14} class="shrink-0" />
        <span class="hidden xs:inline">Syllabus</span>
        <span class="font-mono text-[10px] sm:text-[11px] ml-0.5 sm:ml-1 bg-ink text-white px-1 sm:px-1.5 py-0.5 leading-none">
          {completedIds.size}/{EXERCISES.length}
        </span>
      </button>
    </div>

    <!-- Center: Module title & Progress -->
    <div class="hidden lg:flex absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 sm:gap-2 text-center max-w-xs lg:max-w-md truncate px-1 pointer-events-none z-0">
      <span class="font-mono text-[11px] font-bold text-ink-muted uppercase truncate">
        {currentModule.title}
      </span>
      <span class="text-slate-300">•</span>
      <span class="font-extrabold text-xs sm:text-sm truncate">{currentExercise.title}</span>
    </div>

    <!-- Right Actions -->
    <div class="flex items-center gap-1 sm:gap-2 shrink-0 z-10">
      <button
        type="button"
        onclick={() => (isShortcutsOpen = true)}
        title="View keyboard shortcuts (?)"
        class="hidden md:inline-flex h-8 px-2 border-2 border-ink hover:bg-duck text-xs font-mono items-center gap-1 cursor-pointer shadow-brutal-xs leading-none"
      >
        <Keyboard size={13} />
        <span class="hidden sm:inline text-[11px] font-bold">Shortcuts</span>
      </button>

      <button
        type="button"
        onclick={handleResetDb}
        title="Reset database to seed rows"
        class="h-8 px-2 sm:px-2.5 inline-flex items-center gap-1 border-2 border-ink hover:bg-slate-100 text-xs font-mono cursor-pointer shadow-brutal-xs leading-none"
      >
        <RefreshCw size={13} />
        <span class="hidden sm:inline text-[11px]">Reset DB</span>
      </button>

      <div class="h-8 inline-flex items-center border-2 border-ink shadow-brutal-xs bg-white">
        <button
          type="button"
          onclick={handlePrev}
          disabled={!hasPrev}
          class="h-full px-2 hover:bg-duck disabled:opacity-30 disabled:hover:bg-transparent border-r border-ink cursor-pointer inline-flex items-center justify-center"
          title="Previous Exercise"
        >
          <ChevronLeft size={15} />
        </button>
        <button
          type="button"
          onclick={handleNext}
          disabled={!hasNext}
          class="h-full px-2 hover:bg-duck disabled:opacity-30 disabled:hover:bg-transparent cursor-pointer inline-flex items-center justify-center"
          title="Next Exercise"
        >
          <ChevronRight size={15} />
        </button>
      </div>

      <WindowControls {onOpenSettings} hasUpdate={hasUpdateAvailable} />
    </div>
  </header>

  <!-- Main Studio Body -->
  <div class="flex-1 flex flex-col lg:flex-row relative">
    <CurriculumSidebar
      currentExerciseId={currentExercise.id}
      onSelectExercise={(id) => (currentId = id)}
      {completedIds}
      {completedVersions}
      {assistedIds}
      isOpen={sidebarOpen}
      onClose={() => (sidebarOpen = false)}
      onResetProgress={handleOpenResetConfirm}
      onExportProgress={handleExportProgress}
      onImportProgress={handleImportProgress}
    />

    <!-- Mobile View Switcher Tabs -->
    <div class="lg:hidden flex items-center border-b-2 border-ink bg-surface-muted sticky top-[calc(3.5rem+env(safe-area-inset-top,0px))] z-20">
      <button
        type="button"
        onclick={() => (mobileTab = 'editor')}
        class={`flex-1 py-2 text-xs font-bold flex items-center justify-center gap-1.5 border-r border-ink transition-colors cursor-pointer ${
          mobileTab === 'editor'
            ? 'bg-duck text-ink font-black shadow-inner'
            : 'text-ink-muted hover:bg-slate-100'
        }`}
      >
        <Zap size={13} class="shrink-0" />
        <span>Code & Results</span>
        {#if queryResult}
          <span class="w-2 h-2 rounded-full bg-emerald-600 inline-block shrink-0"></span>
        {/if}
      </button>

      <button
        type="button"
        onclick={() => (mobileTab = 'task')}
        class={`flex-1 py-2 text-xs font-bold flex items-center justify-center gap-1.5 border-r border-ink transition-colors cursor-pointer ${
          mobileTab === 'task'
            ? 'bg-duck text-ink font-black shadow-inner'
            : 'text-ink-muted hover:bg-slate-100'
        }`}
      >
        <span>📝 Task</span>
        {#if revealedHints > 0}
          <span class="text-[10px] bg-amber-200 text-amber-900 px-1 font-mono font-bold">
            {revealedHints}
          </span>
        {/if}
      </button>

      <button
        type="button"
        onclick={() => (mobileTab = 'schema')}
        class={`flex-1 py-2 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
          mobileTab === 'schema'
            ? 'bg-duck text-ink font-black shadow-inner'
            : 'text-ink-muted hover:bg-slate-100'
        }`}
      >
        <span>🗄️ Schema</span>
        <span class="text-[10px] bg-ink text-white px-1 font-mono">
          {currentDb.tables.length}
        </span>
      </button>
    </div>

    <!-- Studio Workspace Content -->
    <main class="flex-1 p-2.5 sm:p-3 lg:p-4 min-w-0">
      <div class="flex flex-col lg:flex-row gap-4 items-start">
        <!-- Left Column: Task Description & Schema Explorer -->
        <div
          class={`w-full lg:w-[380px] xl:w-[420px] flex-col gap-4 shrink-0 ${
            mobileTab === 'editor' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div
            class={`border-3 border-ink bg-surface-card p-3.5 sm:p-4 shadow-brutal flex-col gap-3 ${
              mobileTab === 'schema' ? 'hidden lg:flex' : 'flex'
            }`}
          >
            <div class="flex items-center justify-between border-b border-ink/20 pb-2">
              <div class="flex items-center gap-2">
                <img src={logoUrl} alt="Learn DuckDB" class="w-5 h-5 object-contain shrink-0" />
                <span class="font-mono text-xs font-bold text-ink-muted uppercase">
                  Exercise {currentIndex + 1} of {EXERCISES.length}
                </span>
              </div>
              {#if currentExercise.isDuckDbFeature}
                <span class="inline-flex items-center gap-1 text-[10px] bg-amber-200 text-amber-900 px-2 py-0.5 font-bold border border-amber-400">
                  <Sparkles size={11} /> DuckDB Feature
                </span>
              {/if}
            </div>

            <div>
              <h2 class="text-lg sm:text-xl font-extrabold tracking-tight text-ink">
                {currentExercise.title}
              </h2>
              <p class="text-xs text-ink-muted mt-2 leading-relaxed font-sans">
                {currentExercise.concept}
              </p>
            </div>

            {#if currentExercise.example}
              <div class="bg-slate-100 border border-slate-300 p-2 text-xs font-mono text-slate-800 overflow-x-auto overflow-y-hidden overscroll-x-contain overscroll-y-auto whitespace-pre-wrap break-words">
                <span class="text-[10px] uppercase font-bold text-slate-500 block mb-1">
                  Example Syntax
                </span>
                <code>{currentExercise.example}</code>
              </div>
            {/if}

            <DialectCompatibility
              compatibility={currentExercise.compatibility}
              isDuckDbFeature={currentExercise.isDuckDbFeature}
            />

            <div class="p-3 bg-duck-light border-2 border-duck-dark">
              <div class="flex items-center justify-between gap-2 mb-1">
                <span class="text-[10px] uppercase font-extrabold text-amber-900 block tracking-wider">
                  Your Task:
                </span>
                {#if isExerciseUpdated}
                  <span
                    class="inline-flex items-center gap-1 text-[9px] font-bold px-1.5 py-0.5 bg-amber-200 border border-amber-400 text-amber-950 shrink-0"
                    title="Updated with new requirements since you completed it"
                  >
                    <RotateCcw size={9} class="text-amber-800 shrink-0" /> Updated
                  </span>
                {/if}
              </div>
              <p class="text-xs font-bold text-ink leading-snug">
                {currentStep?.task}
              </p>
            </div>

            {#if revealedHints > 0 && currentStep?.hints}
              <div class="space-y-1.5 p-3 bg-amber-50 border border-amber-300 text-xs">
                <div class="flex items-center gap-1 text-amber-800 font-bold text-[11px]">
                  <HelpCircle size={13} />
                  <span>Hints:</span>
                </div>
                {#each currentStep.hints.slice(0, revealedHints) as hint}
                  <p class="text-amber-900 font-mono text-[11px] pl-3 border-l-2 border-amber-400">
                    {hint}
                  </p>
                {/each}
              </div>
            {/if}

            <div class="lg:hidden pt-1">
              <button
                type="button"
                onclick={() => (mobileTab = 'editor')}
                class="w-full py-2.5 px-4 bg-duck text-ink font-extrabold text-xs border-2 border-ink shadow-brutal-sm flex items-center justify-center gap-1.5 cursor-pointer hover:bg-duck-hover active:translate-x-0.5 active:translate-y-0.5"
              >
                <span>Open Code Editor</span>
                <ChevronRight size={14} />
              </button>
            </div>
          </div>

          <div class={mobileTab === 'task' ? 'hidden lg:block' : 'block'}>
            <SchemaExplorer database={currentDb} onPreviewTable={handlePreviewTable} />
          </div>
        </div>

        <!-- Right Column: Code Editor & Results Grid -->
        <div
          class={`flex-1 flex-col gap-3 sm:gap-4 min-w-0 w-full ${
            mobileTab !== 'editor' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <!-- Quick Task Header banner on mobile -->
          <div class="lg:hidden p-2.5 bg-duck-light border-2 border-duck-dark shadow-xs flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 mb-0.5">
                <span class="text-[10px] uppercase font-extrabold text-amber-900 block tracking-wider">
                  Your Task:
                </span>
                {#if isExerciseUpdated}
                  <span class="inline-flex items-center gap-0.5 text-[8px] font-bold px-1 py-0.2 bg-amber-200 border border-amber-400 text-amber-950">
                    <RotateCcw size={8} class="shrink-0" /> Updated
                  </span>
                {/if}
              </div>
              <p class="text-xs font-bold text-ink leading-snug line-clamp-3">
                {currentStep?.task}
              </p>
            </div>
            <button
              type="button"
              onclick={() => (mobileTab = 'task')}
              class="text-[11px] font-bold text-amber-900 underline shrink-0 hover:text-ink whitespace-nowrap self-center px-1 py-1"
            >
              View Details & Hints
            </button>
          </div>

          <SqlEditor
            value={editorSql}
            onChange={handleEditorChange}
            onRun={handleRunQuery}
            onCheck={handleCheckAnswer}
            onNext={handleNext}
            {hasNext}
            onPrev={handlePrev}
            {hasPrev}
            onToggleSidebar={() => (sidebarOpen = !sidebarOpen)}
            onReset={() => handleEditorChange('')}
            onHint={handleHint}
            onShowSolution={handleShowSolution}
            hintCount={revealedHints}
            {maxHints}
            {isChecking}
            {isRunning}
          />

          <!-- Live Results Table & Interactive Svelte Query Visualizer -->
          <div bind:this={resultsEl} class="w-full space-y-2">
            <div class="flex items-center justify-between gap-2">
              <div class="inline-flex border-2 border-ink bg-white p-0.5 shadow-brutal-xs" role="tablist" aria-label="Output Mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={resultViewTab === 'results'}
                  onclick={() => (resultViewTab = 'results')}
                  class={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-extrabold transition-colors cursor-pointer ${
                    resultViewTab === 'results'
                      ? 'bg-duck text-ink border border-ink'
                      : 'text-ink-muted hover:text-ink hover:bg-slate-100'
                  }`}
                >
                  <Table2 size={13} />
                  <span>Results</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={resultViewTab === 'visualize'}
                  onclick={() => (resultViewTab = 'visualize')}
                  class={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-extrabold transition-colors cursor-pointer ${
                    resultViewTab === 'visualize'
                      ? 'bg-duck text-ink border border-ink'
                      : 'text-ink-muted hover:text-ink hover:bg-slate-100'
                  }`}
                >
                  <Workflow size={13} />
                  <span>Visualize</span>
                </button>
              </div>
            </div>

            {#if resultViewTab === 'results'}
              <ResultsTable
                result={queryResult}
                {feedback}
                onNextExercise={handleNext}
                hasNextExercise={hasNext}
              />
            {:else}
              <QueryVisualizer
                sql={editorSql}
                getRunner={async () => (await initDuckDB()).conn}
                databaseKey={currentExercise.db}
                {traceTrigger}
              />
            {/if}
          </div>
        </div>
      </div>
    </main>
  </div>

  <KeyboardShortcutsModal
    isOpen={isShortcutsOpen}
    onClose={() => (isShortcutsOpen = false)}
  />

  <ConfirmModal
    isOpen={isResetConfirmOpen}
    title="Reset All Progress?"
    message="Are you sure you want to reset all your learning progress?"
    confirmLabel="Yes, Reset Everything"
    cancelLabel="Cancel"
    variant="danger"
    onConfirm={handleConfirmReset}
    onCancel={() => (isResetConfirmOpen = false)}
  >
    {#snippet iconSlot()}
      <AlertTriangle size={18} class="text-rose-700 shrink-0" />
    {/snippet}
    {#snippet detailSlot()}
      <div class="space-y-1">
        <p class="font-semibold">This will permanently clear:</p>
        <ul class="list-disc pl-4 space-y-0.5 text-[11px]">
          <li>All completed and mastered exercises across all {MODULES.length} modules</li>
          <li>Hint-assisted completion history</li>
          <li>All saved SQL drafts in your browser</li>
        </ul>
        <p class="mt-2 text-ink-muted text-[10px]">
          This action cannot be undone. You can click <strong>Backup</strong> in the syllabus drawer first if you wish to save a copy.
        </p>
      </div>
    {/snippet}
  </ConfirmModal>
</div>
