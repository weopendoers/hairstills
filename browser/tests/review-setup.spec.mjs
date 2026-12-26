import { reviewReply } from '../mock-provider.mjs';
import { expect, password, syntheticPhoto, test, visit } from './helpers.mjs';

// Writes a fictional journal with the app's own code. Equal hues give equal files.
async function journal(page, rows) {
  await page.goto('./');
  const files = {};
  for (const { photos } of rows) for (const hue of Object.values(photos))
    files[hue] ??= (await syntheticPhoto(page, { hue, width: 450, height: 600 })).buffer.toString('base64');
  await page.evaluate(async ({ rows, files, password }) => {
    const [{ create }, { emptyJournal, uid }] = await Promise.all([import('/vault.mjs'), import('/shared.mjs')]);
    const journal = emptyJournal();
    const photo = hue => ({ id: uid(), blob: new Blob([Uint8Array.from(atob(files[hue]), char => char.charCodeAt(0))], { type: 'image/jpeg' }) });
    journal.sessions = rows.map(({ date, condition = 'dry', photos }, index) => ({ id: uid(), created: index + 1, date, notes: '', condition,
      photos: Object.fromEntries(Object.entries(photos).map(([view, hue]) => [view, photo(hue)])) }));
    (await create(password, journal)).close();
  }, { rows, files, password });
  await page.reload();
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(page).toHaveTitle('Hair Stills · Overview');
}

const prepare = page => page.getByRole('button', { name: 'Prepare photo preview' });

test('the same photo on two dates is named before a review and in Compare', async ({ page }, info) => {
  await journal(page, [
    { date: '2026-01-08', photos: { front: 20 } },
    { date: '2026-04-08', photos: { front: 200 } },
    { date: '2026-06-08', photos: { front: 90 } },
    { date: '2026-07-08', photos: { front: 90 } },
  ]);
  await page.locator('#review').click();
  await expect(page.getByText('Jun 8, 2026 and Jul 8, 2026 show the same photo · Front.')).toBeVisible();
  await expect(page.getByText('finds no change and still costs a request')).toBeVisible();
  await expect(prepare(page)).not.toHaveClass(/primary/);
  await page.screenshot({ path: info.outputPath('warned.png'), fullPage: true });
  await page.getByRole('button', { name: 'Use Apr 8, 2026 instead of Jul 8, 2026' }).click();
  await expect(page.getByText(/show the same photo/)).toHaveCount(0);
  await expect(page.locator('.ai-fold').first()).toContainText('Apr 8, 2026 and Jun 8, 2026');
  await expect(prepare(page)).toHaveClass(/primary/);
  await visit(page, 'Compare');
  await expect(page.getByText('Jun 8, 2026 and Jul 8, 2026 show the same photo · Front. Choose another date to see a change.')).toBeVisible();
  await expect(page.locator('.compare-page img').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: info.outputPath('compare.png') });
});

test('an angle or hair condition that cannot be compared gets a better choice', async ({ page }, info) => {
  await journal(page, [
    { date: '2026-01-08', photos: { front: 20, crown: 40 } },
    { date: '2026-04-08', condition: 'wet', photos: { front: 200, crown: 60 } },
    { date: '2026-07-08', photos: { front: 90 } },
  ]);
  await page.locator('#review').click();
  for (const title of ['Check-ins', 'Angles']) {
    const fold = page.locator('.ai-fold').filter({ has: page.getByRole('heading', { name: title }) });
    if (!await fold.evaluate(node => node.open)) await fold.locator('summary').first().click();
  }
  const date = name => page.getByRole('checkbox', { name: new RegExp('^' + name + ' ·') });
  await date('Apr 8, 2026').check();
  await date('Jul 8, 2026').check();
  await date('Jan 8, 2026').uncheck();
  await expect(page.getByRole('heading', { name: 'Hair was not equally dry' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('conditions.png'), fullPage: true });
  await page.getByRole('button', { name: 'Use Jan 8, 2026 instead of Apr 8, 2026' }).click();
  await expect(page.getByRole('heading', { name: 'Hair was not equally dry' })).toHaveCount(0);
  await page.getByRole('checkbox', { name: /^Crown ·/ }).check();
  await expect(page.getByText('Crown cannot be compared. It has no photo on Jul 8, 2026.')).toBeVisible();
  await page.getByRole('button', { name: 'Leave out Crown' }).click();
  await expect(page.getByText(/cannot be compared/)).toHaveCount(0);
  await expect(prepare(page)).toHaveClass(/primary/);
});

test('the review setup is short and lists unusable topics on one line', async ({ page }, info) => {
  await journal(page, [
    { date: '2026-01-08', photos: { front: 20 } },
    { date: '2026-07-08', photos: { front: 90 } },
  ]);
  await page.locator('#review').click();
  await expect(prepare(page)).toBeVisible();
  await page.screenshot({ path: info.outputPath('setup.png'), fullPage: true });
  await expect(page.getByText('Different angle needed')).toHaveCount(0);
  const observations = page.locator('.ai-fold').filter({ has: page.getByRole('heading', { name: 'Topics' }) });
  await observations.locator('summary').first().click();
  await expect(page.getByText(/^\d+ topics need another angle$/)).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('topics.png'), fullPage: true });
  // The next step is reachable with little scrolling.
  await observations.locator('summary').first().click();
  const { bottom, height } = await prepare(page).evaluate(node => ({
    bottom: node.getBoundingClientRect().bottom + scrollY, height: innerHeight }));
  expect(bottom).toBeLessThan(height * 1.25);
});

test('questions about several findings appear once in the report', async ({ page }, info) => {
  await journal(page, [
    { date: '2026-01-08', photos: { front: 20, crown: 40 } },
    { date: '2026-07-08', photos: { front: 90, crown: 150 } },
  ]);
  await page.route('https://api.openai.com/**', route => {
    const reply = reviewReply(route.request().postDataJSON());
    const [content] = reply.output[0].content;
    const { findings } = JSON.parse(content.text);
    // Two findings with different limits, so they stay apart in the report.
    Object.assign(findings[0], { comparability: 'limited', issues: ['framing'], uncertainty: 'moderate' });
    Object.assign(findings.at(-1), { outcome: 'cannot_assess', comparability: 'unusable', uncertainty: 'high', issues: ['focus'] });
    content.text = JSON.stringify({ findings });
    return route.fulfill({ json: reply, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.locator('#review').click();
  await page.locator('.ai-fold').nth(1).locator('summary').first().click();
  await page.getByRole('checkbox', { name: /^Crown ·/ }).check();
  await prepare(page).click();
  await page.getByLabel(/project key/i).fill('sk-test-0123456789abcdefghijklmnop');
  await page.getByRole('button', { name: 'Send for analysis' }).click();
  await expect(page.getByRole('heading', { name: 'AI review report' })).toBeVisible();
  await expect(page.locator('.ai-finding').nth(1)).toBeVisible();
  await expect(page.getByText('Questions before a retake')).toHaveCount(1);
  await expect(page.getByText(/^Answer optional questions/)).toHaveCount(1);
  await page.getByText('Questions before a retake').click();
  await page.getByText('Answer optional questions').click();
  await expect(page.getByRole('button', { name: 'Capture Front in a new check-in' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Capture Crown in a new check-in' })).toBeVisible();
  await expect(page.getByLabel(/same area photographed/)).toBeVisible();
  await page.getByRole('combobox', { name: /^Finding/ }).selectOption({ index: 1 });
  await page.getByLabel('Is the area sharp enough to inspect in the preview?').selectOption('clear');
  await page.screenshot({ path: info.outputPath('questions.png'), fullPage: true });
  await page.getByRole('button', { name: 'Prepare follow-up preview' }).click();
  await expect(page.getByText('Is the area sharp enough to inspect in the preview? Area looks sharp')).toBeVisible();
});

test('a review folds models and prices, keeps the cost by the send button, and shows its photos in pairs', async ({ page }) => {
  await journal(page, [
    { date: '2026-01-08', photos: { front: 20, crown: 40 } },
    { date: '2026-07-08', photos: { front: 90, crown: 150 } },
  ]);
  await page.route('https://api.openai.com/**', route =>
    route.fulfill({ json: reviewReply(route.request().postDataJSON()), headers: { 'Access-Control-Allow-Origin': '*' } }));
  await page.locator('#review').click();
  await page.locator('.ai-fold').nth(1).locator('summary').first().click();
  await page.getByRole('checkbox', { name: /^Crown ·/ }).check();
  await prepare(page).click();
  await page.getByLabel(/project key/i).fill('sk-test-0123456789abcdefghijklmnop');
  await expect(page.getByText(/^Costs up to about \$[\d.]+ with GPT 6\.2 Sol on your OpenAI account\.$/)).toBeVisible();
  await expect(page.getByText(/OpenAI may still keep data under its API policies/)).toBeVisible();
  await expect(page.getByRole('combobox', { name: /^Model/ })).toBeHidden();
  await page.getByText('Model and prices · GPT 6.2 Sol').click();
  await expect(page.getByRole('combobox', { name: /^Model/ })).toHaveValue('gpt-6.2-sol');
  await expect(page.getByText(/about 750,000 words cost \$2\.00 to send .* and \$10\.00 in replies/)).toBeVisible();
  await page.getByRole('button', { name: 'Send for analysis' }).click();
  await expect(page.getByRole('heading', { name: 'Front · Hairline' })).toBeVisible();
  const [first, second] = await Promise.all([0, 1].map(index => page.locator('.ai-photo').nth(index).boundingBox()));
  expect(Math.abs(first.y - second.y)).toBeLessThan(2);
  await page.getByText(/^Not covered by this report/).click();
  await expect(page.getByText(/^Exact scales in this report: .*Temple contour/)).toBeVisible();
});

test('a finding says less of what, and a Back photo counts for Thinning everywhere', async ({ page }, info) => {
  await journal(page, [
    { date: '2026-07-05', photos: { back: 20 } },
    { date: '2026-07-25', photos: { back: 200 } },
  ]);
  await page.route('https://api.openai.com/**', route => {
    const reply = reviewReply(route.request().postDataJSON());
    const content = reply.output[0].content[0];
    const { findings } = JSON.parse(content.text);
    content.text = JSON.stringify({ findings: findings.map(item => ({ ...item, outcome: 'possibly_less' })) });
    return route.fulfill({ json: reply, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.locator('#review').click();
  await expect(page.getByText('The AI looks at Thinning (Back) in 2 photos.')).toBeVisible();
  await page.screenshot({ path: info.outputPath('setup.png'), fullPage: true });
  await prepare(page).click();
  await page.getByLabel(/project key/i).fill('sk-test-0123456789abcdefghijklmnop');
  await page.getByRole('button', { name: 'Send for analysis' }).click();
  await expect(page.locator('.ai-summary')).toHaveText('Possibly less visible scalp in the later photo (Thinning).');
  await page.screenshot({ path: info.outputPath('report.png'), fullPage: true });
  await page.getByRole('button', { name: 'Save report' }).click();
  await expect(page.getByText('Saved to Trends.')).toBeVisible();
  await visit(page, 'Trends');
  await expect(page.getByRole('region', { name: 'Thinning', exact: true })).toContainText('Possibly less visible scalp');
  await page.locator('summary', { hasText: 'Month by month' }).click();
  await page.getByText('Readings and comparisons (1)').click();
  await expect(page.locator('.hm-insights-month').getByText('Possibly less visible scalp', { exact: true })).toBeVisible();
  await expect(page.getByText(/Thinning · Possibly/)).toHaveCount(0);
  // The same photo takes a rating of your own for the same topic.
  await page.getByRole('button', { name: 'Add a reading · Thinning' }).click();
  await expect(page.getByLabel('Description')).toBeEnabled();
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();
  await page.screenshot({ path: info.outputPath('trends.png'), fullPage: true });
  await visit(page, 'Overview');
  await expect(page.locator('.reading-list')).toContainText('Possibly less visible scalp');
  await page.locator('.reading-list').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('overview.png'), fullPage: true });
});
