// Clock choice for a new game (F16, S4-06), shared by the online create dialog and the local
// setup panel: untimed, one of TIME_PRESETS, or custom minutes + increment within CUSTOM_LIMITS.
import { CUSTOM_LIMITS, TIME_PRESETS, type TimeControl } from '@chess350/core';

export interface ClockSetup {
  /** 'untimed', a TIME_PRESETS id, or 'custom'. */
  choice: string;
  minutes: number;
  incrementSeconds: number;
}

export const initialClockSetup: ClockSetup = {
  choice: 'untimed',
  minutes: 10,
  incrementSeconds: 0,
};

export function clockSetupValid(s: ClockSetup): boolean {
  if (s.choice !== 'custom') return true;
  return (
    Number.isInteger(s.minutes) &&
    Number.isInteger(s.incrementSeconds) &&
    s.minutes >= CUSTOM_LIMITS.minMinutes &&
    s.minutes <= CUSTOM_LIMITS.maxMinutes &&
    s.incrementSeconds >= CUSTOM_LIMITS.minIncrementSeconds &&
    s.incrementSeconds <= CUSTOM_LIMITS.maxIncrementSeconds
  );
}

/** The chosen time control; null = untimed. Only meaningful when `clockSetupValid`. */
export function timeControlOf(s: ClockSetup): TimeControl | null {
  if (s.choice === 'untimed') return null;
  if (s.choice === 'custom') {
    return { initialMs: s.minutes * 60_000, incrementMs: s.incrementSeconds * 1000 };
  }
  return TIME_PRESETS.find((p) => p.id === s.choice)?.timeControl ?? null;
}

const CHOICES = [
  { id: 'untimed', big: '–', sub: 'Untimed', label: 'Untimed' },
  ...TIME_PRESETS.map((p) => ({
    id: p.id,
    big: p.label,
    sub: p.category,
    label: `${p.label} (${p.category})`,
  })),
  { id: 'custom', big: '+', sub: 'Custom', label: 'Custom' },
];

export function TimeControlFields({
  value,
  onChange,
}: {
  value: ClockSetup;
  onChange: (next: ClockSetup) => void;
}) {
  return (
    <fieldset>
      <legend>Clock</legend>
      <div className="segmented" role="radiogroup" aria-label="Clock">
        {CHOICES.map((c) => (
          <label
            key={c.id}
            className={
              'segment' +
              (c.id === 'custom' ? ' span-all' : '') +
              (value.choice === c.id ? ' selected' : '')
            }
          >
            <input
              type="radio"
              name="clock"
              value={c.id}
              aria-label={c.label}
              className="visually-hidden"
              checked={value.choice === c.id}
              onChange={() => onChange({ ...value, choice: c.id })}
            />
            <span className="segment-main" aria-hidden="true">
              {c.big}
            </span>
            <span className="segment-sub" aria-hidden="true">
              {c.sub}
            </span>
          </label>
        ))}
      </div>
      {value.choice === 'custom' && (
        <div className="row">
          <label>
            Minutes{' '}
            <input
              type="number"
              min={CUSTOM_LIMITS.minMinutes}
              max={CUSTOM_LIMITS.maxMinutes}
              value={value.minutes}
              onChange={(e) => onChange({ ...value, minutes: e.target.valueAsNumber })}
            />
          </label>
          <label>
            Increment (s){' '}
            <input
              type="number"
              min={CUSTOM_LIMITS.minIncrementSeconds}
              max={CUSTOM_LIMITS.maxIncrementSeconds}
              value={value.incrementSeconds}
              onChange={(e) => onChange({ ...value, incrementSeconds: e.target.valueAsNumber })}
            />
          </label>
        </div>
      )}
      {!clockSetupValid(value) && (
        <p className="error small">
          Use {CUSTOM_LIMITS.minMinutes}–{CUSTOM_LIMITS.maxMinutes} minutes and{' '}
          {CUSTOM_LIMITS.minIncrementSeconds}–{CUSTOM_LIMITS.maxIncrementSeconds} seconds.
        </p>
      )}
    </fieldset>
  );
}
