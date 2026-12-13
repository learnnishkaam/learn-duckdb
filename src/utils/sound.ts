export type SoundEffect = 'click' | 'tick' | 'pop' | 'success' | 'error';

const SOUND_PREF_KEY = 'learn_duckdb_sound_enabled';
const SOUND_VOLUME_KEY = 'learn_duckdb_sound_volume';

const SOUND_VOLUMES: Record<SoundEffect, number> = {
  click: 0.22,
  tick: 0.18,
  pop: 0.22,
  success: 0.3,
  error: 0.22,
};

const audioCache = new Map<SoundEffect, HTMLAudioElement>();
let sharedAudioCtx: AudioContext | null = null;

interface TauriSoundWindow extends Window {
  __TAURI_INTERNALS__?: {
    invoke?: (cmd: string, args?: { effect: SoundEffect; volume?: number }) => Promise<void>;
  };
}

export function isSoundEnabled(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return true;
    return window.localStorage.getItem(SOUND_PREF_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(SOUND_PREF_KEY, enabled ? 'true' : 'false');
    }
  } catch {
    // ignore storage errors
  }
}

export function getSoundVolume(): number {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 1;
    const raw = window.localStorage.getItem(SOUND_VOLUME_KEY);
    if (raw === null) return 1;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 1;
  } catch {
    return 1;
  }
}

export function setSoundVolume(volume: number): void {
  const clamped = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(SOUND_VOLUME_KEY, String(clamped));
    }
  } catch {
    // ignore storage errors
  }
}

export function getSoundUrl(effect: SoundEffect): string {
  const base = import.meta.env?.BASE_URL || './';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}sounds/${effect}.ogg`;
}

function playSynthFallback(effect: SoundEffect, masterVolume: number): void {
  try {
    const AudioCtx = window.AudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx) sharedAudioCtx = new AudioCtx();
    if (sharedAudioCtx.state === 'suspended') void sharedAudioCtx.resume();

    const now = sharedAudioCtx.currentTime;
    const osc = sharedAudioCtx.createOscillator();
    const gain = sharedAudioCtx.createGain();
    osc.connect(gain);
    gain.connect(sharedAudioCtx.destination);

    const vol = SOUND_VOLUMES[effect] * masterVolume;
    if (vol <= 0) return;

    if (effect === 'tick') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(620, now);
      gain.gain.setValueAtTime(vol * 0.4, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
      osc.start(now);
      osc.stop(now + 0.045);
    } else if (effect === 'pop') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.07);
      gain.gain.setValueAtTime(vol * 0.45, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc.start(now);
      osc.stop(now + 0.085);
    } else if (effect === 'success') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.07);
      gain.gain.setValueAtTime(vol * 0.5, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.23);
    } else if (effect === 'error') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.14);
      gain.gain.setValueAtTime(vol * 0.5, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      osc.start(now);
      osc.stop(now + 0.16);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(480, now);
      gain.gain.setValueAtTime(vol * 0.35, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
      osc.start(now);
      osc.stop(now + 0.04);
    }
  } catch {
    // ignore unsupported Web Audio playback
  }
}

export function playSound(effect: SoundEffect): void {
  if (!isSoundEnabled() || typeof window === 'undefined') return;
  const masterVolume = getSoundVolume();
  if (masterVolume <= 0) return;

  const internals = (window as TauriSoundWindow).__TAURI_INTERNALS__;
  const isLinux = typeof navigator !== 'undefined' && /Linux/i.test(navigator.userAgent);

  // On Linux Tauri/Flatpak WebKitGTK, HTMLAudio/.ogg often fails silently due to sandboxed GStreamer codecs;
  // delegate to native Rust `play_ui_sound` (paplay/pw-play/ogg123/ffplay) with Web Audio synth fallback.
  if (internals?.invoke && isLinux) {
    void internals.invoke('play_ui_sound', { effect, volume: masterVolume }).catch(() => {
      playSynthFallback(effect, masterVolume);
    });
    return;
  }

  if (typeof Audio === 'undefined') return;
  try {
    let audio = audioCache.get(effect);
    if (!audio) {
      audio = new Audio(getSoundUrl(effect));
      audio.preload = 'auto';
      audioCache.set(effect, audio);
    }
    audio.volume = SOUND_VOLUMES[effect] * masterVolume;
    audio.currentTime = 0;
    const res = audio.play();
    if (res instanceof Promise) res.catch(() => {});
  } catch {
    // ignore headless/autoplay errors
  }
}

export function installButtonSoundListener(): () => void {
  if (typeof document === 'undefined') return () => {};

  const handleClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest('button, [data-sound], [role="button"], a[href]');
    if (!button || button.hasAttribute('disabled') || button.getAttribute('aria-disabled') === 'true') return;

    const override = button instanceof HTMLElement ? button.dataset.sound : undefined;
    if (override === 'none') return;
    if (override === 'click' || override === 'tick' || override === 'pop') {
      playSound(override);
      return;
    }

    const role = button.getAttribute('role');
    const labelText = `${button.getAttribute('aria-label') || ''} ${button.getAttribute('title') || ''}`.toLowerCase();
    if (
      role === 'tab' ||
      /\b(close|clear|dismiss|cancel|exit|minimize|maximize)\b/.test(labelText)
    ) {
      playSound('tick');
      return;
    }
    playSound('click');
  };

  document.addEventListener('click', handleClick, true);
  return () => document.removeEventListener('click', handleClick, true);
}
