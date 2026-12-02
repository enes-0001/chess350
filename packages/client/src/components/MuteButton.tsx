// Icon-only sound toggle (S4-09). Speaker glyphs from Noto Sans Symbols 2 —
// monochrome text glyphs, same family as the rest. Muted pairs the speaker
// with a tucked-in × (U+00D7). Persists via the sounds lib.
import { useState } from 'react';
import { isMuted, setMuted } from '../lib/sounds';

export function MuteButton() {
  const [muted, setM] = useState(isMuted);
  return (
    <button
      type="button"
      className="secondary icon-btn"
      aria-pressed={muted}
      aria-label={muted ? 'Unmute sounds' : 'Mute sounds'}
      title={muted ? 'Unmute sounds' : 'Mute sounds'}
      onClick={() => {
        const next = !muted;
        setMuted(next);
        setM(next);
      }}
    >
      {muted ? (
        <>
          <span aria-hidden="true">🔈</span>
          <span aria-hidden="true" className="mute-x">
            ×
          </span>
        </>
      ) : (
        <span aria-hidden="true">🔉</span>
      )}
    </button>
  );
}
