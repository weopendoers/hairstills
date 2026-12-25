import { createJournal, expect, importPhotos, openSample, syntheticPhoto, test, visit } from './helpers.mjs';

test('Overview starts the first check-in and Journal explains what it will hold', async ({ page }) => {
  await createJournal(page);
  await expect(page.getByRole('heading', { name: 'Your first check-in' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Take or import a photo' })).toBeVisible();

  await visit(page, 'Journal');
  await expect(page.getByRole('heading', { level: 1, name: 'Journal' })).toBeVisible();
  await expect(page.getByText('No check-ins yet.')).toBeVisible();
  await expect(page.getByText('Fictional examples')).toHaveCount(0);
  await page.getByRole('button', { name: 'Start your first check-in' }).click();
  await expect(page).toHaveTitle('Hair Stills · Capture');
});

test('tapping a photo enlarges it on both Overview and Journal', async ({ page }) => {
  await openSample(page);
  await page.locator('.overview-photos button').first().click();
  const gallery = page.locator('dialog.hm-gallery');
  await expect(gallery).toBeVisible();
  await expect(gallery.getByRole('status')).toContainText('1 of 2');
  await gallery.getByRole('button', { name: 'Next photo' }).click();
  await expect(gallery.getByRole('status')).toContainText('2 of 2');
  await gallery.getByRole('button', { name: 'Close' }).click();
  await expect(page).toHaveTitle('Hair Stills · Overview');
  await page.locator('#pair-open').click();
  await expect(page).toHaveTitle('Hair Stills · Compare');

  await visit(page, 'Journal');
  await page.locator('.hm-thumb').first().click();
  await expect(gallery).toBeVisible();
});

test('View photo enlarges the only check-in', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Capture');
  await importPhotos(page, [await syntheticPhoto(page)]);
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page).toHaveTitle('Hair Stills · Journal');
  await visit(page, 'Overview');
  await page.getByRole('button', { name: 'View photo' }).click();
  await expect(page.locator('dialog.hm-gallery img')).toBeVisible();
});

test('the sample hides the reminder shortcut and search is ready for typing', async ({ page }) => {
  await openSample(page);
  await expect(page.locator('#schedule')).toBeHidden();
  await visit(page, 'Journal');
  await page.locator('.journal-search summary').click();
  await expect(page.getByRole('searchbox', { name: 'Search journal' })).toBeFocused();
  await page.keyboard.type('zzzz');
  await expect(page.getByText('No matching check-ins.')).toBeVisible();
});
