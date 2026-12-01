// Game sounds (SDD §8.6, S4-09): real recordings of wooden chess pieces.
// After several rounds of synthesized knocks that still sounded arcade-like,
// we switched to royalty-free recordings (see sounds/CREDITS.md): a piece set
// down, a brighter knock, and a low thud — trimmed, mono, ~11 KB total.
// `planSound` arranges these into the five game sounds (pure, unit-tested);
// the player renders the plan with WebAudio buffer sources. No audio assets
// are generated; sources are credited, never copied silently. Mute persists
// in localStorage (try/catch: private mode must not break the game).
import { useEffect, useRef } from 'react';
import captureUrl from '../assets/sounds/capture.mp3';
import marimbaAUrl from '../assets/sounds/marimbaA.mp3';
import marimbaCUrl from '../assets/sounds/marimbaC.mp3';
import marimbaEUrl from '../assets/sounds/marimbaE.mp3';
import moveUrl from '../assets/sounds/move.mp3';
import thudUrl from '../assets/sounds/thud.mp3';

export type SoundKind = 'move' | 'capture' | 'check' | 'end' | 'notify';

/** Pure selection rule, unit-tested: what sound does this position change make? */
export function classifySound(san: string | null, inCheck: boolean, over: boolean): SoundKind {
  if (over) return 'end';
  if (inCheck) return 'check';
  if (san?.includes('x') ?? false) return 'capture';
  return 'move';
}

// ---------------------------------------------------------------------------
// Pure sound plans (unit-tested, no AudioContext needed).
// ---------------------------------------------------------------------------

export type SampleName = 'move' | 'capture' | 'thud' | 'marimbaE' | 'marimbaA' | 'marimbaC';

export interface SampleHit {
  kind: 'sample';
  sample: SampleName;
  /** Seconds after the sound starts. */
  at: number;
  /** Playback rate: >1 brighter/tighter, <1 deeper/heavier. */
  rate: number;
  /** Peak gain, 0..1. */
  gain: number;
}

export type PlannedNote = SampleHit;

function hit(sample: SampleName, at: number, rate = 1, gain = 1): SampleHit {
  return { kind: 'sample', sample, at, rate, gain };
}

/**
 * The full arrangement for each sound. Pure data: the player just renders it.
 * Board sounds (move/capture/check) are dry single or double knocks of wood on
 * wood. The game end is a different instrument on purpose — three warm
 * marimba notes, low to bright — so a finished game never sounds like just
 * another move. Still entirely wood, no synth.
 */
export function planSound(kind: SoundKind): PlannedNote[] {
  switch (kind) {
    case 'move':
      // One piece set down.
      return [hit('move', 0, 1, 0.9)];
    case 'capture':
      // Take (bright) + place, slightly heavier.
      return [hit('capture', 0, 1, 0.9), hit('move', 0.07, 0.92, 0.85)];
    case 'check':
      // Double-tap alert, second tap a touch brighter.
      return [hit('move', 0, 1, 0.85), hit('move', 0.12, 1.12, 0.85)];
    case 'end':
      // Finale on rosewood, not the board: a tight low F-major triad
      // (F-A-C, all within a fifth). A different instrument from the piece
      // knocks — unmistakable as game-over, still entirely wood.
      return [
        hit('marimbaE', 0, 1, 0.7),
        hit('marimbaA', 0.13, 1, 0.7),
        hit('marimbaC', 0.26, 1, 0.75),
      ];
    case 'notify':
      // One light high tap for UI attention.
      return [hit('move', 0, 1.35, 0.4)];
  }
}

// ---------------------------------------------------------------------------
// Player (best-effort WebAudio rendering of a plan).
// ---------------------------------------------------------------------------

const MUTE_KEY = '350chess:muted';

const SAMPLE_URLS: Record<SampleName, string> = {
  move: moveUrl,
  capture: captureUrl,
  thud: thudUrl,
  marimbaE: marimbaEUrl,
  marimbaA: marimbaAUrl,
  marimbaC: marimbaCUrl,
};

export function isMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // Private mode: keep the choice in memory only (callers re-render anyway).
  }
}

let ctx: AudioContext | null = null;
/** Raw bytes, fetched eagerly so the first move is never late. No AudioContext needed. */
const rawCache = new Map<SampleName, Promise<ArrayBuffer | null>>();
/** Decoded buffers for the current AudioContext. */
const decodedCache = new Map<SampleName, Promise<AudioBuffer | null>>();

function fetchRaw(sample: SampleName): Promise<ArrayBuffer | null> {
  let p = rawCache.get(sample);
  if (!p) {
    p = fetch(SAMPLE_URLS[sample])
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .catch(() => null);
    rawCache.set(sample, p);
  }
  return p;
}

// Eager fetch at import: tiny files, same origin (bundled + SW-precached, so offline-safe).
for (const sample of Object.keys(SAMPLE_URLS) as SampleName[]) void fetchRaw(sample);

function audio(): AudioContext | null {
  try {
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx ??= new AC();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function loadSample(c: AudioContext, sample: SampleName): Promise<AudioBuffer | null> {
  let p = decodedCache.get(sample);
  if (!p) {
    p = fetchRaw(sample).then((ab) => {
      if (!ab) return null;
      return c.decodeAudioData(ab.slice(0)).catch(() => null);
    });
    decodedCache.set(sample, p);
  }
  return p;
}

function renderHit(
  c: AudioContext,
  dest: AudioNode,
  buf: AudioBuffer,
  t0: number,
  n: SampleHit,
): void {
  const src = c.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = n.rate;
  const g = c.createGain();
  g.gain.value = n.gain;
  src.connect(g).connect(dest);
  src.start(t0 + n.at);
}

/** Play one sound, optionally delayed. Never throws; silently no-ops when muted or without audio. */
export function playSound(kind: SoundKind, delaySec = 0): void {
  if (isMuted()) return;
  try {
    const c = audio();
    if (!c) return;
    // Gentle bus glue: a touch of compression so layered knocks sit like one hit.
    const master = c.createGain();
    master.gain.value = 0.9;
    const glue = c.createDynamicsCompressor();
    glue.threshold.value = -20;
    glue.knee.value = 20;
    glue.ratio.value = 6;
    glue.attack.value = 0.002;
    glue.release.value = 0.08;
    master.connect(glue).connect(c.destination);
    const t0 = c.currentTime + delaySec;
    for (const n of planSound(kind)) {
      void loadSample(c, n.sample).then((buf) => {
        if (!buf) return;
        try {
          renderHit(c, master, buf, t0, n);
        } catch {
          // A late failure must never break the game.
        }
      });
    }
  } catch {
    // Audio is best-effort: never break the game over a sound.
  }
}

/**
 * What to play when the game ends. A capturing game-ender (mate on a capture,
 * or any other ending that lands on one) still gets its capture knock first,
 * with the finale right behind it — the move happened, so its sound plays.
 */
export function endSounds(san: string | null): { kind: SoundKind; delay: number }[] {
  if (san?.includes('x') ?? false) {
    return [
      { kind: 'capture', delay: 0 },
      { kind: 'end', delay: 0.18 },
    ];
  }
  return [{ kind: 'end', delay: 0 }];
}

/**
 * Plays the right sound as the game progresses: a knock on each new ply, and
 * the closing taps when the game ends (even without a move, e.g. resign).
 * Call unconditionally from the game screens.
 */
export function useGameSound(
  ply: number,
  san: string | null,
  inCheck: boolean,
  over: boolean,
): void {
  const prevPly = useRef(ply);
  const prevOver = useRef(over);
  useEffect(() => {
    if (over && !prevOver.current) {
      for (const s of endSounds(san)) playSound(s.kind, s.delay);
    } else if (ply > prevPly.current) playSound(classifySound(san, inCheck, over));
    prevPly.current = ply;
    prevOver.current = over;
  }, [ply, san, inCheck, over]);
}
