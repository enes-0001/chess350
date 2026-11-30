import { describe, expect, it } from 'vitest';
import { formatClock, pgnTimeControl, timeControlLabel } from './clockText';

describe('clock text (S4-06)', () => {
  it('formats minutes, hours and the low-time tenths', () => {
    expect(formatClock(300_000)).toBe('5:00');
    expect(formatClock(312_999)).toBe('5:12');
    expect(formatClock(10_000)).toBe('0:10');
    expect(formatClock(9_999)).toBe('0:09.9');
    expect(formatClock(340)).toBe('0:00.3');
    expect(formatClock(-500)).toBe('0:00.0');
    expect(formatClock(3_725_000)).toBe('1:02:05');
  });

  it('labels time controls for the UI and for PGN', () => {
    expect(timeControlLabel(null)).toBe('Untimed');
    expect(timeControlLabel({ initialMs: 300_000, incrementMs: 3000 })).toBe('5+3');
    expect(pgnTimeControl(null)).toBe('-');
    expect(pgnTimeControl({ initialMs: 300_000, incrementMs: 3000 })).toBe('300+3');
  });
});
