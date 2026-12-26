import { reviewReply } from '../mock-provider.mjs';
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

test('AI review from Overview covers both photos shown beside it', async ({ page }) => {
  await openSample(page);
  const review = page.locator('#review');
  const dates = await page.locator('.overview-photos button > span').allTextContents();
  expect(dates).toHaveLength(2);
  for (const date of dates) await expect(review).toHaveAccessibleName(new RegExp(date));
  await review.click();
  await expect(page).toHaveTitle('Hair Stills · AI review');
  await expect(page.locator('main')).toContainText('2 photos');
});

test('an earlier check-in appears among the others after saving', async ({ page }) => {
  await createJournal(page);
  for (const [date, hue] of [['2026-03-01', 30], ['2026-01-01', 200]]) {
    await visit(page, 'Capture');
    await importPhotos(page, [await syntheticPhoto(page, { hue })]);
    await page.getByLabel('Date', { exact: true }).fill(date);
    await page.getByRole('button', { name: 'Save check-in' }).click();
    await expect(page).toHaveTitle('Hair Stills · Journal');
  }
  await expect(page.locator('#records .hm-record')).toHaveCount(2);
  await expect(page.getByText('Saved in this browser')).toBeInViewport();
});

test('a saved hair length shows with its check-in', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Capture');
  await importPhotos(page, [await syntheticPhoto(page)]);
  const length = page.getByLabel(/Hair length/);
  if (!await length.isVisible()) await page.locator('details', { has: length }).last().locator('summary').first().click();
  await length.fill('18.5');
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page.locator('#records')).toContainText('18.5 cm long');
});

test('Journal search finds plain words for an area', async ({ page }) => {
  await openSample(page);
  await visit(page, 'Journal');
  await page.locator('summary', { has: page.locator('svg') }).filter({ hasNot: page.locator('#home-notes') }).first().click();
  await page.locator('#journal-query').fill('hairline');
  await expect(page.locator('#match-count')).toContainText(/^[1-9]\d* of /);
});

test('AI review says it needs a paid key before any photos are chosen', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Capture');
  await importPhotos(page, [await syntheticPhoto(page)]);
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await visit(page, 'Overview');
  await page.locator('#review').click();
  await expect(page.getByText('It needs your own OpenAI key')).toBeInViewport();
});

test('AI review names dates without a hair condition while photos are being chosen', async ({ page }) => {
  await createJournal(page);
  for (const [date, hue] of [['2026-01-08', 30], ['2026-07-08', 200]]) {
    await visit(page, 'Capture');
    await importPhotos(page, [await syntheticPhoto(page, { hue })]);
    await page.getByLabel('Date', { exact: true }).fill(date);
    await page.getByRole('button', { name: 'Save check-in' }).click();
    await expect(page).toHaveTitle('Hair Stills · Journal');
  }
  await visit(page, 'Overview');
  await page.locator('#review').click();
  await expect(page.getByRole('heading', { name: 'Add hair condition first' })).toBeVisible();
  await page.getByRole('button', { name: 'Prepare photo preview' }).click();
  await page.getByRole('button', { name: 'See comparison limits' }).click();
  await expect(page.getByText('the AI has not looked at your photos')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Add hair condition first' })).toBeInViewport();
  // A length noted today opens a draft. It must not stand in the way.
  await visit(page, 'Trends');
  await page.getByRole('button', { name: 'Add a reading · Hair length' }).click();
  await page.getByLabel('Length in centimeters').fill('45');
  await page.getByRole('button', { name: 'Save reading' }).click();
  await visit(page, 'Overview');
  await page.locator('#review').click();
  await page.getByLabel('Hair on Jan 8, 2026').selectOption('dry');
  await expect(page.getByLabel('Hair on Jan 8, 2026')).toHaveCount(0);
  await page.getByLabel('Hair on Jul 8, 2026').selectOption('dry');
  await expect(page.getByRole('heading', { name: 'Add hair condition first' })).toHaveCount(0);
  // Setting up a key and coming back keeps this selection.
  await page.getByRole('button', { name: 'Set up a key' }).click();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(page.getByRole('heading', { name: 'AI review' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Check your selection' })).toHaveCount(0);
  await page.route('https://api.openai.com/**', route => route.fulfill({
    json: reviewReply(route.request().postDataJSON()), headers: { 'Access-Control-Allow-Origin': '*' },
  }));
  await page.getByRole('button', { name: 'Prepare photo preview' }).click();
  await page.getByLabel(/project key/i).fill('sk-test-0123456789abcdefghijklmnop');
  await page.getByRole('button', { name: 'Send for analysis' }).click();
  await expect(page.getByRole('heading', { name: 'AI review report' })).toBeVisible();
  await page.getByRole('button', { name: 'Save report' }).click();
  await expect(page.getByText('Saved to Trends.')).toBeVisible();
  await visit(page, 'Journal');
  await expect(page.locator('#records')).toContainText('Dry hair');
});

test('a choice can be canceled and a drop-down arrow keeps its distance from the edge', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Capture');
  await importPhotos(page, [await syntheticPhoto(page)]);
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await page.getByLabel(/^Check-in options/).click();
  await page.locator('details[open]').getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByLabel(/^Check-in options/)).toHaveCount(1);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByText('Journal access', { exact: true }).click();
  await expect(page.locator('#lock-delay')).toHaveCSS('background-position', /calc\(100% - 12px\)|right 12px/);
});

test('a new journal shows example pictures for its angles', async ({ page }) => {
  await createJournal(page);
  const examples = page.locator('.hm-study [role=img] > div');
  await expect(examples).toHaveCount(4);
  for (const example of await examples.all()) {
    await expect(example).toHaveCSS('background-image', /guide-(long|short)\.jpg/);
    expect((await example.boundingBox()).height).toBeGreaterThan(40);
  }
});
