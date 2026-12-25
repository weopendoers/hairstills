import { writeFile } from 'node:fs/promises';
import { earlierBytes, earlierNote, earlierPassword } from '../../test/fixtures/earlier-journal.mjs';
import { createJournal, expect, navigation, password, test, visit } from './helpers.mjs';

const field = (page, name) => page.getByLabel(name, { exact: true });
const press = (page, name) => page.getByRole('button', { name, exact: true }).click();
const lock = page => navigation(page).getByRole('button', { name: 'Lock journal' }).click();
const suggestion = /^([a-z]{5}-){4}[a-z]{5}$/;

async function unlock(page, secret) {
  await field(page, 'Password').fill(secret);
  await page.getByRole('button', { name: 'Unlock' }).click();
}

async function openChange(page, current) {
  await visit(page, 'Settings');
  await page.locator('.hs-setting-index').getByRole('button', { name: 'Journal access' }).click();
  await press(page, 'Change password');
  await field(page, 'Current journal password').fill(current);
}

async function fits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
}

test('a new journal explains and checks the password while it is typed', async ({ page }, info) => {
  await page.goto('./');
  await press(page, 'Start a journal');
  await expect(page.getByText(/Nobody can reset this password/)).toBeVisible();
  await field(page, 'Password').pressSequentially('sample');
  await expect(page.getByText('6 of 15 characters')).toBeVisible();
  await field(page, 'Confirm password').pressSequentially('sample');
  await press(page, 'Create journal');
  await expect(page.getByRole('alert')).toHaveText('Use at least 15 characters.');
  await expect(field(page, 'Password')).toBeFocused();
  await field(page, 'Password').fill('');
  await field(page, 'Password').pressSequentially('Password12345678');
  await expect(page.getByRole('alert')).toBeHidden();
  await expect(page.getByText(/easy to guess/)).toBeVisible();
  await field(page, 'Password').fill('');
  await field(page, 'Password').pressSequentially('river table lamp');
  await expect(page.getByText('Good length.')).toBeVisible();
  await press(page, 'Show password');
  await expect(page.getByText('river table lamp')).toBeVisible();
  await expect(field(page, 'Password')).toHaveAttribute('type', 'password');
  await page.screenshot({ path: info.outputPath('typed.png'), fullPage: true });
  await fits(page);
  await field(page, 'Confirm password').fill('');
  await field(page, 'Confirm password').pressSequentially('river table lamp');
  await expect(page.getByText('Passwords match.')).toBeVisible();
  await field(page, 'Confirm password').press('Enter');
  await expect(page).toHaveTitle('Hair Stills · Overview');
  await lock(page);
  await unlock(page, 'river table lamp');
  await expect(page).toHaveTitle('Hair Stills · Overview');
});

test('a suggested password is saved, confirmed and opens the journal without being stored', async ({ page, context, baseURL }, info) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(baseURL).origin });
  const logs = [];
  page.on('console', message => logs.push(message.text()));
  await page.goto('./');
  await press(page, 'Start a journal');
  await press(page, 'Suggest a password');
  const shown = page.locator('#password-visible');
  await expect(shown).toHaveText(suggestion);
  const value = await shown.textContent();
  await expect(field(page, 'Confirm password')).toBeHidden();
  await page.screenshot({ path: info.outputPath('suggested.png'), fullPage: true });
  await fits(page);
  await press(page, 'Copy');
  await expect(page.getByText(/^Copied/)).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(value);
  await press(page, 'I’ve saved it');
  await expect(shown).toBeHidden();
  await expect(field(page, 'Confirm password')).toBeFocused();
  await page.screenshot({ path: info.outputPath('confirm.png'), fullPage: true });
  await press(page, 'Create journal');
  await expect(page.getByRole('alert')).toContainText('each letter and dash');
  await field(page, 'Confirm password').pressSequentially(value.slice(0, -1) + 'x');
  await press(page, 'Show what I typed');
  await page.screenshot({ path: info.outputPath('check.png'), fullPage: true });
  // Playwright puts the caret at the start when it focuses a field.
  await field(page, 'Confirm password').press('End');
  await field(page, 'Confirm password').press('Backspace');
  await field(page, 'Confirm password').pressSequentially(value.slice(-1));
  await press(page, 'Create journal');
  await expect(page).toHaveTitle('Hair Stills · Overview');

  // Nothing readable may remain outside the encrypted journal.
  const kept = await page.evaluate(async () => {
    const text = [location.href, document.documentElement.outerHTML, JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })];
    async function read(item) {
      if (item instanceof Blob) text.push(await item.text());
      else if (item && typeof item === 'object' && !ArrayBuffer.isView(item)) for (const next of Object.values(item)) await read(next);
      else text.push(String(item));
    }
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = reject;
      });
      for (const store of db.objectStoreNames) {
        await read(await new Promise(resolve => {
          const request = db.transaction(store).objectStore(store).getAll();
          request.onsuccess = () => resolve(request.result);
        }));
      }
      db.close();
    }
    return text.join('\n');
  });
  expect(kept).not.toContain(value);
  expect(logs.join('\n')).not.toContain(value);
  await lock(page);
  await unlock(page, value);
  await expect(page).toHaveTitle('Hair Stills · Overview');
});

test('changing a password follows the same steps', async ({ page }, info) => {
  await createJournal(page);
  await openChange(page, 'not the password');
  await field(page, 'New journal password').fill('sample');
  await field(page, 'Confirm new password').fill('sample');
  await press(page, 'Save new password');
  await expect(page.getByText('Use at least 15 characters.')).toBeVisible();
  await press(page, 'Suggest a password');
  const value = await page.locator('#new-password-visible').textContent();
  expect(value).toMatch(suggestion);
  await page.screenshot({ path: info.outputPath('change.png') });
  await press(page, 'I’ve saved it');
  await field(page, 'Confirm new password').pressSequentially(value);
  await press(page, 'Save new password');
  await expect(page.getByText(/isn’t your current password/)).toBeVisible();
  await expect(field(page, 'Current journal password')).toBeFocused();
  await field(page, 'Current journal password').pressSequentially(password);
  await press(page, 'Save new password');
  await expect(page.getByText(/Password updated in this browser/)).toBeVisible();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await lock(page);
  await unlock(page, password);
  await expect(page.locator('#problem')).toBeVisible();
  await press(page, 'Forgot password?');
  await expect(page.locator('#message')).toContainText('There is no limit');
  await page.screenshot({ path: info.outputPath('forgot.png') });
  await page.keyboard.press('Escape');
  await unlock(page, value);
  await expect(page).toHaveTitle('Hair Stills · Overview');
});

test('a lock during a password change explains that the earlier password still works', async ({ page }, info) => {
  await page.clock.install();
  await createJournal(page);
  await openChange(page, password);
  await press(page, 'Suggest a password');
  await page.clock.runFor(6 * 60_000);
  await expect(page.locator('#unlock-info')).toContainText('Your password was not changed. Use the one you had before.');
  await field(page, 'Password').pressSequentially(password);
  await press(page, 'Show password');
  await expect(page.locator('#password-visible')).toHaveText(password);
  await page.screenshot({ path: info.outputPath('locked.png'), fullPage: true });
  await fits(page);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page).toHaveTitle('Hair Stills · Overview');
  await lock(page);
  await expect(page.locator('#unlock-info')).not.toContainText('not changed');
});

test('a backup and journal with an earlier 6-character password still open and can move to a longer one', async ({ page }, info) => {
  const file = info.outputPath('earlier.enc');
  await writeFile(file, earlierBytes);
  await page.goto('./');
  await page.getByText('Restore a local backup').click();
  await press(page, 'Choose a backup');
  await page.locator('input[type=file]').setInputFiles(file);
  await field(page, 'Backup password').pressSequentially(earlierPassword);
  await press(page, 'Restore backup');
  await expect(page).toHaveTitle('Hair Stills · Overview');
  await lock(page);
  await unlock(page, earlierPassword);
  await visit(page, 'Journal');
  await expect(page.locator('#records')).toContainText(earlierNote);
  await expect(page.locator('#records img')).toHaveCount(1);
  await openChange(page, earlierPassword);
  await field(page, 'New journal password').fill(password);
  await field(page, 'Confirm new password').fill(password);
  await press(page, 'Save new password');
  await expect(page.getByText(/Password updated in this browser/)).toBeVisible();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await lock(page);
  await unlock(page, password);
  await visit(page, 'Journal');
  await expect(page.locator('#records')).toContainText(earlierNote);
});
