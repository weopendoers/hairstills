import { startBench } from '../drive-bench/bench.mjs';
import { expect, importPhotos, password, syntheticPhoto, test as base, visit } from './helpers.mjs';

const test = base.extend({
  bench: async ({}, use, info) => {
    const bench = await startBench({ port: Number(process.env.HAIR_STILLS_PORT || 27700) + 60 + info.parallelIndex * 3 });
    await use(bench);
    await bench.close();
  },
  baseURL: async ({ bench }, use) => use(bench.app + '/'),
  page: async ({ context, bench }, use) => {
    const local = [bench.app, new URL(bench.drive).origin], outside = [];
    await context.route(url => /^https?:$/.test(url.protocol) && !local.includes(url.origin), route => {
      outside.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await use(page);
    expect(errors, 'uncaught page errors').toEqual([]);
    expect(outside, 'requests outside the bench').toEqual([]);
  },
});

const email = 'robin.vale@example.com';
const badge = page => page.locator('#global-sync');
const notice = page => page.locator('#sync-notice');
const drive = bench => bench.google.drives.get(email);
const live = bench => [...drive(bench).files.values()].filter(file => !drive(bench).trashed(file));
const pictures = bench => live(bench).filter(file => /\.jpg$/.test(file.name));
const saved = bench => live(bench).filter(file => file.appProperties?.journalId).map(file => file.name);
const shot = async (page, name) => {
  if (process.env.HAIR_STILLS_SHOTS) await page.screenshot({ path: process.env.HAIR_STILLS_SHOTS + '/' + name + '.png', animations: 'disabled' });
};

async function signIn(page) {
  await page.goto('./');
  await page.getByRole('button', { name: 'Continue with Google Drive' }).click();
  await choose(page);
}
async function choose(page) {
  await page.getByRole('button', { name: 'Robin Vale' }).click();
  await expect(page.getByRole('button', { name: 'Continue', exact: true }).or(page.locator('#bar, #main h1')).first()).toBeVisible();
  const consent = page.getByRole('button', { name: 'Continue', exact: true });
  if (!page.url().includes('/oauth-return') && await consent.count() && /oauth2/.test(page.url())) await consent.click();
}
async function start(page) {
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create and sync journal' }).click();
  await expect(badge(page)).toHaveAccessibleName(/No check-ins yet/, { timeout: 20_000 });
}
async function add(page, hue, date) {
  await visit(page, 'Capture');
  await importPhotos(page, await syntheticPhoto(page, { hue }));
  await page.getByLabel('Date', { exact: true }).fill(date);
  await page.getByRole('button', { name: /^Save check-in/ }).click();
  await expect(page).toHaveTitle(/Journal/);
}
const synced = page => expect(badge(page)).toHaveAccessibleName(/Synced/, { timeout: 40_000 });
async function join(browser, bench, viewport) {
  const page = await (await browser.newContext({ viewport, baseURL: bench.app + '/' })).newPage();
  page.setDefaultTimeout(15_000);
  await signIn(page);
  await page.getByLabel('Drive journal password').fill(password);
  await page.getByRole('button', { name: 'Restore and sync journal' }).click();
  await expect(page).toHaveTitle(/Overview/, { timeout: 30_000 });
  await synced(page);
  return page;
}
async function deletePage(page) {
  await page.locator('[aria-label*="ettings"]:visible').first().click();
  await page.getByText('Delete data', { exact: true }).filter({ visible: true }).first().click();
}
async function deleteJournal(page, where, button) {
  await page.getByRole('button', { name: 'Delete this journal…' }).click();
  if (where) await page.getByRole('radio', { name: where }).check();
  await page.getByLabel('Type delete to confirm').fill('delete');
  await page.getByRole('button', { name: button, exact: true }).click();
}
const both = page => deleteJournal(page, /On this device and in Google Drive/, 'Delete here and in Google Drive');
const wake = page => page.evaluate(() => window.dispatchEvent(new Event('focus')));
// Everything this browser still holds about any journal.
const traces = page => page.evaluate(async () => {
  const found = [];
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise((done, fail) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
    for (const store of db.objectStoreNames) {
      const count = await new Promise(done => { db.transaction(store).objectStore(store).count().onsuccess = event => done(event.target.result); });
      if (count) found.push(name + '/' + store + ': ' + count);
    }
    db.close();
  }
  for (const storage of [localStorage, sessionStorage]) for (const key of Object.keys(storage)) found.push(key);
  return found.filter(name => !/counts|update|usage/.test(name));
});

test('a deleted check-in takes its pictures in Drive with it, unless the person keeps them', async ({ page, bench }) => {
  test.setTimeout(120_000);
  await signIn(page);
  await start(page);
  for (const [hue, date] of [[30, '2026-01-08'], [90, '2026-03-08'], [150, '2026-05-08']]) await add(page, hue, date);
  await synced(page);
  await expect.poll(() => pictures(bench).length, { timeout: 30_000 }).toBe(3);
  const remove = async (day, keep) => {
    await visit(page, 'Journal');
    await page.getByLabel(new RegExp('^Check-in options · ' + day)).click();
    await page.getByRole('button', { name: /^Delete/ }).filter({ visible: true }).first().click();
    const tick = page.getByRole('checkbox', { name: 'Also delete 1 photo from Google Drive' });
    await expect(tick).toBeChecked();
    await shot(page, 'check-in-' + (page.viewportSize().width < 700 ? 'phone' : 'desktop'));
    if (keep) await tick.uncheck();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.locator('#toast')).toContainText(keep ? 'The pictures stay in Google Drive' : 'to Google Drive Trash with the next sync');
  };
  await remove('Jan 8');
  await expect.poll(() => pictures(bench).map(file => file.appProperties.date).sort(), { timeout: 30_000 }).toEqual(['2026-03-08', '2026-05-08']);
  await remove('Mar 8', true);
  await synced(page);
  await page.waitForTimeout(3_000);
  expect(pictures(bench)).toHaveLength(2);
});

test('deleting everything empties this browser and Drive, asks on the other device and lets a new journal start', async ({ page, bench, browser }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  await signIn(page);
  await start(page);
  await add(page, 30, '2026-01-08');
  await add(page, 90, '2026-03-08');
  await synced(page);
  await expect.poll(() => pictures(bench).length, { timeout: 30_000 }).toBe(2);
  const own = drive(bench).create({ name: 'My own picture.jpg', mimeType: 'image/jpeg' }, drive(bench).find('OpenDoers/Hair Stills').id, false);
  const phone = await join(browser, bench, { width: 390, height: 844 });
  const second = await page.context().newPage();
  await second.goto(bench.app + '/');

  await deletePage(page);
  await shot(page, 'delete-page-desktop');
  await page.getByRole('button', { name: 'Delete this journal…' }).click();
  const question = page.locator('.hs-setting-confirm:visible');
  await expect(question).toContainText('2 check-ins');
  await expect(question).toContainText(email);
  await page.getByRole('radio', { name: /Only on this device/ }).check();
  await shot(page, 'choice-here-desktop');
  await page.getByRole('radio', { name: /On this device and in Google Drive/ }).check();
  const accept = page.getByRole('button', { name: 'Delete here and in Google Drive', exact: true });
  await expect(accept).toBeDisabled();
  await page.getByLabel('Type delete to confirm').fill('delete');
  await shot(page, 'choice-drive-desktop');
  await accept.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Journal deleted', { timeout: 40_000 });
  await expect(dialog.getByRole('link', { name: 'Open Google Drive Trash' })).toBeVisible();
  await shot(page, 'deleted-desktop');
  await expect(second.getByRole('button', { name: 'Continue with Google Drive' })).toBeVisible();
  await second.close();
  expect(await traces(page)).toEqual([]);
  expect(saved(bench)).toEqual(['Hair Stills journal deleted.txt']);
  expect(pictures(bench).map(file => file.id)).toEqual([own.id]);

  // The phone keeps its copy until its person decides.
  await expect(async () => {
    await wake(phone);
    await expect(notice(phone)).toContainText('This journal was deleted from Google Drive', { timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await shot(phone, 'other-notice-phone');
  await visit(phone, 'Journal');
  await expect(phone.locator('#records .hm-record')).toHaveCount(2);
  await notice(phone).getByRole('button', { name: 'Choose' }).click();
  await shot(phone, 'other-choice-phone');
  await phone.getByRole('button', { name: 'Keep it in this browser only' }).click();
  await expect(phone.getByText('This journal is only in this browser', { exact: true })).toBeVisible({ timeout: 30_000 });
  await shot(phone, 'other-kept-phone');
  expect(saved(bench)).toEqual(['Hair Stills journal deleted.txt']);

  // The same account starts a new journal at once.
  await page.getByRole('dialog').getByRole('button', { name: /Cancel|Close|OK/ }).first().click();
  await page.getByRole('button', { name: 'Continue with Google Drive' }).click();
  await choose(page);
  await start(page);
  await add(page, 200, '2026-06-08');
  await synced(page);

  // The kept journal can go back to Drive, with its photos.
  await phone.getByRole('button', { name: 'Open Drive sync' }).click();
  await phone.waitForTimeout(1500);
  await shot(phone, 'other-back-phone');
  await phone.context().close();
});
