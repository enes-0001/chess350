// Game-over popup (client-requested extra, Dec 2026). Shows the result,
// a cross button to close it (the board review stays behind), and rematch:
// instant on local games, offer / accept / decline online.
import type { Color, Outcome } from '@chess350/core';
import { statusText } from '../lib/gameText';

export interface GameOverModalProps {
  /** Result line for the finished or aborted game. */
  outcome: Outcome;
  /** Turn and check state are only used to phrase timeout-vs-insufficient. */
  turn: Color;
  inCheck: boolean;
  /**
   * Online rematch state, mirroring the server:
   * - null: no offer pending — show the Rematch (offer) button.
   * - own color: our offer is out — show "waiting".
   * - opponent color: incoming offer — show Accept / Decline.
   * Omitted entirely for local games (rematch is instant there).
   */
  rematch?: { by: Color | null; seat: Color | null } | undefined;
  onRematch: (action: 'offer' | 'accept' | 'decline') => void;
  onClose: () => void;
}

export function GameOverModal({
  outcome,
  turn,
  inCheck,
  rematch,
  onRematch,
  onClose,
}: GameOverModalProps) {
  return (
    <div className="modal-backdrop" data-testid="game-over-modal">
      <div className="modal" role="dialog" aria-modal="true" aria-label="Game over">
        <button
          type="button"
          className="icon-btn modal-close"
          aria-label="Close result"
          title="Close"
          onClick={onClose}
        >
          <span aria-hidden="true">✕</span>
        </button>
        <p className="modal-result" role="status">
          {statusText(turn, inCheck, outcome)}
        </p>
        {rematch === undefined || rematch.by === null || rematch.seat === null ? (
          <button type="button" onClick={() => onRematch('offer')}>
            Offer rematch
          </button>
        ) : rematch.by === rematch.seat ? (
          <p className="muted small">Rematch offered — waiting for your opponent…</p>
        ) : (
          <>
            <p className="muted small">Your opponent wants a rematch.</p>
            <div className="row">
              <button type="button" onClick={() => onRematch('accept')}>
                Accept
              </button>
              <button type="button" className="secondary" onClick={() => onRematch('decline')}>
                Decline
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
