import { expect, openSample, test, visit } from './helpers.mjs';

test.use({ actionTimeout: 5_000 });

const isPhone = info => info.project.name === 'phone';
const zoomLevel = surface => surface.evaluate(node => Number(node.style.getPropertyValue('--zoom') || 1));
const pan = surface => surface.evaluate(node => ['x', 'y'].map(axis => parseFloat(node.style.getPropertyValue('--zoom-' + axis)) || 0));
const placement = locator => locator.evaluate(img => {
  const { a, e, f } = new DOMMatrix(getComputedStyle(img).transform);
  return [a, e, f].map(value => Math.round(value * 10) / 10);
});

// CDP delivers trusted touches through the browser's own scroll and gesture arbitration.
async function touch(page, run) {
  const session = await page.context().newCDPSession(page);
  const send = (type, points) => session.send('Input.dispatchTouchEvent', {
    type, touchPoints: points.map(([x, y], id) => ({ x, y, id })),
  });
  await run(send);
  await session.detach();
}

async function fingers(page, from, to, steps = 12) {
  await touch(page, async send => {
    await send('touchStart', from);
    for (let i = 1; i <= steps; i++) {
      await send('touchMove', from.map(([x, y], n) => [x + (to[n][0] - x) * i / steps, y + (to[n][1] - y) * i / steps]));
      await page.waitForTimeout(12);
    }
    await send('touchEnd', []);
  });
}

async function drag(page, info, from, to) {
  if (isPhone(info)) return fingers(page, [from], [to]);
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 8 });
  await page.mouse.up();
}

async function doubleTap(page, info, x, y) {
  if (!isPhone(info)) return page.mouse.dblclick(x, y);
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
}

// Zooms around a point halfway between the given fractions of one photo.
async function zoomWithGesture(page, info, frame) {
  const box = await frame.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  if (isPhone(info)) return fingers(page, [[x - 20, y - 15], [x + 20, y + 15]], [[x - 55, y - 40], [x + 55, y + 40]]);
  await page.mouse.move(x, y);
  await page.keyboard.down('Control');
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -20);
  await page.keyboard.up('Control');
}

async function openPair(page, mode) {
  await openSample(page);
  await visit(page, 'Compare');
  await expect(page).toHaveTitle('Hair Stills · Compare');
  if (mode) await page.getByLabel('View mode').selectOption(mode);
}

test('the split divider follows a finger or mouse on the photo and the keyboard slider', async ({ page }, info) => {
  await openPair(page, 'split');
  const stage = page.locator('.compare-split-stage').first();
  await stage.evaluate(node => node.scrollIntoView({ block: 'center' }));
  const box = await stage.boundingBox();
  const slider = page.getByRole('slider', { name: 'Divider' });
  const y = box.y + box.height * .3;
  for (const [from, to] of [[.5, .8], [.2, .35]]) {
    await drag(page, info, [box.x + box.width * from, y], [box.x + box.width * to, y + 8]);
    const line = await stage.locator('.compare-split-divider').boundingBox();
    expect(Math.abs(line.x + line.width / 2 - box.x - box.width * to)).toBeLessThan(5);
    expect(Math.abs(Number(await slider.inputValue()) - to * 100)).toBeLessThanOrEqual(2);
  }
  expect((await stage.boundingBox()).y, 'dragging the divider leaves the page in place').toBeCloseTo(box.y, 0);
  const before = Number(await slider.inputValue());
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue(String(before + 1));
});

test('zoomed split photos pan while the divider still moves', async ({ page }, info) => {
  await openPair(page, 'split');
  const stage = page.locator('.compare-split-stage').first();
  await stage.evaluate(node => node.scrollIntoView({ block: 'center' }));
  await zoomWithGesture(page, info, stage);
  const results = page.locator('.compare-results');
  const slider = page.getByRole('slider', { name: 'Divider' });
  expect(await zoomLevel(results)).toBeGreaterThan(1.5);
  const box = await stage.boundingBox();
  const before = await pan(results);
  await drag(page, info, [box.x + box.width * .8, box.y + 80], [box.x + box.width * .7, box.y + 110]);
  expect((await pan(results))[0]).toBeLessThan(before[0]);
  await expect(slider).toHaveValue('50');
  const after = await pan(results);
  await drag(page, info, [box.x + box.width * .5, box.y + 80], [box.x + box.width * .25, box.y + 80]);
  expect(await pan(results)).toEqual(after);
  expect(Math.abs(Number(await slider.inputValue()) - 25)).toBeLessThanOrEqual(2);
});

test('paired photos zoom and pan together, then return to the full photo', async ({ page }, info) => {
  await openPair(page);
  const results = page.locator('.compare-results');
  const frames = results.locator('.compare-viewport:has(img)');
  await frames.first().evaluate(node => node.scrollIntoView({ block: 'center' }));
  const pair = [frames.nth(0).locator('img'), frames.nth(1).locator('img')];
  await zoomWithGesture(page, info, frames.nth(1));
  expect(await zoomLevel(results)).toBeGreaterThan(1.5);
  const box = await frames.first().boundingBox();
  await drag(page, info, [box.x + 90, box.y + 90], [box.x + 60, box.y + 60]);
  const [first, second] = [await placement(pair[0]), await placement(pair[1])];
  expect(first).toEqual(second);
  expect(first[1]).toBeLessThan(0);
  expect(first[2]).toBeLessThan(0);
  const reset = page.getByRole('button', { name: 'Full photo' });
  await expect(reset).toBeInViewport();
  await reset.click();
  expect(await zoomLevel(results)).toBe(1);
  await expect(reset).toBeHidden();

  await frames.first().evaluate(node => node.scrollIntoView({ block: 'center' }));
  const at = await frames.first().boundingBox();
  await doubleTap(page, info, at.x + at.width * .25, at.y + at.height * .25);
  expect(await zoomLevel(results)).toBeGreaterThan(1.5);
  const [x, y] = await pan(results);
  expect(x, 'the tapped spot stays under the finger').toBeGreaterThan(10);
  expect(y).toBeGreaterThan(10);
  // Wait out the double-tap window so the next pair is a separate gesture.
  await page.waitForTimeout(400);
  await doubleTap(page, info, at.x + 40, at.y + 40);
  expect(await zoomLevel(results)).toBe(1);
});

test('zoom buttons and arrow keys reach the same controls without a pointer gesture', async ({ page }) => {
  await openPair(page);
  const results = page.locator('.compare-results');
  await page.getByRole('button', { name: 'Zoom in' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  expect(await zoomLevel(results)).toBeGreaterThan(2);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  const [x, y] = await pan(results);
  expect(x).toBeLessThan(0);
  expect(y).toBeLessThan(0);
  await page.keyboard.press('0');
  expect(await zoomLevel(results)).toBe(1);
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeFocused();
});

test('a finger or wheel starting on an unzoomed photo scrolls the page', async ({ page }, info) => {
  await openPair(page, 'split');
  const results = page.locator('.compare-results');
  for (const mode of ['split', 'pairs']) {
    await page.getByLabel('View mode').selectOption(mode);
    await page.evaluate(() => scrollTo(0, 0));
    const box = await results.locator('.compare-viewport:has(img)').first().boundingBox();
    const x = box.x + box.width / 2, y = box.y + Math.min(box.height, 300) - 20;
    if (isPhone(info)) await fingers(page, [[x, y]], [[x + 6, y - 180]]);
    else {
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, 180);
    }
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(90);
    expect(await zoomLevel(results)).toBe(1);
  }
});

test('manual alignment and export still work with zoom', async ({ page }) => {
  await openPair(page, 'split');
  await page.locator('.compare-alignment summary').first().click();
  const align = page.locator('.compare-alignment').first();
  await align.getByRole('slider', { name: 'Left / right' }).fill('20');
  await expect(align).toBeInViewport({ ratio: 1 });
  await expect(align.locator('summary')).toContainText('Adjusted');
  await visit(page, 'Journal');
  await visit(page, 'Compare');
  await expect(page.getByLabel('View mode')).toHaveValue('split');
  await expect(align.locator('summary')).toContainText('Adjusted');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const images = page.locator('.compare-split-stage').first().locator('img');
  await expect.poll(async () => (await placement(images.nth(0)))[1]).toBeGreaterThan(0);
  await expect.poll(async () => (await placement(images.nth(1)))[1]).toBe(0);
  await page.getByRole('button', { name: 'Export comparison' }).click();
  await page.getByLabel('Include reduced photo copies').check();
  await expect(page.locator('.compare-sheet img').first()).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download with photos' }).click();
  expect((await download).suggestedFilename()).toBe('Hair-Stills-comparison.html');
});

test('an enlarged journal photo zooms, pans and swipes without mixing them up', async ({ page }, info) => {
  await openSample(page);
  await visit(page, 'Journal');
  await page.locator('#records .hm-thumb').first().click();
  const gallery = page.getByRole('dialog');
  const stage = gallery.locator('.gallery-stage');
  const status = gallery.getByText(/ · \d of \d$/);
  await expect(status).toContainText('1 of ');
  const box = await stage.boundingBox();
  const middle = [box.x + box.width / 2, box.y + box.height / 2];

  await zoomWithGesture(page, info, stage);
  expect(await zoomLevel(stage)).toBeGreaterThan(1.5);
  await drag(page, info, middle, [middle[0] - 100, middle[1] + 5]);
  expect((await pan(stage))[0]).toBeLessThan(0);
  await expect(status).toContainText('1 of ');
  await gallery.getByRole('button', { name: 'Full photo' }).click();
  expect(await zoomLevel(stage)).toBe(1);

  if (isPhone(info)) await fingers(page, [middle], [[middle[0] - 120, middle[1] + 5]]);
  else await page.keyboard.press('ArrowRight');
  await expect(status).toContainText('2 of ');
  await doubleTap(page, info, ...middle);
  expect(await zoomLevel(stage)).toBeGreaterThan(1.5);
  await gallery.getByRole('button', { name: 'Previous photo' }).click();
  await expect(status).toContainText('1 of ');
  expect(await zoomLevel(stage), 'each photo opens in full').toBe(1);
  await gallery.getByRole('button', { name: 'Close' }).click();
  await expect(gallery).toBeHidden();
});

test('zooming keeps the first pair on screen and in place', async ({ page }) => {
  await openPair(page);
  const first = page.locator('.compare-viewport').first();
  const before = await first.boundingBox();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(first).toBeInViewport({ ratio: .95 });
  expect(Math.abs((await first.boundingBox()).y - before.y), 'photos stay in place').toBeLessThan(1);
});

test('the timeline plays from the first date to the last', async ({ page }) => {
  await openPair(page, 'timeline');
  const date = page.getByRole('slider', { name: 'Timeline date' });
  await expect(date).toHaveAttribute('aria-valuetext', 'Jan 8, 2026');
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(date).toHaveAttribute('aria-valuetext', 'Jul 8, 2026', { timeout: 4000 });
  await expect(page.locator('.compare-results img').first()).toHaveAttribute('alt', /Jul 8, 2026/);
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
});

test('the whole split photo and its alignment fit a desktop screen', async ({ page }, info) => {
  test.skip(isPhone(info));
  await openPair(page, 'split');
  await expect(page.locator('.compare-split-stage').first()).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.compare-alignment summary').first()).toBeInViewport({ ratio: 1 });
});

test('returning to the full photo keeps the place on the page', async ({ page }) => {
  await openPair(page);
  const results = page.locator('.compare-results');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await results.locator('.compare-angle').nth(2).evaluate(node => node.scrollIntoView({ block: 'center' }));
  const before = await page.evaluate(() => scrollY);
  expect(before).toBeGreaterThan(200);
  await page.getByRole('button', { name: 'Full photo' }).click();
  expect(await zoomLevel(results)).toBe(1);
  expect(await page.evaluate(() => scrollY)).toBeCloseTo(before, 0);
});
