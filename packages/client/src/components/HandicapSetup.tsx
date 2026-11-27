// New-game setup for handicap ("odds") games in local mode (backlog S2-10).
// Presets remove one traditional piece from the side giving odds; "Custom" lets the
// players click pieces on the board to remove or restore them (kings are locked).
import {
  HANDICAP_PRESETS,
  HANDICAP_PRESET_IDS,
  presetSquares,
  type Color,
  type HandicapPreset,
} from '@chess350/core';
import type { ReactNode } from 'react';

export type HandicapChoice = 'none' | HandicapPreset | 'custom';

export interface HandicapSetupState {
  choice: HandicapChoice;
  /** Side giving the odds (only used by presets). */
  giver: Color;
  /** Squares removed in custom mode. */
  custom: string[];
}

export const initialSetup: HandicapSetupState = { choice: 'none', giver: 'white', custom: [] };

/** Squares removed by the current setup. */
export function removedSquares(s: HandicapSetupState): string[] {
  if (s.choice === 'none') return [];
  if (s.choice === 'custom') return s.custom;
  return presetSquares(s.choice, s.giver);
}

interface Props {
  value: HandicapSetupState;
  onChange: (next: HandicapSetupState) => void;
  /** Why the game cannot start (e.g. the position is already a draw), or null. */
  problem: string | null;
  /** More settings shown under the handicap choice (the clock). */
  extra?: ReactNode;
  onStart: () => void;
  onCancel: () => void;
}

const CHOICES: { id: HandicapChoice; label: string }[] = [
  { id: 'none', label: 'No handicap' },
  ...HANDICAP_PRESET_IDS.map((id) => ({ id, label: HANDICAP_PRESETS[id].label })),
  { id: 'custom', label: 'Custom (click pieces)' },
];

export function HandicapSetup({ value, onChange, problem, extra, onStart, onCancel }: Props) {
  const choose = (choice: HandicapChoice) =>
    // Switching to custom starts from what is removed now, so a preset can be fine-tuned.
    onChange({
      ...value,
      choice,
      custom: choice === 'custom' ? removedSquares(value) : value.custom,
    });

  const isPreset = value.choice !== 'none' && value.choice !== 'custom';

  return (
    <section className="setup" aria-label="New game setup">
      <h2 className="setup-title">New game</h2>

      <fieldset>
        <legend>Handicap</legend>
        {CHOICES.map((c) => (
          <label key={c.id} className="check">
            <input
              type="radio"
              name="handicap"
              checked={value.choice === c.id}
              onChange={() => choose(c.id)}
            />
            {c.label}
          </label>
        ))}
      </fieldset>

      {isPreset && (
        <fieldset>
          <legend>Who gives the odds?</legend>
          {(['white', 'black'] as const).map((side) => (
            <label key={side} className="check">
              <input
                type="radio"
                name="giver"
                checked={value.giver === side}
                onChange={() => onChange({ ...value, giver: side })}
              />
              {side === 'white' ? 'White' : 'Black'}
            </label>
          ))}
        </fieldset>
      )}

      {value.choice === 'custom' && (
        <p className="muted small">
          Click a piece on the board to remove it; click a marked square to put it back. Kings
          cannot be removed. White moves first.
        </p>
      )}

      {extra}

      {problem && (
        <p className="setup-problem small" role="alert">
          {problem}
        </p>
      )}

      <div className="controls">
        <button type="button" onClick={onStart} disabled={problem !== null}>
          Start game
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </section>
  );
}
