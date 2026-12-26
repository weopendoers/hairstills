import { createJournal, expect, navigation, password, test, visit } from './helpers.mjs';

const saved = page => page.evaluate(() => new Promise((resolve, reject) => {
  const request = indexedDB.open('hair-stills-reload-v1', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('sessions', { keyPath: 'id' });
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const rows = request.result.transaction('sessions').objectStore('sessions').getAll();
    rows.onsuccess = () => { request.result.close(); resolve(rows.result.length); };
  };
}));
const secret = page => page.evaluate(() => sessionStorage.getItem('hair-stills-reload'));
const locked = page => expect(page.getByRole('heading', { name: 'Unlock your journal' })).toBeVisible();

test('a refresh keeps the journal open on the same page, again and again', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Trends');
  for (let i = 0; i < 3; i++) {
    await expect.poll(() => saved(page)).toBe(1);
    await page.reload();
    await expect(page).toHaveTitle('Hair Stills · Trends');
    expect(await secret(page), 'the secret is used up').toBeNull();
  }
});

test('the offline copy opens at every refresh', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  // One refresh in five once stopped at “Opening Hair Stills…”.
  for (let i = 0; i < 25; i++) {
    await page.reload();
    await expect(page.getByRole('button', { name: 'Use this browser only' })).toBeVisible();
  }
});

test('lock, a new visit and another tab still need the password', async ({ page, context }) => {
  await createJournal(page);
  await expect.poll(() => saved(page)).toBe(1);

  // Another tab never shares an open journal.
  const other = await context.newPage();
  await other.goto('/');
  await locked(other);
  await other.reload();
  await locked(other);

  // Going to the address again is a new visit.
  await page.goto('/?again');
  await locked(page);
  await expect.poll(() => saved(page)).toBe(0);
  await page.reload();
  await locked(page);

  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page).toHaveTitle('Hair Stills · Overview');
  await expect.poll(() => saved(page)).toBe(1);
  // What a closed tab left behind goes after a day.
  await page.evaluate(() => new Promise(resolve => {
    const request = indexedDB.open('hair-stills-reload-v1', 1);
    request.onsuccess = () => {
      const tx = request.result.transaction('sessions', 'readwrite');
      tx.objectStore('sessions').put({ id: 'left', at: Date.now() - 90_000_000 });
      tx.oncomplete = () => { request.result.close(); resolve(); };
    };
  }));
  await page.reload();
  await expect(page).toHaveTitle('Hair Stills · Overview');
  await expect.poll(() => saved(page)).toBe(1);
  await navigation(page).getByRole('button', { name: 'Lock journal' }).click();
  await locked(page);
  await expect.poll(() => saved(page)).toBe(0);
  await page.reload();
  await locked(page);
  await other.close();
});
