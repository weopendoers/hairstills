import { readFile } from 'node:fs/promises';
import { createJournal, expect, navigation, openSample, password, test, visit } from './helpers.mjs';

const row = (page, name) => page.getByRole('navigation', { name: 'Settings categories' }).getByRole('button', { name });
const panel = page => page.locator('#hs-setting-detail');
const phone = page => page.viewportSize().width < 780;

// Phones show the list and a section one at a time.
async function open(page, name) {
  const back = page.getByRole('button', { name: 'Back to Settings' });
  if (await back.isVisible()) await back.click();
  await row(page, name).click();
  await expect(page.locator('#hs-setting-title')).toHaveText(name);
}

async function relock(page) {
  await page.getByRole('button', { name: 'Close settings' }).click();
  await navigation(page).getByRole('button', { name: 'Lock journal' }).click();
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page).toHaveTitle('Hair Stills · Overview');
}

test('groups every setting once, fits the screen and opens each section', async ({ page }, info) => {
  await createJournal(page);
  await visit(page, 'Settings');
  const index = page.getByRole('navigation', { name: 'Settings categories' });
  await expect(index.getByRole('heading')).toHaveText(['Data & backup', 'Access & privacy', 'AI', 'App']);
  const names = await index.locator('.hs-setting-link > span:nth-child(2)').allTextContents();
  expect(new Set(names).size).toBe(12);
  await page.screenshot({ path: info.outputPath('index.png') });
  for (const name of names) {
    await open(page, name);
    const overflow = await panel(page).evaluate(node => node.scrollWidth - node.clientWidth);
    expect(overflow, name + ' horizontal overflow').toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath(name.replaceAll(/\W+/g, '-') + '.png') });
  }
});

test('downloads an encrypted copy and verifies the saved file', async ({ page }, info) => {
  await createJournal(page);
  await visit(page, 'Settings');
  await open(page, 'Backups & export');
  const download = page.waitForEvent('download');
  await panel(page).getByRole('button', { name: 'Download encrypted backup' }).click();
  const file = info.outputPath('copy.enc');
  await (await download).saveAs(file);
  expect((await readFile(file)).length).toBeGreaterThan(100);
  await panel(page).getByText('Verify a downloaded backup').click();
  await panel(page).getByLabel('Backup file').setInputFiles(file);
  await expect(panel(page).getByText(/File verified/)).toBeVisible();
});

test('review switches change what Chat does, and usage survives a lock', async ({ page }) => {
  let requests = 0;
  await page.route('https://api.openai.com/**', route => {
    requests++;
    return route.fulfill({ json: {
      status: 'completed', usage: { input_tokens: 345, output_tokens: 22, total_tokens: 367 },
      output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ tips: ['framing'] }) }] }],
    } });
  });
  await createJournal(page);
  await visit(page, 'Settings');
  await open(page, 'Provider & model');
  await panel(page).getByLabel('OpenAI project key').fill('sk-fictional-browser-key-000000');
  await panel(page).getByRole('button', { name: 'Save on this device' }).click();
  await expect(panel(page).getByText(/Key saved here/)).toBeVisible();

  await open(page, 'Review before sending');
  const ask = panel(page).getByRole('switch', { name: /Text chat/ });
  await expect(panel(page).getByRole('switch')).toHaveCount(3);
  for (const control of await panel(page).getByRole('switch').all()) await expect(control).toBeChecked();
  await ask.click();
  await expect(ask).not.toBeChecked();
  await expect(panel(page).getByRole('status')).toContainText('Nothing has been sent');
  expect(requests).toBe(0);

  await page.getByRole('button', { name: 'Close settings' }).click();
  await visit(page, 'Chat');
  await page.getByRole('textbox').fill('How should I frame the next photo?');
  await page.getByRole('button', { name: 'Send to OpenAI' }).click();
  await expect.poll(() => requests).toBe(1);
  await expect(page.getByText(/345 input tokens/)).toBeVisible();

  await visit(page, 'Settings');
  await relock(page);
  await visit(page, 'Settings');
  await open(page, 'Usage & cost');
  await expect(panel(page).getByText(/^1 request · about \$0\.\d{4}$/)).toHaveCount(2);
  await panel(page).getByText('Recent requests (1)').click();
  await expect(panel(page).getByText(/345 input tokens, 22 output tokens/)).toBeVisible();

  await open(page, 'Review before sending');
  await expect(ask).not.toBeChecked();
  await ask.focus();
  await page.keyboard.press('Space');
  await expect(ask).toBeChecked();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await visit(page, 'Chat');
  await page.getByRole('textbox').fill('And after that?');
  await page.getByRole('button', { name: 'Review before sending' }).click();
  await expect(page.getByRole('button', { name: 'Send to OpenAI' })).toBeVisible();
  expect(requests).toBe(1);
});

test('keeps the reminder and activity choices, and the lock delay', async ({ page }) => {
  await createJournal(page);
  await visit(page, 'Settings');
  await open(page, 'Check-in reminders');
  await panel(page).getByRole('combobox').selectOption('30');
  await open(page, 'Activity log');
  await panel(page).getByRole('button', { name: 'Keep an activity log' }).click();
  await expect(panel(page).getByText('Recording is on.')).toBeVisible();
  await open(page, 'Journal access');
  await panel(page).getByLabel(/Lock after time/).selectOption('1');
  await relock(page);
  await visit(page, 'Settings');
  await open(page, 'Check-in reminders');
  await expect(panel(page).getByRole('combobox')).toHaveValue('30');
  await open(page, 'Activity log');
  await expect(panel(page).getByText('Recording is on.')).toBeVisible();
  await open(page, 'Journal access');
  await expect(panel(page).getByLabel(/Lock after time/)).toHaveValue('1');
});

test('the sample shows only settings that work there', async ({ page }, info) => {
  await openSample(page);
  await visit(page, 'Settings');
  await expect(page.locator('.hs-setting-link')).toHaveCount(3);
  await page.screenshot({ path: info.outputPath('sample.png') });
  await open(page, 'Photo quality');
  const quality = panel(page).getByRole('combobox');
  await quality.selectOption('compact');
  await expect(panel(page).getByText('Photo quality saved.')).toBeVisible();
  await open(page, 'About & updates');
  await open(page, 'Photo quality');
  await expect(quality).toHaveValue('compact');
  await open(page, 'Export photos');
  await expect(page.getByText(/unavailable/i)).toHaveCount(0);
  if (phone(page)) await page.getByRole('button', { name: 'Back to Settings' }).click();
  await page.getByRole('button', { name: 'Exit sample' }).click();
  await expect(page.getByRole('button', { name: 'Start a journal' })).toBeVisible();
});
