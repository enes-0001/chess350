// 🔊/🔇 toggle for the S4-09 game sounds. Persists via the sounds lib.
import { useState } from 'react';
import { isMuted, setMuted } from '../lib/sounds';

export function MuteButton() {
  const [muted, setM] = useState(isMuted);
  return (
    <button
      type="button"
      className="secondary"
      aria-pressed={muted}
      aria-label={muted ? 'Unmute sounds' : 'Mute sounds'}
      title={muted ? 'Unmute sounds' : 'Mute sounds'}
      onClick={() => {
        const next = !muted;
        setMuted(next);
        setM(next);
      }}
    >
      {muted ? '🔇 Muted' : '🔊 Sound'}
    </button>
  );
}
