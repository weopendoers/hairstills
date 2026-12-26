import { createJournal, expect, openSample, test, visit } from './helpers.mjs';

const unlockPage = page => page.getByRole('heading', { name: 'Unlock your journal' });
const setHidden = (page, hidden) => page.evaluate(hidden => {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}, hidden);
const minutes = page => page.getByLabel('Minutes without use before locking');
const never = page => page.getByRole('switch', { name: 'Never lock automatically' });
const panel = page => page.locator('#hs-setting-detail');
const warning = page => page.getByRole('dialog', { name: 'Never lock automatically?' });
const stored = page => page.evaluate(() => localStorage.getItem('hair-stills-lock-minutes'));
async function openAccess(page) {
  await visit(page, 'Settings');
  await page.getByRole('navigation', { name: 'Settings categories' }).getByRole('button', { name: 'Journal access' }).click();
}
async function neverLock(page) {
  await openAccess(page);
  await never(page).click();
  await warning(page).getByRole('button', { name: 'Never lock' }).click();
  await expect(never(page)).toBeChecked();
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
  await neverLock(page);
  await expect(panel(page)).toContainText('Saved. Stays open until you lock it or close the page.');
  await expect(panel(page)).toContainText('Your journal does not lock by itself.');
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
  await neverLock(page);
  await page.clock.fastForward('01:00:00');
  await never(page).click();
  await expect(warning(page)).toBeHidden();
  await expect(panel(page)).toContainText('Your journal locks by itself after 2 minutes without use.');
  await minutes(page).fill('1');
  await minutes(page).press('Enter');
  await expect(panel(page)).toContainText('Your journal locks by itself after 1 minute without use.');
  await page.clock.runFor(50_000);
  await expect(page).toHaveTitle('Hair Stills · Settings');
  await page.clock.runFor(11_000);
  await expect(unlockPage(page)).toBeVisible();
});

test('typed minutes apply only when complete, and invalid input keeps the saved time', async ({ page }, info) => {
  await createJournal(page);
  await openAccess(page);
  await expect(minutes(page)).toHaveValue('2');
  await expect(minutes(page)).toHaveAttribute('inputmode', 'numeric');
  await page.screenshot({ path: info.outputPath('field.png') });
  await minutes(page).fill('');
  await minutes(page).pressSequentially('15');
  expect(await stored(page), 'nothing is saved while typing').toBeNull();
  await minutes(page).press('Tab');
  await expect(panel(page)).toContainText('Saved. Locks after 15 minutes without use.');
  expect(await stored(page)).toBe('15');
  for (const wrong of ['', '0', '-5', '2.5', '1441', 'never']) {
    await minutes(page).fill(wrong);
    await minutes(page).press('Enter');
    await expect(panel(page)).toContainText('Enter a whole number from 1 to 1440. Your journal still locks after 15 minutes.');
    await expect(minutes(page)).toHaveAttribute('aria-invalid', 'true');
    expect(await stored(page), wrong).toBe('15');
    await minutes(page).fill('15');
    await minutes(page).press('Enter');
    await expect(minutes(page)).toHaveAttribute('aria-invalid', 'false');
  }
  await minutes(page).fill('0');
  await minutes(page).press('Enter');
  await expect(minutes(page)).toHaveAttribute('aria-invalid', 'true');
  await page.screenshot({ path: info.outputPath('invalid.png') });
});

test('Never needs a confirmed warning and gives the earlier minutes back', async ({ page }, info) => {
  await createJournal(page);
  await openAccess(page);
  await minutes(page).fill('7');
  await minutes(page).press('Enter');
  const keep = warning(page).getByRole('button', { name: 'Keep auto-lock' });
  for (const close of [() => keep.click(), () => page.keyboard.press('Escape'), () => page.keyboard.press('Enter')]) {
    await never(page).click();
    await expect(warning(page)).toContainText('Anyone who can use this browser can see your photos and notes for as long as this page stays open.');
    await expect(keep).toBeFocused();
    await page.screenshot({ path: info.outputPath('warning.png') });
    await close();
    await expect(warning(page)).toBeHidden();
    await expect(never(page)).not.toBeChecked();
    expect(await stored(page)).toBe('7');
  }
  await never(page).click();
  await warning(page).getByRole('button', { name: 'Never lock' }).click();
  await expect(never(page)).toBeChecked();
  await expect(minutes(page)).toBeDisabled();
  await expect.poll(() => page.evaluate(() => document.activeElement.id)).toBe('lock-never');
  await page.reload();
  await openAccess(page);
  await expect(never(page)).toBeChecked();
  await never(page).click();
  await expect(warning(page)).toBeHidden();
  await expect(minutes(page)).toBeEnabled();
  await expect(minutes(page)).toHaveValue('7');
  await expect(panel(page)).toContainText('Saved. Locks after 7 minutes without use.');
});

test('a choice in another tab reaches a journal that stayed open', async ({ page, context }) => {
  await page.clock.install();
  await createJournal(page);
  await neverLock(page);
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
