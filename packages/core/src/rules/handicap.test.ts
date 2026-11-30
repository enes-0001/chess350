// Handicap start positions (backlog S2-10, SDD §16.2 T-H1..T-H5).
import { describe, expect, it } from 'vitest';
import { ChessGame } from './chessGame';
import {
  HANDICAP_PRESET_IDS,
  handicapFen,
  handicapStart,
  isRemovableSquare,
  presetSquares,
  type HandicapResult,
} from './handicap';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const fenOf = (r: HandicapResult): string => {
  if (!r.ok) throw new Error(`unexpected error at ${r.square}`);
  return r.fen;
};

const ALL_SQUARES = [...'abcdefgh'].flatMap((f) => [1, 2, 3, 4, 5, 6, 7, 8].map((r) => `${f}${r}`));
const REMOVABLE = ALL_SQUARES.filter(isRemovableSquare);

describe('handicapFen', () => {
  it('T-H1: no removed pieces gives the standard start position', () => {
    expect(fenOf(handicapFen([]))).toBe(START);
  });

  it('T-H2: presets remove the traditional square for the side giving odds', () => {
    expect(fenOf(handicapFen(presetSquares('queen', 'white')))).toBe(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNB1KBNR w KQkq - 0 1',
    );
    expect(fenOf(handicapFen(presetSquares('knight', 'black')))).toBe(
      'r1bqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    );
    expect(fenOf(handicapFen(presetSquares('pawn', 'white')))).toBe(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPP1PP/RNBQKBNR w KQkq - 0 1',
    );
    expect(fenOf(handicapFen(presetSquares('bishop', 'black')))).toBe(
      'rn1qkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    );
  });

  it('T-H3: removing a rook drops exactly that castling right', () => {
    expect(fenOf(handicapFen(presetSquares('rook', 'white')))).toBe(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/1NBQKBNR w Kkq - 0 1',
    );
    expect(fenOf(handicapFen(['h1', 'h8']))).toMatch(/ w Qq - 0 1$/);
    expect(fenOf(handicapFen(['a1', 'h1', 'a8', 'h8']))).toMatch(/ w - - 0 1$/);
    // Queenside castling is really gone, kingside is still possible.
    const g = ChessGame.fromFen(fenOf(handicapFen(['a1', 'b1', 'c1', 'd1', 'f1', 'g1'])));
    expect(g.legalMovesFrom('e1')).toContain('e1g1');
    expect(g.legalMovesFrom('e1')).not.toContain('e1c1');
  });

  it('T-H4: kings and empty / non-start squares cannot be removed', () => {
    expect(handicapFen(['e1'])).toEqual({ ok: false, error: 'NOT_REMOVABLE', square: 'e1' });
    expect(handicapFen(['d1', 'e8'])).toEqual({ ok: false, error: 'NOT_REMOVABLE', square: 'e8' });
    expect(handicapFen(['e4'])).toEqual({ ok: false, error: 'NOT_REMOVABLE', square: 'e4' });
    expect(handicapFen(['z9'])).toEqual({ ok: false, error: 'NOT_REMOVABLE', square: 'z9' });
    expect(REMOVABLE).toHaveLength(30);
  });

  it('T-H5: every removal gives a legal game, white to move, nobody in check', () => {
    const cases = [
      ...REMOVABLE.map((sq) => [sq]),
      REMOVABLE.filter((sq) => sq.endsWith('1') || sq.endsWith('2')),
      REMOVABLE,
      ...HANDICAP_PRESET_IDS.flatMap((p) => [presetSquares(p, 'white'), presetSquares(p, 'black')]),
    ];
    for (const removed of cases) {
      const g = ChessGame.fromFen(fenOf(handicapFen(removed)));
      expect(g.turn).toBe('white');
      expect(g.inCheck()).toBe(false);
    }
    // Only kings left: an immediate draw by insufficient material, which the UI must warn about.
    expect(ChessGame.fromFen(fenOf(handicapFen(REMOVABLE))).outcomeByRules()?.termination).toBe(
      'insufficient-material',
    );
  });

  it('duplicates are harmless', () => {
    expect(handicapFen(['d1', 'd1'])).toEqual(handicapFen(['d1']));
  });

  it('PGN of a handicap game records the start position', () => {
    const g = ChessGame.fromFen(fenOf(handicapFen(['d1'])), ['e2e4']);
    const pgn = g.toPgn();
    expect(pgn).toContain('[SetUp "1"]');
    expect(pgn).toContain('[FEN "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNB1KBNR w KQkq - 0 1"]');
    expect(pgn).toContain('1. e4');
  });

  it('T-H6: handicapStart gives null for no removal, a FEN for a valid one, errors otherwise', () => {
    expect(handicapStart([])).toEqual({ ok: true, fen: null });
    expect(handicapStart(['d1'])).toEqual({ ok: true, fen: fenOf(handicapFen(['d1'])) });
    expect(handicapStart(['e1'])).toMatchObject({ ok: false, error: 'NOT_REMOVABLE' });
    expect(handicapStart(['e4'])).toMatchObject({ ok: false, error: 'NOT_REMOVABLE' });
    expect(handicapStart(REMOVABLE)).toMatchObject({ ok: false, error: 'ALREADY_OVER' });
  });
});
