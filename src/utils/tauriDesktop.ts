interface TauriInternals {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  transformCallback?: (cb: (event: { payload?: unknown }) => void, once?: boolean) => number;
}

interface TauriWindow extends Window {
  __TAURI_INTERNALS__?: TauriInternals;
}

function getTauriInternals(): TauriInternals | null {
  if (typeof window === 'undefined') return null;
  return (window as TauriWindow).__TAURI_INTERNALS__ ?? null;
}

export function isTauriDesktop(): boolean {
  return getTauriInternals() !== null;
}

export async function openExternalUrl(url: string): Promise<boolean> {
  const internals = getTauriInternals();
  if (!internals || typeof internals.invoke !== 'function') return false;
  try {
    await internals.invoke('open_external_url', { url });
    return true;
  } catch {
    return false;
  }
}

export async function listenToNativeZoom(
  onZoom: (factor: number) => void
): Promise<() => void> {
  const internals = getTauriInternals();
  if (
    !internals ||
    typeof internals.invoke !== 'function' ||
    typeof internals.transformCallback !== 'function'
  ) {
    return () => {};
  }

  try {
    const handlerId = internals.transformCallback((event) => {
      const factor = event?.payload;
      if (typeof factor === 'number' && Number.isFinite(factor) && factor > 0) {
        onZoom(factor);
      }
    });

    const eventId = await internals.invoke<number>('plugin:event|listen', {
      event: 'native-zoom',
      target: { kind: 'Any' },
      handler: handlerId,
    });

    return () => {
      internals
        .invoke('plugin:event|unlisten', { event: 'native-zoom', eventId })
        .catch(() => {});
    };
  } catch {
    return () => {};
  }
}

/**
 * Intercepts clicks on external http(s) links when running inside Tauri Desktop
 * and routes them to the host OS browser via the Rust `open_external_url` command.
 * Also prevents WebKitGTK page-zoom shortcuts so only interactive canvases zoom.
 */
export function installTauriDesktopHandlers(): void {
  if (!isTauriDesktop() || typeof document === 'undefined') return;

  document.addEventListener(
    'click',
    (e) => {
      if (e.defaultPrevented || e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;

      const href = anchor.getAttribute('href')?.trim();
      if (!href || (!href.startsWith('https://') && !href.startsWith('http://'))) return;

      e.preventDefault();
      void openExternalUrl(href);
    },
    true
  );

  window.addEventListener(
    'keydown',
    (e) => {
      if ((e.ctrlKey || e.metaKey) && ['+', '=', '-', '_', '0'].includes(e.key)) {
        e.preventDefault();
      }
    },
    { passive: false }
  );
}
