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
  await press(page, 'Use this browser only');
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
  await expect(page.getByText('Long enough.')).toBeVisible();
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
  await press(page, 'Use this browser only');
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
  // Focus as Tab would: a click lands mid-word, and End does not move the caret on macOS.
  await field(page, 'Confirm password').evaluate(input => input.focus());
  await page.keyboard.press('Backspace');
  await page.keyboard.type(value.slice(-1));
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
  await expect(page.locator('#unlock-info')).toContainText('You didn’t finish changing your password here. Keep using your current one');
  await field(page, 'Password').pressSequentially(password);
  await press(page, 'Show password');
  await expect(page.locator('#password-visible')).toHaveText(password);
  await page.screenshot({ path: info.outputPath('locked.png'), fullPage: true });
  await fits(page);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page).toHaveTitle('Hair Stills · Overview');
  await lock(page);
  await expect(page.locator('#unlock-info')).not.toContainText('finish changing');
});

// Hold the journal lock before or after the real change, as slow Drive work would.
const holdChange = (page, after) => page.evaluate(after => {
  const locks = navigator.locks;
  const request = locks.request.bind(locks);
  const released = new Promise(done => { window.releaseChange = done; });
  locks.request = async (name, options, work) => {
    if (!String(name).startsWith('hair-stills-journal-')) return request(name, options, work);
    if (!after) await released;
    const result = await request(name, options, work);
    if (after) {
      window.changeSaved = true;
      await released;
    }
    return result;
  };
}, after);

const longer = 'copper lantern drifting';

async function submitChange(page) {
  await openChange(page, password);
  await field(page, 'New journal password').fill(longer);
  await press(page, 'Show password');
  await expect(page.locator('#new-password-visible')).toHaveText(longer);
  await field(page, 'Confirm new password').fill(longer);
  await press(page, 'Save new password');
  await expect(page.locator('#new-password-visible')).toBeHidden();
}

const dialogText = page => page.getByRole('dialog').locator('#msg-body');

test('password errors appear beside their field and go when starting again', async ({ page }, info) => {
  await createJournal(page);
  await openChange(page, password);
  await press(page, 'Suggest a password');
  const value = await page.locator('#new-password-visible').textContent();
  await press(page, 'I’ve saved it');
  await field(page, 'Confirm new password').fill(value.replaceAll('-', ' '));
  await page.keyboard.press('Enter');
  const error = page.getByText('That isn’t the suggested password.');
  await expect(error).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('beside.png') });
  await press(page, 'Show it again');
  await expect(error).toBeHidden();
  await press(page, 'Choose my own');
  await field(page, 'New journal password').fill(password);
  await field(page, 'Confirm new password').fill(password);
  await press(page, 'Save new password');
  await expect(page.getByText('This is the same as the current password')).toBeInViewport({ ratio: 1 });
  await field(page, 'Current journal password').fill('not the current one');
  await field(page, 'New journal password').fill(longer);
  await field(page, 'Confirm new password').fill(longer);
  await press(page, 'Save new password');
  await expect(page.getByText('That isn’t your current password.')).toBeInViewport({ ratio: 1 });
  await expect(field(page, 'Current journal password')).toBeFocused();
  await field(page, 'Current journal password').fill(password);
  await press(page, 'Save new password');
  await expect(page.getByText(/^Password updated/)).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('changed.png') });
  await press(page, 'Open Backups & export');
  await expect(page.getByRole('heading', { name: 'Backups & export', exact: true })).toBeVisible();
});

test('leaving a password change halfway says nothing changed', async ({ page }) => {
  await createJournal(page);
  await openChange(page, password);
  await press(page, 'Suggest a password');
  await press(page, 'Close settings');
  await expect(dialogText(page)).toContainText('Keep using your current one');
  await page.keyboard.press('Escape');
  await lock(page);
  await expect(page.locator('#unlock-info')).not.toContainText('finish changing');
  await unlock(page, 'wrong password');
  await expect(page.locator('#problem')).toBeVisible();
  await field(page, 'Password').fill(password);
  await expect(page.locator('#problem')).toBeHidden();
});

for (const after of [false, true]) {
  test(`leaving Settings ${after ? 'after' : 'before'} a change is saved says which password works`, async ({ page }) => {
    await createJournal(page);
    await holdChange(page, after);
    await submitChange(page);
    if (after) await page.waitForFunction(() => window.changeSaved);
    await press(page, 'Close settings');
    await page.evaluate(() => window.releaseChange());
    await expect(dialogText(page)).toContainText(after ? 'Use your new password from now on.' : 'Keep using your current one');
    await page.keyboard.press('Escape');
    await lock(page);
    if (after) await expect(page.locator('#unlock-info')).toContainText('Use the new one');
    await unlock(page, after ? longer : password);
    await expect(page).toHaveTitle('Hair Stills · Overview');
    await lock(page);
    await expect(page.locator('#unlock-info')).not.toContainText('Use the new one');
    await unlock(page, after ? longer : password);
    await expect(page).toHaveTitle('Hair Stills · Overview');
  });
}

test('locking while a change is being saved says to try the new password first', async ({ page }) => {
  await createJournal(page);
  await holdChange(page, true);
  await submitChange(page);
  await page.waitForFunction(() => window.changeSaved);
  await press(page, 'Close settings');
  // A second attempt could give conflicting advice, so it has to wait.
  await visit(page, 'Settings');
  await page.locator('.hs-setting-index').getByRole('button', { name: 'Journal access' }).click();
  await press(page, 'Change password');
  await expect(page.getByText('Your earlier password change is still being saved.')).toBeVisible();
  await expect(field(page, 'New journal password')).toBeHidden();
  await press(page, 'Close settings');
  await lock(page);
  await expect(page.locator('#unlock-info')).toContainText('Try it first, then the one before it.');
  await press(page, 'More ways to open a journal');
  await page.getByRole('button', { name: /^Explore with sample photos/ }).click();
  await press(page, 'Exit sample');
  await expect(page.locator('#unlock-info')).toContainText('Try it first, then the one before it.');
  await unlock(page, longer);
  await expect(page).toHaveTitle('Hair Stills · Overview');
});

test('a password change in another tab is not reported as unchanged', async ({ page, context }) => {
  await createJournal(page);
  const other = await context.newPage();
  await other.goto('./');
  await unlock(other, password);
  await openChange(other, password);
  await submitChange(page);
  await expect(page.getByText(/^Password updated/)).toBeVisible();
  await expect(other.getByText('If you changed the password there, use the new one.')).toBeVisible();
  await expect(other.getByText(/was not changed/)).toBeHidden();
});

test('a backup and journal with an earlier 6-character password still open and can move to a longer one', async ({ page }, info) => {
  const file = info.outputPath('earlier.enc');
  await writeFile(file, earlierBytes);
  await page.goto('./');
  await press(page, 'More ways to open a journal');
  await page.getByRole('button', { name: /^Open a backup file/ }).click();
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
