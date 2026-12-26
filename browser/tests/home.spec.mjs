import { reviewReply } from '../mock-provider.mjs';
import { createJournal, expect, importPhotos, openSample, password, syntheticPhoto, test, visit } from './helpers.mjs';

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
  await expect(page.getByText('On this device')).toBeInViewport();
});

test('saving brings the whole check-in with its photo into view', async ({ page }, info) => {
  await createJournal(page);
  for (const [date, hue] of [['2026-05-01', 30], ['2026-04-01', 90], ['2026-03-01', 150], ['2026-02-01', 210]]) {
    await visit(page, 'Capture');
    await importPhotos(page, [await syntheticPhoto(page, { hue })]);
    await page.getByLabel('Date', { exact: true }).fill(date);
    await page.getByRole('button', { name: 'Save check-in' }).click();
    await expect(page).toHaveTitle('Hair Stills · Journal');
    const record = page.locator('.hm-record', { hasText: 'On this device' });
    await expect(record).toBeVisible();
    const menu = await page.evaluate(() => {
      const nav = document.querySelector('.hm-nav');
      return getComputedStyle(nav).position === 'fixed' ? nav.getBoundingClientRect().top : innerHeight;
    });
    const box = await record.locator('.hm-thumb img').boundingBox();
    expect(box.y, date).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, date).toBeLessThanOrEqual(menu);
  }
  await page.screenshot({ path: info.outputPath('saved.png') });
});

test('a saved hair length shows with its check-in', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Capture');
  await importPhotos(page, [await syntheticPhoto(page)]);
  const length = page.getByLabel(/Hair length/);
  if (!await length.isVisible()) await page.locator('details', { has: length }).last().locator('summary').first().click();
  await length.fill('18.5');
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page.locator('#records')).toContainText('18.5 cm long · Overall');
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

test.describe('far from UTC', () => {
  // Midnight in these two zones never falls together with midnight in UTC.
  const timezoneId = new Date().getUTCHours() < 12 ? 'Pacific/Honolulu' : 'Pacific/Kiritimati';
  test.use({ timezoneId });
test('AI review records a missing hair condition, keeps its photos and saves a report', async ({ page }, info) => {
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
  await expect(page.getByRole('heading', { name: 'Was your hair dry or wet?' })).toBeVisible();
  await page.getByRole('button', { name: 'Prepare photo preview' }).click();
  await page.getByRole('button', { name: 'See comparison limits' }).click();
  await expect(page.getByText('the AI has not looked at your photos')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Was your hair dry or wet?' })).toBeInViewport();
  // A length noted today opens a draft. It must not stand in the way.
  await visit(page, 'Trends');
  await page.getByRole('button', { name: 'Add a reading · Hair length' }).click();
  await page.getByLabel('Length in centimeters').fill('45');
  await page.getByRole('button', { name: 'Keep in draft' }).click();
  await visit(page, 'Overview');
  await page.locator('#review').click();
  await page.getByLabel('Hair on Jan 8, 2026').selectOption('dry');
  await expect(page.getByLabel('Hair on Jan 8, 2026')).toHaveValue('dry');
  // A slip can be corrected where it was made.
  await page.getByLabel('Hair on Jul 8, 2026').selectOption('damp');
  await expect(page.getByRole('heading', { name: 'Hair was not equally dry' })).toBeVisible();
  await expect(page.getByText('nothing can be sent')).toBeVisible();
  await page.getByLabel('Hair on Jul 8, 2026').selectOption('dry');
  await expect(page.getByText('nothing can be sent')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Was your hair dry or wet?' })).toHaveCount(0);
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
  await page.getByText(/^Model and prices ·/).click();
  await page.getByRole('combobox', { name: /^Model/ }).selectOption('gpt-6-luna');
  await expect(page.getByText(/^Costs .* with GPT 6 Luna on your OpenAI account/)).toBeVisible();
  await page.getByRole('button', { name: 'Send to OpenAI' }).click();
  await expect(page.getByRole('heading', { name: 'AI review report' })).toBeVisible();
  await expect(page.locator('.ai-summary')).not.toBeEmpty();
  await expect(page.locator('.ai-finding').first()).toContainText(' → ');
  await expect(page.locator('.ai-finding').first()).not.toContainText('P1');
  await page.screenshot({ path: info.outputPath('report.png') });
  // Looking at a photo leads back to the finding it came from.
  const source = page.locator('.ai-finding-sources button').first();
  await source.click();
  await page.getByRole('button', { name: 'Back to finding' }).click();
  await expect(source).toBeFocused();
  await expect(source).toBeInViewport();
  // A small photo opens large, and closing returns to the report.
  await page.getByRole('button', { name: /^Enlarge / }).first().click();
  await expect(page.getByRole('dialog').getByRole('img')).toBeVisible();
  await page.screenshot({ path: info.outputPath('report-photo.png') });
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('heading', { name: 'AI review report' })).toBeAttached();
  // Leaving without saving must not lose an answer that cost money.
  await visit(page, 'Trends');
  await visit(page, 'Overview');
  await page.locator('#review').click();
  await page.getByRole('button', { name: 'Open report' }).click();
  await page.getByRole('button', { name: 'Save report' }).click();
  await expect(page.getByText('Saved to Trends.')).toBeVisible();
  // The saved date is the person's own day, also in the evening.
  const day = await page.evaluate(() => new Date().toLocaleDateString('en-US', { dateStyle: 'medium' }));
  await visit(page, 'Trends');
  await page.getByText('Saved AI reviews (1)').click();
  const saved = page.getByRole('button', { name: /Saved .* · 2 photos/ });
  await expect(saved).toContainText('Saved ' + day);
  await expect(saved.locator('strong')).toContainText(' → ');
  // A model chosen for one review does not change the next.
  await visit(page, 'Overview');
  await page.locator('#review').click();
  await expect(page.getByText('You have a report that is not saved')).toHaveCount(0);
  await page.getByRole('button', { name: 'Prepare photo preview' }).click();
  await expect(page.getByText('Model and prices · GPT 6.2 Sol')).toBeVisible();
  await visit(page, 'Journal');
  await expect(page.locator('#records')).toContainText('Dry hair');
});
});

test('a check-in with a new angle leaves the last comparable pair in Compare', async ({ page }) => {
  await createJournal(page);
  for (const [date, angle] of [['2026-01-08', 'Top'], ['2026-07-08', 'Top'], ['2026-08-08', 'Crown']]) {
    await visit(page, 'Capture');
    await importPhotos(page, [await syntheticPhoto(page, { hue: Number(date.slice(5, 7)) * 30 })]);
    await page.getByLabel('Date', { exact: true }).fill(date);
    if (angle !== 'Top') await page.getByLabel('Move photo to another angle').selectOption({ label: angle });
    await page.getByRole('button', { name: 'Save check-in' }).click();
    await expect(page).toHaveTitle('Hair Stills · Journal');
  }
  await visit(page, 'Overview');
  await page.getByRole('button', { name: 'View photo' }).click();
  await expect(page.locator('dialog.hm-gallery img')).toBeVisible();
  await page.locator('dialog.hm-gallery').getByRole('button', { name: 'Close' }).click();
  await visit(page, 'Compare');
  await expect(page.getByText('No photo for this angle')).toHaveCount(0);
  await expect(page.locator('main img')).toHaveCount(2);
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
  await page.getByText('Check-in reminders', { exact: true }).click();
  await expect(page.locator('#reminder-days')).toHaveCSS('background-position', /calc\(100% - 12px\)|right 12px/);
});

test('a new journal shows example pictures for its angles', async ({ page }) => {
  await createJournal(page);
  const examples = page.locator('.hm-study [role=img] > div');
  await expect(examples).toHaveCount(4);
  for (const example of await examples.all()) {
    await expect(example.locator('img')).toHaveJSProperty('complete', true);
    expect(await example.locator('img').evaluate(image => image.naturalWidth)).toBeGreaterThan(400);
    await expect(example.getByText('Example', { exact: true })).toBeVisible();
    expect((await example.boundingBox()).height).toBeGreaterThan(40);
  }
});

test('the Journal has no Show more dates for a single remaining check-in', async ({ page }) => {
  await page.goto('./');
  await page.evaluate(async password => {
    const [{ create }, { emptyJournal, uid }] = await Promise.all([import('/vault.mjs'), import('/shared.mjs')]);
    const journal = emptyJournal();
    journal.sessions = Array.from({ length: 9 }, (_, i) => ({ id: uid(), created: i + 1, date: '2026-01-0' + (i + 1), notes: '', condition: 'dry',
      photos: { front: { id: uid(), blob: new Blob([new Uint8Array([255, 216, 255])], { type: 'image/jpeg' }) } } }));
    (await create(password, journal)).close();
  }, password);
  await page.reload();
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await visit(page, 'Journal');
  await expect(page.locator('.hm-record')).toHaveCount(9);
  await expect(page.getByRole('button', { name: 'Show more dates' })).toBeHidden();
});

test('Capture and Compare stand out in the menu, and the open screen is marked in its own way', async ({ page }, info) => {
  await openSample(page);
  const menu = page.getByRole('navigation', { name: 'Main' });
  const look = () => menu.getByRole('button').evaluateAll(buttons => buttons.map(button => {
    const box = button.getBoundingClientRect(), icon = getComputedStyle(button.querySelector('svg')), own = getComputedStyle(button);
    return { name: button.textContent, open: button.hasAttribute('aria-current'), box: [box.x, box.y, box.width, box.height].map(Math.round),
      field: own.backgroundColor, size: own.fontSize, frame: icon.borderTopWidth !== '0px', fill: icon.backgroundColor };
  }));
  const none = 'rgba(0, 0, 0, 0)';
  let places;
  for (const name of ['Overview', 'Journal', 'Capture', 'Compare', 'Trends', 'Chat']) {
    await visit(page, name);
    // Move the pointer away, because hovering tints a button too.
    await page.mouse.move(0, 0);
    await page.waitForTimeout(300);
    const items = await look();
    expect(items.filter(item => item.open).map(item => item.name)).toEqual([name]);
    expect(items.filter(item => item.field !== none).map(item => item.name)).toEqual([name]);
    expect(items.filter(item => item.frame).map(item => item.name)).toEqual(['Capture', 'Compare']);
    expect(items.filter(item => item.fill !== none).map(item => item.name)).toEqual(['Capture']);
    expect(new Set(items.map(item => item.size)).size).toBe(1);
    places ??= items.map(item => item.box);
    expect(items.map(item => item.box)).toEqual(places);
    await page.screenshot({ path: info.outputPath(name + '.png') });
  }
  if (info.project.name === 'phone') {
    await visit(page, 'Overview');
    // Both ways to start are buttons of the same kind.
    await expect(page.getByRole('button', { name: 'New check-in' })).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#pair-open')).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 320, height: 640 });
    expect(await menu.getByRole('button').evaluateAll(buttons => buttons.every(button => button.scrollWidth <= button.clientWidth))).toBe(true);
    await page.screenshot({ path: info.outputPath('w320.png') });
  }
});
