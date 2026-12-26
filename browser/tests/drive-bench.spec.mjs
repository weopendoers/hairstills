import { startBench } from '../drive-bench/bench.mjs';
import { Device } from '../drive-bench/device.mjs';
import { FOLDER } from '../drive-bench/drive.mjs';
import { expect, importPhotos, password, syntheticPhoto, test as base, visit } from './helpers.mjs';

// The bench replaces the preview server, so each worker gets ports of its own.
const test = base.extend({
  bench: async ({}, use, info) => {
    const bench = await startBench({ port: Number(process.env.HAIR_STILLS_PORT || 27700) + 30 + info.parallelIndex * 3 });
    await use(bench);
    await bench.close();
  },
  baseURL: async ({ bench }, use) => use(bench.app + '/'),
  // Google lives on another local port here. Nothing else may be reached.
  page: async ({ context, bench }, use) => {
    const local = [bench.app, new URL(bench.drive).origin], outside = [];
    await context.route(url => /^https?:$/.test(url.protocol) && !local.includes(url.origin), route => {
      outside.push(route.request().url());
      return route.abort();
    });
    await use(await context.newPage());
    expect(outside, 'requests outside the bench').toEqual([]);
  },
});

async function signIn(page, account = 'Robin Vale') {
  await page.goto('./');
  await page.getByRole('button', { name: 'Continue with Google Drive' }).click();
  await page.getByRole('button', { name: account }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
}

test('signs in, syncs and shows the files in the simulated Drive', async ({ page, bench, context }) => {
  await signIn(page);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create and sync journal' }).click();
  await expect(page.getByRole('button', { name: /^Drive sync · (Synced|No check-ins yet)/ })).toBeVisible({ timeout: 20_000 });

  const drive = await context.newPage();
  await drive.goto(bench.drive);
  await drive.getByRole('link', { name: 'OpenDoers' }).click();
  await expect(drive.getByRole('link', { name: 'Hair Stills', exact: true })).toBeVisible();
  await drive.getByRole('link', { name: 'My Drive' }).first().click();
  await drive.getByText('More actions for OpenDoers').click();
  await drive.getByRole('button', { name: 'Move to trash' }).click();
  await expect(drive.getByText('This folder is empty.')).toBeVisible();
  await drive.getByRole('link', { name: 'Trash' }).click();
  await drive.getByRole('button', { name: 'Restore' }).click();
  await drive.getByRole('link', { name: 'My Drive' }).click();
  await expect(drive.getByRole('link', { name: 'OpenDoers' })).toBeVisible();
});

async function startJournal(page) {
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create and sync journal' }).click();
}
const badge = page => page.locator('#global-sync');

test('two devices that start a journal together share one, without a question about folders', async ({ page, bench, browser }) => {
  const other = await browser.newContext({ viewport: { width: 1280, height: 800 }, baseURL: bench.app + '/' });
  const laptop = await other.newPage();
  for (const device of [page, laptop]) {
    // Google asks for consent only once per account.
    if (device === page) await signIn(device);
    else {
      await device.goto('./');
      await device.getByRole('button', { name: 'Continue with Google Drive' }).click();
      await device.getByRole('button', { name: 'Robin Vale' }).click();
    }
    await expect(device.getByText('Everything is in the folder OpenDoers / Hair Stills in My Drive.')).toBeVisible();
    await expect(device.getByText(/already have an OpenDoers folder/)).toHaveCount(0);
  }
  await Promise.all([startJournal(page), startJournal(laptop)]);
  // One made the journal. The other waits for it and opens it.
  const joins = device => device.getByText('Your other device just started this journal.', { exact: false });
  await expect(async () => expect(await joins(page).count() + await joins(laptop).count()).toBe(1)).toPass({ timeout: 30_000 });
  const later = await joins(page).count() ? page : laptop, first = later === page ? laptop : page;
  await later.getByLabel('Drive journal password').fill(password);
  await later.getByRole('button', { name: 'Restore and sync journal' }).click();
  for (const device of [first, later]) await expect(badge(device)).toHaveAccessibleName(/Synced|No check-ins yet/, { timeout: 20_000 });
  const [drive] = bench.google.drives.values();
  const files = [...drive.files.values()];
  // Both can have made a folder. Only one of them is in use.
  const saved = files.filter(file => file.appProperties?.journalId);
  expect(new Set(saved.map(file => file.appProperties.journalId)).size).toBe(1);
  expect(new Set(saved.map(file => file.parent)).size).toBe(1);
  expect(drive.path(saved[0])).toMatch(/^OpenDoers\/Hair Stills\/Journals\//);
  await other.close();
});

test('an OpenDoers folder the app cannot see leads to a second one, never to a question', async ({ page, bench }) => {
  const [drive] = bench.google.drives.values();
  const made = drive.create({ name: 'OpenDoers', mimeType: FOLDER }, undefined, false);
  await signIn(page);
  await startJournal(page);
  await expect(badge(page)).toHaveAccessibleName(/No check-ins yet/, { timeout: 20_000 });
  expect(drive.children(drive.root).map(file => file.name)).toEqual(['OpenDoers', 'OpenDoers']);
  expect(drive.children(made.id)).toEqual([]);
});

test('the folder goes back from Trash by itself and its earlier name changes', async ({ page, bench }) => {
  await signIn(page);
  await startJournal(page);
  await expect(badge(page)).toHaveAccessibleName(/No check-ins yet/, { timeout: 20_000 });
  const [drive] = bench.google.drives.values();
  drive.change(drive.find('OpenDoers/Hair Stills'), { name: 'HairStills' });
  drive.trash(drive.find('OpenDoers').id);
  await badge(page).click();
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.locator('#sync-notice')).toContainText('It is back in its place', { timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Put it back' })).toHaveCount(0);
  expect([...drive.files.values()].filter(file => file.mimeType === FOLDER && !drive.trashed(file)).map(file => drive.path(file)).sort())
    .toEqual(['OpenDoers', 'OpenDoers/Hair Stills', 'OpenDoers/Hair Stills/Journals']);
});

test('a page never asks to be refreshed for a change made here', async ({ page, bench }) => {
  await signIn(page);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create and sync journal' }).click();
  const badge = page.locator('#global-sync');
  await expect(badge).toHaveAccessibleName(/No check-ins yet/, { timeout: 20_000 });
  const photo = await syntheticPhoto(page, { width: 1800, height: 2400 });
  // Remember every notice, also one that shows only for a moment.
  await page.evaluate(() => {
    window.asked = 0;
    new MutationObserver(() => {
      const box = document.querySelector('#journal-change');
      if (box && !box.hidden) window.asked++;
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] });
  });
  await visit(page, 'Capture');
  await importPhotos(page, photo);
  await page.getByRole('button', { name: /^Save check-in/ }).click();
  await expect(page).toHaveTitle(/Journal/);
  await badge.click();
  await expect(page.getByRole('heading', { name: 'Drive sync' })).toBeVisible();
  // The swap to the smaller version is done when Drive offers the full photo.
  await expect(page.getByRole('button', { name: /^Get full photo/ })).toBeVisible({ timeout: 30_000 });
  await visit(page, 'Journal');
  await expect(page.locator('#records .hm-record')).toHaveCount(1);
  // The same while reading further down in the journal.
  await visit(page, 'Capture');
  await importPhotos(page, await syntheticPhoto(page, { hue: 200, width: 1800, height: 2400 }));
  await page.getByRole('button', { name: /^Save check-in/ }).click();
  await expect(page).toHaveTitle(/Journal/);
  await page.evaluate(() => {
    document.body.style.minHeight = '3000px';
    window.scrollTo(0, 60);
  });
  await expect(page.locator('#saved-place')).toHaveText('On this device and in Drive', { timeout: 30_000 });
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  // What the page offers still works after the swap.
  await page.getByRole('button', { name: /^Compare with/ }).click();
  await expect(page).toHaveTitle(/Compare/);
  expect(await page.evaluate(() => window.asked)).toBe(0);
  expect([...bench.google.drives.get('robin.vale@example.com').files.values()].filter(file => /\.jpg$/.test(file.name))).toHaveLength(2);
});

// Opens a page before the upload ends and reports when this device swapped its photos.
async function swapped(page) {
  await expect.poll(() => page.evaluate(() => window.swaps), { timeout: 30_000 }).toBeGreaterThan(0);
}

test('open pages take in a photo swap silently and still ask for news from another device', async ({ page, bench, browser }) => {
  test.setTimeout(150_000);
  page.setDefaultTimeout(15_000);
  // The app tells other tabs after each change. Count the swaps through that message.
  await page.addInitScript(() => {
    window.swaps = 0; window.asked = 0;
    const send = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function (message) {
      if (message === 'changed' && document.querySelector('#journal-change') && window.saved) window.swaps++;
      return send.call(this, message);
    };
    document.addEventListener('DOMContentLoaded', () => new MutationObserver(() => {
      const box = document.querySelector('#journal-change');
      if (box && !box.hidden) window.asked++;
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] }));
  });
  await signIn(page);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create and sync journal' }).click();
  await expect(page.locator('#global-sync')).toHaveAccessibleName(/No check-ins yet/, { timeout: 20_000 });
  const add = async (target, hue, date) => {
    await target.evaluate(() => { window.saved = false; });
    await visit(target, 'Capture');
    await importPhotos(target, await syntheticPhoto(target, { hue, width: 1800, height: 2400 }));
    await target.getByLabel('Date', { exact: true }).fill(date);
    await target.getByRole('button', { name: /^Save check-in/ }).click();
    await expect(target).toHaveTitle(/Journal/);
    await target.evaluate(() => { window.saved = true; window.swaps = 0; });
  };
  await add(page, 30, '2026-01-08');
  await add(page, 90, '2026-03-08');
  await visit(page, 'Compare');
  await swapped(page);
  await page.locator('summary, button').filter({ hasText: /^Dates/ }).first().click();
  await page.getByRole('combobox', { name: 'Starting photo' }).selectOption({ label: 'Mar 8, 2026' });
  await expect(page.locator('#toast')).not.toContainText('could not be saved');
  await expect(page.getByRole('combobox', { name: 'Starting photo' })).toHaveValue(/.+/);

  await add(page, 150, '2026-05-08');
  await visit(page, 'Trends');
  await swapped(page);

  await add(page, 210, '2026-07-08');
  await visit(page, 'Overview');
  await page.locator('#review').click();
  await swapped(page);
  await page.getByRole('button', { name: 'Prepare photo preview' }).click();
  await expect(page.getByRole('heading', { name: 'Review photos' })).toBeVisible();

  await add(page, 270, '2026-08-08');
  await visit(page, 'Chat');
  await swapped(page);
  expect(await page.evaluate(() => window.asked)).toBe(0);

  // A second device adds a check-in while Compare is open here.
  await visit(page, 'Compare');
  const other = await (await browser.newContext()).newPage();
  other.setDefaultTimeout(15_000);
  await other.goto(bench.app + '/');
  await other.getByRole('button', { name: 'Continue with Google Drive' }).click();
  await other.getByRole('button', { name: 'Robin Vale' }).click();
  await other.getByLabel('Drive journal password').fill(password);
  await other.getByRole('button', { name: 'Restore and sync journal' }).click();
  await expect(other).toHaveTitle(/Overview/, { timeout: 30_000 });
  await add(other, 330, '2026-09-08');
  await expect(other.locator('#global-sync')).toHaveAccessibleName(/Synced/, { timeout: 30_000 });
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.locator('#journal-change')).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 40_000 });
  await other.context().close();
});

test('a check-in changed on three devices is asked about, and one person settles it for all', async ({ page, bench, browser }) => {
  test.setTimeout(240_000);
  // Each device names its new check-ins here. Lists that grew from different
  // versions then have a different order, which once kept sync busy forever.
  const device = async (target, first) => {
    target.setDefaultTimeout(15_000);
    await target.addInitScript(() => {
      const random = crypto.randomUUID.bind(crypto);
      crypto.randomUUID = () => (window.first ?? '') + random().slice(window.first?.length ?? 0);
    });
    return Object.assign(target, { first });
  };
  const synced = target => expect(target.locator('#global-sync')).toHaveAccessibleName(/Synced/, { timeout: 40_000 });
  const add = async (target, first, hue, date) => {
    await visit(target, 'Capture');
    await importPhotos(target, await syntheticPhoto(target, { hue }));
    await target.getByLabel('Date', { exact: true }).fill(date);
    await target.evaluate(value => { window.first = value; }, first);
    await target.getByRole('button', { name: /^Save check-in/ }).click();
    await expect(target).toHaveTitle(/Journal/);
    await target.evaluate(() => { window.first = undefined; });
  };
  const change = async (target, text) => {
    await visit(target, 'Journal');
    await target.getByLabel(/^Check-in options · Jan 8/).click();
    await target.getByRole('button', { name: /^Edit/ }).filter({ visible: true }).first().click();
    const notes = target.getByLabel(/^Notes/);
    if (!await notes.isVisible()) await target.getByText(/Add length or notes|Edit details/).first().click();
    await notes.fill(text);
    await target.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(target).toHaveTitle(/Journal/);
  };
  await device(page);
  await signIn(page);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create and sync journal' }).click();
  await expect(page.locator('#global-sync')).toHaveAccessibleName(/No check-ins yet/, { timeout: 20_000 });
  await add(page, '8', 30, '2026-01-08');
  await synced(page);
  const others = [];
  for (let i = 0; i < 2; i++) {
    const other = await device(await (await browser.newContext()).newPage());
    await other.goto(bench.app + '/');
    await other.getByRole('button', { name: 'Continue with Google Drive' }).click();
    await other.getByRole('button', { name: 'Robin Vale' }).click();
    await other.getByLabel('Drive journal password').fill(password);
    await other.getByRole('button', { name: 'Restore and sync journal' }).click();
    await expect(other).toHaveTitle(/Overview/, { timeout: 30_000 });
    await synced(other);
    others.push(other);
  }
  const [tablet, laptop] = others, all = [page, tablet, laptop];
  const wake = () => Promise.all(all.map(target => target.evaluate(() => window.dispatchEvent(new Event('focus')))));
  await tablet.context().setOffline(true);
  await change(tablet, 'Seen on the tablet');
  await change(page, 'First look');
  await add(page, 'f', 90, '2026-03-08');
  await synced(page);
  await expect(async () => {
    await wake();
    await visit(laptop, 'Overview');
    await visit(laptop, 'Journal');
    await expect(laptop.locator('#records')).toContainText('Mar 8, 2026', { timeout: 2_000 });
  }).toPass({ timeout: 40_000 });
  for (const target of [page, laptop]) await target.context().setOffline(true);
  await change(laptop, 'Seen on the laptop');
  await change(page, 'Seen on the phone');
  await add(page, '0', 150, '2026-05-08');
  for (const target of all) await target.context().setOffline(false);

  // Every device asks. No device is busy without end.
  const notice = target => target.locator('#sync-notice');
  await expect(async () => {
    await wake();
    for (const target of all) await expect(notice(target)).toContainText('changed on two devices', { timeout: 2_000 });
  }).toPass({ timeout: 90_000 });
  // The phone answers until nothing is left to choose.
  await expect(async () => {
    if (/changed on two devices/.test(await notice(page).innerText())) {
      await notice(page).getByRole('button', { name: 'Choose' }).click();
      const question = page.getByRole('group', { name: 'Check-in of Jan 8, 2026' });
      await question.getByText('Keep both').click();
      await page.getByRole('button', { name: 'Save', exact: true }).filter({ visible: true }).click();
      await visit(page, 'Journal');
    }
    await expect(page.locator('#global-sync')).toHaveAccessibleName(/Synced/, { timeout: 3_000 });
    await expect(notice(page)).toBeHidden({ timeout: 1_000 });
  }).toPass({ timeout: 60_000 });
  await expect(async () => {
    await wake();
    for (const target of all) {
      await expect(notice(target)).toBeHidden({ timeout: 2_000 });
      await visit(target, 'Overview');
      await visit(target, 'Journal');
      const text = await target.locator('#records').innerText();
      for (const words of ['Seen on the phone', 'Seen on the tablet', 'Seen on the laptop']) expect(text.split(words)).toHaveLength(2);
      await expect(target.locator('#records .hm-record')).toHaveCount(3);
    }
  }).toPass({ timeout: 60_000 });
  for (const other of others) await other.context().close();
});

test('a new device loads older photos when they are needed, and says why one waits', async ({ page, bench, browser }) => {
  test.setTimeout(180_000);
  await signIn(page);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create and sync journal' }).click();
  await expect(page.locator('#global-sync')).toHaveAccessibleName(/No check-ins yet/, { timeout: 20_000 });
  for (let month = 1; month <= 7; month++) {
    await visit(page, 'Capture');
    await importPhotos(page, await syntheticPhoto(page, { hue: month * 40 }));
    await page.getByLabel('Date', { exact: true }).fill('2026-0' + month + '-08');
    await page.getByRole('button', { name: /^Save check-in/ }).click();
    await expect(page).toHaveTitle(/Journal/);
  }
  await expect(page.locator('#global-sync')).toHaveAccessibleName(/Synced/, { timeout: 40_000 });
  const pictures = () => [...bench.google.drives.get('robin.vale@example.com').files.values()].filter(file => /\.jpg$/.test(file.name));
  await expect.poll(() => pictures().length, { timeout: 40_000 }).toBe(7);

  const context = await browser.newContext(), other = await context.newPage();
  other.setDefaultTimeout(15_000);
  await other.goto(bench.app + '/');
  await other.getByRole('button', { name: 'Continue with Google Drive' }).click();
  await other.getByRole('button', { name: 'Robin Vale' }).click();
  await other.getByLabel('Drive journal password').fill(password);
  await other.getByRole('button', { name: 'Restore and sync journal' }).click();
  await expect(other).toHaveTitle(/Overview/, { timeout: 30_000 });
  const storage = async () => {
    await other.locator('[aria-label*="ettings"]:visible').first().click();
    await other.getByText('Drive sync & storage', { exact: true }).filter({ visible: true }).first().click();
  };
  const state = other.locator('#keep-all-state');
  await storage();
  await expect(state).toContainText('5 of 7 photos are on this device');
  await context.setOffline(true);
  await other.getByRole('button', { name: 'Close settings' }).click();
  await visit(other, 'Journal');
  const oldest = other.locator('#records .hm-record').last();
  await expect(oldest).toContainText('Jan 8, 2026');
  await oldest.scrollIntoViewIfNeeded();
  await expect(other.locator('#photo-notice')).toContainText('safe in your Google Drive but not on this device yet');
  // Compare offers what needs both photos only once they are here.
  await other.getByRole('button', { name: 'Compare with Jan 8, 2026' }).click();
  const align = other.locator('.compare-alignment'), question = other.getByRole('heading', { name: 'What do you see?' });
  await expect(other.locator('.compare-viewport')).toHaveCount(2);
  await expect(align).toHaveCount(0);
  await expect(question).toBeHidden();
  await visit(other, 'Journal');
  await oldest.scrollIntoViewIfNeeded();
  await oldest.locator('img').first().click();
  await expect(other.locator('dialog[open]')).toContainText('when you are online again');
  // It loads by itself, also while it is open.
  await context.setOffline(false);
  await expect(other.locator('dialog[open]')).not.toContainText('when you are online again', { timeout: 20_000 });
  await other.keyboard.press('Escape');
  await expect(other.locator('#photo-notice')).toBeHidden();
  await other.getByRole('button', { name: 'Compare with Jan 8, 2026' }).click();
  await expect(question).toBeVisible({ timeout: 20_000 });
  await expect(align).toBeVisible();
  await storage();
  await other.getByRole('switch', { name: 'Keep all photos on this device' }).check();
  await expect(state).toHaveText('All 7 photos are on this device.', { timeout: 20_000 });
  expect(pictures()).toHaveLength(7);
  await context.close();
});

test('returns to the app when sign-in is canceled', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Continue with Google Drive' }).click();
  await page.getByRole('button', { name: 'Robin Vale' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('alert')).toContainText('Google sign-in was canceled');
});

test('a pretend device acts only through visible names', async ({ bench }, info) => {
  const device = new Device({ name: 'phone', directory: info.outputPath('device'), home: { app: bench.app + '/', drive: bench.drive }, files: import.meta.dirname });
  try {
    expect(await device.run(['open', 'app'])).toContain('Continue with Google Drive');
    await expect(device.run(['tap', 'Create journal'])).rejects.toThrow('Nothing visible');
    expect(await device.run(['tap', 'Privacy & data'])).toContain('- Close');
  } finally { await device.stop(); }
});

test('Settings says once how sync is going, and still says when it is paused', async ({ page }) => {
  await signIn(page);
  await startJournal(page);
  await expect(page.getByRole('button', { name: /^Drive sync · (Synced|No check-ins yet)/ })).toBeVisible({ timeout: 20_000 });
  const panel = page.locator('#hs-setting-detail');
  const open = async () => {
    await visit(page, 'Settings');
    await page.getByRole('navigation', { name: 'Settings categories' }).getByRole('button', { name: 'Drive sync & storage' }).click();
  };
  await open();
  await expect(panel.getByText(/No check-ins yet/).filter({ visible: true })).toHaveCount(1);
  await panel.getByRole('button', { name: 'Manage Drive sync' }).click();
  await page.getByRole('button', { name: 'Pause journal sync' }).click();
  await expect(page.getByText('Journal sync paused on this browser.')).toBeVisible();
  await open();
  await expect(panel.getByText('Drive sync paused')).toBeVisible();
});
