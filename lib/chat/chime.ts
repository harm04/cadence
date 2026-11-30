'use client';

/**
 * Team chat chime (spec 3.5): two sine notes, 880 Hz then 1318.5 Hz, about
 * 0.4 s each, gain 0.16. Also the shared sound preference for this tab.
 */

let ctx: AudioContext | null = null;

export function playChime(): void {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    ctx = ctx ?? new Ctx();
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime;
    for (const [freq, delay] of [
      [880, 0],
      [1318.5, 0.13],
    ] as const) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + delay);
      gain.gain.exponentialRampToValueAtTime(0.16, t0 + delay + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + delay + 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0 + delay);
      osc.stop(t0 + delay + 0.45);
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
