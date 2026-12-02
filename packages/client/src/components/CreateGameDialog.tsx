// Create-game dialog (SDD §8.1, F5, F6, F16). Clock: untimed, a preset, or custom
// minutes + increment within CUSTOM_LIMITS (the server validates them again).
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
import {
  TimeControlFields,
  clockSetupValid,
  initialClockSetup,
  timeControlOf,
} from './TimeControlFields';

type ColorChoice = 'white' | 'random' | 'black';

const COLORS: { value: ColorChoice; label: string; icon: string; tone?: 'white' | 'black' }[] = [
  // Same solid knight for both sides; the tone classes paint opposite
  // fills with contrasting outlines, so each side reads correctly in
  // dark and light themes alike.
  { value: 'white', label: 'White', icon: '♞', tone: 'white' },
  { value: 'random', label: 'Random', icon: '◐' },
  { value: 'black', label: 'Black', icon: '♞', tone: 'black' },
];

const HANDICAP_ICONS: Record<HandicapPreset, string> = {
  queen: '♕',
  rook: '♖',
  knight: '♘',
  bishop: '♗',
  pawn: '♟',
};

/** "Queen odds" → "Queen" for the compact segment label (aria keeps the full name). */
function shortHandicapLabel(id: HandicapPreset): string {
  return HANDICAP_PRESETS[id].label.replace(/ odds$/, '');
}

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
  const [clock, setClock] = useState(initialClockSetup);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const socket = connect();
    const ack = await request<RoomCreateResult>(socket, C2S.roomCreate, {
      color,
      timeControl: timeControlOf(clock),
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
        <div className="segmented">
          {COLORS.map((c) => (
            <label key={c.value} className={color === c.value ? 'segment selected' : 'segment'}>
              <input
                type="radio"
                name="color"
                value={c.value}
                aria-label={c.label}
                className="visually-hidden"
                checked={color === c.value}
                onChange={() => setColor(c.value)}
              />
              <span
                className={c.tone ? `segment-icon tone-${c.tone}` : 'segment-icon'}
                aria-hidden="true"
              >
                {c.icon}
              </span>
              <span className="segment-label">{c.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Handicap</legend>
        <div className="segmented" role="radiogroup" aria-label="Handicap preset">
          <label className={handicap === 'none' ? 'segment selected' : 'segment'}>
            <input
              type="radio"
              name="handicap"
              value="none"
              aria-label="No handicap"
              className="visually-hidden"
              checked={handicap === 'none'}
              onChange={() => setHandicap('none')}
            />
            <span className="segment-icon" aria-hidden="true">
              ⊘
            </span>
            <span className="segment-label">None</span>
          </label>
          {HANDICAP_PRESET_IDS.map((id) => (
            <label key={id} className={handicap === id ? 'segment selected' : 'segment'}>
              <input
                type="radio"
                name="handicap"
                value={id}
                aria-label={HANDICAP_PRESETS[id].label}
                className="visually-hidden"
                checked={handicap === id}
                onChange={() => setHandicap(id)}
              />
              <span className="segment-icon" aria-hidden="true">
                {HANDICAP_ICONS[id]}
              </span>
              <span className="segment-label">{shortHandicapLabel(id)}</span>
            </label>
          ))}
        </div>
        {handicap !== 'none' && (
          <div className="segmented two">
            {(['white', 'black'] as const).map((side) => (
              <label key={side} className={giver === side ? 'segment selected' : 'segment'}>
                <input
                  type="radio"
                  name="giver"
                  aria-label={`${side === 'white' ? 'White' : 'Black'} gives the odds`}
                  className="visually-hidden"
                  checked={giver === side}
                  onChange={() => setGiver(side)}
                />
                <span className={`segment-icon tone-${side}`} aria-hidden="true">
                  ♞
                </span>
                <span className="segment-label">{side === 'white' ? 'White' : 'Black'}</span>
              </label>
            ))}
          </div>
        )}
      </fieldset>
      <TimeControlFields value={clock} onChange={setClock} />
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="row">
        <button type="submit" disabled={busy || !clockSetupValid(clock)}>
          {busy ? 'Creating…' : 'Create game'}
        </button>
        <button type="button" className="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
