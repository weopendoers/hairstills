import { createJournal, expect, importPhotos, openSample, password, syntheticPhoto, test, visit } from './helpers.mjs';

const card = (page, name) => page.getByRole('region', { name, exact: true });
const period = page => page.locator('.tr-dates button').nth(1);
const internals = /\(pp\)|\bpp\b|Manual change|\d{4}-\d{2}-\d{2}|undefined/;

async function noOverflow(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
}

async function saveCheckIn(page, hue, angle) {
  await visit(page, 'Capture');
  if (angle) await page.getByRole('button', { name: angle, exact: true }).first().click();
  await importPhotos(page, [await syntheticPhoto(page, { hue })]);
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page).toHaveTitle('Hair Stills · Journal');
}

test('the sample answers how length changed without opening anything', async ({ page }) => {
  await openSample(page);
  await visit(page, 'Trends');
  const length = card(page, 'Hair length');
  await expect(length.getByText('53.1 cm', { exact: true })).toBeInViewport();
  await expect(length.getByText('+2.9 cm since Jul 8, 2025')).toBeInViewport();
  // The change matches the first and last bars, and every bar is visible at once.
  await expect(length.getByRole('button', { name: 'Jul 8, 2025 · 50.2 cm' })).toBeInViewport({ ratio: 1 });
  await expect(length.getByRole('button', { name: 'Jul 8, 2026 · 53.1 cm' })).toBeInViewport({ ratio: 1 });
  // Values stay on one line.
  const heights = await length.locator('.tr-area strong').evaluateAll(items => items.map(item => item.getBoundingClientRect().height));
  expect(Math.max(...heights)).toBeLessThan(26);
  expect(await page.locator('#main').innerText()).not.toMatch(internals);
  await noOverflow(page);
});

test('arrows move by the selected period, show new dates and stop at the ends', async ({ page }) => {
  await openSample(page);
  await visit(page, 'Trends');
  // The sample's first year has nothing before or after it.
  await expect(page.getByRole('button', { name: 'Previous year' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Next year' })).toBeDisabled();

  await page.getByRole('button', { name: '6M', exact: true }).click();
  await expect(period(page)).toHaveText('Jan 8, 2026 – Jul 8, 2026');
  const previous = page.getByRole('button', { name: 'Previous 6 months' });
  const next = page.getByRole('button', { name: 'Next 6 months' });
  await expect(next).toBeDisabled();
  await previous.click();
  await expect(period(page)).toHaveText('Jul 7, 2025 – Jan 7, 2026');
  await expect(card(page, 'Hair length').getByText('52.1 cm', { exact: true })).toBeVisible();
  await expect(card(page, 'Hair length').getByText('+1.9 cm since Jul 8, 2025')).toBeVisible();
  await expect(previous).toBeDisabled();
  await expect(period(page)).toBeFocused();
  // A shorter length keeps the same end date.
  await page.getByRole('button', { name: '3M', exact: true }).click();
  await expect(period(page)).toHaveText('Oct 7, 2025 – Jan 7, 2026');
  await page.getByRole('button', { name: '6M', exact: true }).click();
  await expect(period(page)).toHaveText('Jul 7, 2025 – Jan 7, 2026');
  await next.click();
  await expect(period(page)).toHaveText('Jan 8, 2026 – Jul 8, 2026');
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(page.getByRole('button', { name: /^(Previous|Next) / })).toHaveCount(0);
});

test('more topics hold every other reading and open it for editing', async ({ page }) => {
  await openSample(page);
  await visit(page, 'Trends');
  await page.getByText('More topics (6) · 3 with readings').click();
  await page.getByRole('button', { name: 'Flakes 2 readings' }).click();
  const heading = page.getByRole('heading', { name: 'Flakes', exact: true });
  await expect(heading).toBeInViewport();
  await page.getByRole('button', { name: /^Jul 8, 2026.*Not bothered/ }).click();
  await page.getByRole('button', { name: 'Edit reading' }).click();
  await page.getByLabel('Description').selectOption({ label: '3 · Somewhat bothered' });
  await page.getByRole('button', { name: 'Update reading' }).click();
  await expect(page.getByRole('button', { name: /^Jul 8, 2026.*Somewhat bothered/ })).toBeVisible();
  await noOverflow(page);
});

test('an empty journal starts in one screen and a length noted today reaches the chart', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Trends');
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
  await expect(page.locator('#main button:visible')).toHaveCount(2);
  await page.getByRole('button', { name: 'Note today’s length' }).click();
  await expect(page.getByText('Today has no photo yet.', { exact: false })).toBeVisible();
  await page.getByLabel('Length in centimeters').fill('14.5');
  await page.keyboard.press('Enter');
  await expect(page.getByText('14.5 cm', { exact: true })).toBeInViewport();

  // The reading survives leaving the page and joins the check-in once it has a photo.
  await visit(page, 'Overview');
  await visit(page, 'Trends');
  await expect(page.getByText('14.5 cm', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add a photo', exact: true }).click();
  await importPhotos(page, [await syntheticPhoto(page)]);
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page).toHaveTitle('Hair Stills · Journal');
  await visit(page, 'Trends');
  await expect(card(page, 'Hair length').getByText('14.5 cm', { exact: true })).toBeVisible();
  await expect(page.getByText('Noted today')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Also worth tracking' })).toBeVisible();
  await noOverflow(page);
});

test('a reading for a saved photo appears at once and no empty charts are drawn', async ({ page }) => {
  await createJournal(page);
  await saveCheckIn(page, 40);
  await visit(page, 'Trends');
  await expect(page.getByRole('heading', { name: 'Start with one topic' })).toBeVisible();
  await expect(page.locator('.tr-card')).toHaveCount(0);
  await expect(page.locator('.tr-starter')).toHaveCount(5);
  await page.getByRole('button', { name: 'Add a reading · Hair length' }).click();
  await page.getByLabel('Length in centimeters').fill('9');
  await page.getByRole('button', { name: 'Save reading' }).click();
  await expect(card(page, 'Hair length').getByText('9 cm', { exact: true })).toBeInViewport();
  await expect(page.locator('.tr-card')).toHaveCount(1);
  await expect(page.locator('.tr-starter')).toHaveCount(4);
  // A second Add never replaces today's value by default.
  await card(page, 'Hair length').getByRole('button', { name: 'Add a reading · Hair length' }).click();
  await expect(page.getByText('Today already has this reading.', { exact: false })).toBeVisible();
  await expect(page.getByRole('combobox', { name: /^Check-in/ })).toHaveValue('');
  await expect(page.getByLabel('Length in centimeters')).toBeDisabled();
});

test('a rating for a new photo shows at once and a second Add cannot replace it by default', async ({ page }) => {
  await createJournal(page);
  await saveCheckIn(page, 20, 'Top');
  await visit(page, 'Trends');
  await page.getByRole('button', { name: 'Add a reading · Thinning' }).click();
  await page.getByLabel('Description').selectOption({ label: '4 · Much scalp visible' });
  await page.getByRole('button', { name: 'Save reading' }).click();
  const thinning = card(page, 'Thinning');
  await expect(thinning.getByText('Much scalp visible', { exact: true })).toBeInViewport();
  await thinning.getByRole('button', { name: 'Say if hair was dry or wet' }).click();
  await page.getByRole('dialog').getByRole('combobox').selectOption('Dry');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(thinning.getByText('Much scalp visible', { exact: true })).toBeVisible();
  await expect(thinning.getByRole('button', { name: 'Say if hair was dry or wet' })).toHaveCount(0);
  await thinning.getByRole('button', { name: 'Add a reading · Thinning' }).click();
  await expect(page.getByText('Your latest top photo already has this rating.', { exact: false })).toBeVisible();
  await expect(page.getByRole('combobox', { name: /^Check-in/ })).toHaveValue('');
  await expect(page.getByLabel('Description')).toBeDisabled();
});

test('ratings with different hair conditions all stay on the chart until they can be compared', async ({ page }) => {
  await createJournal(page);
  await saveCheckIn(page, 20, 'Top');
  await visit(page, 'Trends');
  await page.getByRole('button', { name: 'Add a reading · Thinning' }).click();
  await page.getByLabel('Description').selectOption({ label: '4 · Much scalp visible' });
  await page.getByRole('button', { name: 'Save reading' }).click();
  await expect(page.getByRole('button', { name: 'Say if hair was dry or wet' })).toBeVisible();

  // An older photo of dry hair joins the journal.
  await visit(page, 'Capture');
  await page.getByRole('button', { name: 'Top', exact: true }).first().click();
  await importPhotos(page, [await syntheticPhoto(page, { hue: 80 })]);
  await page.locator('.capture-details > summary').click();
  await page.getByLabel('Date', { exact: true }).fill(await page.evaluate(() => new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10)));
  await page.getByLabel('Was your hair dry or wet?').selectOption('dry');
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page).toHaveTitle('Hair Stills · Journal');
  await visit(page, 'Trends');
  const thinning = card(page, 'Thinning');
  await thinning.getByRole('button', { name: 'Add a reading · Thinning' }).click();
  await page.getByRole('combobox', { name: /^Check-in/ }).selectOption({ index: 2 });
  await page.getByLabel('Description').selectOption({ index: 3 });
  await page.getByRole('button', { name: 'Save reading' }).click();
  // The latest rating leads. The older one stays beside it, marked as separate.
  await expect(thinning.locator('.tr-headline strong')).toHaveText('Much scalp visible');
  await expect(thinning.getByRole('button', { name: /Dry hair, not compared/ })).toBeVisible();
  await thinning.getByRole('button', { name: 'Say if hair was dry or wet' }).click();
  await page.getByRole('dialog').getByRole('combobox').selectOption('Dry');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(thinning.getByText(/^Was “/)).toBeVisible();
  await expect(thinning.getByText(/^Lighter bars/)).toHaveCount(0);
});

test('Part line can be rated on a Top photo, and reopens after a lock', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Capture');
  await page.locator('.capture-angle, .capture-angles button, [data-view="top"]').filter({ hasText: 'Top' }).first().click();
  await importPhotos(page, [await syntheticPhoto(page)]);
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page).toHaveTitle('Hair Stills · Journal');
  await visit(page, 'Trends');
  await page.getByRole('button', { name: /Add a reading/ }).first().click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Topic').selectOption({ label: 'Part line' });
  await form.getByLabel('Description').selectOption({ index: 2 });
  await expect(form.getByText(/ruler|same scale/)).toHaveCount(0);
  await form.getByRole('button', { name: 'Save reading' }).click();
  await expect(page.locator('main')).toContainText('Narrow scalp line');
  await page.getByRole('button', { name: 'Lock journal' }).click();
  await page.locator('#password').fill(password);
  await page.keyboard.press('Enter');
  await visit(page, 'Trends');
  await expect(page.locator('main')).toContainText('Narrow scalp line');
});

test('an event keeps the day it happened on the chart, in the journal and in Capture', async ({ page }, info) => {
  await createJournal(page);
  const dates = await page.evaluate(() => [40, 20].map(days => {
    const date = new Date(Date.now() - days * 86400000);
    const iso = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
    return { iso, text: new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' }).format(date) };
  }));
  await visit(page, 'Capture');
  await importPhotos(page, [await syntheticPhoto(page, { hue: 40 })]);
  await page.getByLabel('Date', { exact: true }).fill(dates[0].iso);
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page).toHaveTitle('Hair Stills · Journal');
  await saveCheckIn(page, 200);

  await visit(page, 'Trends');
  await page.getByRole('button', { name: 'Add a reading · Hair length' }).click();
  await page.getByLabel('Length in centimeters').fill('9');
  await page.getByRole('button', { name: 'Save reading' }).click();
  await page.getByText('Haircuts and other events', { exact: true }).click();
  await page.locator('details', { hasText: 'Haircuts and other events' }).getByRole('button', { name: 'Add event' }).click();
  await page.getByLabel('Date', { exact: true }).fill(dates[1].iso);
  await page.getByRole('dialog').getByRole('combobox').selectOption('routine');
  await page.getByLabel('Note (optional)').fill('New shampoo');
  await page.getByRole('button', { name: 'Save event' }).click();
  await expect(page.getByRole('button', { name: 'Routine or product change · ' + dates[1].text })).toBeVisible();
  const length = card(page, 'Hair length');
  await expect(length.locator('.tr-event-line')).toHaveCount(1);
  await expect(length.locator('.tr-mark')).toHaveCount(0);
  await expect(length.getByText(/: routine or product change$/)).toBeVisible();
  await length.scrollIntoViewIfNeeded();
  await noOverflow(page);

  // Another day gets its own line. It is removed again before the rest of the test.
  const events = page.locator('details', { hasText: 'Haircuts and other events' });
  const later = await page.evaluate(() => { const date = new Date(Date.now() - 5 * 86400000); return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-'); });
  await events.getByRole('button', { name: 'Add event' }).click();
  await page.getByLabel('Date', { exact: true }).fill(later);
  await page.getByRole('dialog').getByRole('combobox').selectOption('cut');
  await page.getByRole('button', { name: 'Save event' }).click();
  await expect(length.locator('.tr-event-line')).toHaveCount(2);
  const [left, right] = await length.locator('.tr-event-line').evaluateAll(lines => lines.map(line => line.getBoundingClientRect().left));
  expect(right - left).toBeGreaterThan(7);
  await events.getByRole('button', { name: /^Haircut · / }).click();
  await page.getByRole('button', { name: 'Remove event' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove event' }).last().click();
  await expect(length.locator('.tr-event-line')).toHaveCount(1);

  await visit(page, 'Journal');
  await expect(page.locator('.hm-event')).toHaveText('Routine or product change · ' + dates[1].text + 'New shampoo');
  // It stands on its own between the two check-ins around it.
  expect(await page.locator('#records > *').evaluateAll(rows => rows.map(row => row.tagName))).toEqual(['ARTICLE', 'P', 'ARTICLE']);
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('journal-event.png'), fullPage: true });

  // A corrected check-in date leaves the event where it was.
  await page.getByLabel(/^Check-in options/).last().click();
  await page.locator('details[open]').getByRole('button', { name: 'Edit', exact: true }).click();
  if (!await page.getByLabel('Event date').isVisible()) await page.getByText('Edit details', { exact: true }).click();
  await expect(page.getByLabel('Event date')).toHaveValue(dates[1].iso);
  await expect(page.getByLabel('Event note (optional)')).toHaveValue('New shampoo');
  // Typing a date digit by digit, including a day that starts with 0, keeps every digit.
  const typeDate = async text => {
    await page.getByLabel('Event date').focus();
    await page.getByLabel('Event date').press('ArrowLeft');
    await page.getByLabel('Event date').press('ArrowLeft');
    await page.keyboard.type(text, { delay: 30 });
  };
  const [year, month, day] = dates[1].iso.split('-');
  await typeDate('06012025');
  await expect(page.getByLabel('Event date')).toHaveValue('2025-06-01');
  // A year that is out of range is refused instead of saved.
  await typeDate('06010026');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page).toHaveTitle('Hair Stills · Capture');
  await typeDate(month + day + year);
  await expect(page.getByLabel('Event date')).toHaveValue(dates[1].iso);
  await page.getByLabel('Date', { exact: true }).fill(dates[1].iso.slice(0, 4) - 1 + '-01-05');
  await expect(page.getByLabel('Event date')).toHaveValue(dates[1].iso);
  await noOverflow(page);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('.hm-event')).toHaveText('Routine or product change · ' + dates[1].text + 'New shampoo');

  // Deleting that check-in says what happens to its events, and the dated one stays.
  await page.getByLabel(/^Check-in options/).last().click();
  await page.locator('details[open]').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('Routine or product change (' + dates[1].text + ') stays in your journal.')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByLabel(/^Check-in options/)).toHaveCount(1);
  await expect(page.locator('.hm-event')).toHaveText('Routine or product change · ' + dates[1].text + 'New shampoo');
  await page.getByLabel(/^Check-in options/).click();
  await page.locator('details[open]').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('This also deletes Routine or product change (' + dates[1].text + ').')).toBeVisible();
});

test('an older reading added later never leads as the current result', async ({ page }) => {
  await createJournal(page);
  for (const [date, hair, rating] of [['', 'dry', 'Distinct scalp band'], ['2026-01-10', '', 'Narrow scalp line']]) {
    await visit(page, 'Capture');
    await page.getByRole('button', { name: 'Top', exact: true }).first().click();
    await importPhotos(page, [await syntheticPhoto(page, { hue: hair ? 30 : 200 })]);
    if (date) await page.getByLabel('Date', { exact: true }).fill(date);
    if (hair) {
      await page.getByText('Add length or notes').click();
      await page.getByLabel('Was your hair dry or wet?').selectOption(hair);
    }
    await page.getByRole('button', { name: 'Save check-in' }).click();
    await expect(page).toHaveTitle('Hair Stills · Journal');
    await visit(page, 'Trends');
    await page.getByRole('button', { name: 'Add a reading', exact: true }).click();
    const form = page.getByRole('dialog');
    await form.getByLabel('Topic').selectOption({ label: 'Part line' });
    const checkIn = form.getByLabel('Check-in');
    if (date) await checkIn.selectOption(await checkIn.locator('option', { hasText: 'Jan 10' }).getAttribute('value'));
    const description = form.getByLabel('Description');
    await description.selectOption(await description.locator('option', { hasText: rating }).getAttribute('value'));
    await page.getByRole('button', { name: 'Save reading' }).click();
    await expect(form).toBeHidden();
  }
  await expect(card(page, 'Part line').getByRole('button', { name: /Jan 10, 2026/ }).first()).toBeVisible();
  await expect(card(page, 'Part line').locator('.tr-headline strong')).toHaveText('Distinct scalp band');
});

test('a date with a length for another area says so, and event lines stay off the labels', async ({ page }, info) => {
  await createJournal(page);
  const lengths = [['2026-05-01', 'Overall', '31.5'], ['2026-06-01', 'Overall', '32'], ['2026-07-01', 'Back', '20'], ['2026-08-01', '', '']];
  for (const [index, [date, area, value]] of lengths.entries()) {
    await visit(page, 'Capture');
    await importPhotos(page, [await syntheticPhoto(page, { hue: index * 70 })]);
    await page.getByLabel('Date', { exact: true }).fill(date);
    const length = page.getByLabel(/Hair length/);
    if (!await length.isVisible()) await page.locator('details', { has: length }).last().locator('summary').first().click();
    if (area) {
      await page.getByLabel('Measured at').selectOption({ label: area });
      await length.fill(value);
    }
    await page.getByRole('button', { name: 'Save check-in' }).click();
    await expect(page).toHaveTitle('Hair Stills · Journal');
  }
  await visit(page, 'Trends');
  await page.getByRole('button', { name: 'All', exact: true }).click();
  const length = card(page, 'Hair length');
  const other = length.getByRole('button', { name: /Add reading · 20 cm under Back/ });
  await expect(other.locator('strong')).toHaveText('Other area');
  await expect(length.getByText('Jul 1 has 20 cm under Back. Lengths of different areas are not compared.')).toBeVisible();
  await expect(length.locator('.tr-column strong').last()).toHaveText('+ Add');

  const events = page.locator('details', { hasText: 'Haircuts and other events' });
  await events.locator('summary').first().click();
  for (const date of ['2026-06-29', '2026-07-05', '2026-07-30']) {
    await events.getByRole('button', { name: 'Add event' }).click();
    await page.getByLabel('Date', { exact: true }).fill(date);
    await page.getByRole('dialog').getByRole('combobox').selectOption({ label: 'Haircut' });
    await page.getByRole('button', { name: 'Save event' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await expect(length.locator('.tr-event-line')).toHaveCount(3);
  await length.scrollIntoViewIfNeeded();
  // Where a line and a label meet, the label is on top.
  const layers = await length.locator('.tr-column').evaluateAll(columns => {
    const lines = columns.flatMap(column => [...column.querySelectorAll('.tr-event-line')]);
    return columns.map(column => {
      const label = column.querySelector('.tr-area strong');
      const box = label.getBoundingClientRect();
      return lines.filter(line => {
        const { left, right } = line.getBoundingClientRect();
        if (right <= box.left || left >= box.right) return false;
        line.style.pointerEvents = 'auto';
        const top = document.elementFromPoint((left + right) / 2, (box.top + box.bottom) / 2);
        line.style.pointerEvents = '';
        return top === line;
      }).length;
    });
  });
  expect(layers).toEqual([0, 0, 0, 0]);
  await noOverflow(page);
  await length.screenshot({ path: info.outputPath('areas.png') });
});

test('an older journal keeps every reading in reach under its own name', async ({ page }, info) => {
  await page.goto('./');
  const files = await Promise.all([40, 140].map(async hue => (await syntheticPhoto(page, { hue })).buffer.toString('base64')));
  await page.evaluate(async ({ files, password }) => {
    const [{ create }, { emptyJournal, uid }] = await Promise.all([import('/vault.mjs'), import('/shared.mjs')]);
    const journal = emptyJournal();
    journal.prefs.favorites = ['32', '02', '25'];
    journal.sessions = ['2026-01-08', '2026-07-08'].map((date, i) => {
      const photo = () => ({ id: uid(), blob: new Blob([Uint8Array.from(atob(files[i]), char => char.charCodeAt(0))], { type: 'image/jpeg' }) });
      return { id: uid(), created: i + 1, date, notes: '', condition: 'dry', photos: { top: photo(), front: photo() },
        observations: [['32', '', 30 + i * 2.5], ['02', 'top', 1 + i], ['01', 'top', 2 + i], ['06', 'front', 2], ['25', '', i]]
          .map(([metric, view, value]) => ({ metric, view, value })) };
    });
    (await create(password, journal)).close();
  }, { files, password });
  await page.reload();
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  // Ratings stand on their check-in, with the photo they belong to, and search finds them.
  await visit(page, 'Journal');
  const [latest] = await page.locator('.hm-record').all();
  await expect(latest.getByRole('list', { name: 'Ratings' })).toContainText('Volume Some volume · Front');
  await latest.getByRole('button', { name: 'Front' }).click();
  await expect(page.locator('.hm-gallery')).toContainText('Volume: Some volume');
  await page.locator('.hm-gallery').getByRole('button', { name: 'Close', exact: true }).click();
  await page.screenshot({ path: info.outputPath('journal-ratings.png'), fullPage: true });
  await page.locator('summary[aria-label^="Search"]').click();
  await page.getByLabel('Search journal').fill('volume');
  await expect(page.locator('#match-count')).toHaveText('2 of 2 check-ins');
  await visit(page, 'Trends');
  // A cut topic that someone follows keeps its card.
  await expect(card(page, 'Scalp oiliness')).toBeVisible();
  await page.getByText('Earlier topics (1)').click();
  await page.getByRole('button', { name: 'Volume 2 readings' }).click();
  await expect(page.locator('.hm-insights-detail .hm-insights-point')).toHaveCount(2);
  await expect(page.locator('.hm-insights-detail').getByRole('button', { name: 'Add a reading' })).toHaveCount(0);
  await card(page, 'Thinning').getByRole('button', { name: 'View readings' }).click();
  await page.locator('.hm-insights-detail').getByRole('button', { name: 'Apparent density · 2 readings' }).click();
  await expect(page.locator('.hm-insights-detail').getByRole('heading', { name: 'Apparent density' })).toBeVisible();
  await noOverflow(page);
});

test('a long chart opens on its newest reading and says how many dates are out of sight', async ({ page }, info) => {
  await page.goto('./');
  const file = (await syntheticPhoto(page, { hue: 40 })).buffer.toString('base64');
  await page.evaluate(async ({ file, password }) => {
    const [{ create }, { emptyJournal, uid }] = await Promise.all([import('/vault.mjs'), import('/shared.mjs')]);
    const journal = emptyJournal();
    journal.prefs.favorites = ['32', '08', '02'];
    journal.sessions = Array.from({ length: 14 }, (_, i) => {
      const photo = () => ({ id: uid(), blob: new Blob([Uint8Array.from(atob(file), char => char.charCodeAt(0))], { type: 'image/jpeg' }) });
      return { id: uid(), created: i + 1, date: '2026-0' + (3 + Math.floor(i / 4)) + '-' + (i % 4 * 7 + 1 + '').padStart(2, '0'), notes: '',
        condition: i === 12 ? 'wet' : 'dry', photos: { front: photo(), ...(i < 2 ? { top: photo() } : {}) },
        observations: [{ metric: '32', view: i ? 'back' : '', value: 30 + i }, ...(i < 2 ? [{ metric: '02', view: 'top', value: i }, { metric: '08', view: 'front', value: i }] : [])] };
    });
    (await create(password, journal)).close();
  }, { file, password });
  await page.reload();
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await visit(page, 'Trends');
  const thinning = card(page, 'Thinning');
  // Two readings long ago must not open as an empty chart.
  await thinning.scrollIntoViewIfNeeded();
  await expect(thinning.locator('.tr-bar').first()).toBeInViewport();
  await expect(thinning.getByText('No photo').first()).toBeVisible();
  const length = card(page, 'Hair length');
  if (info.project.name === 'phone') {
    await expect(length.getByRole('button', { name: /^‹ \d+ dates earlier$/ })).toBeVisible();
    await expect(length.getByRole('button', { name: 'Latest date' })).toBeDisabled();
    await length.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('long.png') });
    // Turning the phone keeps the newest reading in view.
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(length.getByRole('button', { name: 'Latest date' })).toBeDisabled();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(length.getByRole('button', { name: 'Latest date' })).toBeDisabled();
    while (await length.getByRole('button', { name: /earlier$/ }).count()) {
      await length.getByRole('button', { name: /earlier$/ }).click();
      await page.waitForTimeout(600);
    }
    await expect(length.getByRole('button', { name: 'First date' })).toBeDisabled();
    await expect(length.getByRole('button', { name: /later ›$/ })).toBeEnabled();
  } else await page.screenshot({ path: info.outputPath('long.png') });
  await noOverflow(page);
  // The general form starts on the area this person measures.
  await page.getByRole('button', { name: 'Add a reading', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('combobox', { name: /^Area/ })).toHaveValue('back');
});

test('Dry or frizzy hair takes how dry it feels or the frizz a photo shows', async ({ page }, info) => {
  await openSample(page);
  await visit(page, 'Trends');
  await page.getByRole('button', { name: 'Add a reading', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Topic').selectOption({ label: 'Dry or frizzy hair' });
  await expect(form.getByLabel('Description')).toContainText('Somewhat dry');
  await form.getByLabel('What do you want to note?').selectOption({ label: 'Frizz in a photo' });
  await expect(form.getByLabel('Topic').locator('option:checked')).toHaveText('Dry or frizzy hair');
  await expect(form.getByLabel('Description')).toContainText('Stray hairs in places');
  await page.screenshot({ path: info.outputPath('frizz.png') });
  await form.getByLabel('Description').selectOption({ label: '3 · Stray hairs in places' });
  await form.getByRole('button', { name: 'Save reading' }).click();
  await expect(page.locator('#toast')).toHaveText(/^Frizz saved for [A-Z][a-z]{2} \d+, \d{4}: Stray hairs in places\.$/);
  await expect(page.locator('main')).toContainText('Stray hairs in places');
});

test('wash day is kept as an event, on a day without a photo', async ({ page }) => {
  await openSample(page);
  await visit(page, 'Trends');
  await page.locator('details > summary', { hasText: 'Haircuts and other events' }).click();
  await page.locator('details', { hasText: 'Haircuts and other events' }).getByRole('button', { name: 'Add event' }).click();
  const form = page.getByRole('dialog');
  await expect(form.getByText(/^For wash day, shedding or an itchy scalp/)).toBeVisible();
  await form.getByLabel('Date', { exact: true }).fill('2026-06-10');
  await form.getByRole('combobox').selectOption({ label: 'Other event' });
  await form.getByLabel('Note (optional)').fill('Wash day');
  await form.getByRole('button', { name: 'Save event' }).click();
  await visit(page, 'Journal');
  await expect(page.locator('.hm-event-day')).toContainText(['Wash day']);
});
