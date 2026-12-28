'use client';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtor();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume();
  }
  return sharedAudioCtx;
}

export function playCoachChime(kind: 'ready' | 'set_logged' | 'pr'): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const tones: Array<{ freq: number; start: number; dur: number; gain: number }> =
    kind === 'pr'
      ? [
          { freq: 523.25, start: 0, dur: 0.12, gain: 0.16 },
          { freq: 659.25, start: 0.11, dur: 0.12, gain: 0.18 },
          { freq: 783.99, start: 0.22, dur: 0.16, gain: 0.2 },
          { freq: 1046.5, start: 0.36, dur: 0.32, gain: 0.22 },
        ]
      : kind === 'ready'
        ? [
            { freq: 587.33, start: 0, dur: 0.11, gain: 0.16 },
            { freq: 880, start: 0.12, dur: 0.24, gain: 0.2 },
          ]
        : [{ freq: 440, start: 0, dur: 0.09, gain: 0.12 }];

  for (const t of tones) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = kind === 'set_logged' ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(t.freq, now + t.start);
    gain.gain.setValueAtTime(0.0001, now + t.start);
    gain.gain.exponentialRampToValueAtTime(t.gain, now + t.start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + t.start + t.dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + t.start);
    osc.stop(now + t.start + t.dur + 0.02);
  }
}

export function speakCoachCue(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.06;
    utter.pitch = 1.0;
    utter.volume = 0.9;
    window.speechSynthesis.speak(utter);
  } catch {
    // Graceful no-op if speech synthesis unavailable
  }
}
