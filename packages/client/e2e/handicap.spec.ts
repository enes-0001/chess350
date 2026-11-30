// S2-10 — handicap (odds) games in local mode. Proposed feature, pending client approval.
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { clickMove, freshLocalGame, movesList, square, status } from './helpers';

test.beforeEach(async ({ page }) => {
  await freshLocalGame(page);
});

/** react-chessboard renders each piece as an SVG inside its square. */
const hasPiece = (page: Page, sq: string) => square(page, sq).locator('svg');

const openSetup = (page: Page) => page.getByRole('button', { name: '♟ Handicap / clock…' }).click();

test('S2-10: queen odds for white removes d1 and survives a reload', async ({ page }) => {
  await openSetup(page);
  await page.getByLabel('Queen odds').check();
  await expect(page.getByRole('radio', { name: 'White', exact: true })).toBeChecked();
  await expect(hasPiece(page, 'd1')).toHaveCount(0); // preview
  await page.getByRole('button', { name: 'Start game' }).click();

  await expect(status(page)).toHaveText('White to move');
  await expect(hasPiece(page, 'd1')).toHaveCount(0);
  await expect(hasPiece(page, 'd8')).toHaveCount(1);
  await expect(page.getByTestId('handicap')).toHaveText('Handicap game: White plays without ♕.');
  // Black's material lead is shown, but nothing counts as captured yet.
  await expect(page.getByLabel('Pieces captured by black')).toHaveText('+9');

  await clickMove(page, 'e2e4');
  await page.reload();
  await expect(movesList(page)).toContainText('e4');
  await expect(hasPiece(page, 'd1')).toHaveCount(0);
});

test('S2-10: rook odds for black removes a8; the PGN records the start position', async ({
  page,
}) => {
  await openSetup(page);
  await page.getByLabel('Rook odds').check();
  await page.getByRole('radio', { name: 'Black', exact: true }).check();
  await page.getByRole('button', { name: 'Start game' }).click();
  await expect(hasPiece(page, 'a8')).toHaveCount(0);
  await expect(hasPiece(page, 'a1')).toHaveCount(1);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    (async () => {
      await clickMove(page, 'e2e4');
      await page.getByRole('button', { name: '⤓ Download PGN' }).click();
    })(),
  ]);
  const pgn = await readFile((await download.path())!, 'utf8');
  expect(pgn).toContain('[SetUp "1"]');
  expect(pgn).toContain('[FEN "1nbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQk - 0 1"]');
});

test('S2-10: custom mode removes and restores pieces by clicking; kings stay', async ({ page }) => {
  await openSetup(page);
  await page.getByLabel('Custom (click pieces)').check();
  await square(page, 'b1').click();
  await square(page, 'g8').click();
  await square(page, 'e1').click(); // king: ignored
  await expect(hasPiece(page, 'b1')).toHaveCount(0);
  await expect(hasPiece(page, 'g8')).toHaveCount(0);
  await expect(hasPiece(page, 'e1')).toHaveCount(1);
  await square(page, 'g8').click(); // put it back
  await expect(hasPiece(page, 'g8')).toHaveCount(1);
  await page.getByRole('button', { name: 'Start game' }).click();

  await expect(hasPiece(page, 'b1')).toHaveCount(0);
  await expect(page.getByTestId('handicap')).toHaveText('Handicap game: White plays without ♘.');
  // Plain "New game" goes back to the standard position.
  await page.getByRole('button', { name: 'New game' }).click();
  await expect(hasPiece(page, 'b1')).toHaveCount(1);
  await expect(page.getByTestId('handicap')).toHaveCount(0);
});

test('S2-10: cancel keeps the current game; switching from a preset to custom keeps its removal', async ({
  page,
}) => {
  await clickMove(page, 'e2e4');
  await openSetup(page);
  await page.getByLabel('Knight odds').check();
  await page.getByLabel('Custom (click pieces)').check();
  await expect(hasPiece(page, 'b1')).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(movesList(page)).toContainText('e4');
  await expect(hasPiece(page, 'b1')).toHaveCount(1);
});
