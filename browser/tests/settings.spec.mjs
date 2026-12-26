import { readFile } from 'node:fs/promises';
import { createJournal, expect, importPhotos, navigation, openSample, password, syntheticPhoto, test, visit } from './helpers.mjs';

const row = (page, name) => page.getByRole('navigation', { name: 'Settings categories' }).getByRole('button', { name });
const panel = page => page.locator('#hs-setting-detail');

// Phones show the list and a section one at a time.
async function open(page, name) {
  const back = page.getByRole('button', { name: 'Back to Settings' });
  if (await back.isVisible()) await back.click();
  await row(page, name).click();
  await expect(page.locator('#hs-setting-title')).toHaveText(name);
}

async function relock(page) {
  await page.getByRole('button', { name: 'Close settings' }).click();
  await navigation(page).getByRole('button', { name: 'Lock journal' }).click();
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page).toHaveTitle('Hair Stills · Overview');
}

test('groups every setting once, fits the screen and opens each section', async ({ page }, info) => {
  await createJournal(page);
  await visit(page, 'Settings');
  const index = page.getByRole('navigation', { name: 'Settings categories' });
  await expect(index.getByRole('heading')).toHaveText(['Data & backup', 'Access & privacy', 'AI', 'App']);
  const names = await index.locator('.hs-setting-link > span:nth-child(2)').allTextContents();
  expect(new Set(names).size).toBe(13);
  await page.screenshot({ path: info.outputPath('index.png') });
  for (const name of names) {
    await open(page, name);
    const overflow = await panel(page).evaluate(node => node.scrollWidth - node.clientWidth);
    expect(overflow, name + ' horizontal overflow').toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath(name.replaceAll(/\W+/g, '-') + '.png') });
  }
});

test('Settings lists the steps for a new phone and names what stays behind', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Settings');
  await open(page, 'Set up a new phone');
  await expect(panel(page)).toContainText('Open a backup file');
  await expect(panel(page)).toContainText('Saved chats stay on this device');
  await expect(panel(page)).toContainText('An unfinished check-in stays here too, unless you use a backup file.');
  if (await page.getByRole('button', { name: 'Back to Settings' }).isVisible()) await page.getByRole('button', { name: 'Back to Settings' }).click();
  await open(page, 'Backups & export');
  await expect(panel(page).getByText('Open your journal on another device')).toHaveCount(0);
  if (await page.getByRole('button', { name: 'Back to Settings' }).isVisible()) await page.getByRole('button', { name: 'Back to Settings' }).click();
  await open(page, 'Who can see your data');
  await expect(panel(page)).toContainText('all the places your photos and notes can be');
  await expect(panel(page)).not.toContainText('Only you, unless');
});

const note = 'Synthetic note: part looks the same as last month.';

async function saveBackup(page, path) {
  await visit(page, 'Settings');
  await open(page, 'Backups & export');
  const download = page.waitForEvent('download');
  await panel(page).getByRole('button', { name: 'Download encrypted backup' }).click();
  await (await download).saveAs(path);
  await panel(page).getByText('Verify a downloaded backup', { exact: true }).click();
  await panel(page).getByLabel('Backup file').setInputFiles(path);
  await expect(panel(page).getByText(/File verified · 1 check-in · 1 photo/)).toBeVisible();
}

// Compare the exact bytes behind the shown photo. Decoded pixels can differ
// slightly between contexts, and the page's security policy blocks fetching.
const keepBlobs = page => page.addInitScript(() => {
  const create = URL.createObjectURL;
  globalThis.shownBlobs = new Map();
  URL.createObjectURL = value => {
    const url = create.call(URL, value);
    globalThis.shownBlobs.set(url, value);
    return url;
  };
});

async function journalContents(page) {
  await visit(page, 'Journal');
  const image = page.locator('#records img').first();
  await expect(image).toBeVisible();
  const photo = await image.evaluate(async node => {
    await node.decode();
    const bytes = await globalThis.shownBlobs.get(node.src).arrayBuffer();
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return { width: node.naturalWidth, height: node.naturalHeight, size: bytes.byteLength,
      hash: Array.from(hash, value => value.toString(16).padStart(2, '0')).join('') };
  });
  const text = await page.locator('#records').textContent();
  return { photo, note: text.includes(note) };
}

async function restore(browser, info, baseURL, path, secret) {
  const { viewport, hasTouch, isMobile } = info.project.use;
  const context = await browser.newContext({ baseURL, viewport, hasTouch, isMobile });
  const page = await context.newPage();
  await keepBlobs(page);
  await page.goto('./');
  await page.getByRole('button', { name: 'More ways to open a journal' }).click();
  await page.getByRole('button', { name: /^Open a backup file/ }).click();
  await page.locator('input[type=file]').setInputFiles(path);
  const enter = async value => {
    await page.getByLabel('Backup password').fill(value);
    await page.getByRole('button', { name: 'Restore backup' }).click();
  };
  await enter('the wrong password');
  await expect(page.locator('#problem')).toBeVisible();
  await enter(secret);
  await expect(page).toHaveTitle('Hair Stills · Overview');
  const contents = await journalContents(page);
  await context.close();
  return contents;
}

test('a backup restores the same photo and notes in a clean browser, before and after a password change', async ({ page, browser, baseURL }, info) => {
  await keepBlobs(page);
  await createJournal(page);
  await visit(page, 'Capture');
  await importPhotos(page, [await syntheticPhoto(page)]);
  await page.locator('.capture-details > summary').click();
  await page.getByLabel('Notes (optional)', { exact: true }).fill(note);
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page).toHaveTitle('Hair Stills · Journal');
  const original = await journalContents(page);
  expect(original.photo).toMatchObject({ width: 900, height: 1200 });
  expect(original.note).toBe(true);
  const first = info.outputPath('first.enc');
  await saveBackup(page, first);
  expect((await readFile(first)).includes(note)).toBe(false);
  expect(await restore(browser, info, baseURL, first, password)).toEqual(original);

  const changed = 'another synthetic password';
  await open(page, 'Journal access');
  await panel(page).getByRole('button', { name: 'Change password' }).click();
  await panel(page).getByLabel('Current journal password').fill(password);
  await panel(page).getByLabel('New journal password').fill(changed);
  await panel(page).getByLabel('Confirm new password').fill(changed);
  await panel(page).getByRole('button', { name: 'Save new password' }).click();
  await expect(panel(page).getByText(/Password updated in this browser/)).toBeVisible();
  await page.getByRole('button', { name: 'Close settings' }).click();
  const second = info.outputPath('second.enc');
  await saveBackup(page, second);
  expect(await restore(browser, info, baseURL, second, changed)).toEqual(original);
  expect(await restore(browser, info, baseURL, first, password)).toEqual(original);
});

test('review switches change what Chat does, and usage survives a lock', async ({ page }) => {
  let requests = 0;
  await page.route('https://api.openai.com/**', route => {
    requests++;
    const text = 'Match the camera height.';
    return route.fulfill({ contentType: 'text/event-stream', body: [
      { type: 'response.output_text.delta', item_id: 'm', delta: text },
      { type: 'response.completed', response: {
        status: 'completed', usage: { input_tokens: 345, output_tokens: 22, total_tokens: 367 },
        output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
      } },
    ].map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('') });
  });
  await createJournal(page);
  await visit(page, 'Settings');
  await open(page, 'AI key & model');
  await panel(page).getByLabel('OpenAI project key').fill('sk-fictional-browser-key-000000');
  await panel(page).getByRole('button', { name: 'Save on this device' }).click();
  await expect(panel(page).getByText(/Key saved here/)).toBeVisible();

  await open(page, 'Review before sending');
  const ask = panel(page).getByRole('switch', { name: /Text chat/ });
  await expect(panel(page).getByRole('switch')).toHaveCount(3);
  for (const control of await panel(page).getByRole('switch').all()) await expect(control).toBeChecked();
  await ask.click();
  await expect(ask).not.toBeChecked();
  await expect(panel(page).getByRole('status')).toContainText('Nothing has been sent');
  expect(requests).toBe(0);

  await page.getByRole('button', { name: 'Close settings' }).click();
  await visit(page, 'Chat');
  await page.getByRole('textbox').fill('How should I frame the next photo?');
  await page.getByRole('button', { name: 'Send to OpenAI' }).click();
  await expect.poll(() => requests).toBe(1);
  await expect(page.getByText(/^Cost about/)).toBeVisible();

  await visit(page, 'Settings');
  await relock(page);
  await visit(page, 'Settings');
  await open(page, 'Usage & cost');
  await expect(panel(page).getByText(/^1 request · about \$0\.\d{4}$/)).toHaveCount(2);
  await panel(page).getByText('Recent requests (1)').click();
  await expect(panel(page).getByText(/345 tokens sent, 22 in the reply/)).toBeVisible();

  await open(page, 'Review before sending');
  await expect(ask).not.toBeChecked();
  await ask.focus();
  await page.keyboard.press('Space');
  await expect(ask).toBeChecked();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await visit(page, 'Chat');
  await page.getByRole('textbox').fill('And after that?');
  await page.getByRole('button', { name: 'Review before sending' }).click();
  await expect(page.getByRole('button', { name: 'Send to OpenAI' })).toBeVisible();
  expect(requests).toBe(1);
});

test('keeps the reminder and activity choices, and the lock delay', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Settings');
  await open(page, 'Check-in reminders');
  await panel(page).getByRole('combobox').selectOption('30');
  await expect(panel(page).getByText(/^Next check-in: /)).toBeVisible();
  const event = page.waitForEvent('download');
  await panel(page).getByRole('button', { name: 'Add to calendar' }).click();
  expect((await event).suggestedFilename()).toBe('photo-check-in.ics');
  expect(await readFile(await (await event).path(), 'utf8')).toContain('RRULE:FREQ=DAILY;INTERVAL=30');
  await open(page, 'Activity log');
  await panel(page).getByRole('button', { name: 'Keep an activity log' }).click();
  await expect(panel(page).getByText('Recording is on.')).toBeVisible();
  await open(page, 'Journal access');
  await panel(page).getByLabel('Minutes without use before locking').fill('1');
  await page.keyboard.press('Enter');
  await expect(panel(page).getByText('Saved. Locks after 1 minute without use.')).toBeVisible();
  await relock(page);
  await visit(page, 'Settings');
  await open(page, 'Check-in reminders');
  await expect(panel(page).getByRole('combobox')).toHaveValue('30');
  await open(page, 'Activity log');
  await expect(panel(page).getByText('Recording is on.')).toBeVisible();
  await panel(page).getByText(/^Recent activity/).click();
  await expect(panel(page).getByText(/^Journal unlocked · /)).toBeVisible();
  await open(page, 'Journal access');
  await expect(panel(page).getByLabel('Minutes without use before locking')).toHaveValue('1');
});

test('the sample shows only settings that work there', async ({ page }, info) => {
  await openSample(page);
  await visit(page, 'Settings');
  await expect(page.locator('.hs-setting-link')).toHaveCount(2);
  await page.screenshot({ path: info.outputPath('sample.png') });
  await open(page, 'About & updates');
  await open(page, 'Export photos');
  await expect(page.getByText(/unavailable/i)).toHaveCount(0);
  await panel(page).getByRole('button', { name: 'Export sample photos' }).click();
  await expect(page).toHaveTitle('Hair Stills · Export photos');
  await visit(page, 'Settings');
  await page.getByRole('button', { name: 'Exit sample' }).click();
  await expect(page.getByRole('button', { name: 'Use this browser only' })).toBeVisible();
});

test('setting up a new phone leads to the forgotten password answer', async ({ page }) => {
  await createJournal(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await open(page, 'Set up a new phone');
  await page.getByRole('button', { name: 'Forgot it?' }).click();
  await expect(page.locator('#hs-setting-title')).toHaveText('If something goes wrong');
  await expect(page.getByText('You forgot your password')).toBeInViewport();
});
