// Create-game dialog (SDD §8.1, F5, F6). Clocks arrive in sprint 4 (S4-06): until then
// only untimed games can be created, and the server refuses timed ones.
// Handicap (S2-10, proposed, ADR-015): presets only here; the server builds the position.
import {
  C2S,
  HANDICAP_PRESETS,
  HANDICAP_PRESET_IDS,
  presetSquares,
  type Color,
  type HandicapPreset,
  type RoomCreateResult,
} from '@chess350/core';
import { useState, type FormEvent } from 'react';
import { connect, request, saveToken } from '../online/connection';

type ColorChoice = 'white' | 'random' | 'black';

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const socket = connect();
    const ack = await request<RoomCreateResult>(socket, C2S.roomCreate, {
      color,
      timeControl: null,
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
        <label className="check">
          <input type="radio" name="clock" checked readOnly />
          Untimed
        </label>
        <p className="muted small">Timed games (blitz, rapid, classical) are coming soon.</p>
      </fieldset>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="row">
        <button type="submit" disabled={busy}>
          {busy ? 'Creating…' : 'Create game'}
        </button>
        <button type="button" className="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
