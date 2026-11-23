// Local game screen (SDD §8.5): two players on one device, works offline.
// F12 local play · F13 undo/redo · F14 flip · F22 step through moves · F24 PGN export.
// S2-10 handicap games (proposed, pending client approval): see HandicapSetup.
import { ChessGame, handicapFen, isRemovableSquare, pgnDate, type Color } from '@chess350/core';
import { useEffect, useMemo, useReducer, useState } from 'react';
import { Board } from '../components/Board';
import { CapturedPieces } from '../components/CapturedPieces';
import {
  HandicapSetup,
  initialSetup,
  removedSquares,
  type HandicapSetupState,
} from '../components/HandicapSetup';
import { MoveList } from '../components/MoveList';
import { downloadText } from '../lib/download';
import { kingSquare, materialFromFen } from '../lib/fen';
import { statusText } from '../lib/gameText';
import { gameOf, loadLocalState, localReducer, saveLocalState } from '../local/localGame';

/** FEN of a setup; handicapFen only fails for kings / non-start squares, which the UI never sends. */
function setupFen(setup: HandicapSetupState): string {
  const r = handicapFen(removedSquares(setup));
  if (!r.ok) throw new Error(`cannot remove ${r.square}`);
  return r.fen;
}

/** "White plays without ♕." for the side panel, from what the start position lacks. */
function handicapText(startFen: string): string {
  const { capturedBy } = materialFromFen(startFen);
  const parts: string[] = [];
  if (capturedBy.black) parts.push(`White plays without ${capturedBy.black}`);
  if (capturedBy.white) parts.push(`Black plays without ${capturedBy.white}`);
  return `Handicap game: ${parts.join('; ') || 'custom start position'}.`;
}

const TERMINATION_PGN: Record<string, string> = {
  checkmate: 'Normal',
  stalemate: 'Normal',
  threefold: 'Normal',
  'fifty-move': 'Normal',
  'insufficient-material': 'Normal',
};

export function LocalGame() {
  const [state, dispatch] = useReducer(localReducer, undefined, loadLocalState);
  const [manualOrientation, setManualOrientation] = useState<Color>('white');
  const [autoFlip, setAutoFlip] = useState(false);
  /** Non-null while the new-game (handicap) setup is open; the board then shows its preview. */
  const [setup, setSetup] = useState<HandicapSetupState | null>(null);

  const live = useMemo(() => gameOf(state), [state]);
  const shownPly = state.viewPly ?? live.ply;
  const shown = useMemo(
    () => (state.viewPly === null ? live : gameOf(state, state.moves.slice(0, state.viewPly))),
    [live, state],
  );
  const previewFen = setup ? setupFen(setup) : null;
  const previewOutcome = previewFen ? ChessGame.fromFen(previewFen).outcomeByRules() : null;
  const outcome = live.outcomeByRules();
  const reviewing = state.viewPly !== null;
  const orientation: Color = autoFlip ? live.turn : manualOrientation;
  const material = previewFen
    ? materialFromFen(previewFen, previewFen)
    : materialFromFen(shown.fen, state.startFen ?? undefined);
  const lastRecord = shown.history.at(-1);
  const status = statusText(live.turn, live.inCheck(), outcome);

  useEffect(() => saveLocalState(state), [state]);

  useEffect(() => {
    document.title = `${outcome ? 'Game over' : status} · 350 Chess`;
  }, [outcome, status]);

  // ← / → step through moves (SDD §14).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'ArrowLeft') dispatch({ type: 'view', ply: shownPly - 1 });
      if (e.key === 'ArrowRight') dispatch({ type: 'view', ply: shownPly + 1 });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shownPly]);

  const confirmDiscard = () =>
    live.ply === 0 ||
    outcome !== null ||
    window.confirm('Start a new game? The current game will be lost.');

  const newGame = () => {
    if (confirmDiscard()) dispatch({ type: 'reset' });
  };

  const startSetupGame = () => {
    if (!setup || !confirmDiscard()) return;
    const removed = removedSquares(setup);
    dispatch({ type: 'reset', startFen: removed.length > 0 ? setupFen(setup) : null });
    setSetup(null);
  };

  const toggleCustomSquare = (square: string) => {
    if (setup?.choice !== 'custom' || !isRemovableSquare(square)) return;
    const custom = setup.custom.includes(square)
      ? setup.custom.filter((sq) => sq !== square)
      : [...setup.custom, square];
    setSetup({ ...setup, custom });
  };

  const exportPgn = () => {
    const now = Date.now();
    const pgn = live.toPgn({
      Event: '350 Chess local game',
      Site: '350 Chess (local)',
      Date: pgnDate(now),
      White: 'White',
      Black: 'Black',
      TimeControl: '-',
      ...(outcome ? { Termination: TERMINATION_PGN[outcome.termination] ?? 'Normal' } : {}),
    });
    downloadText(`350chess-local-${pgnDate(now).replaceAll('.', '')}.pgn`, pgn);
  };

  const top: Color = orientation === 'white' ? 'black' : 'white';

  return (
    <div className="game">
      <div className="game-board">
        <CapturedPieces material={material} side={top} />
        <Board
          id="local"
          fen={previewFen ?? shown.fen}
          orientation={orientation}
          movable={setup || reviewing || outcome ? null : live.turn}
          lastMove={
            !setup && lastRecord
              ? { from: lastRecord.uci.slice(0, 2), to: lastRecord.uci.slice(2, 4) }
              : null
          }
          checkSquare={!setup && shown.inCheck() ? kingSquare(shown.fen, shown.turn) : null}
          onEditSquare={setup?.choice === 'custom' ? toggleCustomSquare : undefined}
          markedSquares={setup?.choice === 'custom' ? setup.custom : []}
          legalMovesFrom={(sq) => live.legalMovesFrom(sq)}
          onMove={(uci) => {
            const ok = live.legalMovesFrom(uci.slice(0, 2)).includes(uci);
            if (ok) dispatch({ type: 'move', uci });
            return ok;
          }}
        />
        <CapturedPieces material={material} side={orientation} />
      </div>

      <aside className="card game-side">
        {setup ? (
          <HandicapSetup
            value={setup}
            onChange={setSetup}
            problem={
              previewOutcome
                ? 'This position is already a draw (not enough material to mate). Keep more pieces.'
                : null
            }
            onStart={startSetupGame}
            onCancel={() => setSetup(null)}
          />
        ) : (
          <>
            <p
              role="status"
              aria-live="polite"
              className={outcome ? 'status over' : 'status'}
              data-testid="status"
            >
              {status}
            </p>

            {reviewing && (
              <p className="review-banner">
                Viewing move {shownPly} of {live.ply}.{' '}
                <button
                  type="button"
                  className="link"
                  onClick={() => dispatch({ type: 'view', ply: null })}
                >
                  Back to the game
                </button>
              </p>
            )}

            <div className="controls">
              <button
                type="button"
                onClick={() => dispatch({ type: 'undo' })}
                disabled={state.moves.length === 0}
              >
                ↶ Undo
              </button>
              <button
                type="button"
                onClick={() => dispatch({ type: 'redo' })}
                disabled={state.redo.length === 0}
              >
                ↷ Redo
              </button>
              <button
                type="button"
                onClick={() =>
                  setManualOrientation(manualOrientation === 'white' ? 'black' : 'white')
                }
                disabled={autoFlip}
              >
                ⇅ Flip
              </button>
              <button type="button" className="secondary" onClick={newGame}>
                New game
              </button>
            </div>

            <label className="check">
              <input
                type="checkbox"
                checked={autoFlip}
                onChange={(e) => setAutoFlip(e.target.checked)}
              />
              Flip the board after each move
            </label>

            <MoveList
              sans={live.history.map((m) => m.san)}
              currentPly={shownPly}
              onSelect={(ply) => dispatch({ type: 'view', ply })}
            />

            <button
              type="button"
              className="secondary"
              onClick={exportPgn}
              disabled={live.ply === 0}
            >
              ⤓ Download PGN
            </button>
            <button type="button" className="secondary" onClick={() => setSetup(initialSetup)}>
              ♟ Handicap game…
            </button>
            {state.startFen && (
              <p className="muted small" data-testid="handicap">
                {handicapText(state.startFen)}
              </p>
            )}
            <p className="muted small">
              Local mode works offline. Your game is kept if you reload.
            </p>
          </>
        )}
      </aside>
    </div>
  );
}
