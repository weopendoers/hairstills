import { mkdir, writeFile } from 'node:fs/promises';
import { startBench } from '../drive-bench/bench.mjs';
import { earlierBytes, earlierNote, earlierPassword } from '../../test/fixtures/earlier-journal.mjs';
import { createJournal, expect, navigation, password, test as base } from './helpers.mjs';

// Set HAIR_STILLS_ENTRY_SHOTS to a folder to keep pictures for a visual review.
const shots = process.env.HAIR_STILLS_ENTRY_SHOTS;
const sizes = [[390, 844], [320, 568], [1280, 800]];
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' });
const more = page => button(page, 'More ways to open a journal').click();
const lock = page => button(navigation(page), 'Lock journal').click();
const overview = page => expect(page).toHaveTitle('Hair Stills · Overview', { timeout: 20_000 });

async function unlock(page) {
  await page.getByLabel('Password', { exact: true }).fill(password);
  await button(page, 'Unlock').click();
  await overview(page);
}

// Every size, and twice the text size on the smallest phone and the desktop.
async function look(page, name) {
  const before = page.viewportSize();
  for (const [width, height] of sizes) for (const scale of width === 390 ? [1] : [1, 2]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(scale => { document.documentElement.style.fontSize = 15 * scale + 'px'; }, scale);
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sideways, `${name} ${width} at ${scale}x scrolls sideways`).toBeLessThanOrEqual(0);
    const clipped = await page.locator('#main button:visible').evaluateAll(nodes => nodes.filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.textContent.trim()));
    expect(clipped, `${name} ${width} at ${scale}x cuts text`).toEqual([]);
    if (shots) {
      // Wait until the new size is drawn. Otherwise the picture repeats an old frame.
      await page.waitForTimeout(150);
      await mkdir(shots, { recursive: true });
      await page.screenshot({ path: `${shots}/${name}-${width}x${height}${scale > 1 ? '-large-text' : ''}.png`, fullPage: true });
    }
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  await page.setViewportSize(before);
}

const drive = base.extend({
  bench: async ({}, use, info) => {
    const bench = await startBench({ port: Number(process.env.HAIR_STILLS_PORT || 27700) + 60 + info.parallelIndex * 3 });
    await use(bench);
    await bench.close();
  },
});

async function choose(page, account = 'Robin Vale') {
  await page.getByRole('button', { name: account }).click();
  const allow = button(page, 'Continue');
  const back = page.getByRole('heading', { name: /Google Drive|Unlock your journal/ });
  await expect(allow.or(back).first()).toBeVisible();
  if (await allow.isVisible()) await allow.click();
}

base('the first screen shows both choices at once and says what each means', async ({ page }) => {
  await page.goto('./');
  const google = button(page, 'Continue with Google Drive'), here = button(page, 'Use this browser only');
  // The preview build may lack a Google client. The other choice then stands alone.
  if (await google.count()) {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(google).toBeInViewport({ ratio: 1 });
    await expect(google).toHaveAccessibleDescription(/your own Drive.*ordinary pictures.*encrypted/);
  }
  await expect(here).toBeInViewport({ ratio: 1 });
  await expect(here).toHaveAccessibleDescription(/No account.*lose the journal unless you have a backup/);
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await expect(page.locator('#main details')).toHaveCount(0);
  await look(page, 'start');
  await more(page);
  await expect(page.getByRole('heading', { name: 'Also saved in this browser' })).toHaveCount(0);
  await button(page, /^Open a backup file/).click();
  await expect(page.getByLabel('Backup password')).toBeVisible();
  await look(page, 'restore');
  await button(page, 'Go back').click();
  await button(page, 'Go back').click();
  await expect(here).toBeVisible();
});

base('the locked screen asks for the password first and works with the keyboard', async ({ page }) => {
  await createJournal(page);
  await lock(page);
  await expect(page.locator('#account-name')).toHaveText('This browser');
  await look(page, 'unlock-this-browser');
  await page.getByLabel('Password', { exact: true }).focus();
  const names = [];
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab');
    names.push(await page.evaluate(() => document.activeElement.textContent.trim()));
  }
  expect(names).toEqual(['Forgot password?', 'Unlock', 'More ways to open a journal']);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'More ways to open a journal' })).toBeVisible();
  await expect(button(page, /^Open a backup file/)).toHaveCount(0);
  await look(page, 'more-this-browser');
  await page.keyboard.press('Tab');
  await expect(page.locator('.entry-row').first()).toBeFocused();
  await page.goBack();
  await button(page, 'Forgot password?').click();
  await expect(page.getByRole('dialog', { name: 'Forgot your password?' })).toBeVisible();
  await look(page, 'forgot');
  await button(page, 'Close').click();
  await unlock(page);
});

drive('a damaged photo is repaired from a backup file and the journal opens again', async ({ browser, bench }, info) => {
  const context = await browser.newContext({ baseURL: bench.app + '/', viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const file = info.outputPath('earlier.enc');
  await writeFile(file, earlierBytes);
  await page.goto('./');
  await more(page);
  await button(page, /^Open a backup file/).click();
  await page.getByLabel('Backup file').setInputFiles(file);
  await page.getByLabel('Backup password').fill(earlierPassword);
  await button(page, 'Restore backup').click();
  await overview(page);
  await lock(page);
  const damaged = await page.evaluate(() => new Promise((done, fail) => {
    const request = indexedDB.open('hair-stills-vault');
    request.onerror = () => fail(request.error);
    request.onsuccess = () => {
      let count = 0;
      const tx = request.result.transaction([...request.result.objectStoreNames], 'readwrite');
      for (const name of request.result.objectStoreNames) {
        const store = tx.objectStore(name);
        if (store.keyPath !== 'key') continue;
        store.openCursor().onsuccess = ({ target: { result: cursor } }) => {
          if (!cursor) return;
          const row = cursor.value;
          for (const [key, value] of Object.entries(row)) if (value instanceof Blob) { row[key] = new Blob([new Uint8Array(value.size)]); count++; }
          cursor.update(row);
          cursor.continue();
        };
      }
      tx.oncomplete = () => { request.result.close(); done(count); };
    };
  }));
  expect(damaged).toBeGreaterThan(0);
  await page.getByLabel('Password', { exact: true }).fill(earlierPassword);
  await button(page, 'Unlock').click();
  await expect(page.getByRole('heading', { name: 'Repair saved photos' })).toBeFocused();
  await expect(button(page, 'Connect Google Drive')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Stay connected on this device' })).not.toBeChecked();
  await look(page, 'repair');
  await page.getByText('Use a backup file').click();
  await page.getByLabel('Encrypted backup of this journal').setInputFiles(file);
  await button(page, 'Repair from backup file').click();
  await overview(page);
  await button(navigation(page), 'Journal').click();
  await expect(page.locator('#records')).toContainText(earlierNote);
  await expect(page.locator('#records img')).toHaveCount(1);
  await context.close();
});

// Passkeys need a name instead of an address, so this one uses localhost.
drive('a passkey comes second on the locked screen and opens the journal', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL: baseURL.replace('127.0.0.1', 'localhost'), viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const session = await context.newCDPSession(page);
  await session.send('WebAuthn.enable');
  await session.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
    hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true,
  } });
  await createJournal(page);
  await button(page, 'Settings').click();
  await button(page, 'Journal access').click();
  await button(page, 'Set up Face ID or passkey').click();
  await page.getByLabel('Journal password', { exact: true }).fill(password);
  await page.keyboard.press('Enter');
  await expect(page.getByText(/Face ID or passkey is on|Turn off/).first()).toBeVisible();
  await button(page, 'Close settings').click();
  await lock(page);
  const device = button(page, 'Unlock with Face ID or passkey');
  await expect(device).toBeVisible();
  const field = await page.getByLabel('Password', { exact: true }).boundingBox();
  expect(field.y).toBeLessThan((await device.boundingBox()).y);
  await look(page, 'unlock-passkey');
  await device.click();
  await overview(page);
  await context.close();
});

drive('several journals in one browser all stay reachable without numbers', async ({ browser, bench }) => {
  drive.setTimeout(120_000);
  const context = await browser.newContext({ baseURL: bench.app + '/', viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  // A journal without an account.
  await createJournal(page);
  await lock(page);
  // A second one in Google Drive, opened from the same browser.
  await more(page);
  await button(page, /^Open a journal from Google Drive/).click();
  await choose(page);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await button(page, 'Create and sync journal').click();
  await overview(page);
  await expect(page.locator('#global-sync')).toHaveAccessibleName(/No check-ins yet/, { timeout: 20_000 });
  await lock(page);
  await expect(page.locator('#account-name')).toHaveText('Google Drive');
  await expect(page.locator('#account-detail')).toHaveText(/^Last synced [A-Z][a-z]{2} \d+$/);
  const stay = page.getByRole('checkbox', { name: 'Stay connected on this device' });
  await expect(stay).not.toBeChecked();
  await expect(stay).toHaveAccessibleDescription(/device you trust.*anyone who unlocks this journal can sync.*Log out/);
  await look(page, 'unlock-google');
  await more(page);
  const other = button(page, /^This browser/);
  await expect(other).toContainText('No account');
  await expect(page.locator('#main')).not.toContainText(/Journal \d/);
  await look(page, 'more-google');
  await other.click();
  await expect(page.locator('#account-name')).toHaveText('This browser');
  await look(page, 'unlock-other');
  // The wrong journal costs one tap, before and after opening it.
  await button(page, 'Back to the other journal').click();
  await expect(page.locator('#account-name')).toHaveText('Google Drive');
  await more(page);
  await other.click();
  await unlock(page);
  await lock(page);
  await button(page, 'Back to the other journal').click();
  await expect(page.locator('#account-name')).toHaveText('Google Drive');
  await more(page);
  await other.click();
  await more(page);
  await button(page, /^Google Drive\s*Last synced/).click();
  // Staying connected happens only after this explicit choice.
  await stay.check();
  await button(page, 'Reconnect Google Drive').click();
  await choose(page);
  await expect(page.locator('#account-name')).toHaveText('robin.vale@example.com');
  await look(page, 'unlock-after-google');
  await more(page);
  await expect(button(page, /^Choose a journal from Google Drive/)).toBeVisible();
  await look(page, 'more-after-google');
  await button(page, 'Go back').click();
  await unlock(page);
  await expect(page.locator('#global-sync')).toHaveAccessibleName(/No check-ins yet|Synced/, { timeout: 20_000 });
  await lock(page);
  await expect(page.getByText('Google Drive reconnects after you unlock.')).toBeVisible();
  await expect(button(page, 'Reconnect Google Drive')).toBeHidden();
  await look(page, 'unlock-stays-connected');
  // The first screen, with Google, for a browser that has nothing yet.
  const fresh = await (await browser.newContext({ baseURL: bench.app + '/', viewport: { width: 390, height: 844 } })).newPage();
  await fresh.goto('./');
  for (const name of ['Continue with Google Drive', 'Use this browser only']) await expect(button(fresh, name)).toBeInViewport({ ratio: 1 });
  await look(fresh, 'start-google');
  await fresh.context().close();
  await context.close();
});
