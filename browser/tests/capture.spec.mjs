import { createJournal, expect, importPhotos, navigation, openSample, password, syntheticPhoto, test, visit } from './helpers.mjs';

// Chrome's built-in test pattern stands in for a camera.
test.use({
  permissions: ['camera'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

const angles = page => page.getByRole('list', { name: 'Angles' }).getByRole('button');
const choice = (page, name) => page.getByRole('checkbox', { name: new RegExp('^' + name) });
const openChoices = page => page.locator('summary', { hasText: 'Choose angles' }).click();

async function followFrontAndCrown(page) {
  await createJournal(page);
  await visit(page, 'Capture');
  await openChoices(page);
  await choice(page, 'Top').uncheck();
  await choice(page, 'Crown').check();
  await page.getByRole('button', { name: 'Continue to photos' }).click();
  await expect(angles(page)).toHaveText(['Front', 'Crown']);
  await expect(page.getByRole('button', { name: 'Take photo', exact: true })).toBeInViewport();
}

async function addBoth(page) {
  await importPhotos(page, [await syntheticPhoto(page, { hue: 20 }), await syntheticPhoto(page, { hue: 200 })]);
  await page.getByLabel('Angle for photo 1').selectOption('Front');
  await page.getByLabel('Angle for photo 2').selectOption('Crown');
  await page.getByLabel('I confirm this date').check();
  await page.getByRole('button', { name: 'Add to draft' }).click();
  await expect(page.getByRole('button', { name: 'Crown, photo added' })).toBeVisible();
}

test('chooses two areas, adds both, replaces one and finds them again', async ({ page }) => {
  await followFrontAndCrown(page);
  await addBoth(page);

  await page.getByRole('button', { name: 'Front, photo added' }).click();
  const preview = page.getByAltText('Front photo');
  const before = await preview.getAttribute('src');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Replace from library' }).click();
  await (await chooser).setFiles(await syntheticPhoto(page, { hue: 300 }));
  await expect(preview).not.toHaveAttribute('src', before);
  await expect(page.getByRole('button', { name: 'Undo change to Front' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo change to Front' }).click();
  await expect(page.getByText('Front photo restored in draft.')).toBeVisible();

  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page).toHaveTitle('Hair Stills · Journal');
  await expect(page.locator('#records img')).toHaveCount(2);

  // The choice returns after closing the journal.
  await navigation(page).getByRole('button', { name: 'Lock journal' }).click();
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await visit(page, 'Capture');
  await expect(angles(page)).toHaveText(['Front', 'Crown']);
  await openChoices(page);
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(2);
});

test('takes both photos with the camera, retakes one and resumes the draft', async ({ page }) => {
  await followFrontAndCrown(page);
  await page.getByRole('button', { name: 'Take photo', exact: true }).click();
  const viewfinder = page.getByRole('dialog', { name: 'Take photos' });
  const shutter = viewfinder.locator('.camera-shutter');
  await expect(shutter).toBeEnabled();
  const use = viewfinder.getByRole('button', { name: 'Use photo' });
  await shutter.click();
  await expect(viewfinder.getByRole('img', { name: 'Front photo' })).toBeVisible();
  await expect(viewfinder.getByText('Next: Crown')).toBeVisible();
  await expect(shutter).toBeHidden();
  await expect(use).toBeFocused();
  await viewfinder.getByRole('button', { name: 'Retake', exact: true }).click();
  await expect(viewfinder.getByRole('button', { name: 'Front', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await shutter.click();
  await use.click();
  await expect(viewfinder.getByRole('button', { name: 'Front, photo added' })).toBeVisible();
  await expect(viewfinder.getByRole('button', { name: 'Crown', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await viewfinder.getByRole('button', { name: 'Front, photo added' }).click();
  await shutter.click();
  await use.click();
  await expect(viewfinder.getByRole('button', { name: 'Undo change to Front' })).toBeVisible();
  await expect(viewfinder.getByRole('button', { name: 'Crown', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await shutter.click();
  await expect(viewfinder.getByText('Last angle')).toBeVisible();
  await use.click();
  await expect(viewfinder).toBeHidden();
  await expect(page.getByText('Draft saved on this device.')).toBeVisible();

  await visit(page, 'Journal');
  await visit(page, 'Capture');
  await expect(page.getByText('Draft restored.')).toBeVisible();
  await expect(page.getByRole('button', { name: /photo added/ })).toHaveCount(2);
});

// Reads the middle of each quarter, enough to tell a mirrored or cropped picture.
const sampled = image => image.evaluate(async node => {
  await node.decode?.();
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [8, 8];
  const draw = canvas.getContext('2d');
  draw.drawImage(node, 0, 0, 8, 8);
  return [node.naturalWidth, node.naturalHeight, getComputedStyle(node).transform, getComputedStyle(node).objectFit, [...draw.getImageData(0, 0, 8, 8).data]];
});

test('the check after a shot shows exactly the saved photo, also with the front camera', async ({ page }) => {
  await createJournal(page);
  await page.evaluate(() => localStorage.setItem('hair-stills-camera-facing', 'user'));
  await visit(page, 'Capture');
  await page.getByRole('button', { name: 'Take photo', exact: true }).click();
  const viewfinder = page.getByRole('dialog', { name: 'Take photos' });
  await viewfinder.locator('.camera-shutter').click();
  await expect(viewfinder.getByRole('button', { name: 'Use photo' })).toBeEnabled();
  await expect(viewfinder.locator('.capture-frame')).toHaveAttribute('data-lens', 'user');
  const [width, height, transform, fit, colors] = await sampled(viewfinder.getByAltText('Front photo'));
  expect([transform, fit]).toEqual(['matrix(1, 0, 0, 1, 0, 0)', 'contain']);
  // Back closes the camera and keeps the photo.
  await page.goBack();
  await expect(viewfinder).toBeHidden();
  await expect(page.getByText('Front photo is in your draft.')).toBeVisible();
  const saved = await sampled(page.getByAltText('Front photo'));
  expect([saved[0], saved[1], saved[4]]).toEqual([width, height, colors]);
  await navigation(page).getByRole('button', { name: 'Lock journal' }).click();
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await visit(page, 'Capture');
  await expect(page.getByAltText('Front photo')).toBeVisible();
});

test('the check fits small, wide and large-text screens and enlarges the photo', async ({ page }, info) => {
  await openSample(page);
  await visit(page, 'Capture');
  await page.getByRole('button', { name: 'Try camera' }).click();
  const viewfinder = page.getByRole('dialog', { name: 'Take photos' });
  // A double tap on the shutter must not answer the question that follows.
  await viewfinder.locator('.camera-shutter').dblclick();
  await expect(viewfinder.getByRole('button', { name: 'Use photo' })).toBeFocused();
  await expect(viewfinder.getByAltText('Front photo')).toBeVisible();
  const sizes = info.project.name === 'phone' ? [[390, 844], [320, 568], [844, 390], [568, 320]] : [[1280, 800], [1024, 700]];
  for (const large of [false, true]) {
    if (large) await page.addStyleTag({ content: ':root:root { font-size: 200% !important; }' });
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      for (const name of ['Retake', 'Use photo', 'Close camera', 'Zoom in']) {
        const control = viewfinder.getByRole('button', { name, exact: true });
        if (large) await control.scrollIntoViewIfNeeded();
        await expect(control).toBeInViewport({ ratio: .98 });
      }
      const photo = await viewfinder.locator('.capture-still').boundingBox();
      if (!large) expect(photo.height).toBeGreaterThan(height * .28);
      expect(await viewfinder.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: info.outputPath(`check-${width}x${height}${large ? '-large' : ''}.png`) });
    }
  }
  await viewfinder.getByRole('button', { name: 'Zoom in' }).click();
  await expect(viewfinder.locator('.capture-still')).toHaveAttribute('data-zoomed', 'true');
  await viewfinder.getByRole('button', { name: 'Use photo' }).click();
  await expect(viewfinder.getByRole('button', { name: 'Top', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('keeps an own angle, its order and photographed angles', async ({ page }) => {
  await followFrontAndCrown(page);
  await openChoices(page);
  await page.getByText('Add your own angle or change the order').click();
  await page.getByLabel('New angle name').fill('Scar');
  await page.getByRole('button', { name: 'Create angle' }).click();
  await expect(angles(page)).toHaveText(['Front', 'Crown', 'Scar']);
  await page.getByRole('button', { name: 'Move up Scar' }).click();
  await expect(angles(page)).toHaveText(['Front', 'Scar', 'Crown']);
  await page.getByRole('button', { name: 'Rename Scar' }).click();
  await page.getByLabel('Angle name').press('ControlOrMeta+a');
  await page.getByLabel('Angle name').pressSequentially('Left scar');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(choice(page, 'Left scar')).toBeChecked();

  // A keyboard user can toggle in place without losing focus.
  await choice(page, 'Left scar').focus();
  await page.keyboard.press('Space');
  await expect(choice(page, 'Left scar')).toBeFocused();
  await expect(angles(page)).toHaveText(['Front', 'Crown']);
  await page.keyboard.press('Space');
  await expect(angles(page)).toHaveText(['Front', 'Left scar', 'Crown']);

  // A long list shows every angle without its own scroll area.
  for (const name of ['Left temple', 'Right temple', 'Left side', 'Right side', 'Center part']) await choice(page, name).check();
  const list = page.getByRole('list', { name: 'Angles' });
  await expect(angles(page)).toHaveCount(8);
  expect(await list.evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Continue to photos' }).click();
  await addBoth(page);
  await openChoices(page);
  await choice(page, 'Front').uncheck();
  await expect(page.getByText('Front stays in this check-in because it has a photo.')).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Front, photo added' })).toBeVisible();
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page.locator('#records img')).toHaveCount(2);
});

test('explains a missing photo, keeps length and notes, and edits the saved check-in', async ({ page }, info) => {
  await createJournal(page);
  await visit(page, 'Capture');
  const save = page.getByRole('button', { name: 'Save check-in' });
  await expect(save).toBeHidden();
  await page.getByText('Add length or notes').click();
  await page.getByLabel('Hair length in cm').fill('12.5');
  await page.getByLabel('Notes (optional)', { exact: true }).fill('Fictional note');
  await expect(save).toBeDisabled();
  await expect(page.getByText('Add a photo to save this check-in.')).toBeInViewport();

  await importPhotos(page, [await syntheticPhoto(page)]);
  await expect(save).toBeEnabled();
  // A field that needs correcting must stay clear of the save bar.
  const length = page.getByLabel('Hair length in cm');
  await length.fill('-5');
  await visit(page, 'Journal');
  await expect(length).toBeFocused();
  await expect.poll(() => length.evaluate(node =>
    node.getBoundingClientRect().bottom <= document.querySelector('.capture-footer').getBoundingClientRect().top)).toBe(true);
  await length.press('ControlOrMeta+a');
  await length.pressSequentially('2800');
  await length.press('Enter');
  await expect(page.getByText('Check the hair length. 2,800 cm')).toBeInViewport({ ratio: 1 });
  await expect(page).toHaveTitle('Hair Stills · Capture');
  await length.fill('12.5');
  await page.getByLabel('Measured at').selectOption('Back');
  await page.screenshot({ path: info.outputPath('length.png') });
  await save.click();
  await expect(page.locator('#records img')).toHaveCount(1);

  await page.locator('#records summary').first().click();
  await page.getByRole('button', { name: /^Edit/ }).click();
  await expect(page.getByRole('heading', { name: 'Edit check-in' })).toBeVisible();
  await expect(page.getByAltText('Front photo')).toBeVisible();
  await page.locator('.capture-details > summary').click();
  await expect(page.getByLabel('Hair length in cm')).toHaveValue('12.5');
  await expect(page.getByLabel('Measured at')).toHaveValue('back');
  await page.getByLabel('Date', { exact: true }).fill('2026-01-05');
  // Two quick taps must never discard anything.
  const discard = page.locator('summary', { hasText: 'Discard changes' });
  const confirm = page.getByRole('button', { name: 'Yes, discard changes' });
  await discard.scrollIntoViewIfNeeded();
  const before = await discard.boundingBox();
  await discard.click();
  await page.waitForTimeout(600);
  expect((await discard.boundingBox()).y).toBeCloseTo(before.y, 0);
  const danger = await confirm.boundingBox();
  const at = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
  expect(at.x > danger.x && at.x < danger.x + danger.width && at.y > danger.y && at.y < danger.y + danger.height).toBe(false);
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('discard.png') });
  await discard.click();
  await discard.dblclick({ delay: 40 });
  await expect(page.getByRole('heading', { name: 'Edit check-in' })).toBeVisible();
  if (!await confirm.isVisible()) await discard.click();
  await expect(confirm).toBeInViewport();
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(confirm).toBeHidden();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('#records')).toContainText('Jan 5, 2026');
});

test('opening the details does not move the page after the person scrolls on', async ({ page }) => {
  await openSample(page);
  await visit(page, 'Capture');
  await page.getByRole('button', { name: 'Add sample photo' }).click();
  await expect(page.getByAltText('Front photo')).toBeVisible();
  const moved = await page.evaluate(async () => {
    const details = document.querySelector('.capture-details');
    // Low on the screen, where opening the details scrolls them up.
    scrollTo(0, scrollY + details.getBoundingClientRect().top - innerHeight * 0.75);
    details.querySelector('summary').click();
    await new Promise(done => setTimeout(done, 100));
    scrollTo(0, document.documentElement.scrollHeight);
    const place = scrollY;
    await new Promise(done => setTimeout(done, 600));
    return scrollY - place;
  });
  expect(moved).toBe(0);
});

test('adds a sample photo without moving the page or repeating the action', async ({ page }) => {
  await openSample(page);
  await visit(page, 'Capture');
  await page.getByRole('button', { name: 'Add sample photo' }).click();
  await expect(page.getByAltText('Front photo')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'New check-in' })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Add sample photo' })).toBeHidden();
  const details = page.locator('.capture-details');
  await details.locator('> summary').dblclick({ delay: 40 });
  await expect(page).toHaveTitle('Hair Stills · Capture');
  if (await details.getAttribute('open') === null) await page.getByText('Add length or notes').click();
  await expect(page.getByLabel(/^Hair length/)).toBeInViewport({ ratio: 1 });
  await page.locator('summary', { hasText: 'Discard draft' }).dblclick({ delay: 40 });
  await expect(page).toHaveTitle('Hair Stills · Capture');
  await expect(page.getByRole('button', { name: 'Front, photo added' })).toBeAttached();
});

test('keeps keyboard focus on a photo action when the page is hidden and shown', async ({ page }) => {
  await openSample(page);
  await visit(page, 'Capture');
  await page.getByRole('button', { name: 'Add sample photo' }).click();
  await expect(page.getByAltText('Front photo')).toBeVisible();
  const remove = page.getByRole('button', { name: 'Delete photo' });
  await page.getByRole('button', { name: 'Try camera' }).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Move photo to another angle')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(remove).toBeFocused();
  // Playwright pages never become hidden, so report the state a tab switch would.
  await page.evaluate(() => {
    for (const state of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
  await expect(remove).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('.capture-details > summary')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('summary', { hasText: 'Discard draft' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Save check-in' })).toBeFocused();
});

test('dates an older photo beside it and keeps every action clear of the save bar', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Capture');
  const examples = page.getByRole('img', { name: 'Front, example photos of a woman and a man' });
  await expect(examples.getByText('Example', { exact: true })).toHaveCount(2);
  await importPhotos(page, [await syntheticPhoto(page)]);
  await expect(page.getByAltText('Front photo')).toBeVisible();
  await expect(page.getByText('Draft saved on this device.')).toBeVisible();

  const date = page.getByLabel('Date', { exact: true });
  const clear = async () => {
    for (const target of [date, page.getByRole('button', { name: 'Delete photo' }),
      page.locator('.capture-details > summary'), page.locator('summary', { hasText: 'Discard draft' })]) {
      await expect(target).toBeInViewport({ ratio: 1 });
      const box = await target.boundingBox();
      const bar = await page.locator('.capture-footer').boundingBox();
      expect(box.y + box.height).toBeLessThanOrEqual(bar.y + 1);
    }
  };
  await clear();
  await page.getByRole('button', { name: 'Front, photo added' }).click();
  await clear();

  await expect(page.getByText('Today. Change it for older photos.')).toBeVisible();
  await date.fill('2026-01-15');
  await expect(page.getByText('Today. Change it for older photos.')).toBeHidden();
  await date.press('Enter');
  await expect(page).toHaveTitle('Hair Stills · Capture');
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page.locator('#records')).toContainText('Jan 15, 2026');

  await page.locator('#records summary').first().click();
  await page.getByRole('button', { name: /^Edit/ }).click();
  await expect(date).toHaveValue('2026-01-15');
  await page.getByRole('button', { name: 'Delete photo' }).click();
  await expect(examples.getByText('Example', { exact: true }).first()).toBeVisible();
});

test('adds a forgotten angle to the same day and keeps later choices separate', async ({ page }) => {
  await createJournal(page);
  const angle = name => page.locator('.capture-angle-list').getByRole('button', { name: new RegExp('^' + name) });
  const add = async hue => page.locator('input[type=file][accept="image/*"]').setInputFiles(await syntheticPhoto(page, { hue }));
  const records = page.locator('#records .hm-record');
  const join = page.getByRole('checkbox', { name: /^Add to this day/ });

  await visit(page, 'Capture');
  await add(20);
  await page.getByText('Add length or notes').click();
  await page.getByLabel(/^Hair length/).fill('12');
  await page.getByLabel('Notes (optional)').fill('Morning note');
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(records).toHaveCount(1);

  await visit(page, 'Capture');
  await expect(page.getByText('Front is saved for this day. Another one saves separately.')).toBeVisible();
  await angle('Top').click();
  await expect(page.getByRole('checkbox', { name: 'Add to this day’s check-in (Front)' })).toBeChecked();
  await add(90);
  await expect(page.getByAltText('Top photo')).toBeVisible();
  const save = page.getByRole('button', { name: 'Add to today’s check-in' });
  await expect(save).toBeInViewport({ ratio: 1 });
  for (const name of ['Delete photo', 'Discard draft']) {
    const box = await page.locator('main').getByText(name, { exact: true }).boundingBox();
    const bar = await page.locator('.capture-footer').boundingBox();
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y + 1);
  }
  await page.locator('.capture-details > summary').click();
  await page.getByLabel(/^Hair length/).fill('13');
  await page.getByLabel('Notes (optional)').fill('Forgot this one');
  await expect(save).toBeDisabled();
  const keep = page.getByLabel(/^This date already has different details/);
  await keep.selectOption({ label: 'Saved earlier: hair length 12 cm' });
  await save.click();
  await expect(records).toHaveCount(1);
  await expect(records.locator('img')).toHaveCount(2);
  await expect(records).toContainText('12 cm');
  await expect(records).toContainText('Morning note');
  await expect(records).toContainText('Forgot this one');

  // The same angle again stays apart, and so does an explicit choice.
  await visit(page, 'Capture');
  await angle('Front').click();
  await add(150);
  await expect(page.getByAltText('Front photo')).toBeVisible();
  await expect(page.getByText('Front is saved for this day. This saves separately.')).toBeVisible();
  await expect(join).toBeHidden();
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page).toHaveTitle('Hair Stills · Journal');
  await page.reload();
  await visit(page, 'Journal');
  await expect(records).toHaveCount(2);

  await visit(page, 'Capture');
  await openChoices(page);
  await choice(page, 'Crown').check();
  await page.getByRole('button', { name: 'Continue to photos' }).click();
  await angle('Crown').click();
  await add(210);
  await expect(page.getByRole('checkbox', { name: 'Add to Check-in 2 (Front)' })).toBeChecked();
  await page.getByRole('checkbox', { name: 'Add to Check-in 2 (Front)' }).uncheck();
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await visit(page, 'Overview');
  await visit(page, 'Journal');
  await expect(records).toHaveCount(3);
});

test('changing a saved date to a day with a check-in joins them once', async ({ page }) => {
  await createJournal(page);
  const records = page.locator('#records .hm-record');
  for (const [day, view, note] of [['2026-01-15', 'Front', 'First'], ['2026-01-16', 'Top', 'Second']]) {
    await visit(page, 'Capture');
    await page.locator('.capture-angle-list').getByRole('button', { name: view }).click();
    await page.locator('input[type=file][accept="image/*"]').setInputFiles(await syntheticPhoto(page));
    await expect(page.getByAltText(view + ' photo')).toBeVisible();
    await page.getByLabel('Date', { exact: true }).fill(day);
    await page.getByText('Add length or notes').click();
    await page.getByLabel('Notes (optional)').fill(note);
    await page.getByRole('button', { name: 'Save check-in' }).click();
    await expect(page).toHaveTitle('Hair Stills · Journal');
  }
  await records.filter({ hasText: 'Second' }).locator('summary').first().click();
  await records.filter({ hasText: 'Second' }).getByRole('button', { name: /^Edit/ }).click();
  await page.getByLabel('Date', { exact: true }).fill('2026-01-15');
  await expect(page.getByRole('checkbox', { name: 'Add to this day’s check-in (Front)' })).toBeChecked();
  await page.getByRole('button', { name: 'Add to Jan 15 check-in' }).click();
  await expect(records).toHaveCount(1);
  await expect(records.locator('img')).toHaveCount(2);
  await expect(records).toContainText('First');
  await expect(records).toContainText('Second');
});

test('moves a photo added under the wrong angle', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Capture');
  await page.locator('input[type=file][accept="image/*"]').setInputFiles(await syntheticPhoto(page));
  await expect(page.getByAltText('Front photo')).toBeVisible();
  await page.getByLabel('Move photo to another angle').selectOption('Crown');
  await expect(page.getByAltText('Crown photo')).toBeVisible();
  await expect(page.getByText('Moved from Front to Crown.')).toBeVisible();
  await expect(page.locator('.capture-angle-list').getByRole('button', { name: 'Front', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save check-in' }).click();
  const records = page.locator('#records');
  await expect(records).toContainText('Crown');
  await expect(records).not.toContainText('Front');

  // A saved photo moves without being deleted, there and back.
  const edit = async () => {
    await records.locator('summary').first().click();
    await records.getByRole('button', { name: /^Edit/ }).click();
  };
  const move = page.getByLabel('Move photo to another angle');
  await edit();
  await move.selectOption('Back');
  await expect(page.getByAltText('Back photo')).toBeVisible();
  await expect(page.getByText(/Saving will delete/)).toBeHidden();
  await expect(page.getByRole('button', { name: /^Restore saved/ })).toBeHidden();
  await move.selectOption('Crown');
  await expect(page.getByAltText('Crown photo')).toBeVisible();
  await move.selectOption('Top');
  await expect(page.getByAltText('Top photo')).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(records.locator('img')).toHaveCount(1);
  await expect(records).toContainText('Top');
  await expect(records).not.toContainText('Crown');
});

test('a Front photo alone can be rated, noted and measured', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Capture');
  await importPhotos(page, [await syntheticPhoto(page, { name: 'Front.jpg', width: 450, height: 600 })]);
  await page.getByText('Add length or notes', { exact: true }).click();
  await expect(page.locator('form :is(select, input, textarea):disabled')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await visit(page, 'Trends');
  await page.getByRole('button', { name: 'Add a reading · Hairline' }).click();
  await page.getByLabel('Description').selectOption('1');
  await page.getByRole('button', { name: 'Save reading' }).click();
  await expect(page.getByRole('region', { name: 'Hairline', exact: true })).toContainText('Shallow indentation');
});

test('a new check-in starts on the angle this person uses', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Capture');
  // A new journal follows Front and Top. The others are one tick away.
  await expect(angles(page)).toHaveText(['Front', 'Top']);
  await openChoices(page);
  await choice(page, 'Back').check();
  await page.getByRole('button', { name: 'Continue to photos' }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await importPhotos(page, [await syntheticPhoto(page, { name: 'Back.jpg', width: 450, height: 600 })]);
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await visit(page, 'Capture');
  await expect(page.getByRole('button', { name: 'Back', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('all eleven angles show the same kind of example, on the page and in the camera', async ({ page }, info) => {
  const angles = { front: 'Front', top: 'Top', crown: 'Crown', back: 'Back', 'left-side': 'Left side', 'right-side': 'Right side',
    'left-temple': 'Left temple', 'right-temple': 'Right temple', part: 'Center part', scalp: 'Scalp close-up', ends: 'Hair ends' };
  await page.goto('./');
  await page.evaluate(async ({ password, views }) => {
    const [{ create }, { emptyJournal }] = await Promise.all([import('/vault.mjs'), import('/shared.mjs')]);
    const journal = emptyJournal();
    journal.prefs.views = views;
    (await create(password, journal)).close();
  }, { password, views: Object.keys(angles) });
  await page.reload();
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await visit(page, 'Capture');
  const pair = page.locator('.capture-instruction .capture-examples');
  const check = async (view, name, first) => {
    await page.locator('.capture-angle-list').getByRole('button', { name, exact: true }).click();
    await expect(pair).toHaveAttribute('aria-label', name + ', example photos of a woman and a man');
    await expect(pair.getByText('Example', { exact: true })).toHaveCount(2);
    const shown = await pair.locator('.capture-example').evaluateAll(all => Promise.all(all.map(async node => {
      const image = node.querySelector('img');
      await image.decode();
      return [image.src.split('/').at(-1).split('.')[0], node.offsetWidth, node.offsetHeight, getComputedStyle(node).borderRadius];
    })));
    expect(shown.map(([file]) => file)).toEqual([view + '-woman', view + '-man']);
    const [size, other] = shown.map(([, ...rest]) => rest);
    expect(other).toEqual(size);
    expect(size[0] / size[1]).toBeCloseTo(4 / 3, 1);
    if (first) expect(size).toEqual(first);
    return size;
  };
  const widths = info.project.name === 'phone' ? [[390, 844], [320, 640]] : [[1280, 800]];
  for (const [width, height] of widths) {
    await page.setViewportSize({ width, height });
    let first;
    for (const [view, name] of Object.entries(angles)) {
      first = await check(view, name, first);
      await pair.screenshot({ path: info.outputPath(width + '-' + view + '.png') });
    }
    await page.screenshot({ path: info.outputPath(width + '-page.png') });
  }
  // A refresh of the page keeps the same picture elements, so nothing flickers.
  await pair.locator('img').first().evaluate(image => { image.dataset.kept = 'yes'; });
  await page.getByLabel('Date', { exact: true }).fill('2026-01-15');
  await page.getByLabel('Date', { exact: true }).press('Enter');
  await expect(pair.locator('img').first()).toHaveAttribute('data-kept', 'yes');
});

test('the camera guide shows the same example photos', async ({ page }, info) => {
  await openSample(page);
  await visit(page, 'Capture');
  await page.getByRole('button', { name: 'Try camera' }).click();
  await page.getByText('Guide', { exact: true }).click();
  const guide = page.getByRole('img', { name: 'Front, example photos of a woman and a man' });
  await expect(guide.getByText('Example', { exact: true })).toHaveCount(2);
  await page.screenshot({ path: info.outputPath('camera.png') });
});

test('Capture and the camera work while the example photos are still loading', async ({ page }) => {
  let held = 0;
  // Never answered, like a photo on a dead connection.
  await page.route('**/angle-photos/**', () => { held += 1; });
  await openSample(page);
  await visit(page, 'Capture');
  await expect.poll(() => held).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Try camera' }).click();
  await page.getByRole('button', { name: 'Take photo', exact: true }).click();
  await page.getByRole('button', { name: 'Use photo' }).click();
  await expect(page.getByRole('button', { name: /^Front, photo added/ })).toHaveCount(1);
  expect(await page.locator('.capture-example img').evaluateAll(all => all.some(image => image.naturalWidth))).toBe(false);
});

test('Move to… shows its whole name', async ({ page }) => {
  await openSample(page);
  await visit(page, 'Capture');
  await page.getByRole('button', { name: 'Add sample photo' }).click();
  const move = page.locator('.capture-move');
  await expect(move).toBeVisible();
  // Compare with the width the browser itself gives this one choice, arrow included.
  const [given, needed] = await move.evaluate(select => {
    const alone = select.cloneNode();
    alone.append(new Option('Move to…'));
    select.after(alone);
    const given = select.offsetWidth;
    alone.style.width = 'auto';
    const needed = alone.offsetWidth;
    alone.remove();
    return [given, needed];
  });
  expect(given).toBeGreaterThanOrEqual(needed);
  await page.locator('.capture-shot').screenshot({ path: test.info().outputPath('move.png') });
});
