const SOUND_STORAGE_KEY = 'kaveri_order_sound_enabled';

let sharedAudioCtx: AudioContext | null = null;
let listenersBound = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

export function isOrderSoundEnabled(): boolean {
  try {
    const val = localStorage.getItem(SOUND_STORAGE_KEY);
    return val !== 'false';
  } catch {
    return true;
  }
}

export function setOrderSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

export function bindAudioUnlockListeners(): () => void {
  if (typeof window === 'undefined' || listenersBound) return () => {};
  listenersBound = true;

  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  };

  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });

  return () => {
    listenersBound = false;
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
}

function scheduleBellTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  peakGain: number
) {
  const now = ctx.currentTime + startOffsetSec;

  const osc = ctx.createOscillator();
  const overtone = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, now);

  overtone.type = 'triangle';
  overtone.frequency.setValueAtTime(freq * 2, now);

  const overtoneGain = ctx.createGain();
  overtoneGain.gain.setValueAtTime(0.18, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  overtone.connect(overtoneGain);
  overtoneGain.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  overtone.start(now);
  osc.stop(now + durationSec + 0.02);
  overtone.stop(now + durationSec + 0.02);
}

/**
 * Plays a clear, pleasant restaurant order-arrival chime using the Web Audio API.
 * Returns true if audio played, false if muted or blocked by browser autoplay rules.
 */
export async function playOrderArrivalChime(forcePlay = false): Promise<boolean> {
  if (!forcePlay && !isOrderSoundEnabled()) {
    return false;
  }

  const ctx = getAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (ctx.state !== 'running') {
      return false;
    }

    // Crisp two-bar service bell chime: E5 -> G#5 -> B5, then E6 ring
    scheduleBellTone(ctx, 659.25, 0.0, 0.35, 0.22);
    scheduleBellTone(ctx, 830.61, 0.13, 0.35, 0.22);
    scheduleBellTone(ctx, 987.77, 0.26, 0.45, 0.24);
    scheduleBellTone(ctx, 1318.51, 0.42, 0.65, 0.2);
    return true;
  } catch {
    return false;
  }
}
