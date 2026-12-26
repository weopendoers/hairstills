import { startApp, startBench } from '../drive-bench/bench.mjs';
import { createJournal, expect, importPhotos, password, syntheticPhoto, test as base, visit } from './helpers.mjs';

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
  return found.filter(name => !/counts|update|usage|od\.basic\.off/.test(name));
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
  await phone.getByRole('button', { name: 'Keep separate' }).click();
  await shot(phone, 'other-back-phone');
  await phone.getByRole('checkbox', { name: /This journal was deleted from Google Drive/ }).check();
  await phone.getByRole('button', { name: 'Turn on journal sync' }).click();
  await synced(phone);
  await expect.poll(() => pictures(bench).map(file => file.appProperties?.date).filter(Boolean).sort(), { timeout: 40_000 }).toEqual(['2026-01-08', '2026-03-08', '2026-06-08']);
  await phone.context().close();
});

// A journal with two check-ins, saved in Drive, on the Delete data page.
async function ready(page, bench) {
  page.setDefaultTimeout(20_000);
  await signIn(page);
  await start(page);
  await add(page, 30, '2026-01-08');
  await add(page, 90, '2026-03-08');
  await synced(page);
  await expect.poll(() => pictures(bench).length, { timeout: 30_000 }).toBe(2);
}
const closeMessage = page => page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click();

test('a kept journal can join the new one, with its photos', async ({ page, bench, browser }) => {
  test.setTimeout(240_000);
  await ready(page, bench);
  const phone = await join(browser, bench, { width: 390, height: 844 });
  await deletePage(page);
  await both(page);
  await expect(page.getByRole('dialog')).toContainText('Journal deleted', { timeout: 40_000 });
  await expect(async () => {
    await wake(phone);
    await expect(notice(phone)).toContainText('This journal was deleted from Google Drive', { timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await notice(phone).getByRole('button', { name: 'Choose' }).click();
  await phone.getByRole('button', { name: 'Keep it in this browser only' }).click();
  await expect(phone.getByText('This journal is only in this browser', { exact: true })).toBeVisible({ timeout: 30_000 });
  await closeMessage(page);
  await page.getByRole('button', { name: 'Continue with Google Drive' }).click();
  await choose(page);
  await start(page);
  await add(page, 200, '2026-06-08');
  await synced(page);
  await phone.getByRole('button', { name: 'Open Drive sync' }).click();
  await phone.getByRole('button', { name: 'Merge with Drive journal' }).click();
  await phone.getByLabel('Drive journal password').fill(password);
  await shot(phone, 'merge-phone');
  await phone.getByRole('button', { name: /^(Review|Preview|Open|Check|Continue)/ }).filter({ visible: true }).first().click();
  await phone.getByRole('button', { name: /^Merge/ }).filter({ visible: true }).last().click();
  await synced(phone);
  await expect.poll(() => pictures(bench).map(file => file.appProperties.date).sort(), { timeout: 40_000 }).toEqual(['2026-01-08', '2026-03-08', '2026-06-08']);
  await phone.context().close();
});

test('deleting only here keeps Drive, and the journal opens again', async ({ page, bench }) => {
  test.setTimeout(150_000);
  await ready(page, bench);
  const before = saved(bench).sort();
  await deletePage(page);
  await deleteJournal(page, /Only on this device/, 'Delete on this device');
  await expect(page.getByRole('dialog')).toContainText('It is still in Google Drive');
  expect(await traces(page)).toEqual([]);
  expect(saved(bench).sort()).toEqual(before);
  await closeMessage(page);
  await signIn(page);
  await page.getByLabel('Drive journal password').fill(password);
  await page.getByRole('button', { name: 'Restore and sync journal' }).click();
  await synced(page);
  await visit(page, 'Journal');
  await expect(page.locator('#records .hm-record')).toHaveCount(2);
});

test('another journal in this browser stays as it is', async ({ page, bench }) => {
  test.setTimeout(150_000);
  page.setDefaultTimeout(20_000);
  await createJournal(page);
  await add(page, 300, '2025-12-08');
  const other = await traces(page);
  await page.getByRole('button', { name: 'Lock journal' }).click();
  await page.getByText(/^(More ways to open a journal|Other journals|Open another journal)/).filter({ visible: true }).first().click();
  await page.getByRole('button', { name: /Google Drive/ }).filter({ visible: true }).first().click();
  await choose(page);
  await start(page);
  await add(page, 30, '2026-01-08');
  await synced(page);
  await deletePage(page);
  await both(page);
  await expect(page.getByRole('dialog')).toContainText('Journal deleted', { timeout: 40_000 });
  await closeMessage(page);
  const kept = await traces(page);
  expect(kept.filter(name => /journal|vault|private/.test(name)).length).toBeGreaterThan(0);
  expect(kept.filter(name => !other.includes(name))).toEqual([]);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await visit(page, 'Journal');
  await expect(page.locator('#records .hm-record')).toHaveCount(1);
  await expect(page.locator('#records')).toContainText('Dec 8, 2025');
});

test('without a connection it deletes here, remembers Drive and finishes after sign-in', async ({ page, bench }) => {
  test.setTimeout(150_000);
  await ready(page, bench);
  bench.google.expire();
  bench.google.faults.offline = true;
  await wake(page);
  await deletePage(page);
  await deleteJournal(page, /On this device and in Google Drive/, 'Delete here and in Google Drive');
  // Nothing is said to be deleted, and the journal is still here.
  await expect(page.getByText('Deleting this journal is not finished')).toBeVisible({ timeout: 60_000 });
  await shot(page, 'stopped-' + (page.viewportSize().width < 700 ? 'phone' : 'desktop'));
  await expect(page.getByRole('dialog', { name: 'Journal deleted' })).toHaveCount(0);
  await page.reload();
  await page.getByLabel('Password', { exact: true }).or(page.locator('#bar')).first().waitFor();
  if (await page.getByLabel('Password', { exact: true }).count()) {
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  }
  await expect(notice(page)).toContainText('Deleting this journal is not finished', { timeout: 20_000 });
  await notice(page).getByRole('button', { name: 'See what is left' }).click();
  const later = page.getByRole('button', { name: 'Delete here now, finish in Drive later' });
  await expect(later).toBeVisible();
  await shot(page, 'unfinished-' + (page.viewportSize().width < 700 ? 'phone' : 'desktop'));
  await later.click();
  await expect(page.getByRole('dialog')).toContainText('Some of it can still be in Google Drive');
  await closeMessage(page);
  await expect(page.getByText('A journal you deleted here can still be in your Google Drive', { exact: false })).toBeVisible();
  expect(await traces(page)).toEqual(['hair-stills-drive-leftover']);
  await shot(page, 'leftover-start-' + (page.viewportSize().width < 700 ? 'phone' : 'desktop'));
  bench.google.faults.offline = false;
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Finish deleting your journal' })).toBeVisible();
  await expect(page.getByText('was last saved there on', { exact: false })).toBeVisible();
  await shot(page, 'leftover-' + (page.viewportSize().width < 700 ? 'phone' : 'desktop'));
  await page.getByRole('button', { name: 'Delete it in Google Drive' }).click();
  await expect(page.getByRole('link', { name: 'Open Google Drive Trash' })).toBeVisible({ timeout: 30_000 });
  expect(saved(bench)).toEqual(['Hair Stills journal deleted.txt']);
  expect(pictures(bench)).toEqual([]);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await start(page);
  expect(await traces(page)).not.toContain('hair-stills-drive-leftover');
});

test('a lost connection and a refused file are named, and trying again finishes', async ({ page, bench }) => {
  test.setTimeout(150_000);
  await ready(page, bench);
  let count = 0;
  bench.google.refuseTrash = () => count++ ? 'drop' : null;
  await deletePage(page);
  await both(page);
  await expect(page.getByText('Deleting this journal is not finished')).toBeVisible({ timeout: 60_000 });
  // Sync must not put anything back meanwhile.
  await wake(page);
  await page.waitForTimeout(2_000);
  const refused = pictures(bench)[0];
  bench.google.refuseTrash = file => file.id === refused.id;
  await page.getByRole('button', { name: 'Finish deleting' }).click();
  await expect(page.getByText('Google did not let Hair Stills move 1 photo to Trash', { exact: false })).toBeVisible({ timeout: 40_000 });
  await shot(page, 'refused-' + (page.viewportSize().width < 700 ? 'phone' : 'desktop'));
  await visit(page, 'Journal').catch(() => {});
  bench.google.refuseTrash = null;
  if (!await page.getByRole('button', { name: /^(Try again|Finish deleting)$/ }).count()) await deletePage(page);
  await page.getByRole('button', { name: /^(Try again|Finish deleting)$/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Journal deleted', { timeout: 40_000 });
  expect(await traces(page)).toEqual([]);
  expect(saved(bench)).toEqual(['Hair Stills journal deleted.txt']);
  expect(pictures(bench)).toEqual([]);
});

test('keeping the journal after all brings it back to Drive', async ({ page, bench }) => {
  test.setTimeout(150_000);
  await ready(page, bench);
  let count = 0;
  bench.google.refuseTrash = () => count++ ? 'drop' : null;
  await deletePage(page);
  await both(page);
  await expect(page.getByText('Deleting this journal is not finished')).toBeVisible({ timeout: 60_000 });
  bench.google.refuseTrash = null;
  await page.getByRole('button', { name: 'Keep my journal' }).click();
  await expect(page.getByText('Kept. The next sync puts your journal back in Google Drive.')).toBeVisible();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await synced(page);
  await expect.poll(() => pictures(bench).length, { timeout: 30_000 }).toBe(2);
  expect(saved(bench)).not.toContain('Hair Stills journal deleted.txt');
});

test('a check-in saved while Drive is being cleaned stops the deletion here', async ({ page, bench }) => {
  test.setTimeout(150_000);
  await ready(page, bench);
  await deletePage(page);
  bench.google.faults.delay = 1_500;
  await both(page);
  await page.getByRole('button', { name: 'Close settings' }).click();
  await add(page, 200, '2026-06-08');
  bench.google.faults.delay = 0;
  await expect(notice(page)).toContainText('Deleting this journal is not finished', { timeout: 60_000 });
  await page.waitForTimeout(3_000);
  await visit(page, 'Journal');
  await expect(page.locator('#records .hm-record')).toHaveCount(3);
});

test('a paused journal says that its newest check-in is only here', async ({ page, bench }) => {
  test.setTimeout(150_000);
  await ready(page, bench);
  await badge(page).click();
  await page.getByRole('button', { name: /^Pause/ }).filter({ visible: true }).first().click();
  await expect(badge(page)).toHaveAccessibleName(/paused/i);
  await add(page, 200, '2026-06-08');
  await deletePage(page);
  await page.getByRole('button', { name: 'Delete this journal…' }).click();
  await page.getByRole('radio', { name: /Only on this device/ }).check();
  await expect(page.getByText('Your newest changes are not in Google Drive yet. They would be lost.')).toBeVisible();
});

test('two devices that delete at the same moment both finish', async ({ page, bench, browser }) => {
  test.setTimeout(180_000);
  await ready(page, bench);
  const phone = await join(browser, bench, { width: 390, height: 844 });
  for (const device of [page, phone]) {
    await deletePage(device);
    await device.getByRole('button', { name: 'Delete this journal…' }).click();
    await device.getByRole('radio', { name: /On this device and in Google Drive/ }).check();
    await device.getByLabel('Type delete to confirm').fill('delete');
  }
  await Promise.all([page, phone].map(device => device.getByRole('button', { name: 'Delete here and in Google Drive', exact: true }).click()));
  for (const device of [page, phone]) {
    await expect(device.getByRole('dialog')).toContainText('Journal deleted', { timeout: 60_000 });
    expect(await traces(device)).toEqual([]);
  }
  expect(new Set(saved(bench))).toEqual(new Set(['Hair Stills journal deleted.txt']));
  expect(pictures(bench)).toEqual([]);
  await phone.context().close();
});

const size = page => page.viewportSize().width < 700 ? 'phone' : 'desktop';
const everything = async page => {
  await page.getByRole('button', { name: 'Delete account and all data…' }).click();
  await page.getByLabel('Type delete to confirm').fill('delete');
};
const accept = page => page.getByRole('button', { name: 'Delete account and all data', exact: true }).click();
const open = async page => {
  const field = page.getByLabel('Password', { exact: true });
  await field.or(page.locator('#global-sync')).first().waitFor();
  if (!await field.count()) return;
  await field.fill(password);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
};
const accountNote = page => page.locator('#account-deleted');

test('deleting the account takes all its journals, ends access and makes other devices ask', async ({ page, bench, browser }) => {
  test.setTimeout(300_000);
  await ready(page, bench);
  // A second journal of the account, kept beside the first one in the other browser.
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, baseURL: bench.app + '/' })).newPage();
  phone.setDefaultTimeout(20_000);
  await createJournal(phone);
  await add(phone, 300, '2025-12-08');
  await badge(phone).click();
  await phone.getByRole('button', { name: /^Connect Google Drive/ }).filter({ visible: true }).first().click();
  await choose(phone);
  await phone.getByLabel('Password', { exact: true }).fill(password);
  await phone.getByRole('button', { name: 'Unlock', exact: true }).click();
  await phone.getByRole('button', { name: 'Keep separate' }).click();
  await phone.getByRole('checkbox', { name: /^Sync this journal/ }).check();
  await phone.getByRole('button', { name: 'Turn on journal sync' }).click();
  await synced(phone);
  await expect.poll(() => pictures(bench).length, { timeout: 30_000 }).toBe(3);
  const own = drive(bench).create({ name: 'My own picture.jpg', mimeType: 'image/jpeg' }, drive(bench).find('OpenDoers/Hair Stills').id, false);

  await deletePage(page);
  await everything(page);
  const question = page.locator('.hs-setting-confirm:visible');
  await expect(question).toContainText('1 other journal is deleted too');
  await expect(question).toContainText('2 check-ins');
  await expect(question).toContainText(email);
  await shot(page, 'account-choice-' + size(page));
  await accept(page);
  await expect(accountNote(page)).toContainText('Your account and all data are deleted', { timeout: 60_000 });
  await expect(accountNote(page)).not.toContainText('still have access');
  await shot(page, 'account-deleted-' + size(page));
  expect(await traces(page)).toEqual([]);
  expect(drive(bench).granted).toBe(false);
  expect(new Set(saved(bench))).toEqual(new Set(['Hair Stills journal deleted.txt']));
  expect(live(bench).filter(file => file.appProperties?.whole)).toHaveLength(2);
  expect(pictures(bench).map(file => file.id)).toEqual([own.id]);

  // The other device saves nothing, and asks after a new sign-in.
  const files = drive(bench).files.size;
  await phone.goto('./');
  await open(phone);
  await badge(phone).click();
  await phone.getByRole('button', { name: /^(Rec|C)onnect Google Drive/ }).filter({ visible: true }).first().click();
  await choose(phone);
  await open(phone);
  await expect(notice(phone)).toContainText('This journal was deleted from Google Drive', { timeout: 60_000 });
  expect(drive(bench).files.size).toBe(files);
  await shot(phone, 'account-other-phone');
  await phone.context().close();

  // The same account starts again at once.
  await page.getByRole('button', { name: 'Continue with Google Drive' }).click();
  await choose(page);
  await start(page);
  await add(page, 200, '2026-06-08');
  await synced(page);
});

test('if Google does not confirm the end of access, the start screen says so until it is done', async ({ page, bench }) => {
  test.setTimeout(150_000);
  await ready(page, bench);
  bench.google.refuseRevoke = true;
  await deletePage(page);
  await everything(page);
  await accept(page);
  await expect(accountNote(page)).toContainText('may still have access', { timeout: 60_000 });
  await expect(accountNote(page).getByRole('link', { name: 'Google Account connections' })).toBeVisible();
  await shot(page, 'account-access-left-' + size(page));
  expect(await traces(page)).toEqual(['hair-stills-access-left']);
  await page.reload();
  await expect(accountNote(page)).toContainText('may still have access');
  await expect(accountNote(page)).not.toContainText('are deleted');
  await accountNote(page).getByRole('button', { name: 'I removed it' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Continue with Google Drive' })).toBeVisible();
  await expect(accountNote(page)).toHaveCount(0);
});

test('an interrupted account deletion keeps access and the journal until Drive is done', async ({ page, bench }) => {
  test.setTimeout(150_000);
  await ready(page, bench);
  let count = 0;
  bench.google.refuseTrash = () => count++ ? 'drop' : null;
  await deletePage(page);
  await everything(page);
  await accept(page);
  await expect(page.getByText('Deleting your account is not finished')).toBeVisible({ timeout: 60_000 });
  expect(drive(bench).granted).toBe(true);
  const refused = pictures(bench)[0];
  bench.google.refuseTrash = file => file.id === refused.id;
  await page.getByRole('button', { name: 'Finish deleting…' }).click();
  await page.getByLabel('Type delete to confirm').fill('delete');
  await accept(page);
  await expect(page.getByText('Google did not let Hair Stills move 1 photo to Trash', { exact: false })).toBeVisible({ timeout: 40_000 });
  expect(drive(bench).granted).toBe(true);
  await shot(page, 'account-refused-' + size(page));
  await page.getByRole('button', { name: 'Finish without these files' }).click();
  await expect(accountNote(page)).toContainText('did not let Hair Stills move 1 file', { timeout: 60_000 });
  expect(drive(bench).granted).toBe(false);
  expect(await traces(page)).toEqual([]);
});

test('a journal without Google in this browser stays after deleting the account', async ({ page, bench }) => {
  test.setTimeout(150_000);
  page.setDefaultTimeout(20_000);
  await createJournal(page);
  await add(page, 300, '2025-12-08');
  const other = await traces(page);
  await page.getByRole('button', { name: 'Lock journal' }).click();
  await page.getByText(/^(More ways to open a journal|Other journals|Open another journal)/).filter({ visible: true }).first().click();
  await page.getByRole('button', { name: /Google Drive/ }).filter({ visible: true }).first().click();
  await choose(page);
  await start(page);
  await add(page, 30, '2026-01-08');
  await synced(page);
  await deletePage(page);
  await everything(page);
  await expect(page.locator('.hs-setting-confirm:visible')).toContainText('There is no other journal in this account');
  await accept(page);
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(accountNote(page)).toContainText('Your account and all data are deleted');
  const kept = await traces(page);
  expect(kept.filter(name => /journal|vault|private/.test(name)).length).toBeGreaterThan(0);
  expect(kept.filter(name => !other.includes(name))).toEqual([]);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await visit(page, 'Journal');
  await expect(page.locator('#records .hm-record')).toHaveCount(1);
  await expect(page.locator('#records')).toContainText('Dec 8, 2025');
});

test('without Google the same choice deletes this device only', async ({ page }) => {
  await createJournal(page);
  await add(page, 30, '2026-01-08');
  await deletePage(page);
  await expect(page.getByRole('button', { name: 'Delete this journal…' })).toHaveCount(0);
  await everything(page);
  await expect(page.locator('.hs-setting-confirm:visible')).toContainText('There is no other copy');
  await shot(page, 'account-local-' + size(page));
  await accept(page);
  await expect(page.getByRole('dialog')).toContainText('Account and all data deleted');
  expect(await traces(page)).toEqual([]);
});

// Point this at a checkout of an earlier version to try it beside this one.
test('an earlier version does not bring the deleted journal back', async ({ page, bench, browser }, info) => {
  test.skip(!process.env.HAIR_STILLS_EARLIER, 'needs the source of an earlier version');
  test.setTimeout(240_000);
  await ready(page, bench);
  const earlier = await startApp({ port: Number(new URL(bench.app).port) + 90, google: bench.google, googleOrigin: new URL(bench.drive).origin, source: process.env.HAIR_STILLS_EARLIER });
  const old = await join(browser, { app: earlier.origin }, { width: 390, height: 844 });
  await deletePage(page);
  await both(page);
  await expect(page.getByRole('dialog')).toContainText('Journal deleted', { timeout: 40_000 });
  for (let i = 0; i < 6; i++) { await wake(old); await old.waitForTimeout(3_000); }
  const files = live(bench).filter(file => file.appProperties?.journalId).map(file => [file.name, file.bytes?.length]);
  info.annotations.push({ type: 'left', description: JSON.stringify(files) });
  console.log('left by the earlier version', files, await badge(old).getAttribute('aria-label'), await notice(old).innerText());
  expect(pictures(bench)).toEqual([]);
  await old.context().close();
  await earlier.close();
});
