// Online journeys from SDD §16.3. Two players = two browser contexts (separate localStorage).
import { expect, test, type Browser, type Page } from '@playwright/test';
import { clickMoves, movesList, square, status } from './helpers';

/** Player 1 creates an untimed game as white; player 2 opens the invite link. */
async function startGame(browser: Browser, page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create online game' }).click();
  await page.getByLabel('White').check();
  await page.getByRole('button', { name: 'Create game' }).click();
  await expect(page).toHaveURL(/\/g\/[A-Z2-9]{6}$/);
  await expect(status(page)).toHaveText('Waiting for an opponent');
  const code = (await page.getByTestId('invite-code').textContent())!.trim();

  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.goto(`/g/${code}`);
  await expect(p2.getByTestId('role')).toHaveText('You play black.');
  await expect(status(page)).toHaveText('White to move');
  return { code, p2, ctx2 };
}

test('E1: create → join in 2nd context → scholar’s mate → both see the result → PGN', async ({
  browser,
  page,
}) => {
  const { p2, ctx2 } = await startGame(browser, page);

  const line = ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7'];
  for (const [i, uci] of line.entries()) {
    const mover = i % 2 === 0 ? page : p2;
    await clickMoves(mover, uci);
    await expect(movesList(page).getByRole('button')).toHaveCount(i + 1);
    await expect(movesList(p2).getByRole('button')).toHaveCount(i + 1);
  }
  await expect(status(page)).toHaveText('Checkmate — White wins');
  await expect(status(p2)).toHaveText('Checkmate — White wins');
  await page.getByRole('button', { name: 'Close result' }).click();

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Download PGN/ }).click();
  const file = await (await download).path();
  const { readFile } = await import('node:fs/promises');
  const pgn = await readFile(file, 'utf8');
  expect(pgn).toContain('[Result "1-0"]');
  expect(pgn).toContain('4. Qxf7#');
  await ctx2.close();
});

test('E2: code typed in lowercase joins; an unknown code shows a clear message', async ({
  browser,
  page,
}) => {
  const { code, ctx2 } = await startGame(browser, page);
  const p3 = await (await browser.newContext()).newPage();
  await p3.goto('/');
  await p3.getByLabel('Join with code').fill(` ${code.toLowerCase()} `);
  await p3.getByRole('button', { name: 'Join' }).click();
  await expect(p3.getByTestId('role')).toHaveText('You are watching this game.');

  await p3.goto('/g/ZZZZZZ');
  await expect(p3.getByRole('alert')).toContainText('no game with this code');
  await ctx2.close();
});

test('E3: reload mid-game → same seat, same position', async ({ browser, page }) => {
  const { p2, ctx2 } = await startGame(browser, page);
  await clickMoves(page, 'e2e4');
  await clickMoves(p2, 'e7e5');
  await p2.reload();
  await expect(p2.getByTestId('role')).toHaveText('You play black.');
  await expect(movesList(p2).getByRole('button')).toHaveCount(2);
  await clickMoves(page, 'g1f3');
  await expect(status(p2)).toHaveText('Black to move');
  await ctx2.close();
});

test('E5: draw offer accepted; resign', async ({ browser, page }) => {
  const { p2, ctx2 } = await startGame(browser, page);
  await clickMoves(page, 'e2e4');
  await clickMoves(p2, 'e7e5');
  await page.getByRole('button', { name: 'Offer draw' }).click();
  await p2.getByRole('button', { name: 'Accept' }).click();
  await expect(status(page)).toHaveText('Draw by agreement');
  await ctx2.close();

  const second = await startGame(browser, page);
  await clickMoves(page, 'd2d4');
  await clickMoves(second.p2, 'd7d5');
  second.p2.once('dialog', (d) => void d.accept());
  await second.p2.getByRole('button', { name: 'Resign' }).click();
  await expect(status(page)).toHaveText('White wins — Black resigned');
  await second.ctx2.close();
});

test('E9: rematch offer accepted starts a fresh game with the same seats', async ({
  browser,
  page,
}) => {
  const { p2, ctx2 } = await startGame(browser, page);
  await clickMoves(page, 'e2e4');
  await clickMoves(p2, 'e7e5');
  p2.once('dialog', (d) => void d.accept());
  await p2.getByRole('button', { name: 'Resign' }).click();
  await expect(page.getByTestId('game-over-modal')).toContainText('White wins');

  await page.getByRole('button', { name: 'Offer rematch' }).click();
  await expect(page.getByTestId('game-over-modal')).toContainText('waiting for your opponent');
  await p2.getByTestId('game-over-modal').getByRole('button', { name: 'Accept' }).click();
  await expect(status(page)).toHaveText('White to move');
  await expect(movesList(page).getByRole('button')).toHaveCount(0);
  await expect(page.getByTestId('role')).toHaveText('You play white.');
  await expect(p2.getByTestId('role')).toHaveText('You play black.');
  await clickMoves(page, 'd2d4');
  await expect(movesList(p2).getByRole('button')).toHaveCount(1);
  await ctx2.close();
});

test('E7: a spectator joins a full room and cannot move', async ({ browser, page }) => {
  const { code, ctx2 } = await startGame(browser, page);
  const spectator = await (await browser.newContext()).newPage();
  await spectator.goto(`/g/${code}`);
  await expect(spectator.getByTestId('role')).toHaveText('You are watching this game.');
  await expect(spectator.getByTestId('spectating')).toBeVisible();
  await clickMoves(spectator, 'e2e4');
  await expect(movesList(page).getByRole('button')).toHaveCount(0);
  await expect(page.getByTestId('presence')).toContainText('1 watching');
  await ctx2.close();
});

test('S2-10: online queen-odds game — both players see the position; the missing queen cannot move', async ({
  browser,
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create online game' }).click();
  await page.getByLabel('White', { exact: true }).check();
  await page.getByLabel('Queen odds').check();
  await page.getByRole('button', { name: 'Create game' }).click();
  await expect(page).toHaveURL(/\/g\/[A-Z2-9]{6}$/);
  const code = (await page.getByTestId('invite-code').textContent())!.trim();

  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.goto(`/g/${code}`);
  for (const p of [page, p2]) {
    await expect(p.getByTestId('handicap')).toHaveText('Handicap game: White plays without ♕.');
  }
  await clickMoves(page, 'e2e4');
  await clickMoves(p2, 'e7e5');
  await expect(movesList(page).getByRole('button')).toHaveCount(2);
  await expect(square(page, 'd1').locator('svg')).toHaveCount(0);
  await ctx2.close();
});

test.fixme('E4: opponent closes tab → presence grey → grace period → remaining player wins', () => {});
test('E3b: timed game — clocks start after both first moves and continue after a reload', async ({
  browser,
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create online game' }).click();
  await page.getByLabel('White', { exact: true }).check();
  await page.getByLabel('3+2 (blitz)').check();
  await page.getByRole('button', { name: 'Create game' }).click();
  await expect(page).toHaveURL(/\/g\/[A-Z2-9]{6}$/);
  await expect(page.getByTestId('time-control')).toHaveText('3+2');
  const code = (await page.getByTestId('invite-code').textContent())!.trim();

  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.goto(`/g/${code}`);
  await expect(page.getByTestId('clock-white')).toHaveText('3:00');
  await expect(p2.getByTestId('clock-black')).toHaveText('3:00');

  // First moves do not use time (A8); then white's clock runs.
  await clickMoves(page, 'e2e4');
  await clickMoves(p2, 'e7e5');
  await expect(movesList(page).getByRole('button')).toHaveCount(2);
  await expect(page.getByTestId('clock-white')).not.toHaveText('3:00', { timeout: 3000 });
  await expect(p2.getByTestId('clock-white')).not.toHaveText('3:00', { timeout: 3000 });
  await expect(page.getByTestId('clock-black')).toHaveText('3:00');

  await page.reload();
  await expect(page.getByTestId('role')).toContainText('You play white.');
  await expect(page.getByTestId('clock-white')).toHaveClass(/running/);
  await expect(page.getByTestId('clock-white')).toHaveText(/^2:5\d$/);

  // White moves: increment added, black's clock now runs.
  await clickMoves(page, 'g1f3');
  await expect(p2.getByTestId('clock-black')).toHaveClass(/running/);
  await expect(p2.getByTestId('clock-white')).not.toHaveClass(/running/);
  await ctx2.close();
});
