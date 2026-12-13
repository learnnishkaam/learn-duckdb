<script lang="ts">
  import { untrack } from 'svelte';
  import { slide, fade } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { MODULES, EXERCISES } from '../../data/curriculum';
  import BookOpen from '@lucide/svelte/icons/book-open';
  import Check from '@lucide/svelte/icons/check';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Search from '@lucide/svelte/icons/search';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import X from '@lucide/svelte/icons/x';
  import Download from '@lucide/svelte/icons/download';
  import Upload from '@lucide/svelte/icons/upload';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';

  function isString(val: unknown): val is string {
    return Object.prototype.toString.call(val) === '[object String]';
  }

  function isNumber(val: unknown): val is number {
    return Object.prototype.toString.call(val) === '[object Number]' && !Number.isNaN(val);
  }

  function isStringArray(val: unknown): val is string[] {
    return Array.isArray(val) && val.every(isString);
  }

  function isStringRecord(val: unknown): val is Record<string, string> {
    if (Object.prototype.toString.call(val) !== '[object Object]' || val === null) {
      return false;
    }
    return Object.values(Object(val)).every(isString);
  }

  function isNumberRecord(val: unknown): val is Record<string, number> {
    if (Object.prototype.toString.call(val) !== '[object Object]' || val === null) {
      return false;
    }
    return Object.values(Object(val)).every(isNumber);
  }

  interface Props {
    currentExerciseId: string;
    onSelectExercise: (id: string) => void;
    completedIds: Set<string>;
    completedVersions?: Record<string, number>;
    assistedIds?: Set<string>;
    isOpen: boolean;
    onClose: () => void;
    onResetProgress?: () => void;
    onExportProgress?: () => void;
    onImportProgress?: (
      completed: string[],
      assisted: string[],
      drafts?: Record<string, string>,
      versions?: Record<string, number>
    ) => void;
  }

  let {
    currentExerciseId,
    onSelectExercise,
    completedIds,
    completedVersions = {},
    assistedIds = new Set<string>(),
    isOpen,
    onClose,
    onResetProgress,
    onExportProgress,
    onImportProgress,
  }: Props = $props();

  let search = $state('');
  let fileInputEl: HTMLInputElement | undefined = $state();
  let scrollContainerEl: HTMLDivElement | undefined = $state();
  let activeExerciseEl: HTMLElement | null = null;
  const moduleCardRefs: Record<string, HTMLDivElement | null> = {};
  let activeExerciseTimer: ReturnType<typeof setTimeout> | null = null;
  let moduleAccordionTimer: ReturnType<typeof setTimeout> | null = null;

  let expandedModules = $state<Record<string, boolean>>({});

  function prefersReducedMotion(): boolean {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function registerModuleCard(node: HTMLDivElement, modId: string) {
    moduleCardRefs[modId] = node;
    return {
      destroy() {
        if (moduleCardRefs[modId] === node) {
          moduleCardRefs[modId] = null;
        }
      },
    };
  }

  function trackActiveExercise(node: HTMLElement, active: boolean) {
    if (active) activeExerciseEl = node;
    return {
      update(nextActive: boolean) {
        if (nextActive) {
          activeExerciseEl = node;
        } else if (activeExerciseEl === node) {
          activeExerciseEl = null;
        }
      },
      destroy() {
        if (activeExerciseEl === node) {
          activeExerciseEl = null;
        }
      },
    };
  }

  $effect(() => {
    const id = currentExerciseId;
    untrack(() => {
      const currentEx = EXERCISES.find(e => e.id === id);
      if (currentEx) {
        expandedModules = { [currentEx.module]: true };
      } else {
        expandedModules = { select: true };
      }
    });
  });

  // Keep active exercise centered in view whenever sidebar opens or active exercise changes
  $effect(() => {
    const open = isOpen;
    const _id = currentExerciseId;
    void _id;
    if (!open) return;

    if (activeExerciseTimer) clearTimeout(activeExerciseTimer);

    activeExerciseTimer = setTimeout(() => {
      const activeEl = activeExerciseEl;
      const container = scrollContainerEl;
      if (!activeEl || !container) return;

      const containerRect = container.getBoundingClientRect();
      const activeRect = activeEl.getBoundingClientRect();
      const targetCenter = activeRect.top + activeRect.height / 2;
      const containerCenter = containerRect.top + containerRect.height / 2;
      const offset = targetCenter - containerCenter;

      container.scrollBy({
        top: offset,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    }, 280);

    return () => {
      if (activeExerciseTimer) clearTimeout(activeExerciseTimer);
    };
  });

  $effect(() => {
    return () => {
      if (activeExerciseTimer) clearTimeout(activeExerciseTimer);
      if (moduleAccordionTimer) clearTimeout(moduleAccordionTimer);
    };
  });

  function toggleModule(modId: string, modEl?: HTMLElement | null) {
    const isOpening = !expandedModules[modId];
    expandedModules = isOpening ? { [modId]: true } : {};

    if (isOpening) {
      if (moduleAccordionTimer) clearTimeout(moduleAccordionTimer);

      moduleAccordionTimer = setTimeout(() => {
        const container = scrollContainerEl;
        const targetEl = moduleCardRefs[modId] || modEl;
        if (!container || !targetEl) return;

        const containerRect = container.getBoundingClientRect();
        const targetRect = targetEl.getBoundingClientRect();
        const offset = targetRect.top - containerRect.top - 8;

        container.scrollBy({
          top: offset,
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        });
      }, 50);
    }
  }

  function handleFileImport(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = event => {
      try {
        const raw = event.target?.result;
        if (!isString(raw)) return;
        const data = JSON.parse(raw);

        if (isStringArray(data.completedIds) && onImportProgress) {
          onImportProgress(
            data.completedIds,
            isStringArray(data.assistedIds) ? data.assistedIds : [],
            isStringRecord(data.drafts) ? data.drafts : undefined,
            isNumberRecord(data.completedVersions) ? data.completedVersions : undefined
          );
        }
      } catch (err) {
        console.error('Invalid progress backup file:', err);
      }
    };

    reader.readAsText(file);
    input.value = '';
  }

  const filteredExercises = $derived(
    search.trim()
      ? EXERCISES.filter(
          e =>
            e.title.toLowerCase().includes(search.toLowerCase()) ||
            e.concept.toLowerCase().includes(search.toLowerCase()) ||
            e.id.toLowerCase().includes(search.toLowerCase())
        )
      : null
  );

  const currentModuleId = $derived(
    EXERCISES.find(e => e.id === currentExerciseId)?.module
  );

  const assistedCount = $derived.by(() => {
    let count = 0;
    completedIds.forEach(id => {
      if (assistedIds.has(id)) count++;
    });
    return count;
  });

  const masteredCount = $derived(completedIds.size - assistedCount);
  const remainingCount = $derived(Math.max(0, EXERCISES.length - completedIds.size));

  function handleExerciseClick(id: string) {
    onSelectExercise(id);

    const win = globalThis.window;
    if (win && win.innerWidth < 1024) {
      onClose();
    }
  }
</script>

<!-- Mobile Backdrop -->
{#if isOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    transition:fade={{ duration: prefersReducedMotion() ? 0 : 200 }}
    onclick={onClose}
    class="fixed inset-0 top-[calc(3.5rem+env(safe-area-inset-top,0px))] bg-ink/50 z-30 lg:hidden"
  ></div>
{/if}

<!-- Drawer Container -->
<aside
  class={`fixed lg:sticky top-[calc(3.5rem+env(safe-area-inset-top,0px))] bottom-0 h-[calc(100vh-3.5rem-env(safe-area-inset-top,0px))] left-0 z-35 bg-surface-card border-r-3 border-ink flex flex-col transition-all duration-200 ease-in-out shrink-0 ${
    isOpen
      ? 'w-[88vw] max-w-[340px] sm:w-80 translate-x-0 opacity-100'
      : 'w-0 -translate-x-full lg:translate-x-0 lg:w-0 border-r-0 overflow-hidden opacity-0 pointer-events-none'
  }`}
>
  <div class="w-full sm:w-80 flex-1 flex flex-col h-full overflow-hidden pb-[env(safe-area-inset-bottom,0px)]">
    <!-- Top Header -->
    <div class="p-3 sm:p-4 border-b-2 border-ink bg-surface-muted flex items-center justify-between min-w-0">
      <div class="flex items-center gap-2 min-w-0">
        <BookOpen size={18} class="text-ink shrink-0" />
        <span class="font-extrabold text-xs sm:text-sm tracking-tight uppercase truncate">
          Curriculum Syllabus
        </span>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <span class="text-xs font-mono font-bold px-1.5 sm:px-2 py-0.5 bg-duck border border-ink">
          {completedIds.size}/{EXERCISES.length}
        </span>
        <button
          type="button"
          onclick={onClose}
          title="Close Syllabus (Ctrl+B)"
          class="p-1 hover:bg-slate-200 border border-ink cursor-pointer"
        >
          <X size={16} />
        </button>
      </div>
    </div>

    <!-- Search -->
    <div class="p-3 border-b-2 border-ink">
      <div class="relative">
        <Search size={14} class="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted" />
        <input
          type="text"
          placeholder={`Search ${EXERCISES.length} exercises...`}
          bind:value={search}
          class="w-full pl-8 pr-3 py-1.5 text-xs font-sans border-2 border-ink focus:outline-none focus:bg-duck-light/40"
        />
      </div>
    </div>

    <!-- Legend -->
    <div class="px-3 py-1.5 bg-slate-50 border-b border-ink/20 flex items-center justify-between text-[10px] text-ink-muted">
      <span
        class="flex items-center gap-1.5"
        title="Solved independently without hints or solution"
      >
        <span class="w-3.5 h-3.5 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
          <Check size={9} strokeWidth={3} />
        </span>
        <span class="font-semibold text-slate-700">Mastered</span>
      </span>
      <span
        class="flex items-center gap-1.5"
        title="Solved with revealed hints or solution"
      >
        <span class="w-3.5 h-3.5 rounded-full bg-emerald-100 border border-emerald-400 text-emerald-700 flex items-center justify-center shrink-0">
          <Check size={9} strokeWidth={2.5} />
        </span>
        <span class="font-semibold text-slate-700">With hints</span>
      </span>
    </div>

    <!-- Exercises list -->
    <div bind:this={scrollContainerEl} class="flex-1 overflow-y-auto overscroll-contain p-2 space-y-2">
      {#if filteredExercises}
        <div class="space-y-1">
          <p class="text-[11px] font-bold text-ink-muted px-2 py-1">
            Found {filteredExercises.length} results:
          </p>
          {#each filteredExercises as ex (ex.id)}
            <button
              type="button"
              use:trackActiveExercise={ex.id === currentExerciseId}
              onclick={() => handleExerciseClick(ex.id)}
              class={`w-full text-left p-2 border-2 border-ink text-xs flex items-center justify-between transition-colors cursor-pointer ${
                ex.id === currentExerciseId
                  ? 'bg-duck font-bold shadow-brutal-sm'
                  : 'bg-white hover:bg-duck-light'
              }`}
            >
              <div class="truncate pr-2">
                <span class="font-mono text-[10px] text-ink-muted block uppercase">
                  {ex.module}
                </span>
                <span class="truncate">{ex.title}</span>
              </div>
              {#if completedIds.has(ex.id)}
                {#if (completedVersions[ex.id] || 1) < (ex.version || 1)}
                  <div
                    class="inline-flex items-center gap-1 px-1.5 py-0.5 bg-amber-100 border border-amber-400 text-amber-900 text-[9px] font-bold shrink-0 shadow-xs"
                    title="Updated with new requirements since you completed it (Solve again to re-verify)"
                  >
                    <RotateCcw size={9} class="text-amber-800 shrink-0" />
                    <span>Updated</span>
                  </div>
                {:else if assistedIds.has(ex.id)}
                  <div
                    class="w-4 h-4 rounded-full bg-emerald-100 border border-emerald-400 text-emerald-700 flex items-center justify-center shrink-0"
                    title="Completed with hints (Solve independently to earn mastery)"
                  >
                    <Check size={10} strokeWidth={2.5} />
                  </div>
                {:else}
                  <div
                    class="w-4 h-4 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0"
                    title="Mastered (Solved independently)"
                  >
                    <Check size={11} strokeWidth={3} />
                  </div>
                {/if}
              {/if}
            </button>
          {/each}
        </div>
      {:else}
        {#each MODULES as mod, index (mod.id)}
          {@const modExercises = EXERCISES.filter(e => e.module === mod.id)}
          {@const isExpanded = !!expandedModules[mod.id]}
          {@const isCurrentModule = mod.id === currentModuleId}
          {@const completedCount = modExercises.filter(e => completedIds.has(e.id)).length}
          {@const allDone = completedCount === modExercises.length && modExercises.length > 0}

          <div
            use:registerModuleCard={mod.id}
            class={`border-2 border-ink transition-colors ${
              isCurrentModule
                ? 'bg-[#FFFDF5] border-ink ring-2 ring-duck ring-offset-1 shadow-brutal-sm'
                : 'bg-white'
            }`}
          >
            <!-- Module header -->
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
              onclick={(e) => toggleModule(mod.id, e.currentTarget.parentElement)}
              class={`relative overflow-hidden flex items-center justify-between p-2.5 cursor-pointer select-none transition-colors ${
                isCurrentModule
                  ? 'bg-amber-50/80 hover:bg-duck-light border-l-4 border-l-duck'
                  : 'hover:bg-duck-light/50'
              }`}
            >
              <!-- Tilted Yellow Pixelated Bar Animation -->
              {#if isCurrentModule}
                <div class="absolute inset-0 pointer-events-none overflow-hidden z-0">
                  <div class="absolute top-0 bottom-0 left-0 w-[68px] h-full animate-pixel-sheen">
                    <svg
                      viewBox="0 0 70 42"
                      width="70"
                      height="42"
                      preserveAspectRatio="none"
                      class="w-full h-full block"
                      aria-hidden="true"
                    >
                      <g transform="skewX(-24)">
                        <rect x="4" y="2" width="4" height="4" fill="#FEC62E" opacity="0.45" />
                        <rect x="4" y="10" width="4" height="4" fill="#D97706" opacity="0.55" />
                        <rect x="4" y="18" width="4" height="4" fill="#FEC62E" opacity="0.5" />
                        <rect x="4" y="26" width="4" height="4" fill="#D97706" opacity="0.45" />
                        <rect x="4" y="34" width="4" height="4" fill="#FEC62E" opacity="0.5" />

                        <rect x="11" y="0" width="5" height="5" fill="#FEC62E" opacity="0.85" />
                        <rect x="11" y="8" width="5" height="5" fill="#FFE066" opacity="0.95" />
                        <rect x="11" y="16" width="5" height="5" fill="#FEC62E" opacity="0.85" />
                        <rect x="11" y="24" width="5" height="5" fill="#FFE066" opacity="0.95" />
                        <rect x="11" y="32" width="5" height="5" fill="#D97706" opacity="0.8" />

                        <rect x="18" y="0" width="6" height="6" fill="#FEC62E" stroke="#111827" stroke-width="0.75" />
                        <rect x="18" y="8" width="6" height="6" fill="#FFF9C4" stroke="#111827" stroke-width="0.75" />
                        <rect x="18" y="16" width="6" height="6" fill="#FFE600" stroke="#111827" stroke-width="0.75" />
                        <rect x="18" y="24" width="6" height="6" fill="#FFF9C4" stroke="#111827" stroke-width="0.75" />
                        <rect x="18" y="32" width="6" height="6" fill="#FEC62E" stroke="#111827" stroke-width="0.75" />

                        <rect x="26" y="2" width="6" height="6" fill="#FFE600" stroke="#111827" stroke-width="0.75" />
                        <rect x="26" y="10" width="6" height="6" fill="#FFFFFF" stroke="#111827" stroke-width="0.75" />
                        <rect x="26" y="18" width="6" height="6" fill="#FFE600" stroke="#111827" stroke-width="0.75" />
                        <rect x="26" y="26" width="6" height="6" fill="#FFFFFF" stroke="#111827" stroke-width="0.75" />
                        <rect x="26" y="34" width="6" height="6" fill="#FFE600" stroke="#111827" stroke-width="0.75" />

                        <rect x="34" y="0" width="5" height="5" fill="#FEC62E" opacity="0.85" />
                        <rect x="34" y="8" width="5" height="5" fill="#FFE066" opacity="0.95" />
                        <rect x="34" y="16" width="5" height="5" fill="#FEC62E" opacity="0.85" />
                        <rect x="34" y="24" width="5" height="5" fill="#FFE066" opacity="0.9" />
                        <rect x="34" y="32" width="5" height="5" fill="#D97706" opacity="0.75" />

                        <rect x="41" y="4" width="4" height="4" fill="#FEC62E" opacity="0.55" />
                        <rect x="41" y="12" width="4" height="4" fill="#D97706" opacity="0.65" />
                        <rect x="41" y="20" width="4" height="4" fill="#FEC62E" opacity="0.55" />
                        <rect x="41" y="28" width="4" height="4" fill="#FEC62E" opacity="0.45" />
                      </g>
                    </svg>
                  </div>
                </div>
              {/if}

              <div class="flex items-center gap-2 relative z-10 min-w-0 pr-1">
                <span
                  class={`w-5 h-5 flex items-center justify-center font-mono text-[10px] shrink-0 transition-colors ${
                    isCurrentModule
                      ? 'bg-duck text-ink font-black border border-ink shadow-brutal-xs'
                      : 'font-bold bg-ink text-white'
                  }`}
                >
                  {index + 1}
                </span>
                <span class="font-extrabold text-xs text-ink truncate">
                  {mod.title}
                </span>
                {#if isCurrentModule}
                  <span class="inline-flex items-center gap-1 px-1.5 py-0.2 bg-duck text-ink font-mono text-[9px] font-black uppercase border border-ink shadow-brutal-xs shrink-0 tracking-wider">
                    Current
                  </span>
                {/if}
              </div>

              <div class="flex items-center gap-1.5 shrink-0 relative z-10">
                <span
                  class={`text-[10px] font-mono font-bold px-1.5 py-0.2 border ${
                    allDone
                      ? 'bg-emerald-100 border-emerald-500 text-emerald-800'
                      : 'bg-slate-100 border-slate-300 text-slate-600'
                  }`}
                >
                  {completedCount}/{modExercises.length}
                </span>
                <span
                  class={`inline-flex items-center justify-center shrink-0 transition-transform duration-200 ${
                    isExpanded ? 'rotate-90' : ''
                  }`}
                >
                  <ChevronRight size={14} />
                </span>
              </div>
            </div>

            <!-- Exercises in module -->
            {#if isExpanded}
              <div
                data-module-body
                transition:slide={{ duration: prefersReducedMotion() ? 0 : 220, easing: cubicOut }}
                class="overflow-hidden"
              >
                <div class="border-t border-ink/20 divide-y divide-slate-100">
                  {#each modExercises as ex, exIdx (ex.id)}
                    {@const isActive = ex.id === currentExerciseId}
                    {@const isDone = completedIds.has(ex.id)}
                    {@const isAssisted = assistedIds.has(ex.id)}
                    <!-- svelte-ignore a11y_click_events_have_key_events -->
                    <!-- svelte-ignore a11y_no_static_element_interactions -->
                    <div
                      use:trackActiveExercise={isActive}
                      onclick={() => handleExerciseClick(ex.id)}
                      class={`flex items-center justify-between px-3 py-2 cursor-pointer text-xs transition-colors active:opacity-80 ${
                        isActive
                          ? 'bg-duck text-ink font-bold border-l-4 border-l-ink'
                          : 'hover:bg-duck-light/60 text-slate-700'
                      }`}
                    >
                      <div class="flex items-center gap-2 truncate pr-2">
                        <span class="font-mono text-[10px] text-ink-subtle w-4">
                          {exIdx + 1}.
                        </span>
                        <span class="truncate">{ex.title}</span>
                        {#if ex.isDuckDbFeature}
                          <span class="inline-flex items-center gap-0.5 text-[9px] bg-amber-200 text-amber-900 px-1 font-bold border border-amber-400">
                            <Sparkles size={9} />
                            DuckDB
                          </span>
                        {/if}
                      </div>

                      {#if isDone}
                        {#if (completedVersions[ex.id] || 1) < (ex.version || 1)}
                          <div
                            class="inline-flex items-center gap-1 px-1.5 py-0.5 bg-amber-100 border border-amber-400 text-amber-900 text-[9px] font-bold shrink-0 shadow-xs"
                            title="Updated with new requirements since you completed it (Solve again to re-verify)"
                          >
                            <RotateCcw size={9} class="text-amber-800 shrink-0" />
                            <span>Updated</span>
                          </div>
                        {:else if isAssisted}
                          <div
                            class="w-4 h-4 rounded-full bg-emerald-100 border border-emerald-400 text-emerald-700 flex items-center justify-center shrink-0"
                            title="Completed with hints (Solve independently to earn mastery)"
                          >
                            <Check size={10} strokeWidth={2.5} />
                          </div>
                        {:else}
                          <div
                            class="w-4 h-4 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0"
                            title="Mastered (Solved independently)"
                          >
                            <Check size={11} strokeWidth={3} />
                          </div>
                        {/if}
                      {/if}
                    </div>
                  {/each}
                </div>
              </div>
            {/if}
          </div>
        {/each}
      {/if}

      <!-- Progress Summary & Reset -->
      <div class="border-2 border-ink bg-slate-50 p-3 space-y-2.5 text-xs mt-4">
        <div class="flex items-center justify-between text-[11px] font-mono">
          <span class="text-emerald-700 font-bold" title="Mastered with 0 hints">
            {masteredCount} Mastered
          </span>
          <span class="text-amber-700 font-bold" title="Solved with hints or solution">
            {assistedCount} With Hints
          </span>
          <span class="text-slate-500 font-bold" title="Exercises to complete">
            {remainingCount} Left
          </span>
        </div>

        <div class="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200">
          {#if onExportProgress}
            <button
              type="button"
              onclick={onExportProgress}
              class="flex items-center justify-center gap-1.5 py-1.5 px-2 bg-white hover:bg-duck border border-ink text-[11px] font-bold shadow-brutal-xs transition-colors cursor-pointer"
              title="Backup learning progress as a JSON file"
            >
              <Download size={12} />
              <span>Backup</span>
            </button>
          {/if}

          <button
            type="button"
            onclick={() => fileInputEl?.click()}
            class="flex items-center justify-center gap-1.5 py-1.5 px-2 bg-white hover:bg-duck border border-ink text-[11px] font-bold shadow-brutal-xs transition-colors cursor-pointer"
            title="Restore learning progress from a backup JSON file"
          >
            <Upload size={12} />
            <span>Import</span>
          </button>
          <input
            bind:this={fileInputEl}
            type="file"
            accept=".json"
            onchange={handleFileImport}
            class="hidden"
          />
        </div>

        {#if onResetProgress}
          <div class="pt-2 border-t border-slate-200">
            <button
              type="button"
              onclick={onResetProgress}
              class="w-full text-center text-[11px] font-bold text-red-600 hover:text-red-800 hover:underline py-0.5 cursor-pointer"
            >
              Reset all progress
            </button>
          </div>
        {/if}
      </div>
    </div>
  </div>
</aside>
