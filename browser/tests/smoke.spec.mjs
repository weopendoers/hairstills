import { createJournal, expect, importPhotos, navigation, openSample, password, syntheticPhoto, test, visit } from './helpers.mjs';

test('opens the sample and every main page', async ({ page }) => {
  await openSample(page);
  for (const name of ['Journal', 'Capture', 'Compare', 'Trends', 'Overview', 'Settings']) {
    await visit(page, name);
    await expect(page).toHaveTitle('Hair Stills · ' + name);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow, name + ' horizontal overflow').toBeLessThanOrEqual(0);
  }
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(page).toHaveTitle('Hair Stills · Overview');
});

test('saves a photo, locks the journal and opens it again', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Capture');
  await importPhotos(page, [await syntheticPhoto(page)]);
  const save = page.getByRole('button', { name: 'Save check-in' });
  await save.click();
  await expect(page).toHaveTitle('Hair Stills · Journal');
  await expect(page.locator('#records img')).toHaveCount(1);

  await navigation(page).getByRole('button', { name: 'Lock journal' }).click();
  await page.getByLabel('Password', { exact: true }).fill('not the password');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.locator('#problem')).toBeVisible();
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page).toHaveTitle('Hair Stills · Overview');
  await visit(page, 'Journal');
  await expect(page.locator('#records img')).toHaveCount(1);
});

test('accepts a photo set directly on the file field', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Capture');
  await page.locator('input[type=file][accept="image/*"]').setInputFiles(await syntheticPhoto(page));
  await expect(page.getByRole('button', { name: 'Save check-in' })).toBeVisible();
});

test('Chat stays out of reach while it is rebuilt, and saved chats remain', async ({ page }) => {
  await openSample(page);
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button')).toHaveCount(5);
  await visit(page, 'Compare');
  await expect(page.getByRole('button', { name: 'Ask in chat' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Exit sample' }).first().click();
  await createJournal(page);
  await visit(page, 'Settings');
  await page.getByRole('button', { name: /Chat history/ }).click();
  await expect(page.getByText('Chats you saved earlier are still here.')).toBeVisible();
});
