import { readFile } from 'node:fs/promises';
import { createJournal, expect, fingers, importPhotos, navigation, openSample, password, syntheticPhoto, test, visit } from './helpers.mjs';

test.use({ actionTimeout: 5_000 });

const isPhone = info => info.project.name === 'phone';
const zoomLevel = surface => surface.evaluate(node => Number(node.style.getPropertyValue('--zoom') || 1));
const pan = surface => surface.evaluate(node => ['x', 'y'].map(axis => parseFloat(node.style.getPropertyValue('--zoom-' + axis)) || 0));
const placement = locator => locator.evaluate(img => {
  const { a, e, f } = new DOMMatrix(getComputedStyle(img).transform);
  return [a, e, f].map(value => Math.round(value * 10) / 10);
});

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

test('each photo keeps its date on it, on its own side', async ({ page }, info) => {
  for (const mode of ['', 'split']) {
    await openPair(page, mode);
    const dates = page.locator(mode ? '.compare-split-stage' : '.compare-pair').first().locator('.compare-date');
    await expect(dates).toHaveCount(2);
    const [left, right] = await dates.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().left));
    expect(right).toBeGreaterThan(left);
    await dates.first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`dates-${mode || 'pair'}.png`) });
  }
});

// The part of the window that the page itself can show, above the phone's menu.
const openHeight = page => page.evaluate(() => {
  const menu = document.querySelector('.hm-nav');
  return menu && getComputedStyle(menu).position === 'fixed' ? menu.getBoundingClientRect().top : innerHeight;
});

for (const [width, height] of [[375, 812], [820, 907]]) {
  test(`a date stays on every photo in view at ${width} × ${height}, zoomed or not`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    for (const mode of ['pairs', 'stacked', 'split']) {
      await openPair(page, mode === 'pairs' ? '' : mode);
      for (const scale of [1, 2.5]) {
        if (scale > 1) {
          const photo = page.locator('.compare-viewport img').first();
          await photo.evaluate(node => node.scrollIntoView({ block: 'center' }));
          const box = await photo.locator('..').boundingBox();
          await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 3);
          await expect(page.locator('.zoom-level')).toHaveText('250%');
        }
        const bottom = await openHeight(page);
        const problems = await page.evaluate(async bottom => {
          const problems = [];
          const frames = [...document.querySelectorAll('.compare-split-stage, .compare-viewport:has(img)')]
            .filter(node => !node.parentElement.closest('.compare-split-stage'));
          // Two screens hold several rows of photos. Further down they only repeat.
          for (let y = 0; y <= Math.min(document.documentElement.scrollHeight - innerHeight, innerHeight * 2); y += 130) {
            scrollTo(0, y);
            await new Promise(requestAnimationFrame);
            for (const [index, frame] of frames.entries()) {
              const box = frame.getBoundingClientRect();
              const shown = Math.min(box.bottom, bottom) - Math.max(box.top, 0);
              if (shown < box.height / 3) continue;
              for (const date of frame.querySelectorAll('.compare-date')) {
                const label = date.getBoundingClientRect();
                if (label.top < Math.max(box.top, 0) - 1 || label.bottom > Math.min(box.bottom, bottom) + 1) problems.push([y, index]);
              }
              if (!frame.querySelector('.compare-date')) problems.push([y, index, 'none']);
            }
          }
          return problems;
        }, bottom);
        expect(problems, `${mode} at ${scale * 100}%`).toEqual([]);
        await page.locator('.compare-viewport').first().evaluate((node, bottom) =>
          scrollBy(0, node.getBoundingClientRect().top - bottom + node.getBoundingClientRect().height / 2), bottom);
        await page.screenshot({ path: info.outputPath(`${mode}-${scale}.png`) });
      }
    }
  });
}

test('Align names the photo that moves, beside the controls and on the photo', async ({ page }, info) => {
  for (const [mode, place] of [['', 'photo on the right'], ['stacked', 'lower photo'], ['split', 'photo on the right']]) {
    await openPair(page, mode);
    const dates = page.locator('.compare-angle').first().locator('.compare-date');
    const date = await dates.nth(1).textContent();
    const align = page.locator('.compare-alignment').first();
    await align.locator('summary').click();
    await expect(align).toContainText(`Drag the ${place}, ${date}.`);
    await expect(dates.nth(1)).toHaveText(date + ' · Moving');
    await expect(dates.first()).not.toContainText('Moving');
    await page.screenshot({ path: info.outputPath(`align-${mode || 'pairs'}.png`) });
    await align.locator('summary').click();
    await expect(dates.nth(1)).toHaveText(date);
  }
});

test('the split divider follows a finger or mouse on the photo and the keyboard', async ({ page }, info) => {
  await openPair(page, 'split');
  const stage = page.locator('.compare-split-stage').first();
  await stage.evaluate(node => node.scrollIntoView({ block: 'center' }));
  const box = await stage.boundingBox();
  const slider = page.getByRole('slider', { name: 'Divider' }).first();
  const y = box.y + box.height * .3;
  for (const [from, to] of [[.5, .8], [.2, .35]]) {
    await drag(page, info, [box.x + box.width * from, y], [box.x + box.width * to, y + 8]);
    const line = await stage.locator('.compare-split-divider').boundingBox();
    expect(Math.abs(line.x + line.width / 2 - box.x - box.width * to)).toBeLessThan(5);
    expect(Math.abs(Number(await slider.getAttribute('aria-valuenow')) - to * 100)).toBeLessThanOrEqual(2);
  }
  expect((await stage.boundingBox()).y, 'dragging the divider leaves the page in place').toBeCloseTo(box.y, 0);
  const before = Number(await slider.getAttribute('aria-valuenow'));
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuenow', String(before + 1));
});

test('zoomed split photos pan while the divider still moves', async ({ page }, info) => {
  await openPair(page, 'split');
  const stage = page.locator('.compare-split-stage').first();
  await stage.evaluate(node => node.scrollIntoView({ block: 'center' }));
  await zoomWithGesture(page, info, stage);
  const results = page.locator('.compare-results');
  const slider = page.getByRole('slider', { name: 'Divider' }).first();
  expect(await zoomLevel(results)).toBeGreaterThan(1.5);
  const box = await stage.boundingBox();
  const before = await pan(results);
  await drag(page, info, [box.x + box.width * .8, box.y + 80], [box.x + box.width * .7, box.y + 110]);
  expect((await pan(results))[0]).toBeLessThan(before[0]);
  await expect(slider).toHaveAttribute('aria-valuenow', '50');
  const after = await pan(results);
  await drag(page, info, [box.x + box.width * .5, box.y + 80], [box.x + box.width * .25, box.y + 80]);
  expect(await pan(results)).toEqual(after);
  expect(Math.abs(Number(await slider.getAttribute('aria-valuenow')) - 25)).toBeLessThanOrEqual(2);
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

test('manual alignment works with zoom and outlasts a visit to another page', async ({ page }) => {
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
});

// Average colors in a grid over part of an image, to compare a saved picture with the screen.
const colors = (page, bytes, region) => page.evaluate(async ({ base64, region }) => {
  const data = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([data]));
  const canvas = new OffscreenCanvas(24, 30);
  const draw = canvas.getContext('2d');
  draw.imageSmoothingQuality = 'high';
  const { x, y, width, height } = region ?? { x: 0, y: 0, width: bitmap.width, height: bitmap.height };
  draw.drawImage(bitmap, x, y, width, height, 0, 0, 24, 30);
  return { width: bitmap.width, height: bitmap.height, pixels: [...draw.getImageData(1, 1, 22, 28).data] };
}, { base64: bytes.toString('base64'), region });
const difference = (one, two) => one.pixels.reduce((sum, value, i) => sum + Math.abs(value - two.pixels[i]), 0) / one.pixels.length;

async function savedBytes(page, name) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name, exact: true }).click();
  const file = await download;
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}

test('a saved picture has the pixels, zoom and alignment on screen', async ({ page }) => {
  await openPair(page);
  const section = page.locator('.compare-angle').first();
  const align = section.locator('.compare-alignment');
  await align.locator('summary').click();
  await align.getByRole('slider', { name: 'Left / right' }).fill('18');
  await align.getByRole('slider', { name: 'Tilt' }).fill('-7.5');
  await align.getByRole('slider', { name: 'Size' }).fill('130');
  await align.locator('summary').click();

  const save = async () => {
    await section.getByRole('button', { name: /^Save picture of/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('.compare-picture img')).toBeVisible();
    await expect(dialog).toContainText('password does not protect it');
    const file = await savedBytes(page, 'Save picture');
    await dialog.getByRole('button', { name: 'Close' }).click();
    return file;
  };
  const full = await save();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  for (const key of ['ArrowRight', 'ArrowDown', 'ArrowDown']) await page.keyboard.press(key);
  const zoomed = await save();
  expect(zoomed.name).toBe('Hair-Stills-front-2026-01-08-2026-07-08.jpg');
  // Only the plain image header: no camera, place or color data segments.
  expect(zoomed.bytes.includes('Exif')).toBe(false);
  expect(zoomed.bytes.includes('http')).toBe(false);

  await page.waitForTimeout(250);
  await section.evaluate(node => node.scrollIntoView({ block: 'center' }));
  const frames = section.locator('.compare-viewport');
  const box = await frames.first().boundingBox();
  const height = Math.round(1080 * box.height / box.width);
  const whole = await colors(page, zoomed.bytes);
  expect(whole.width).toBe(2 * 1080 + 24 + 64);
  const region = i => ({ x: 32 + i * 1104, y: whole.height - 32 - height, width: 1080, height });
  const screens = [];
  // The date shown on each photo is not part of the photo.
  await page.addStyleTag({ content: '.compare-date { visibility: hidden }' });
  for (const i of [0, 1]) {
    screens.push(await colors(page, await frames.nth(i).screenshot()));
    expect(difference(await colors(page, zoomed.bytes, region(i)), screens[i])).toBeLessThan(4);
  }
  // The same measure notices a picture without the zoom, and photos that swapped places.
  expect(difference(await colors(page, full.bytes, region(1)), screens[1])).toBeGreaterThan(8);
  expect(difference(await colors(page, zoomed.bytes, region(0)), screens[1])).toBeGreaterThan(8);
  // Reset only the alignment: the saved picture must no longer match.
  await align.locator('summary').click();
  await align.getByRole('button', { name: 'Reset' }).click();
  const unaligned = await save();
  expect(difference(await colors(page, unaligned.bytes, region(1)), screens[1])).toBeGreaterThan(8);
});

test('a split picture keeps the divider where it is', async ({ page }) => {
  await openPair(page, 'split');
  await page.getByRole('slider', { name: 'Divider' }).first().focus();
  for (let i = 0; i < 2; i++) await page.keyboard.press('PageDown');
  const stage = page.locator('.compare-split-stage').first();
  await page.getByRole('button', { name: /^Save picture of/ }).first().click();
  const { bytes } = await savedBytes(page, 'Save picture');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await page.addStyleTag({ content: '.compare-split-divider, .compare-date { visibility: hidden } .compare-split-stage { border-radius: 0 !important }' });
  await stage.evaluate(node => node.scrollIntoView({ block: 'center' }));
  const box = await stage.boundingBox();
  const height = Math.round(1440 * box.height / box.width);
  const whole = await colors(page, bytes);
  const picture = await colors(page, bytes, { x: 32, y: whole.height - 32 - height, width: 1440, height });
  expect(difference(picture, await colors(page, await stage.screenshot()))).toBeLessThan(5);
});

test('the page of all dates starts photos level and is saved with them', async ({ page }) => {
  await openPair(page);
  await page.getByRole('button', { name: 'Share or save this comparison' }).click();
  await page.getByText('All selected dates and angles on one page').click();
  const images = page.locator('.compare-sheet img');
  await expect(page.getByRole('button', { name: 'Save page with photos' })).toBeInViewport();
  await expect(images.first()).toBeVisible();
  // Force one caption to wrap, as a long label does on a phone.
  await page.locator('.compare-sheet figcaption').first().evaluate(node => { node.textContent += ' · Earlier photo version · P12'; });
  const [first, second] = [await images.nth(0).boundingBox(), await images.nth(1).boundingBox()];
  expect(Math.abs(first.y - second.y)).toBeLessThan(1);
  const { name, bytes } = await savedBytes(page, 'Save page with photos');
  expect(name).toBe('Hair-Stills-comparison.html');
  expect(bytes.includes('data:image/jpeg;base64,')).toBe(true);
});

async function saveCheckIn(page, hue) {
  await visit(page, 'Capture');
  if (await page.getByRole('button', { name: 'Continue to photos' }).isVisible()) {
    await page.getByRole('button', { name: 'Continue to photos' }).click();
  }
  await importPhotos(page, [await syntheticPhoto(page, { hue })]);
  await expect(page.getByRole('button', { name: 'Front, photo added' })).toBeVisible();
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page).toHaveTitle('Hair Stills · Journal');
}

test('alignment survives a lock, and is gone after another journal, log out or a reload', async ({ page }) => {
  await createJournal(page);
  await saveCheckIn(page, 20);
  await saveCheckIn(page, 200);
  await visit(page, 'Compare');
  const align = page.locator('.compare-alignment').first();
  const summary = align.locator('summary');
  const slider = align.getByRole('slider', { name: 'Up / down', includeHidden: true });
  const adjust = async () => {
    await expect(summary).toContainText('Not lined up');
    await summary.click();
    await slider.fill('-23');
    await expect(summary).toContainText('Adjusted');
  };
  const lock = () => navigation(page).getByRole('button', { name: 'Lock journal' }).click();
  const unlock = async () => {
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page).toHaveTitle('Hair Stills · Overview');
    await visit(page, 'Compare');
  };

  await adjust();
  await expect(align).toContainText('until you close or refresh this page or log out');
  await lock();
  await unlock();
  await expect(summary).toContainText('Adjusted');
  await expect(slider).toHaveValue('-23');
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  expect(stored).not.toContain('shift');

  // Another journal forgets it on opening, without a visit to Compare there.
  await lock();
  await page.getByRole('button', { name: 'More ways to open a journal' }).click();
  await page.getByRole('button', { name: /^Explore with sample photos/ }).click();
  await page.getByRole('button', { name: 'Exit sample' }).first().click();
  await unlock();
  await adjust();

  await navigation(page).getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Journal access' }).click();
  await page.getByRole('button', { name: 'Log out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'You’re logged out' })).toBeVisible();
  await unlock();
  await adjust();

  // A refresh keeps the journal open. Alignments are never stored, so they go.
  await page.reload();
  await expect(page).toHaveTitle('Hair Stills · Compare');
  await expect(summary).toContainText('Not lined up');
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

test('the timeline plays every date and repeats until paused', async ({ page }) => {
  await openPair(page, 'timeline');
  const date = page.getByRole('slider', { name: 'Timeline date' });
  await expect(date).toHaveAttribute('aria-valuetext', 'Jan 8, 2026');
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(date).toHaveAttribute('aria-valuetext', 'Jul 8, 2026', { timeout: 4000 });
  await expect(page.locator('.compare-results img').first()).toHaveAttribute('alt', /Jul 8, 2026/);
  await expect(date).toHaveAttribute('aria-valuetext', 'Jan 8, 2026', { timeout: 4000 });
  await page.getByRole('button', { name: 'Pause' }).click();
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

test('the photos come right after the title, whole and without scrolling', async ({ page }, info) => {
  for (const mode of ['', 'split', 'timeline']) {
    await openPair(page, mode);
    const title = await page.getByRole('heading', { name: 'Compare', exact: true }).boundingBox();
    const photo = page.locator('.compare-angle img').first();
    await photo.evaluate(node => node.decode());
    const box = await page.locator(mode === 'split' ? '.compare-split-stage' : '.compare-viewport').first().boundingBox();
    const tools = await page.locator('.compare-tools').boundingBox();
    expect(box.y - title.y - title.height, 'only the angle and the dates are in between').toBeLessThan(110);
    if (isPhone(info) || !mode) expect(box.y + box.height, 'the tools stay below the photo').toBeLessThanOrEqual(tools.y);
    await expect(page.getByRole('button', { name: /^Dates/ })).toBeInViewport({ ratio: 1 });
  }
});

test('a newer baseline stays on the right, and the older photo is the one to line up', async ({ page }) => {
  await openPair(page);
  await page.getByRole('button', { name: /^Dates/ }).click();
  await page.getByLabel(/Starting photo/).selectOption({ label: 'Jul 8, 2026' });
  await page.getByRole('button', { name: 'Done' }).click();
  const pair = page.locator('.compare-pair').first();
  await expect(pair.locator('.compare-baseline')).toHaveCount(1);
  await expect(pair.locator('.compare-date')).toHaveText(['Jan 8, 2026', 'Jul 8, 2026']);
  await expect(pair.locator('.compare-card').nth(1)).toContainText('Starting photo');
  const align = page.locator('.compare-alignment').first();
  await align.locator('summary').click();
  await expect(align).toContainText('Drag the photo on the left, Jan 8, 2026.');
  await expect(pair.locator('.compare-date').first()).toHaveText('Jan 8, 2026 · Moving');
});

test('a finger or mouse lines up the photo directly, also while zoomed', async ({ page }, info) => {
  for (const mode of ['', 'split']) {
    await openPair(page, mode);
    const align = page.locator('.compare-alignment').first();
    await align.locator('summary').click();
    const surface = page.locator(mode ? '.compare-split-stage' : '.compare-viewport').nth(mode ? 0 : 1);
    const images = page.locator('.compare-angle').first().locator('img');
    // The newer photo is the right one of a pair and the lower layer of the split view.
    const moving = images.nth(mode ? 0 : 1), still = images.nth(mode ? 1 : 0);
    const before = await placement(still);
    const results = page.locator('.compare-results');
    for (const zoomed of [false, true]) {
      if (zoomed) {
        await align.getByRole('button', { name: 'Reset' }).click();
        await page.getByRole('button', { name: 'Zoom in' }).click();
        await page.waitForTimeout(250);
      }
      await surface.evaluate(node => node.scrollIntoView({ block: 'start' }));
      const box = await surface.boundingBox();
      const from = [box.x + box.width * .75, box.y + box.height * .3];
      const start = await placement(moving);
      const scroll = await page.evaluate(() => scrollY);
      await drag(page, info, from, [from[0] - 30, from[1] + 40]);
      const after = await placement(moving);
      expect(Math.abs(after[1] - start[1] + 30), 'the photo follows sideways').toBeLessThan(2);
      expect(Math.abs(after[2] - start[2] - 40), 'the photo follows down').toBeLessThan(2);
      expect(await page.evaluate(() => scrollY)).toBe(scroll);
      expect(await zoomLevel(results)).toBe(zoomed ? 1.5 : 1);
      expect(await pan(results)).toEqual([0, 0]);
    }
    await expect(align.locator('summary')).toContainText('Adjusted');
    await page.getByRole('button', { name: 'Full photo' }).click();
    await expect.poll(() => placement(still)).toEqual(before);
    await page.screenshot({ path: info.outputPath(`aligned-${mode || 'pairs'}.png`) });
    if (mode) {
      const divider = page.getByRole('slider', { name: 'Divider' }).first();
      const place = await placement(moving);
      const handle = await divider.boundingBox();
      const y = Math.max(handle.y, 0) + 40;
      await drag(page, info, [handle.x + handle.width / 2, y], [handle.x + handle.width / 2 - 60, y]);
      expect(Number(await divider.getAttribute('aria-valuenow'))).toBeLessThan(45);
      expect(await placement(moving), 'the divider does not move the photo').toEqual(place);
    }
    await align.locator('summary').click();
  }
});

test('two fingers turn and resize the photo around the spot they hold', async ({ page }, info) => {
  test.skip(!isPhone(info));
  await openPair(page, 'split');
  const align = page.locator('.compare-alignment').first();
  await align.locator('summary').click();
  const stage = page.locator('.compare-split-stage').first();
  await stage.evaluate(node => node.scrollIntoView({ block: 'start' }));
  const box = await stage.boundingBox();
  const x = box.x + box.width * .75, y = box.y + box.height * .4;
  const turn = 10 * Math.PI / 180, far = 52;
  await fingers(page, [[x - 40, y], [x + 40, y]],
    [[x - far * Math.cos(turn), y - far * Math.sin(turn)], [x + far * Math.cos(turn), y + far * Math.sin(turn)]]);
  await expect.poll(async () => Number(await align.getByRole('slider', { name: 'Size' }).inputValue())).toBe(130);
  expect(Math.abs(Number(await align.getByRole('slider', { name: 'Tilt' }).inputValue()) - 10)).toBeLessThanOrEqual(.5);
  // The spot between the fingers has not moved: x' = shift + R(tilt) * size * x.
  const [dx, dy] = [box.width * .25, box.height * -.1];
  const moved = await stage.locator('img').first().evaluate((img, [dx, dy]) => {
    const { a, b, c, d, e, f } = new DOMMatrix(getComputedStyle(img).transform);
    const det = a * d - b * c, u = dx - e, v = dy - f;
    return [(d * u - c * v) / det, (a * v - b * u) / det];
  }, [dx, dy]);
  expect(Math.hypot(moved[0] - dx, moved[1] - dy)).toBeLessThan(3);
  expect(await zoomLevel(page.locator('.compare-results'))).toBe(1);
});

test('a conclusion about two dates is saved in the newer note, and can be changed and removed', async ({ page }, info) => {
  await createJournal(page);
  await saveCheckIn(page, 20);
  await saveCheckIn(page, 200);
  await visit(page, 'Compare');
  const box = page.locator('.compare-conclusion');
  await expect(box.getByRole('button', { name: 'Save' })).toBeDisabled();
  await box.getByLabel('In a few words (optional)').fill('Crown  a bit fuller');
  // Looking at something else keeps what was typed.
  await visit(page, 'Journal');
  await visit(page, 'Compare');
  await expect(box.getByLabel('In a few words (optional)')).toHaveValue('Crown  a bit fuller');
  await box.getByLabel('Looks different').check();
  await box.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('conclusion.png') });
  await box.getByRole('button', { name: 'Save' }).click();
  await expect(box).toContainText('Looks different. Crown a bit fuller');
  await page.screenshot({ path: info.outputPath('conclusion-saved.png') });
  await visit(page, 'Journal');
  const line = page.getByText(/^Compared with .+: Looks different\. Crown a bit fuller$/);
  await expect(line).toHaveCount(1);
  await visit(page, 'Compare');
  await box.getByRole('button', { name: 'Change' }).click();
  await box.getByLabel('Looks the same').check();
  await box.getByRole('button', { name: 'Save' }).click();
  await expect(box).toContainText('Looks the same. Crown a bit fuller');
  await visit(page, 'Journal');
  await expect(line).toHaveCount(0);
  await expect(page.getByText(/^Compared with .+: Looks the same\. Crown a bit fuller$/)).toHaveCount(1);
  await visit(page, 'Compare');
  await box.getByRole('button', { name: 'Remove' }).click();
  await expect(box.getByRole('button', { name: 'Save' })).toBeVisible();
  await visit(page, 'Journal');
  await expect(page.getByText(/Compared with/)).toHaveCount(0);
});
