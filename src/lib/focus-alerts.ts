export interface FocusAlertPrefs {
  sound: boolean;
  notify: boolean;
}

const STORAGE_KEY = 'malexos:focus-alerts:v1';
const EVENT_NAME = 'malexos:focus-alerts';
const DEFAULT_PREFS: FocusAlertPrefs = { sound: false, notify: false };

function cloneDefaultPrefs(): FocusAlertPrefs {
  return { sound: DEFAULT_PREFS.sound, notify: DEFAULT_PREFS.notify };
}

export function readFocusAlertPrefs(): FocusAlertPrefs {
  if (typeof window === 'undefined') return cloneDefaultPrefs();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return cloneDefaultPrefs();
    const parsed = JSON.parse(raw) as Partial<FocusAlertPrefs> | null;
    if (!parsed || typeof parsed !== 'object') return cloneDefaultPrefs();
    return {
      sound: parsed.sound === true,
      notify: parsed.notify === true,
    };
  } catch {
    return cloneDefaultPrefs();
  }
}

export function writeFocusAlertPrefs(next: FocusAlertPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        sound: next.sound === true,
        notify: next.notify === true,
      }),
    );
  } catch {
    // Storage can be unavailable in private browsing; keep the in-memory toggle quiet.
  }
  try {
    window.dispatchEvent(new Event(EVENT_NAME));
  } catch {
    // Ignore environments where Event dispatch is unavailable.
  }
}

export function subscribeFocusAlertPrefs(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) cb();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(EVENT_NAME, cb);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(EVENT_NAME, cb);
  };
}

export function playQuietFocusChime(): void {
  try {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.06, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
    gain.connect(ctx.destination);

    const first = ctx.createOscillator();
    first.type = 'sine';
    first.frequency.setValueAtTime(528, now);
    first.connect(gain);
    first.start(now);
    first.stop(now + 0.22);

    const second = ctx.createOscillator();
    second.type = 'sine';
    second.frequency.setValueAtTime(660, now + 0.18);
    second.connect(gain);
    second.start(now + 0.18);
    second.stop(now + 0.45);

    const closeCtx = () => {
      void ctx.close().catch(() => undefined);
    };
    second.onended = closeCtx;
    window.setTimeout(closeCtx, 600);
  } catch {
    // Audio can be blocked until a user gesture; stay quiet.
  }
}

export function sendFocusCompleteNotification(subject: string, plannedMin: number): void {
  try {
    if (typeof window === 'undefined') return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    new Notification('Focus block complete', {
      body: `${subject} · ${plannedMin}m`,
    });
  } catch {
    // Notifications can fail in unsupported or restricted environments.
  }
}
