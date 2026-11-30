// S4-06 — clocks in local mode (F16). Same rules as online: clocks start after both first
// moves; undo/redo only in untimed games (A9); a reload comes back paused.
import { expect, test, type Page } from '@playwright/test';
import { clickMoves, freshLocalGame, movesList, status } from './helpers';

const openSetup = (page: Page) => page.getByRole('button', { name: '♟ Handicap / clock…' }).click();
const clock = (page: Page, side: 'white' | 'black') => page.getByTestId(`clock-${side}`);

test('S4-06: local 3+2 game — clocks run, no undo, pause/resume, a reload keeps it paused', async ({
  page,
}) => {
  await freshLocalGame(page);
  await openSetup(page);
  await page.getByLabel('3+2 (blitz)').check();
  await page.getByRole('button', { name: 'Start game' }).click();
  await expect(page.getByTestId('time-control')).toHaveText('3+2');
  await expect(clock(page, 'white')).toHaveText('3:00');
  await expect(clock(page, 'black')).toHaveText('3:00');

  await clickMoves(page, 'e2e4 e7e5');
  await expect(movesList(page).getByRole('button')).toHaveCount(2);
  await expect(clock(page, 'white')).toHaveClass(/running/);
  await expect(clock(page, 'white')).not.toHaveText('3:00', { timeout: 3000 });
  await expect(page.getByRole('button', { name: /Undo/ })).toBeDisabled();

  await page.getByRole('button', { name: /Pause/ }).click();
  await expect(page.getByTestId('paused')).toBeVisible();
  await expect(clock(page, 'white')).not.toHaveClass(/running/);
  const pausedAt = await clock(page, 'white').textContent();
  await page.waitForTimeout(1200); // a paused clock must not move
  await expect(clock(page, 'white')).toHaveText(pausedAt!);

  await page.reload();
  await expect(page.getByTestId('paused')).toBeVisible();
  await expect(clock(page, 'white')).toHaveText(pausedAt!);
  await page.getByRole('button', { name: /Resume/ }).click();
  await expect(clock(page, 'white')).toHaveClass(/running/);
  await clickMoves(page, 'g1f3');
  await expect(clock(page, 'black')).toHaveClass(/running/);
});

test('S4-06: local flag — the side that runs out of time loses', async ({ page }) => {
  await page.clock.install();
  await freshLocalGame(page);
  await openSetup(page);
  await page.getByLabel('Custom', { exact: true }).check();
  await page.getByLabel('Minutes').fill('1');
  await page.getByRole('button', { name: 'Start game' }).click();
  await expect(clock(page, 'white')).toHaveText('1:00');

  await clickMoves(page, 'e2e4 e7e5');
  await expect(movesList(page).getByRole('button')).toHaveCount(2);
  await page.clock.fastForward(61_000);
  await expect(status(page)).toHaveText('Black wins on time');
  await expect(clock(page, 'white')).toHaveText('0:00.0');
  await expect(page.getByRole('button', { name: /Pause/ })).toHaveCount(0);
});
