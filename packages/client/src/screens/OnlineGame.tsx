// Online game screen (SDD §8.1–§8.3). Backlog: S3-04 (socket client + store), S3-05 (UI).
// Renders the latest server snapshot (invariant #1: the server decides legality, turn and
// result); our own move is shown optimistically until the server answers.
// Clocks (S4-06): GameClock counts down from the last snapshot; the server decides flags.
// Not yet here: abandon timer (S4-03), chat (S5-01), takebacks (S5-04).
import { ChessGame, codeSchema, normalizeCode, pgnDate, type Color } from '@chess350/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Board } from '../components/Board';
import { CapturedPieces } from '../components/CapturedPieces';
import { ChatPanel } from '../components/ChatPanel';
import { GameClock } from '../components/GameClock';
import { GameOverModal } from '../components/GameOverModal';
import { MoveList } from '../components/MoveList';
import { pgnTimeControl, timeControlLabel } from '../lib/clockText';
import { downloadText } from '../lib/download';
import { kingSquare, materialFromFen } from '../lib/fen';
import { handicapText, statusText } from '../lib/gameText';
import { closedText, joinErrorText, presenceLabel, roleText } from '../lib/onlineText';
import { MuteButton } from '../components/MuteButton';
import { playSound, useGameSound } from '../lib/sounds';
import { useOnlineGame } from '../online/useOnlineGame';

export function OnlineGame() {
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const normalized = normalizeCode(code);
  const valid = codeSchema.safeParse(normalized).success;

  if (!valid) {
    return (
      <div className="card">
        <h1>Invalid code</h1>
        <p role="alert">“{code}” is not a valid game code.</p>
        <button type="button" onClick={() => void navigate('/')}>
          Back home
        </button>
      </div>
    );
  }
  return <OnlineRoom code={normalized} />;
}

function Message({ title, text }: { title: string; text: string }) {
  const navigate = useNavigate();
  return (
    <div className="card">
      <h1>{title}</h1>
      <p role="alert">{text}</p>
      <button type="button" onClick={() => void navigate('/')}>
        Back home
      </button>
    </div>
  );
}

function OnlineRoom({ code }: { code: string }) {
  const { state, commands } = useOnlineGame(code);
  const { room, role, pending } = state;
  const [viewPly, setViewPly] = useState<number | null>(null);
  const [flipped, setFlipped] = useState(false);

  // The game as shown: server moves, plus our optimistic move if one is in flight.
  const live = useMemo(() => {
    const moves = room ? room.moves.map((m) => m.uci) : [];
    if (pending && room && pending.ply === room.ply) moves.push(pending.uci);
    return new ChessGame(moves, room?.startFen ?? undefined);
  }, [room, pending]);

  const shownPly = viewPly ?? live.ply;
  const shown = useMemo(
    () =>
      viewPly === null
        ? live
        : new ChessGame(live.movesUci.slice(0, viewPly), room?.startFen ?? undefined),
    [live, viewPly, room?.startFen],
  );

  const status = room ? roomStatusText(room.status, live, room.outcome) : 'Connecting…';
  useEffect(() => {
    document.title = `${status} · 350 Chess`;
  }, [status]);

  // Game-over popup (client-requested extra): shown once per finished game.
  const [resultDismissed, setResultDismissed] = useState(false);
  useEffect(() => {
    if (!room?.outcome) setResultDismissed(false);
  }, [room?.outcome]);

  // S4-09: move/capture/check/end sounds on the live position, plus a notify
  // ping when the opponent offers a draw. (Before the early returns: hooks
  // must run unconditionally, so this uses `role`, not `seat`/`opponent`.)
  const over = room !== null && (room.status === 'finished' || room.status === 'aborted');
  useGameSound(live.ply, live.history.at(-1)?.san ?? null, live.inCheck(), over);
  const drawOffered =
    room?.status === 'active' &&
    room.drawOfferBy !== null &&
    role !== null &&
    role !== 'spectator' &&
    room.drawOfferBy !== role;
  const prevOffered = useRef(false);
  useEffect(() => {
    if (drawOffered && !prevOffered.current) playSound('notify');
    prevOffered.current = drawOffered;
  }, [drawOffered]);

  if (state.joinError) return <Message title="Cannot join" text={joinErrorText(state.joinError)} />;
  if (state.closed) return <Message title="Game closed" text={closedText(state.closed)} />;
  if (!room || !role) {
    return (
      <div className="card">
        <h1>Game {code}</h1>
        <p role="status">Connecting…</p>
      </div>
    );
  }

  const seat: Color | null = role === 'spectator' ? null : role;
  const opponent: Color | null = seat ? (seat === 'white' ? 'black' : 'white') : null;
  const baseOrientation: Color = seat ?? 'white';
  const orientation: Color = flipped
    ? baseOrientation === 'white'
      ? 'black'
      : 'white'
    : baseOrientation;
  const top: Color = orientation === 'white' ? 'black' : 'white';
  const active = room.status === 'active';
  const reviewing = viewPly !== null;
  const myTurn =
    active && seat !== null && live.turn === seat && pending === null && !live.outcomeByRules();
  const canMove = myTurn && !reviewing && state.connection === 'connected';
  const lastRecord = shown.history.at(-1);
  const material = materialFromFen(shown.fen, room.startFen ?? undefined);
  const inviteUrl = `${window.location.origin}/g/${code}`;

  /** Captured pieces + clock for one side, above or below the board. */
  const playerRow = (side: Color) => (
    <div className="player-row">
      <CapturedPieces material={material} side={side} />
      {room.clock && (
        <GameClock
          side={side}
          ms={side === 'white' ? room.clock.whiteMs : room.clock.blackMs}
          running={active && room.clock.running === side}
          receivedAt={state.receivedAt}
        />
      )}
    </div>
  );

  const exportPgn = () => {
    const now = room.endedAt ?? Date.now();
    const pgn = live.toPgn({
      Event: '350 Chess online game',
      Site: window.location.origin,
      Date: pgnDate(now),
      White: 'White',
      Black: 'Black',
      TimeControl: pgnTimeControl(room.timeControl),
      ...(room.outcome?.result ? { Result: room.outcome.result } : {}),
    });
    downloadText(`350chess-${code}.pgn`, pgn);
  };

  return (
    <div className="game">
      <div className="game-board">
        {seat === null && (
          <p className="review-banner" data-testid="spectating">
            ◉ Spectating — the board is read-only, but you can chat below.
          </p>
        )}
        {playerRow(top)}
        <Board
          id={`online-${code}`}
          fen={shown.fen}
          orientation={orientation}
          movable={canMove ? seat : null}
          lastMove={
            lastRecord ? { from: lastRecord.uci.slice(0, 2), to: lastRecord.uci.slice(2, 4) } : null
          }
          checkSquare={shown.inCheck() ? kingSquare(shown.fen, shown.turn) : null}
          legalMovesFrom={(sq) => live.legalMovesFrom(sq)}
          onMove={(uci) => {
            if (!live.legalMovesFrom(uci.slice(0, 2)).includes(uci)) return false;
            commands.move(uci);
            return true;
          }}
        />
        {playerRow(orientation)}
      </div>

      <aside className="card game-side">
        {state.connection !== 'connected' && (
          <p className="review-banner" role="status">
            {state.connection === 'connecting' ? 'Connecting…' : 'Reconnecting…'}
          </p>
        )}

        <p
          role="status"
          aria-live="polite"
          className={over ? 'status over' : 'status'}
          data-testid="status"
        >
          {status}
        </p>
        <p className="muted small" data-testid="role">
          {roleText(role)}
        </p>
        <p className="muted small">
          Clock: <span data-testid="time-control">{timeControlLabel(room.timeControl)}</span>
        </p>
        {room.startFen && (
          <p className="muted small" data-testid="handicap">
            {handicapText(room.startFen)}
          </p>
        )}

        <p className="small presence" data-testid="presence">
          <span className={room.presence.white ? 'dot on' : 'dot'} aria-hidden="true" /> White{' '}
          {presenceLabel(room.presence, 'white')} ·{' '}
          <span className={room.presence.black ? 'dot on' : 'dot'} aria-hidden="true" /> Black{' '}
          {presenceLabel(room.presence, 'black')}
          {room.presence.spectators > 0 && ` · ${room.presence.spectators} watching`}
        </p>

        {room.status === 'waiting' && (
          <div className="invite" data-testid="invite">
            <p>
              {seat
                ? 'This is your game. Share the code or the link with a friend — the first person to open it plays you.'
                : 'Waiting for the players.'}
            </p>
            <p className="invite-code" data-testid="invite-code">
              {code}
            </p>
            <div className="row">
              <input readOnly value={inviteUrl} aria-label="Invite link" />
              <CopyButton text={inviteUrl} />
            </div>
            {seat && (
              <button type="button" className="secondary" onClick={commands.cancel}>
                Cancel game
              </button>
            )}
          </div>
        )}

        {active && opponent && room.drawOfferBy === opponent && (
          <div className="review-banner" role="alert">
            Your opponent offers a draw.{' '}
            <button type="button" onClick={() => commands.draw('accept')}>
              Accept
            </button>{' '}
            <button type="button" className="secondary" onClick={() => commands.draw('decline')}>
              Decline
            </button>
          </div>
        )}
        {active && seat && room.drawOfferBy === seat && (
          <p className="muted small">Draw offered. Waiting for your opponent.</p>
        )}

        {state.notice && (
          <p role="alert" className="error">
            {state.notice}
          </p>
        )}
        {state.tokenVolatile && (
          <p className="error small">
            Your browser blocks storage: reloading this page will lose your seat.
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
          <button type="button" className="live-pill" onClick={() => setViewPly(null)}>
            <span className="live-dot" aria-hidden="true" /> Live
          </button>
        </p>

        <div className="controls">
          {active && seat && room.ply < 2 && (
            <button type="button" className="secondary" onClick={commands.abort}>
              Abort
            </button>
          )}
          {active && seat && room.ply >= 2 && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                if (window.confirm('Resign this game?')) commands.resign();
              }}
            >
              Resign
            </button>
          )}
          {active && seat && room.drawOfferBy === null && (
            <button type="button" className="secondary" onClick={() => commands.draw('offer')}>
              Offer draw
            </button>
          )}
          <button
            type="button"
            className="secondary icon-btn"
            aria-label="Flip board"
            title="Flip board"
            onClick={() => setFlipped(!flipped)}
          >
            <span aria-hidden="true">⇄</span>
          </button>
          <MuteButton />
        </div>

        <MoveList
          sans={live.history.map((m) => m.san)}
          currentPly={shownPly}
          onSelect={(ply) => setViewPly(ply >= live.ply ? null : Math.max(0, ply))}
        />

        <ChatPanel
          messages={state.chat}
          ownRole={role}
          disabled={state.connection !== 'connected'}
          onSend={commands.chat}
        />

        {over && (
          <button type="button" className="secondary" onClick={exportPgn} disabled={live.ply === 0}>
            ↓ Download PGN
          </button>
        )}
      </aside>

      {over && room.outcome && seat !== null && !resultDismissed && (
        <GameOverModal
          outcome={room.outcome}
          turn={live.turn}
          inCheck={live.inCheck()}
          rematch={{ by: room.rematchOfferBy, seat }}
          onRematch={commands.rematch}
          onClose={() => setResultDismissed(true)}
        />
      )}
    </div>
  );
}

function roomStatusText(
  status: 'waiting' | 'active' | 'finished' | 'aborted',
  game: ChessGame,
  outcome: Parameters<typeof statusText>[2],
): string {
  if (status === 'waiting') return 'Waiting for an opponent';
  return statusText(game.turn, game.inCheck(), outcome);
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      // navigator.clipboard needs HTTPS (or localhost); fall back to a hint otherwise.
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt('Copy this link:', text);
    }
  };
  return (
    <button type="button" onClick={() => void copy()}>
      {copied ? 'Copied!' : 'Copy link'}
    </button>
  );
}
