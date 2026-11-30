// One side's clock (SDD §8.4, S4-06). The server sends remaining ms at send time; we count
// down from `receivedAt` (performance.now() when that snapshot arrived) with our own
// monotonic clock, so wall-clock skew between machines does not matter. Display only:
// the server decides when a flag falls (invariant #1).
import type { Color } from '@chess350/core';
import { useEffect, useState } from 'react';
import { LOW_TIME_MS, formatClock } from '../lib/clockText';

interface Props {
  side: Color;
  ms: number;
  running: boolean;
  /** When `ms` was measured, on the same scale as `now()`. */
  receivedAt: number;
  /** Time source: performance.now (online, monotonic) or Date.now (local, survives reloads). */
  now?: () => number;
}

const defaultNow = () => performance.now();

export function GameClock({ side, ms, running, receivedAt, now: clockNow = defaultNow }: Props) {
  const [now, setNow] = useState(clockNow);

  useEffect(() => {
    if (!running) return;
    let frame = 0;
    const tick = () => {
      setNow(clockNow());
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    // Background tabs pause animation frames; recompute as soon as the tab is visible again.
    const onVisible = () => setNow(clockNow());
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [running, clockNow]);

  const shown = running ? ms - Math.max(0, now - receivedAt) : ms;
  const classes = ['clock', running ? 'running' : '', shown < LOW_TIME_MS ? 'low' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <span className={classes} data-testid={`clock-${side}`} aria-label={`${side} clock`}>
      {formatClock(shown)}
    </span>
  );
}
