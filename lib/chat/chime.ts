'use client';

/**
 * Team chat chime (spec 3.5): two sine notes, 880 Hz then 1318.5 Hz, about
 * 0.4 s each, gain 0.16. Also the shared sound preference for this tab.
 */

let ctx: AudioContext | null = null;

/** Three rising notes (G5, B5, E6), about one second in all. Exported so a test can check the volume and length. */
export const CHIME_NOTES = [
  [784, 0],
  [987.8, 0.17],
  [1318.5, 0.34],
] as const;
export const CHIME_GAIN = 0.6;
export const CHIME_SECONDS = 0.34 + 0.65;

export function playChime(): void {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    ctx = ctx ?? new Ctx();
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime;
    // A limiter on the output keeps the louder, three-note chime from clipping.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    limiter.connect(ctx.destination);
    for (const [freq, delay] of CHIME_NOTES) {
      for (const [mult, peak] of [
        [1, CHIME_GAIN],
        [2, CHIME_GAIN * 0.25],
      ] as const) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq * mult;
        gain.gain.setValueAtTime(0.0001, t0 + delay);
        gain.gain.exponentialRampToValueAtTime(peak, t0 + delay + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + delay + 0.62);
        osc.connect(gain);
        gain.connect(limiter);
        osc.start(t0 + delay);
        osc.stop(t0 + delay + 0.65);
      }
    }
  } catch {
    // Audio is optional.
  }
}

const EVENT = 'cadence:chat-sound';
let soundOn: boolean | null = null;

export function getChatSound(fallback: boolean): boolean {
  return soundOn ?? fallback;
}

export function setChatSoundLocal(on: boolean): void {
  soundOn = on;
  window.dispatchEvent(new CustomEvent(EVENT, { detail: on }));
}

export function onChatSound(fn: (on: boolean) => void): () => void {
  const h = (e: Event) => fn(Boolean((e as CustomEvent<boolean>).detail));
  window.addEventListener(EVENT, h);
  return () => window.removeEventListener(EVENT, h);
}

/** The chat channel open in this tab, if any (so its messages do not chime). */
export function openChannelId(pathname: string): string | null {
  const m = /^\/chat\/([0-9a-f-]{36})/i.exec(pathname);
  return m ? (m[1] ?? null) : null;
}
