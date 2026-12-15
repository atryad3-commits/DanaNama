const SOUND_STORAGE_KEY = 'dananama_sound_enabled';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function getSavedSoundPreference(): boolean {
  try {
    const raw = window.localStorage.getItem(SOUND_STORAGE_KEY);
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveSoundPreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(SOUND_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage unavailability
  }
}

function scheduleTone(
  ctx: AudioContext,
  freqStart: number,
  freqEnd: number,
  startOffsetSec: number,
  durationSec: number,
  gainPeak: number,
  type: OscillatorType
): void {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freqStart, now);
  if (freqEnd !== freqStart) {
    osc.frequency.exponentialRampToValueAtTime(freqEnd, now + durationSec);
  }

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

/**
 * Pleasant ascending major chime for correct answers (Web Audio API, zero external assets).
 */
export function playCorrectSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    // Crisp ascending C5 -> E5 -> G5 soft chime
    scheduleTone(ctx, 523.25, 523.25, 0.0, 0.13, 0.14, 'triangle');
    scheduleTone(ctx, 659.25, 659.25, 0.075, 0.15, 0.15, 'triangle');
    scheduleTone(ctx, 783.99, 783.99, 0.15, 0.24, 0.13, 'sine');
  } catch {
    // Ignore Web Audio failures cleanly
  }
}

/**
 * Gentle muted descending tone for incorrect answers.
 */
export function playWrongSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    // Soft descending E3 -> C3 gentle low pulse
    scheduleTone(ctx, 220.0, 196.0, 0.0, 0.14, 0.14, 'triangle');
    scheduleTone(ctx, 174.61, 146.83, 0.11, 0.22, 0.15, 'sine');
  } catch {
    // Ignore Web Audio failures cleanly
  }
}
