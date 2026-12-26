import { startBench } from '../drive-bench/bench.mjs';
import { Device } from '../drive-bench/device.mjs';
import { expect, password, test as base } from './helpers.mjs';

// The bench replaces the preview server, so each worker gets ports of its own.
const test = base.extend({
  bench: async ({}, use, info) => {
    const bench = await startBench({ port: Number(process.env.HAIR_STILLS_PORT || 47700) + 30 + info.parallelIndex * 3 });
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
  await page.getByRole('button', { name: 'Connect Google Drive' }).click();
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
  await expect(drive.getByRole('link', { name: 'HairStills', exact: true })).toBeVisible();
  await drive.getByRole('link', { name: 'My Drive' }).first().click();
  await drive.getByText('More actions for OpenDoers').click();
  await drive.getByRole('button', { name: 'Move to trash' }).click();
  await expect(drive.getByText('This folder is empty.')).toBeVisible();
  await drive.getByRole('link', { name: 'Trash' }).click();
  await drive.getByRole('button', { name: 'Restore' }).click();
  await drive.getByRole('link', { name: 'My Drive' }).click();
  await expect(drive.getByRole('link', { name: 'OpenDoers' })).toBeVisible();
});

test('returns to the app when sign-in is canceled', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Connect Google Drive' }).click();
  await page.getByRole('button', { name: 'Robin Vale' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('alert')).toContainText('Google sign-in was canceled');
});

test('a pretend device acts only through visible names', async ({ bench }, info) => {
  const device = new Device({ name: 'phone', directory: info.outputPath('device'), home: { app: bench.app + '/', drive: bench.drive }, files: import.meta.dirname });
  try {
    expect(await device.run(['open', 'app'])).toContain('Connect Google Drive');
    await expect(device.run(['tap', 'Create journal'])).rejects.toThrow('Nothing visible');
    expect(await device.run(['tap', 'Privacy & data'])).toContain('- Close');
  } finally { await device.stop(); }
});
