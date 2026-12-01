import { describe, expect, it } from 'vitest';
import { classifySound, endSounds, planSound, type SoundKind } from './sounds';

// S4-09: the right sound plays for each kind of position change.
describe('classifySound', () => {
  it('game end always wins', () => {
    expect(classifySound('Qxf7#', true, true)).toBe('end');
    expect(classifySound(null, false, true)).toBe('end');
  });

  it('check beats capture', () => {
    expect(classifySound('Qxf7+', true, false)).toBe('check');
    expect(classifySound('Nf3+', true, false)).toBe('check');
  });

  it('captures contain x in SAN', () => {
    expect(classifySound('exd5', false, false)).toBe('capture');
    expect(classifySound('Qxf7', false, false)).toBe('capture');
  });

  it('quiet moves otherwise', () => {
    expect(classifySound('e4', false, false)).toBe('move');
    expect(classifySound('O-O', false, false)).toBe('move');
    expect(classifySound(null, false, false)).toBe('move');
  });
});

// S4-09: every plan is a well-formed arrangement of real recordings.
describe('planSound', () => {
  const kinds: SoundKind[] = ['move', 'capture', 'check', 'end', 'notify'];

  it.each(kinds)('%s uses known samples at sane levels', (kind) => {
    const plan = planSound(kind);
    expect(plan.length).toBeGreaterThan(0);
    expect(Math.min(...plan.map((n) => n.at))).toBe(0);
    for (const n of plan) {
      expect(['move', 'capture', 'thud', 'marimbaE', 'marimbaA', 'marimbaC']).toContain(n.sample);
      expect(n.at).toBeGreaterThanOrEqual(0);
      // Same room, same pieces: no chipmunk, no sub-bass.
      expect(n.rate).toBeGreaterThanOrEqual(0.75);
      expect(n.rate).toBeLessThanOrEqual(1.4);
      expect(n.gain).toBeGreaterThan(0);
      expect(n.gain).toBeLessThanOrEqual(1);
    }
  });

  it('single knock for move/notify, separated knocks for capture/check/end', () => {
    const maxGap = (kind: SoundKind): number => {
      const ats = [...new Set(planSound(kind).map((n) => n.at))].sort((a, b) => a - b);
      let gap = 0;
      for (let i = 1; i < ats.length; i++) gap = Math.max(gap, (ats[i] ?? 0) - (ats[i - 1] ?? 0));
      return gap;
    };
    expect(maxGap('move')).toBe(0);
    expect(maxGap('notify')).toBe(0);
    expect(maxGap('capture')).toBeGreaterThan(0.05);
    expect(maxGap('check')).toBeGreaterThan(0.1);
    expect(maxGap('end')).toBeGreaterThan(0.1);
  });

  it('capture is take + place: two different knocks', () => {
    const samples = planSound('capture').map((n) => n.sample);
    expect(new Set(samples).size).toBeGreaterThan(1);
  });

  it('check taps twice, the second tap brighter', () => {
    const taps = planSound('check');
    expect(taps).toHaveLength(2);
    expect(taps[1]?.at).toBeGreaterThan(taps[0]?.at ?? 0);
    expect(taps[1]?.rate).toBeGreaterThan(taps[0]?.rate ?? 0);
  });

  it('game over is a different instrument: marimba only, low to bright', () => {
    const finale = planSound('end');
    expect(finale.map((n) => n.sample)).toEqual(['marimbaE', 'marimbaA', 'marimbaC']);
    // No board knock may sneak into the finale.
    for (const n of finale) expect(['move', 'capture', 'thud']).not.toContain(n.sample);
    // Spaced run, not a pile-up.
    const ats = finale.map((n) => n.at);
    expect(ats[1]).toBeGreaterThan((ats[0] ?? 0) + 0.1);
    expect(ats[2]).toBeGreaterThan((ats[1] ?? 0) + 0.1);
  });

  it('notify is a single quiet tap', () => {
    const plan = planSound('notify');
    expect(plan).toHaveLength(1);
    expect(plan[0]?.gain).toBeLessThanOrEqual(0.5);
  });
});

// A capturing game-ender still gets its capture knock, finale behind it.
describe('endSounds', () => {
  it('quiet mate: just the finale', () => {
    expect(endSounds('Qh4#')).toEqual([{ kind: 'end', delay: 0 }]);
    expect(endSounds(null)).toEqual([{ kind: 'end', delay: 0 }]);
  });

  it('capturing mate: knock first, finale right behind', () => {
    const sounds = endSounds('Qxf7#');
    expect(sounds).toHaveLength(2);
    expect(sounds[0]).toEqual({ kind: 'capture', delay: 0 });
    expect(sounds[1]?.kind).toBe('end');
    expect(sounds[1]?.delay).toBeGreaterThan(0);
  });
});
