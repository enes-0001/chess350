// Handicap ("odds") games: the standard start position with some pieces removed (backlog S2-10).
// Proposed extension, NOT in the SRS yet: local mode only until Team 3 approves it at Sync 1.
// Pure: builds a FEN string; ChessGame then plays from it like any other start position.
import type { Color } from '../types';
import { ChessGame } from './chessGame';

export type HandicapPreset = 'queen' | 'rook' | 'knight' | 'bishop' | 'pawn';

/**
 * Square removed by each preset, per side giving the odds.
 * Traditional choices: queen's rook, queen's knight, queen's bishop, f-pawn ("pawn and move").
 */
export const HANDICAP_PRESETS: Readonly<
  Record<HandicapPreset, { label: string; square: Record<Color, string> }>
> = {
  queen: { label: 'Queen odds', square: { white: 'd1', black: 'd8' } },
  rook: { label: 'Rook odds', square: { white: 'a1', black: 'a8' } },
  knight: { label: 'Knight odds', square: { white: 'b1', black: 'b8' } },
  bishop: { label: 'Bishop odds', square: { white: 'c1', black: 'c8' } },
  pawn: { label: 'Pawn odds', square: { white: 'f2', black: 'f7' } },
};

export const HANDICAP_PRESET_IDS = Object.keys(HANDICAP_PRESETS) as HandicapPreset[];

const FILES = 'abcdefgh';
const BACK_RANK = 'rnbqkbnr';

/** Square → FEN piece letter for the standard start position. */
function startPieces(): Map<string, string> {
  const pieces = new Map<string, string>();
  for (let f = 0; f < 8; f++) {
    const file = FILES[f]!;
    const piece = BACK_RANK[f]!;
    pieces.set(`${file}1`, piece.toUpperCase());
    pieces.set(`${file}2`, 'P');
    pieces.set(`${file}7`, 'p');
    pieces.set(`${file}8`, piece);
  }
  return pieces;
}

/** True for every start-position square except the two kings. */
export function isRemovableSquare(square: string): boolean {
  const piece = startPieces().get(square);
  return piece !== undefined && piece.toLowerCase() !== 'k';
}

export function presetSquares(preset: HandicapPreset, giver: Color): string[] {
  return [HANDICAP_PRESETS[preset].square[giver]];
}

export type HandicapResult =
  { ok: true; fen: string } | { ok: false; error: 'NOT_REMOVABLE'; square: string };

/**
 * FEN of the start position without the pieces on `removed`. White moves first.
 * Castling rights are dropped for every rook that is removed. Kings cannot be removed.
 * Any such position is legal: at the start no line piece sees the enemy king, so
 * removing pieces can never leave a king in check.
 */
export function handicapFen(removed: readonly string[]): HandicapResult {
  const pieces = startPieces();
  for (const square of removed) {
    if (!isRemovableSquare(square)) return { ok: false, error: 'NOT_REMOVABLE', square };
    pieces.delete(square);
  }

  const rows: string[] = [];
  for (let rank = 8; rank >= 1; rank--) {
    let row = '';
    let empty = 0;
    for (const file of FILES) {
      const piece = pieces.get(`${file}${rank}`);
      if (piece === undefined) {
        empty++;
        continue;
      }
      if (empty > 0) row += String(empty);
      empty = 0;
      row += piece;
    }
    if (empty > 0) row += String(empty);
    rows.push(row);
  }

  let castling = '';
  if (pieces.get('h1') === 'R') castling += 'K';
  if (pieces.get('a1') === 'R') castling += 'Q';
  if (pieces.get('h8') === 'r') castling += 'k';
  if (pieces.get('a8') === 'r') castling += 'q';

  return { ok: true, fen: `${rows.join('/')} w ${castling || '-'} - 0 1` };
}

export type HandicapStart =
  | { ok: true; fen: string | null }
  | { ok: false; error: 'NOT_REMOVABLE' | 'ALREADY_OVER'; message: string };

/**
 * Start position for a new game from the squares to empty (online `room:create`, S2-10).
 * No squares → `fen: null` (standard game). Refuses kings / empty squares, and setups that
 * are already over by the rules (e.g. only the kings are left).
 */
export function handicapStart(removed: readonly string[]): HandicapStart {
  if (removed.length === 0) return { ok: true, fen: null };
  const r = handicapFen(removed);
  if (!r.ok) {
    return {
      ok: false,
      error: 'NOT_REMOVABLE',
      message: `Cannot remove the piece on ${r.square}.`,
    };
  }
  if (ChessGame.fromFen(r.fen).outcomeByRules()) {
    return { ok: false, error: 'ALREADY_OVER', message: 'This setup is already a draw.' };
  }
  return { ok: true, fen: r.fen };
}
