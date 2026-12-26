import { createJournal, expect, importPhotos, openSample, password, syntheticPhoto, test, touch, visit } from './helpers.mjs';

// Later, because leaving the site ends the script that asks for it.
const back = page => page.evaluate(() => { setTimeout(() => history.back()); });
const forward = page => page.evaluate(() => { setTimeout(() => history.forward()); });
const place = page => page.evaluate(() => history.state?.hairStills ?? 0);
const at = (page, depth) => expect.poll(() => place(page)).toBe(depth);
const title = (page, name) => expect(page).toHaveTitle('Hair Stills · ' + name);
const locked = page => expect(page.getByRole('heading', { name: 'Unlock your journal' })).toBeVisible();
const hint = page => page.locator('#toast').getByText('Go back again to leave.');
const open = page => page.locator('dialog[open]');
const unlock = async page => {
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await title(page, 'Overview');
};
async function checkIn(page, date) {
  await visit(page, 'Capture');
  await importPhotos(page, [await syntheticPhoto(page, { width: 300, height: 400 })]);
  await page.getByLabel('Date', { exact: true }).fill(date);
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await title(page, 'Journal');
}

test('the first page explains one Back, keeps the journal open, and lets a second Back leave', async ({ page }) => {
  await createJournal(page);
  await at(page, 1);
  await back(page);
  await expect(hint(page)).toBeVisible();
  await title(page, 'Overview');
  // Using the page again renews the protection.
  await visit(page, 'Journal');
  await title(page, 'Journal');
  await at(page, 2);
  await back(page);
  await title(page, 'Overview');
  await back(page);
  await expect(hint(page)).toBeVisible();
  await back(page);
  await expect(page).toHaveURL('about:blank');
  await page.goForward();
  await locked(page);
  await unlock(page);
  await at(page, 1);
});

test('pages come back in order with their dates, angles and place, and Forward returns', async ({ page }) => {
  await createJournal(page);
  const address = page.url();
  for (const date of ['2026-01-05', '2026-02-05', '2026-03-05', '2026-04-05']) await checkIn(page, date);
  await page.evaluate(() => scrollTo(0, 700));
  const top = await page.evaluate(() => scrollY);
  expect(top).toBeGreaterThan(200);
  // On a wide screen the menu is above. A test click would scroll there first.
  await page.locator('#bar [data-page=compare]').evaluate(button => button.click());
  await title(page, 'Compare');
  await page.getByLabel('View mode').selectOption('stacked');
  await page.getByRole('button', { name: /^Dates/ }).click();
  await page.locator('.compare-date-choices input:not(:checked)').first().click();
  const chosen = await page.getByRole('button', { name: /^Dates/ }).textContent();
  await visit(page, 'Trends');
  await title(page, 'Trends');
  await back(page);
  await title(page, 'Compare');
  await expect(page.getByLabel('View mode')).toHaveValue('stacked');
  await expect(page.getByRole('button', { name: /^Dates/ })).toHaveText(chosen);
  await back(page);
  await title(page, 'Journal');
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(top);
  await forward(page);
  await title(page, 'Compare');
  await expect(page.getByLabel('View mode')).toHaveValue('stacked');
  expect(page.url()).toBe(address);
  expect(Object.keys(await page.evaluate(() => history.state))).toEqual(['hairStills']);
});

test('Overview keeps the date and angle chosen there', async ({ page }) => {
  await createJournal(page);
  for (const date of ['2026-01-05', '2026-02-05']) await checkIn(page, date);
  await visit(page, 'Overview');
  await page.getByRole('button', { name: 'Older check-in' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Jan');
  const depth = await place(page);
  await visit(page, 'Trends');
  await back(page);
  await title(page, 'Overview');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Jan');
  expect(await place(page)).toBe(depth);
});

test('a photo, a menu and a question close one by one, and no way of closing leaves an entry', async ({ page }) => {
  await createJournal(page);
  await checkIn(page, '2026-01-05');
  const depth = await place(page);
  const gallery = page.locator('dialog.hm-gallery');
  for (const close of [() => back(page), () => page.keyboard.press('Escape'), () => gallery.getByRole('button', { name: 'Close' }).click()]) {
    await page.locator('.hm-thumb').first().click();
    await expect(gallery).toBeVisible();
    await at(page, depth + 1);
    await close();
    await expect(gallery).toHaveCount(0);
    await at(page, depth);
    await title(page, 'Journal');
  }
  const options = page.locator('.hm-record-tools');
  await options.locator('summary').click();
  await at(page, depth + 1);
  await options.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('dialog', { name: 'Delete this check-in?' })).toBeVisible();
  await at(page, depth + 2);
  await back(page);
  await expect(open(page)).toHaveCount(0);
  await expect(options).toHaveAttribute('open', '');
  await page.keyboard.press('Escape');
  await expect(options).not.toHaveAttribute('open', '');
  await at(page, depth);
  // Forward cannot bring back a closed photo or menu, and nothing gets stuck.
  await forward(page);
  await page.waitForTimeout(100);
  await at(page, depth);
  await title(page, 'Journal');
});

test('two quick Backs close the photo and then leave the page', async ({ page }) => {
  await createJournal(page);
  await checkIn(page, '2026-01-05');
  await visit(page, 'Compare');
  await visit(page, 'Journal');
  await page.locator('.hm-thumb').first().click();
  await expect(open(page)).toHaveCount(1);
  await page.evaluate(() => { history.back(); history.back(); });
  await title(page, 'Compare');
  await expect(open(page)).toHaveCount(0);
});

test('Settings goes back from a section to its list and then to the page before', async ({ page }, info) => {
  await createJournal(page);
  await visit(page, 'Trends');
  await visit(page, 'Settings');
  await title(page, 'Settings');
  await page.getByRole('button', { name: /^Check-in reminders/ }).click();
  await expect(page.getByRole('heading', { name: 'Check-in reminders' })).toBeVisible();
  if (info.project.name === 'phone') {
    await back(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await page.getByRole('button', { name: /^Check-in reminders/ }).click();
    await page.getByRole('button', { name: 'Back to Settings' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  }
  await back(page);
  await title(page, 'Trends');
  await at(page, 2);
  await visit(page, 'Settings');
  await page.getByRole('button', { name: 'Close settings' }).click();
  await title(page, 'Trends');
  await at(page, 2);
  await back(page);
  await title(page, 'Overview');
});

test('Chat closes its sheets and drawer before the page', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Chat');
  await expect(page.getByRole('switch', { name: 'Temporary chat' })).toBeEnabled();
  for (const name of ['History', 'Photos', 'Context']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(open(page)).toHaveCount(1);
    await at(page, 3);
    await back(page);
    await expect(open(page)).toHaveCount(0);
    await title(page, 'Chat');
    await at(page, 2);
  }
  await page.getByRole('textbox', { name: 'Your question' }).fill('Is my hair thinner?');
  await visit(page, 'Overview');
  await back(page);
  await expect(page.getByRole('textbox', { name: 'Your question' })).toHaveValue('Is my hair thinner?');
});

test('a swipe opens History inside the page, while the edge stays free for Back', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'needs touch');
  await createJournal(page);
  await visit(page, 'Chat');
  await expect(page.getByRole('switch', { name: 'Temporary chat' })).toBeEnabled();
  const swipe = from => touch(page, async send => {
    await send('touchStart', [[from, 300]]);
    for (let i = 1; i <= 10; i++) await send('touchMove', [[from + i * 24, 300]]);
    await send('touchEnd', []);
  });
  await swipe(4);
  await expect(open(page)).toHaveCount(0);
  await at(page, 2);
  await swipe(60);
  await expect(open(page)).toHaveCount(1);
  await at(page, 3);
  await back(page);
  await expect(open(page)).toHaveCount(0);
  await at(page, 2);
});

test('an unfinished check-in comes back, and a finished one is no place to return to', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Capture');
  await importPhotos(page, [await syntheticPhoto(page, { width: 300, height: 400 })]);
  await expect(page.locator('.capture-preview img')).toBeVisible();
  await back(page);
  await title(page, 'Overview');
  await expect(page.getByRole('button', { name: 'Resume draft' })).toBeVisible();
  await forward(page);
  await title(page, 'Capture');
  await expect(page.getByRole('button', { name: ', photo added' })).toBeVisible();
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await title(page, 'Journal');
  await at(page, 2);
  await back(page);
  await title(page, 'Overview');
});

test('Back from an invalid draft stays there, and page and history agree', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Capture');
  await importPhotos(page, [await syntheticPhoto(page, { width: 300, height: 400 })]);
  await expect(page.locator('.capture-preview img')).toBeVisible();
  const date = page.getByLabel('Date', { exact: true });
  await date.fill('');
  await back(page);
  await page.waitForTimeout(400);
  await title(page, 'Capture');
  await at(page, 2);
  await date.fill('2026-01-05');
  await back(page);
  await title(page, 'Overview');
});

test('locking hides every page from Back and Forward', async ({ page }) => {
  await createJournal(page);
  await checkIn(page, '2026-01-05');
  await visit(page, 'Compare');
  await visit(page, 'Trends');
  await page.getByRole('button', { name: 'Lock journal' }).click();
  await locked(page);
  await at(page, 0);
  await forward(page);
  await page.waitForTimeout(150);
  await locked(page);
  await at(page, 0);
  await expect(page.locator('img[src^="blob:"]')).toHaveCount(0);
  await unlock(page);
  await at(page, 1);
  await page.getByRole('button', { name: 'Lock journal' }).click();
  await locked(page);
  await at(page, 0);
  await back(page);
  await expect(page).toHaveURL('about:blank');
});

test('a refresh keeps the way back, also with a photo open and in Settings', async ({ page }) => {
  await createJournal(page);
  await checkIn(page, '2026-01-05');
  await visit(page, 'Trends');
  await page.reload();
  await title(page, 'Trends');
  await back(page);
  await title(page, 'Journal');
  await page.locator('.hm-thumb').first().click();
  await expect(open(page)).toHaveCount(1);
  await page.reload();
  await title(page, 'Journal');
  await at(page, 2);
  await visit(page, 'Settings');
  await title(page, 'Settings');
  await page.reload();
  await title(page, 'Overview');
  await back(page);
  await title(page, 'Journal');
  await back(page);
  await title(page, 'Overview');
  await back(page);
  await expect(hint(page)).toBeVisible();
});

test('setup and the sample return to the first screen', async ({ page }) => {
  await page.goto('./');
  const start = page.getByRole('button', { name: 'Start a journal' });
  await start.click();
  await expect(page.getByLabel('Confirm password')).toBeVisible();
  await back(page);
  await expect(start).toBeVisible();
  await page.getByRole('button', { name: 'Privacy & data' }).click();
  await back(page);
  await expect(open(page)).toHaveCount(0);
  await expect(start).toBeVisible();
  await openSample(page);
  await visit(page, 'Compare');
  await back(page);
  await title(page, 'Overview');
  await back(page);
  await expect(start).toBeVisible();
  await at(page, 0);
});

test('a topic opened in Trends closes before the page', async ({ page }) => {
  await openSample(page);
  await visit(page, 'Trends');
  await page.locator('summary[data-insights-focus="more-topics"]').click();
  await page.locator('summary[data-insights-focus="more-topics"] ~ * button').first().click();
  await expect(page.locator('.hm-insights-detail')).toHaveCount(1);
  await back(page);
  await expect(page.locator('.hm-insights-detail')).toHaveCount(0);
  await title(page, 'Trends');
  await back(page);
  await title(page, 'Overview');
});

test('the step before sending goes back to the question or the photo choice', async ({ page }) => {
  await createJournal(page);
  await checkIn(page, '2026-01-05');
  await visit(page, 'Chat');
  await page.getByRole('button', { name: 'Add a key' }).click();
  await page.getByLabel('OpenAI project key').fill('sk-fictional-browser-key-000000');
  await page.getByRole('button', { name: 'Use until lock' }).click();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await title(page, 'Chat');
  const question = page.getByRole('textbox', { name: 'Your question' });
  await question.fill('How should I light the photo?');
  await page.getByRole('button', { name: 'Review before sending' }).click();
  await expect(page.getByRole('heading', { name: 'Review before sending' })).toBeVisible();
  await back(page);
  await expect(question).toHaveValue('How should I light the photo?');
  await title(page, 'Chat');
});

test('a sample AI review goes back step by step', async ({ page }) => {
  await openSample(page);
  await page.locator('#review').click();
  await title(page, 'AI review');
  const depth = await place(page);
  await page.getByRole('button', { name: 'Prepare photo preview' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Review photos' })).toBeVisible();
  await at(page, depth + 1);
  await back(page);
  await expect(page.getByRole('heading', { level: 1, name: 'AI review' })).toBeVisible();
  await at(page, depth);
  await back(page);
  await title(page, 'Overview');
});
