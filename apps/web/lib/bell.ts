'use client';

let ctx: AudioContext | null = null;
const audio = () => (ctx ??= new AudioContext());

// Browsers only allow sound after the user has interacted with the page: unlock on the first click/key.
if (typeof window !== 'undefined') {
  const unlock = () => { void audio().resume(); };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });
}

/** Plays a short synthesized bell (no audio file). Resolves false when the browser still blocks sound. */
export async function ringBell(): Promise<boolean> {
  const a = audio();
  if (a.state !== 'running') await a.resume().catch(() => undefined);
  if (a.state !== 'running') return false;
  const t = a.currentTime;
  // Two strikes; each is a fundamental plus inharmonic partials with an exponential decay, like a desk bell.
  for (const start of [0, 0.35]) {
    for (const [ratio, gain] of [[1, 0.35], [2.76, 0.12], [5.4, 0.06]] as const) {
      const o = a.createOscillator();
      const g = a.createGain();
      o.type = 'sine';
      o.frequency.value = 880 * ratio;
      g.gain.setValueAtTime(0.0001, t + start);
      g.gain.exponentialRampToValueAtTime(gain, t + start + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + start + 1.4);
      o.connect(g).connect(a.destination);
      o.start(t + start);
      o.stop(t + start + 1.5);
    }
  }
  return true;
}

export const RING_ON_LOGIN = 'sbg.ringOnLogin';

/** Call inside the sign-in click: unlocks sound and asks the bell to ring once for anything unread. */
export function armLoginBell() {
  void audio().resume();
  sessionStorage.setItem(RING_ON_LOGIN, '1');
}
