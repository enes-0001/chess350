// Create-game dialog (SDD §8.1, F5, F6, F16). Clock: untimed, a preset, or custom
// minutes + increment within CUSTOM_LIMITS (the server validates them again).
// Handicap (S2-10, proposed, ADR-015): presets only here; the server builds the position.
import {
  C2S,
  CUSTOM_LIMITS,
  HANDICAP_PRESETS,
  TIME_PRESETS,
  HANDICAP_PRESET_IDS,
  presetSquares,
  type Color,
  type HandicapPreset,
  type RoomCreateResult,
  type TimeControl,
} from '@chess350/core';
import { useState, type FormEvent } from 'react';
import { connect, request, saveToken } from '../online/connection';

type ColorChoice = 'white' | 'random' | 'black';

/** 'untimed', a TIME_PRESETS id, or 'custom'. */
type ClockChoice = string;

const COLORS: { value: ColorChoice; label: string }[] = [
  { value: 'white', label: 'White' },
  { value: 'random', label: 'Random' },
  { value: 'black', label: 'Black' },
];

export function CreateGameDialog({
  onCreated,
  onCancel,
}: {
  onCreated: (code: string) => void;
  onCancel: () => void;
}) {
  const [color, setColor] = useState<ColorChoice>('random');
  const [handicap, setHandicap] = useState<HandicapPreset | 'none'>('none');
  const [giver, setGiver] = useState<Color>('white');
  const [clock, setClock] = useState<ClockChoice>('untimed');
  const [minutes, setMinutes] = useState(10);
  const [increment, setIncrement] = useState(0);

  const timeControl = (): TimeControl | null => {
    if (clock === 'untimed') return null;
    if (clock === 'custom') return { initialMs: minutes * 60_000, incrementMs: increment * 1000 };
    return TIME_PRESETS.find((p) => p.id === clock)?.timeControl ?? null;
  };
  const customValid =
    Number.isInteger(minutes) &&
    Number.isInteger(increment) &&
    minutes >= CUSTOM_LIMITS.minMinutes &&
    minutes <= CUSTOM_LIMITS.maxMinutes &&
    increment >= CUSTOM_LIMITS.minIncrementSeconds &&
    increment <= CUSTOM_LIMITS.maxIncrementSeconds;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const socket = connect();
    const ack = await request<RoomCreateResult>(socket, C2S.roomCreate, {
      color,
      timeControl: timeControl(),
      removed: handicap === 'none' ? [] : presetSquares(handicap, giver),
    });
    socket.close();
    setBusy(false);
    if (!ack.ok) {
      setError(ack.error.message);
      return;
    }
    saveToken(ack.data.code, ack.data.token);
    onCreated(ack.data.code);
  };

  return (
    <form className="setup" onSubmit={(e) => void submit(e)} aria-label="Create online game">
      <p className="setup-title">New online game</p>
      <fieldset>
        <legend>Your colour</legend>
        {COLORS.map((c) => (
          <label key={c.value} className="check">
            <input
              type="radio"
              name="color"
              value={c.value}
              checked={color === c.value}
              onChange={() => setColor(c.value)}
            />
            {c.label}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Handicap</legend>
        <label className="check">
          <select
            aria-label="Handicap"
            value={handicap}
            onChange={(e) => setHandicap(e.target.value as HandicapPreset | 'none')}
          >
            <option value="none">No handicap</option>
            {HANDICAP_PRESET_IDS.map((id) => (
              <option key={id} value={id}>
                {HANDICAP_PRESETS[id].label}
              </option>
            ))}
          </select>
        </label>
        {handicap !== 'none' && (
          <div role="radiogroup" aria-label="Who gives the odds?">
            <span className="muted small">Who gives the odds? </span>
            {(['white', 'black'] as const).map((side) => (
              <label key={side} className="check">
                <input
                  type="radio"
                  name="giver"
                  checked={giver === side}
                  onChange={() => setGiver(side)}
                />
                {side === 'white' ? 'White' : 'Black'}
              </label>
            ))}
          </div>
        )}
      </fieldset>
      <fieldset>
        <legend>Clock</legend>
        {[
          { id: 'untimed', label: 'Untimed' },
          ...TIME_PRESETS.map((p) => ({ id: p.id, label: `${p.label} (${p.category})` })),
          { id: 'custom', label: 'Custom' },
        ].map((c) => (
          <label key={c.id} className="check">
            <input
              type="radio"
              name="clock"
              value={c.id}
              checked={clock === c.id}
              onChange={() => setClock(c.id)}
            />
            {c.label}
          </label>
        ))}
        {clock === 'custom' && (
          <div className="row">
            <label>
              Minutes{' '}
              <input
                type="number"
                min={CUSTOM_LIMITS.minMinutes}
                max={CUSTOM_LIMITS.maxMinutes}
                value={minutes}
                onChange={(e) => setMinutes(e.target.valueAsNumber)}
              />
            </label>
            <label>
              Increment (s){' '}
              <input
                type="number"
                min={CUSTOM_LIMITS.minIncrementSeconds}
                max={CUSTOM_LIMITS.maxIncrementSeconds}
                value={increment}
                onChange={(e) => setIncrement(e.target.valueAsNumber)}
              />
            </label>
          </div>
        )}
        {clock === 'custom' && !customValid && (
          <p className="error small">
            Use {CUSTOM_LIMITS.minMinutes}–{CUSTOM_LIMITS.maxMinutes} minutes and{' '}
            {CUSTOM_LIMITS.minIncrementSeconds}–{CUSTOM_LIMITS.maxIncrementSeconds} seconds.
          </p>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="row">
        <button type="submit" disabled={busy || (clock === 'custom' && !customValid)}>
          {busy ? 'Creating…' : 'Create game'}
        </button>
        <button type="button" className="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
