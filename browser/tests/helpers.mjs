import { expect, test as base } from '@playwright/test';

export const password = 'synthetic journal password';

// Every test fails on an uncaught page error and never reaches a real service.
export const test = base.extend({
  page: async ({ page, baseURL }, use) => {
    const errors = [];
    const outside = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(url => url.origin !== new URL(baseURL).origin && /^https?:$/.test(url.protocol), route => {
      outside.push(route.request().url());
      return route.abort();
    });
    await use(page);
    expect(errors, 'uncaught page errors').toEqual([]);
    expect(outside, 'unexpected network requests').toEqual([]);
  },
});
export { expect };

export const navigation = page => page.locator('#bar');
export const visit = (page, name) => navigation(page).getByRole('button', { name, exact: true }).click();

export async function openSample(page) {
  await page.goto('./');
  await page.getByRole('button', { name: 'Explore with sample photos' }).click();
  await expect(page).toHaveTitle('Hair Stills · Overview');
}

export async function createJournal(page) {
  await page.goto('./');
  await page.getByRole('button', { name: 'Use this browser only' }).click();
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create journal' }).click();
  await expect(page).toHaveTitle('Hair Stills · Overview');
}

// A drawn pattern keeps fixtures free of personal photos and gives zoom tests detail.
export async function syntheticPhoto(page, { name = 'synthetic.jpg', hue = 30, width = 900, height = 1200 } = {}) {
  const base64 = await page.evaluate(({ hue, width, height }) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const draw = canvas.getContext('2d');
    draw.fillStyle = `hsl(${hue} 35% 70%)`;
    draw.fillRect(0, 0, width, height);
    draw.strokeStyle = `hsl(${hue} 45% 25%)`;
    draw.lineWidth = 4;
    for (let x = -height; x < width; x += 28) {
      draw.beginPath();
      draw.moveTo(x, 0);
      draw.lineTo(x + height / 2, height);
      draw.stroke();
    }
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }, { hue, width, height });
  return { name, mimeType: 'image/jpeg', buffer: Buffer.from(base64, 'base64') };
}

export async function importPhotos(page, files) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose photos', exact: true }).click();
  await (await chooser).setFiles(files);
}

// CDP delivers trusted touches through the browser's own scroll and gesture arbitration.
export async function touch(page, run) {
  const session = await page.context().newCDPSession(page);
  // A timestamp in seconds keeps speed tests independent of a busy computer.
  const send = (type, points, timestamp) => session.send('Input.dispatchTouchEvent', {
    type, timestamp, touchPoints: points.map(([x, y], id) => ({ x, y, id })),
  });
  await run(send);
  await session.detach();
}

export async function fingers(page, from, to, steps = 12) {
  await touch(page, async send => {
    await send('touchStart', from);
    for (let i = 1; i <= steps; i++) {
      await send('touchMove', from.map(([x, y], n) => [x + (to[n][0] - x) * i / steps, y + (to[n][1] - y) * i / steps]));
      await page.waitForTimeout(12);
    }
    await send('touchEnd', []);
  });
}
