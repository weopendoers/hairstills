import { createJournal, expect, openSample, test, visit } from './helpers.mjs';

const unlockPage = page => page.getByRole('heading', { name: 'Unlock your journal' });
const setHidden = (page, hidden) => page.evaluate(hidden => {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}, hidden);
async function chooseLock(page, choice) {
  await visit(page, 'Settings');
  await page.getByRole('navigation', { name: 'Settings categories' }).getByRole('button', { name: 'Journal access' }).click();
  await page.getByLabel('Lock when not in use').selectOption(choice);
}

test('an open page locks after no use, and use keeps it open', async ({ page }) => {
  await page.clock.install();
  await createJournal(page);
  await page.clock.runFor(90_000);
  await visit(page, 'Journal');
  await page.clock.runFor(90_000);
  await expect(page).toHaveTitle('Hair Stills · Journal');
  await page.clock.runFor(31_000);
  await expect(page.getByRole('heading', { name: 'Unlock your journal' })).toBeVisible();
  await expect(page.locator('#unlock-info')).toContainText('Locked after a while without use.');
});

test('Never keeps the journal open through hours on screen, in the background and a refresh', async ({ page, context }, info) => {
  // The fake clock also replaces performance, which tells a refresh from a new visit.
  await context.addInitScript(() => { window.realPerformance = performance; });
  await page.clock.install();
  await page.addInitScript(() => {
    performance.getEntriesByType = type => window.realPerformance.getEntriesByType(type);
  });
  await createJournal(page);
  await chooseLock(page, 'never');
  const panel = page.locator('#hs-setting-detail');
  await expect(panel).toContainText('Saved. Stays open until you lock it or close the page.');
  await expect(panel).toContainText('Your journal does not lock by itself.');
  await expect(panel).toContainText('anyone who can use this browser can open your journal while this page is open');
  await page.screenshot({ path: info.outputPath('never.png'), fullPage: true });
  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.clock.runFor(30 * 60_000);
  await page.clock.fastForward('08:00:00');
  await setHidden(page, true);
  await page.clock.runFor(30 * 60_000);
  await page.clock.fastForward('08:00:00');
  await setHidden(page, false);
  await expect(page).toHaveTitle('Hair Stills · Overview');
  await page.reload();
  await expect(page).toHaveTitle('Hair Stills · Overview');
  await page.clock.fastForward('08:00:00');
  await expect(page).toHaveTitle('Hair Stills · Overview');
  // A new visit still needs the password.
  await page.goto('/?again');
  await expect(unlockPage(page)).toBeVisible();
});

test('going back from Never to a time takes effect at once without locking', async ({ page }) => {
  await page.clock.install();
  await createJournal(page);
  await chooseLock(page, 'never');
  await page.clock.fastForward('01:00:00');
  await page.getByLabel('Lock when not in use').selectOption('1');
  await expect(page.locator('#hs-setting-detail')).toContainText('Your journal locks by itself after 1 minute without use.');
  await page.clock.runFor(50_000);
  await expect(page).toHaveTitle('Hair Stills · Settings');
  await page.clock.runFor(11_000);
  await expect(unlockPage(page)).toBeVisible();
});

test('a choice in another tab reaches a journal that stayed open', async ({ page, context }) => {
  await page.clock.install();
  await createJournal(page);
  await chooseLock(page, 'never');
  await page.clock.fastForward('01:00:00');
  const other = await context.newPage();
  await other.goto('/');
  await other.evaluate(() => localStorage.setItem('hair-stills-lock-minutes', '2'));
  await expect.poll(async () => { await page.clock.runFor(121_000); return unlockPage(page).isVisible(); }).toBe(true);
  await other.close();
});

test('an open photo picker gets five minutes before the journal locks', async ({ page }) => {
  await page.clock.install();
  await createJournal(page);
  await visit(page, 'Capture');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose photos', exact: true }).click();
  await chooser;
  await page.clock.runFor(4.5 * 60_000);
  await expect(page).toHaveTitle('Hair Stills · Capture');
  await page.clock.runFor(3 * 60_000);
  await expect(unlockPage(page)).toBeVisible();
});

test('the sample never locks', async ({ page }) => {
  await page.clock.install();
  await openSample(page);
  await page.clock.runFor(20 * 60_000);
  await expect(page).toHaveTitle('Hair Stills · Overview');
});

test('after locking on a computer, typing goes to the password', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'A phone keeps its keyboard closed');
  await createJournal(page);
  await page.getByRole('button', { name: 'Lock', exact: false }).first().click();
  await expect(page.locator('#password')).toBeFocused();
});
