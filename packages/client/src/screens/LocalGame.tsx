// Local game screen (SDD §8.5): two players on one device, works offline.
// F12 local play · F13 undo/redo · F14 flip · F22 step through moves · F24 PGN export.
// S2-10 handicap games (proposed, pending client approval): see HandicapSetup.
// S4-06 local clocks: same core clock functions as the server, time from Date.now() so a saved
// game still makes sense after a reload. Undo/redo only in untimed games (A9).
import { ChessGame, handicapFen, isRemovableSquare, pgnDate, type Color } from '@chess350/core';
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Board } from '../components/Board';
import { CapturedPieces } from '../components/CapturedPieces';
import { GameClock } from '../components/GameClock';
import { GameOverModal } from '../components/GameOverModal';
import {
  HandicapSetup,
  initialSetup,
  removedSquares,
  type HandicapSetupState,
} from '../components/HandicapSetup';
import { MoveList } from '../components/MoveList';
import {
  TimeControlFields,
  clockSetupValid,
  initialClockSetup,
  timeControlOf,
} from '../components/TimeControlFields';
import { pgnTimeControl, timeControlLabel } from '../lib/clockText';
import { downloadText } from '../lib/download';
import { kingSquare, materialFromFen } from '../lib/fen';
import { handicapText, statusText } from '../lib/gameText';
import { MuteButton } from '../components/MuteButton';
import { useGameSound } from '../lib/sounds';
import {
  gameOf,
  loadLocalState,
  localReducer,
  outcomeOf,
  saveLocalState,
} from '../local/localGame';

/** Wall-clock time for local clocks (see the header comment). */
const wallNow = () => Date.now();

/** How often the screen checks whether the running side has run out of time. */
const FLAG_CHECK_MS = 100;

/** FEN of a setup; handicapFen only fails for kings / non-start squares, which the UI never sends. */
function setupFen(setup: HandicapSetupState): string {
  const r = handicapFen(removedSquares(setup));
  if (!r.ok) throw new Error(`cannot remove ${r.square}`);
  return r.fen;
}

const TERMINATION_PGN: Record<string, string> = {
  checkmate: 'Normal',
  stalemate: 'Normal',
  threefold: 'Normal',
  'fifty-move': 'Normal',
  'insufficient-material': 'Normal',
  timeout: 'Time forfeit',
  'timeout-vs-insufficient': 'Time forfeit',
};

export function LocalGame() {
  const [state, dispatch] = useReducer(localReducer, undefined, loadLocalState);
  const [manualOrientation, setManualOrientation] = useState<Color>('white');
  const [autoFlip, setAutoFlip] = useState(false);
  /** Non-null while the new-game (handicap) setup is open; the board then shows its preview. */
  const [setup, setSetup] = useState<HandicapSetupState | null>(null);
  const [clockSetup, setClockSetup] = useState(initialClockSetup);

  const live = useMemo(() => gameOf(state), [state]);
  const shownPly = state.viewPly ?? live.ply;
  const shown = useMemo(
    () => (state.viewPly === null ? live : gameOf(state, state.moves.slice(0, state.viewPly))),
    [live, state],
  );
  const previewFen = setup ? setupFen(setup) : null;
  const previewOutcome = previewFen ? ChessGame.fromFen(previewFen).outcomeByRules() : null;
  const outcome = outcomeOf(state, live);
  // Game-over popup (client-requested extra): shown once per finished game.
  const [resultDismissed, setResultDismissed] = useState(false);
  useEffect(() => {
    if (!outcome) setResultDismissed(false);
  }, [outcome]);
  const timed = state.timeControl !== null;
  const paused = state.pausedFor !== null;
  const reviewing = state.viewPly !== null;
  const orientation: Color = autoFlip ? live.turn : manualOrientation;
  const material = previewFen
    ? materialFromFen(previewFen, previewFen)
    : materialFromFen(shown.fen, state.startFen ?? undefined);
  const lastRecord = shown.history.at(-1);
  const status = statusText(live.turn, live.inCheck(), outcome);

  // S4-09: move/capture/check/end sounds. Live position, not the reviewed one.
  useGameSound(live.ply, live.history.at(-1)?.san ?? null, live.inCheck(), outcome !== null);

  useEffect(() => saveLocalState(state), [state]);

  // Closing or hiding the page pauses a running clock in the saved copy, so a reload resumes
  // from the time shown when the page went away.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    const save = () =>
      saveLocalState(localReducer(stateRef.current, { type: 'pause', now: wallNow() }));
    window.addEventListener('pagehide', save);
    return () => window.removeEventListener('pagehide', save);
  }, []);

  // Flag check while a clock runs. The reducer returns the same state until time is up.
  const running = state.clock?.running ?? null;
  useEffect(() => {
    if (!running || outcome) return;
    const id = window.setInterval(() => dispatch({ type: 'flag', now: wallNow() }), FLAG_CHECK_MS);
    return () => window.clearInterval(id);
  }, [running, outcome]);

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
    dispatch({
      type: 'reset',
      startFen: removed.length > 0 ? setupFen(setup) : null,
      timeControl: timeControlOf(clockSetup),
    });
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
      TimeControl: pgnTimeControl(state.timeControl),
      ...(outcome ? { Termination: TERMINATION_PGN[outcome.termination] ?? 'Normal' } : {}),
    });
    downloadText(`350chess-local-${pgnDate(now).replaceAll('.', '')}.pgn`, pgn);
  };

  const top: Color = orientation === 'white' ? 'black' : 'white';

  /** Captured pieces + clock for one side, above or below the board. */
  const playerRow = (side: Color) => (
    <div className="player-row">
      <CapturedPieces material={material} side={side} />
      {state.clock && !setup && (
        <GameClock
          side={side}
          ms={side === 'white' ? state.clock.whiteMs : state.clock.blackMs}
          running={state.clock.running === side && !outcome}
          receivedAt={state.clock.turnStartedAt ?? 0}
          now={wallNow}
        />
      )}
    </div>
  );

  return (
    <div className="game">
      <div className="game-board">
        {playerRow(top)}
        <Board
          id="local"
          fen={previewFen ?? shown.fen}
          orientation={orientation}
          movable={setup || reviewing || outcome || paused ? null : live.turn}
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
            if (ok) dispatch({ type: 'move', uci, now: wallNow() });
            return ok;
          }}
        />
        {playerRow(orientation)}
      </div>

      <aside className="card game-side">
        {setup ? (
          <HandicapSetup
            value={setup}
            onChange={setSetup}
            problem={
              previewOutcome
                ? 'This position is already a draw (not enough material to mate). Keep more pieces.'
                : !clockSetupValid(clockSetup)
                  ? 'Choose a valid clock.'
                  : null
            }
            extra={<TimeControlFields value={clockSetup} onChange={setClockSetup} />}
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

            {paused && !outcome && (
              <p className="review-banner" role="status" data-testid="paused">
                Clock paused.{' '}
                <button type="button" onClick={() => dispatch({ type: 'resume', now: wallNow() })}>
                  ▶ Resume
                </button>
              </p>
            )}

            {/* Always mounted (hidden while live) so entering review never shifts the panel. */}
            <p
              className="review-banner"
              aria-hidden={!reviewing}
              inert={!reviewing}
              style={reviewing ? undefined : { visibility: 'hidden' }}
            >
              <span className="muted small">
                Move {shownPly} of {live.ply}
              </span>{' '}
              <button
                type="button"
                className="live-pill"
                onClick={() => dispatch({ type: 'view', ply: null })}
              >
                <span className="live-dot" aria-hidden="true" /> Live
              </button>
            </p>

            <div className="controls">
              <button
                type="button"
                onClick={() => dispatch({ type: 'undo' })}
                disabled={timed || state.moves.length === 0}
                title={timed ? 'Undo is only available in untimed games' : undefined}
              >
                ← Undo
              </button>
              <button
                type="button"
                onClick={() => dispatch({ type: 'redo' })}
                disabled={timed || state.redo.length === 0}
              >
                Redo →
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label="Flip board"
                title="Flip board"
                onClick={() =>
                  setManualOrientation(manualOrientation === 'white' ? 'black' : 'white')
                }
                disabled={autoFlip}
              >
                <span aria-hidden="true">⇄</span>
              </button>
              {running && !outcome && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => dispatch({ type: 'pause', now: wallNow() })}
                >
                  ⏸ Pause
                </button>
              )}
              <button type="button" className="secondary" onClick={newGame}>
                New game
              </button>
              <MuteButton />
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
              ↓ Download PGN
            </button>
            <button type="button" className="secondary" onClick={() => setSetup(initialSetup)}>
              ♟ Handicap / clock…
            </button>
            <p className="muted small">
              Clock: <span data-testid="time-control">{timeControlLabel(state.timeControl)}</span>
            </p>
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

      {outcome && !resultDismissed && (
        <GameOverModal
          outcome={outcome}
          turn={live.turn}
          inCheck={live.inCheck()}
          onRematch={() => {
            dispatch({
              type: 'reset',
              startFen: state.startFen,
              timeControl: state.timeControl,
            });
            setResultDismissed(false);
          }}
          onClose={() => setResultDismissed(true)}
        />
      )}
    </div>
  );
}
