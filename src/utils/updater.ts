export const CURRENT_WEB_VERSION = '3.2.0';
export const RELEASES_LATEST_URL =
  'https://api.github.com/repos/learnnishkaam/learn-duckdb/releases/latest';
export const RELEASES_PAGE_URL =
  'https://github.com/learnnishkaam/learn-duckdb/releases';

const DISMISSED_VERSION_KEY = 'learn_duckdb_dismissed_update_version';
const AUTO_CHECK_UPDATES_KEY = 'learn_duckdb_auto_check_updates';

export interface StableUpdateInfo {
  available: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseName: string;
  notes: string;
  releaseUrl: string;
  publishedAt: string | null;
  flatpakUrl: string | null;
  flatpakSize: number | null;
}

export interface UpdateProgress {
  stage: 'downloading' | 'installing' | 'restarting';
  percent: number | null;
  downloaded: number;
  total: number | null;
}

interface GitHubReleaseAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GitHubReleaseAsset[];
}

interface TauriUpdaterInternals {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  transformCallback?: (cb: (event: { payload?: unknown }) => void, once?: boolean) => number;
}

interface TauriUpdaterWindow extends Window {
  __TAURI_INTERNALS__?: TauriUpdaterInternals;
}

function getTauriInternals(): TauriUpdaterInternals | null {
  if (typeof window === 'undefined') return null;
  return (window as TauriUpdaterWindow).__TAURI_INTERNALS__ ?? null;
}

/**
 * Parses a strictly stable semantic version (MAJOR.MINOR.PATCH).
 * Any prerelease/beta/alpha/rc/build suffix returns null so non-stable releases
 * are never surfaced to users.
 */
export function parseStableSemver(raw: string): [number, number, number] | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(cleaned);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isNewerStableVersion(remote: string, current: string): boolean {
  const remoteParsed = parseStableSemver(remote);
  const currentParsed = parseStableSemver(current);
  if (!remoteParsed || !currentParsed) return false;

  for (let i = 0; i < 3; i++) {
    if (remoteParsed[i] > currentParsed[i]) return true;
    if (remoteParsed[i] < currentParsed[i]) return false;
  }
  return false;
}

export function findFlatpakAsset(
  assets: GitHubReleaseAsset[] | undefined
): { url: string; size: number | null } | null {
  if (!Array.isArray(assets)) return null;
  const match = assets.find((asset) => {
    const name = (asset.name ?? '').toLowerCase();
    const url = asset.browser_download_url ?? '';
    return (
      name.endsWith('.flatpak') &&
      !name.endsWith('.asc') &&
      url.startsWith('https://github.com/learnnishkaam/learn-duckdb/')
    );
  });
  if (!match?.browser_download_url) return null;
  return {
    url: match.browser_download_url,
    size: typeof match.size === 'number' && match.size > 0 ? match.size : null,
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

export async function getAppVersion(): Promise<string> {
  const internals = getTauriInternals();
  if (internals && typeof internals.invoke === 'function') {
    try {
      const version = await internals.invoke<string>('get_app_version');
      if (typeof version === 'string' && version.trim()) return version.trim();
    } catch {
      // fall back to static web version
    }
  }
  return CURRENT_WEB_VERSION;
}

export async function isFlatpakDesktop(): Promise<boolean> {
  const internals = getTauriInternals();
  if (internals && typeof internals.invoke === 'function') {
    try {
      return Boolean(await internals.invoke<boolean>('is_flatpak_env'));
    } catch {
      return false;
    }
  }
  return false;
}

export function isAutoUpdateCheckEnabled(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return true;
    return window.localStorage.getItem(AUTO_CHECK_UPDATES_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setAutoUpdateCheckEnabled(enabled: boolean): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(AUTO_CHECK_UPDATES_KEY, enabled ? 'true' : 'false');
    }
  } catch {
    // ignore storage errors
  }
}

export function isDismissedUpdateVersion(version: string): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(DISMISSED_VERSION_KEY) === version;
  } catch {
    return false;
  }
}

export function dismissUpdateVersion(version: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(DISMISSED_VERSION_KEY, version);
    }
  } catch {
    // ignore storage errors
  }
}

export async function checkStableUpdate(): Promise<StableUpdateInfo> {
  const currentVersion = await getAppVersion();

  const response = await fetch(RELEASES_LATEST_URL, {
    headers: {
      Accept: 'application/vnd.github+json',
    },
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`Could not check for updates (HTTP ${response.status}).`);
  }

  const data = (await response.json()) as GitHubReleaseResponse;
  const rawTag = (data.tag_name ?? '').trim();
  const normalizedVersion = rawTag.replace(/^v/i, '');
  const isStableRelease =
    !data.draft && !data.prerelease && parseStableSemver(normalizedVersion) !== null;

  const available = isStableRelease && isNewerStableVersion(normalizedVersion, currentVersion);
  const flatpakAsset = findFlatpakAsset(data.assets);

  return {
    available,
    currentVersion,
    latestVersion: isStableRelease ? normalizedVersion : currentVersion,
    releaseName: (data.name ?? '').trim() || `v${normalizedVersion || currentVersion}`,
    notes: (data.body ?? '').trim(),
    releaseUrl: data.html_url || RELEASES_PAGE_URL,
    publishedAt: data.published_at ?? null,
    flatpakUrl: flatpakAsset?.url ?? null,
    flatpakSize: flatpakAsset?.size ?? null,
  };
}

export async function listenToUpdateProgress(
  onProgress: (progress: UpdateProgress) => void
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
      const payload = event?.payload as Partial<UpdateProgress> | undefined;
      if (!payload || typeof payload.stage !== 'string') return;
      onProgress({
        stage:
          payload.stage === 'installing' || payload.stage === 'restarting'
            ? payload.stage
            : 'downloading',
        percent: typeof payload.percent === 'number' ? payload.percent : null,
        downloaded: typeof payload.downloaded === 'number' ? payload.downloaded : 0,
        total: typeof payload.total === 'number' ? payload.total : null,
      });
    });

    const eventId = await internals.invoke<number>('plugin:event|listen', {
      event: 'update-progress',
      target: { kind: 'Any' },
      handler: handlerId,
    });

    return () => {
      internals
        .invoke('plugin:event|unlisten', { event: 'update-progress', eventId })
        .catch(() => {});
    };
  } catch {
    return () => {};
  }
}

export async function installFlatpakUpdate(
  url: string,
  expectedSize?: number | null
): Promise<void> {
  const internals = getTauriInternals();
  if (!internals || typeof internals.invoke !== 'function') {
    throw new Error('In-app updates are only available in the desktop Flatpak app.');
  }

  await internals.invoke('install_flatpak_update', {
    url,
    expectedSize: expectedSize ?? null,
  });
}
