import { createJournal, expect, openSample, test, visit } from './helpers.mjs';

test('an open page locks after no use, and use keeps it open', async ({ page }) => {
  await page.clock.install();
  await createJournal(page);
  await page.clock.runFor(4 * 60_000);
  await visit(page, 'Journal');
  await page.clock.runFor(4 * 60_000);
  await expect(page).toHaveTitle('Hair Stills · Journal');
  await page.clock.runFor(2 * 60_000);
  await expect(page.getByRole('heading', { name: 'Unlock your journal' })).toBeVisible();
  await expect(page.locator('#unlock-info')).toContainText('Locked after a while without use.');
});

test('the sample never locks', async ({ page }) => {
  await page.clock.install();
  await openSample(page);
  await page.clock.runFor(20 * 60_000);
  await expect(page).toHaveTitle('Hair Stills · Overview');
});
