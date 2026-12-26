import { reviewReply } from '../mock-provider.mjs';
import { createJournal, expect, importPhotos, navigation, password, syntheticPhoto, test, visit } from './helpers.mjs';

// What a person typed, chose or paid for stays until they decide otherwise.
const form = page => page.locator('dialog[open]');
const question = page => page.getByRole('textbox', { name: 'Your question' });
const temporary = page => page.getByRole('switch', { name: 'Temporary chat' });
const overview = page => expect(page).toHaveTitle('Hair Stills · Overview');

async function checkIn(page, date, { hue = 30, hair, length, area } = {}) {
  await visit(page, 'Capture');
  await importPhotos(page, [await syntheticPhoto(page, { hue, width: 450, height: 600 })]);
  await page.getByLabel('Date', { exact: true }).fill(date);
  const details = page.locator('.capture-details > summary');
  const field = page.getByLabel(/^Hair length/);
  if ((hair || length) && !await field.isVisible()) await details.click();
  if (hair) await page.getByLabel(/^Hair condition/).selectOption(hair);
  if (area) await page.getByLabel('Measured at').selectOption({ label: area });
  if (length) await field.fill(length);
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page).toHaveTitle('Hair Stills · Journal');
}

async function unlock(page) {
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(navigation(page)).toBeVisible();
}

test('a typed reading keeps its value and date when the area or check-in changes', async ({ page }, info) => {
  await createJournal(page);
  await checkIn(page, '2026-01-05', { length: '20', area: 'Back' });
  await checkIn(page, '2026-02-05', { hue: 120 });
  await visit(page, 'Trends');
  await page.getByRole('button', { name: 'Add a reading', exact: true }).click();
  const value = form(page).getByLabel('Length in centimeters');
  const date = form(page).getByLabel('Check-in');
  const option = text => date.locator('option', { hasText: text }).getAttribute('value');
  const january = await option('Jan 5');
  const february = await option('Feb 5');
  await date.selectOption(february);
  await value.fill('31.5');
  await form(page).getByLabel('Area').selectOption({ label: 'Back' });
  await expect(value).toHaveValue('31.5');
  await expect(date).toHaveValue(february);
  await date.selectOption(january);
  await expect(value).toHaveValue('31.5');
  await expect(form(page).getByText('already has 20 cm for Back. Saving replaces it.')).toBeVisible();
  await page.screenshot({ path: info.outputPath('reading.png') });
  await form(page).getByLabel('Area').selectOption({ label: 'Overall' });
  await expect(date).toHaveValue(january);
  await expect(value).toHaveValue('31.5');
  await expect(form(page).getByText(/Saving replaces it/)).toBeHidden();
  await form(page).getByRole('button', { name: 'Save reading' }).click();
  await visit(page, 'Journal');
  await expect(page.locator('.hm-record', { hasText: 'Jan 5, 2026' }).last()).toContainText('31.5 cm long · Overall');
  await expect(page.locator('.hm-record', { hasText: 'Feb 5, 2026' }).first()).not.toContainText('31.5');
});

test('a single reading never asks for a longer period', async ({ page }) => {
  await createJournal(page);
  // The other reading is older than the period, but of another area.
  const ago = days => page.evaluate(days => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10), days);
  await checkIn(page, await ago(700), { length: '20', area: 'Back' });
  await checkIn(page, await ago(30), { hue: 120, length: '30', area: 'Overall' });
  await visit(page, 'Trends');
  await page.getByRole('button', { name: '6M', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Hair length', exact: true })).toBeVisible();
  await expect(page.getByText(/Choose a longer period/)).toHaveCount(0);
});

test('Overview names the date without a hair condition, and Edit has nothing to discard yet', async ({ page }, info) => {
  await createJournal(page);
  await checkIn(page, '2026-01-05', { hair: 'dry' });
  await checkIn(page, '2026-02-05', { hue: 120 });
  await visit(page, 'Overview');
  await expect(page.locator('#pair-note')).toHaveText(/^Hair condition was not recorded for Feb 5, 2026\.$/);
  await expect(page.getByRole('heading', { name: 'Since the previous check-in' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('overview.png'), fullPage: true });
  await visit(page, 'Journal');
  await page.locator('#records summary').first().click();
  await page.getByRole('button', { name: /^Edit/ }).click();
  await expect(page.getByRole('heading', { name: 'Edit check-in' })).toBeVisible();
  const discard = page.locator('summary', { hasText: 'Discard changes' });
  await expect(discard).toBeHidden();
  await page.getByLabel('Date', { exact: true }).fill('2026-02-06');
  await expect(discard).toBeVisible();
});

test('an AI review keeps its place, its own model and its unsaved report', async ({ page }, info) => {
  await createJournal(page);
  await checkIn(page, '2026-01-08', { hair: 'dry' });
  await checkIn(page, '2026-07-08', { hue: 200, hair: 'dry' });
  await page.route('https://api.openai.com/**', route => route.fulfill({
    json: reviewReply(route.request().postDataJSON()), headers: { 'Access-Control-Allow-Origin': '*' },
  }));
  await visit(page, 'Overview');
  await page.locator('#review').click();
  await page.getByRole('button', { name: 'Prepare photo preview' }).click();
  const model = page.getByRole('combobox', { name: /^Model/ });
  await model.selectOption('gpt-6-luna');
  await expect(page.getByText(/^For this review only\. Your default stays GPT 6\.2 Sol/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Make this my default' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('model.png'), fullPage: true });

  // Settings leads back to the prepared photos.
  await navigation(page).getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(page.getByRole('heading', { name: 'Review photos' })).toBeVisible();
  await expect(model).toHaveValue('gpt-6-luna');
  await page.getByLabel(/project key/i).fill('sk-test-0123456789abcdefghijklmnop');
  await page.getByRole('button', { name: 'Send for analysis' }).click();
  await expect(page.getByRole('heading', { name: 'AI review report' })).toBeVisible();
  const reminder = page.getByText('Save this report first if you want to keep the findings.');
  const retake = page.getByText('Questions before a retake').first();
  if (await retake.count()) {
    await retake.click();
    await expect(reminder.first()).toBeVisible();
  }

  await visit(page, 'Overview');
  await expect(page.getByText(/^Your AI report is not saved yet/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('unsaved.png'), fullPage: true });
  await navigation(page).getByRole('button', { name: 'Lock journal' }).click();
  await expect(form(page).getByRole('heading', { name: 'Your AI report is not saved' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('lock.png') });
  await form(page).getByRole('button', { name: 'Open report' }).click();
  await expect(page.getByRole('heading', { name: 'AI review report' })).toBeVisible();
  await page.getByRole('button', { name: 'Save report' }).click();
  await expect(page.getByText('Saved to Trends.')).toBeVisible();
  await expect(reminder.filter({ visible: true })).toHaveCount(0);

  // The next review starts with the default again, and the saved report no longer asks.
  await visit(page, 'Overview');
  await expect(page.locator('#unsaved-report')).toBeHidden();
  await page.locator('#review').click();
  await page.getByRole('button', { name: 'Prepare photo preview' }).click();
  await expect(model).toHaveValue('gpt-6.2-sol');
  await navigation(page).getByRole('button', { name: 'Lock journal' }).click();
  await expect(page.getByRole('heading', { name: 'Unlock your journal' })).toBeVisible();
});

test('an unfinished question and its photo survive a refresh and a lock, unless the chat is temporary', async ({ page }, info) => {
  await createJournal(page);
  await checkIn(page, '2026-01-05');
  await visit(page, 'Chat');
  await expect(page.getByText(/^Clears when you lock or reload, with your unfinished question/)).toBeVisible();
  await question(page).fill('Temporary words');
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page).toHaveTitle('Hair Stills · Chat');
  await expect(question(page)).toHaveValue('');

  await temporary(page).click();
  await expect(temporary(page)).not.toBeChecked();
  await expect(page.getByText(/^Saved on this device as you go, with your unfinished question/)).toBeVisible();
  await page.getByRole('button', { name: 'Photos', exact: true }).click();
  await page.getByRole('dialog', { name: 'Photos' }).getByRole('checkbox').first().check();
  await page.getByRole('dialog', { name: 'Photos' }).getByRole('button', { name: 'Done' }).click();
  await question(page).fill('Is this area in focus?');
  await page.screenshot({ path: info.outputPath('question.png') });
  // A tighter crop is a choice about privacy, so it must come back with the photo.
  const review = page.getByRole('button', { name: 'Review before sending' });
  await review.click();
  await page.getByText('Adjust crop', { exact: true }).click();
  await page.getByLabel('Trim top').fill('10');
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(question(page)).toHaveValue('Is this area in focus?');
  await expect(page.getByRole('button', { name: /^Remove P1 / })).toBeVisible();
  await review.click();
  await page.getByText('Adjust crop', { exact: true }).click();
  await expect(page.getByLabel('Trim top')).toHaveValue('10');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await navigation(page).getByRole('button', { name: 'Lock journal' }).click();
  await unlock(page);
  await visit(page, 'Chat');
  await expect(question(page)).toHaveValue('Is this area in focus?');

  // Making it temporary removes the stored copy.
  await temporary(page).click();
  await page.waitForTimeout(600);
  await page.reload();
  await expect(temporary(page)).toBeVisible();
  await expect(question(page)).toHaveValue('');
});

test('photos, buttons and names line up when one side has more to say', async ({ page }, info) => {
  await createJournal(page);
  await checkIn(page, '2026-01-05', { hair: 'dry' });
  await checkIn(page, '2026-02-05', { hue: 120 });
  await visit(page, 'Overview');
  // A smaller copy adds words to one caption, which then wraps.
  await page.locator('.overview-photos button > span').first().evaluate(node => { node.textContent += ' · Smaller copy of this photo, opened on this device'; });
  await page.locator('.overview-photos img').first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('captions.png') });
  const photos = await page.locator('.overview-photos img').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect()).map(({ top, height }) => [Math.round(top), Math.round(height)]));
  expect(photos[0]).toEqual(photos[1]);

  await visit(page, 'Compare');
  await page.locator('#compare-layout, select').filter({ has: page.locator('option[value=split]') }).selectOption('split');
  const captions = page.locator('figcaption.compare-pair > .compare-caption');
  await expect(captions).toHaveCount(2);
  await captions.evaluateAll(nodes => nodes.forEach((node, index) => {
    if (!index) node.append(Object.assign(document.createElement('span'), { textContent: 'Earlier photo version from this check-in' }));
    node.append(Object.assign(document.createElement('button'), { textContent: 'Smaller copy · Get full photo' }));
  }));
  await captions.first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('split.png') });
  const bottoms = await captions.locator('button').evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().bottom)));
  expect(bottoms[0]).toBe(bottoms[1]);

  await navigation(page).getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('navigation', { name: 'Settings categories' }).getByRole('button', { name: 'Provider & model' }).click();
  const model = page.getByRole('combobox', { name: /^Model/ });
  await expect(model).toBeVisible();
  await page.screenshot({ path: info.outputPath('settings.png') });
  // The longest choice needs its own width plus the arrow.
  const room = await model.evaluate(node => {
    const style = getComputedStyle(node);
    const draw = document.createElement('canvas').getContext('2d');
    draw.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) -
      Math.max(...[...node.options].map(option => draw.measureText(option.text).width));
  });
  expect(room).toBeGreaterThanOrEqual(0);
});
