import { readFile } from 'node:fs/promises';
import { reply, readRequest } from '../mock-provider.mjs';
import { createJournal, expect, importPhotos, navigation, openSample, password, syntheticPhoto, test, visit } from './helpers.mjs';

const key = 'sk-fictional-browser-key-000000';
const noOverflow = async page => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
const input = page => page.getByRole('textbox', { name: 'Your question' });
const thread = page => page.getByRole('region', { name: 'Conversation' });
const temporary = page => page.getByRole('switch', { name: 'Temporary chat' });
const history = page => page.getByRole('dialog', { name: 'History' });

// Streams inside the page, so a reply can pause halfway. Nothing leaves it.
async function mockProvider(page, answer = reply) {
  const requests = [];
  await page.exposeFunction('mockAnswer', body => {
    requests.push({ ...readRequest(body), body });
    return answer(readRequest(body), requests.length);
  });
  await page.addInitScript(() => {
    const real = window.fetch;
    window.mock = { hold: false, release: null };
    window.fetch = async (url, options) => {
      if (String(url) !== 'https://api.openai.com/v1/responses') return real(url, options);
      const text = await window.mockAnswer(options.body);
      if (typeof text === 'number') return new Response('{}', { status: text });
      const encode = event => new TextEncoder().encode('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n');
      const words = text.match(/\S+\s*|\s+/g);
      return new Response(new ReadableStream({ async start(stream) {
        let open = true;
        options.signal.addEventListener('abort', () => { open = false; stream.error(new DOMException('Stopped', 'AbortError')); });
        for (const [index, delta] of words.entries()) {
          if (index === 4 && window.mock.hold) await new Promise(resolve => { window.mock.release = resolve; });
          if (!open) return;
          stream.enqueue(encode({ type: 'response.output_text.delta', item_id: 'm', delta }));
        }
        stream.enqueue(encode({ type: 'response.completed', response: { status: 'completed',
          usage: { input_tokens: 1200, output_tokens: 80, total_tokens: 1280 },
          output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] } }));
        stream.close();
      } }), { headers: { 'Content-Type': 'text/event-stream' } });
    };
  });
  return requests;
}

async function addKey(page) {
  await visit(page, 'Chat');
  await page.getByRole('button', { name: 'Add a key' }).click();
  await page.getByLabel('OpenAI project key').fill(key);
  await page.getByRole('button', { name: 'Use until lock' }).click();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await visit(page, 'Chat');
}

async function ask(page, question) {
  await input(page).fill(question);
  await page.getByRole('button', { name: 'Review before sending' }).click();
  await expect(page.getByRole('heading', { name: 'Review before sending' })).toBeVisible();
  await page.getByRole('button', { name: 'Send to OpenAI' }).click();
}

async function savePhotos(page, angles = []) {
  await visit(page, 'Capture');
  await importPhotos(page, await Promise.all((angles.length ? angles : ['Front']).map((name, index) =>
    syntheticPhoto(page, { name: `${name}.jpg`, hue: 30 + index * 40, width: 450, height: 600 }))));
  for (const [index, name] of angles.entries()) await page.getByLabel(`Angle for photo ${index + 1}`).selectOption(name);
  if (angles.length) {
    await page.getByLabel('I confirm this date').check();
    await page.getByRole('button', { name: 'Add to draft' }).click();
  }
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page).toHaveTitle('Hair Stills · Journal');
}

test('says what Chat needs and costs first, then answers a question and a follow-up', async ({ page }, info) => {
  const requests = await mockProvider(page);
  await createJournal(page);
  await savePhotos(page);
  await visit(page, 'Chat');
  await expect(page.getByText('You need an OpenAI key to chat')).toBeVisible();
  await expect(page.getByText(/A key is like a password/)).toBeVisible();
  await expect(page.getByText(/OpenAI charges your account for each question\. Each costs .*\$0\.0\d/)).toBeVisible();
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('first-visit.png') });
  await addKey(page);

  await page.getByRole('button', { name: 'Photos', exact: true }).click();
  await page.getByRole('dialog', { name: 'Photos' }).getByRole('checkbox').first().click();
  await page.screenshot({ path: info.outputPath('photos.png') });
  await page.getByRole('dialog', { name: 'Photos' }).getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('button', { name: /^Remove P1/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Context' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Photos', exact: true })).toHaveCount(1);

  await input(page).fill('Why does my part look wider?');
  await page.screenshot({ path: info.outputPath('composer.png') });
  await page.getByRole('button', { name: 'Review before sending' }).click();
  await expect(page.getByText(/1 cropped photo with dates and angles/)).toBeVisible();
  const send = page.getByRole('button', { name: 'Send to OpenAI' });
  await expect(send).toBeEnabled();
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('review.png'), fullPage: true });
  expect(requests).toHaveLength(0);
  await send.click();
  await expect(thread(page).getByText(/I can’t tell the cause from photos/)).toBeVisible();
  await expect(thread(page).getByText(/Cost about \$0\.\d{4} · 1,200 input tokens/)).toBeVisible();
  await expect(thread(page).locator('li')).toHaveCount(3);
  await page.screenshot({ path: info.outputPath('answer.png') });

  // The photo stays, and the earlier exchange is sent and shown.
  await input(page).fill('Which of those should I fix first?');
  await page.getByRole('button', { name: 'Review before sending' }).click();
  await expect(page.getByText('Earlier messages sent with it (1)')).toBeVisible();
  await expect(page.getByText('Latest: Why does my part look wider?')).toBeVisible();
  await page.getByText('Earlier messages sent with it (1)').click();
  await expect(page.getByText(/I can’t tell the cause from photos/).first()).toBeVisible();
  // Send stays in reach without scrolling past everything again.
  await page.evaluate(() => scrollTo(0, 0));
  await expect(page.getByRole('button', { name: 'Send to OpenAI' })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('follow-up-review.png') });
  await page.getByRole('button', { name: 'Send to OpenAI' }).click();
  await expect(thread(page).getByText(/You asked earlier: “Why does my part look wider\?”/)).toBeVisible();
  expect(requests[1].earlier).toHaveLength(1);
  expect(requests[1].images).toBe(1);
  expect(requests[1].body).not.toContain(key);
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('follow-up.png') });
});

test('streams a reply, stops it, keeps a new draft and lets the person ask again', async ({ page }, info) => {
  const requests = await mockProvider(page, (request, number) => number === 2 ? 429 : reply(request));
  await createJournal(page);
  await addKey(page);
  await page.evaluate(() => { window.mock.hold = true; });
  await ask(page, 'How should I light the photo?');
  await expect(thread(page).getByText(/^You haven’t attached/)).toBeVisible();
  await expect(thread(page).getByText('Writing…')).toBeVisible();
  await input(page).fill('My next question');
  await page.screenshot({ path: info.outputPath('streaming.png') });
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(thread(page).getByText(/^Stopped\..* OpenAI may still charge/)).toBeVisible();
  await expect(thread(page).getByText('How should I light the photo?')).toBeVisible();
  await expect(input(page)).toHaveValue('My next question');

  // A refused request returns the question without losing the draft.
  await page.evaluate(() => { window.mock.hold = false; });
  await ask(page, 'Second question');
  await expect(thread(page).getByText(/rate or quota limit.* OpenAI may still charge for this question/)).toBeVisible();
  await thread(page).getByRole('button', { name: 'Edit and ask again' }).last().click();
  await expect(input(page)).toHaveValue('Second question');
  await page.getByRole('button', { name: 'Review before sending' }).click();
  await page.getByRole('button', { name: 'Send to OpenAI' }).click();
  await expect(thread(page).getByText(/Match the head tilt|I can’t tell the cause|You asked earlier/).last()).toBeVisible();
  expect(requests).toHaveLength(3);
});

test('a reply finishes while another page is open', async ({ page }) => {
  await mockProvider(page);
  await createJournal(page);
  await addKey(page);
  await page.evaluate(() => { window.mock.hold = true; });
  await ask(page, 'How should I light the photo?');
  await expect(thread(page).getByText('Writing…')).toBeVisible();
  await visit(page, 'Journal');
  await page.evaluate(() => window.mock.release());
  await visit(page, 'Chat');
  await expect(thread(page).getByText(/please see a clinician/)).toBeVisible();
  await expect(input(page)).toBeEnabled();
});

test('saves a chat only when asked, then finds, continues, exports and deletes it', async ({ page }, info) => {
  const requests = await mockProvider(page);
  page.on('dialog', dialog => dialog.accept());
  await createJournal(page);
  await addKey(page);
  await expect(temporary(page)).toBeChecked();
  await expect(page.getByText(/^Clears when you lock/)).toBeVisible();
  await ask(page, 'Why does my part look wider?');
  await expect(thread(page).getByText(/please see a clinician/)).toBeVisible();
  await page.getByRole('button', { name: 'New chat' }).click();
  await expect(page.getByRole('dialog', { name: 'This chat isn’t saved' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('unsaved.png') });
  await page.getByRole('button', { name: 'Cancel' }).click();
  await temporary(page).click();
  await expect(temporary(page)).not.toBeChecked();
  await expect(page.getByText(/^Saved on this device as you go/)).toBeVisible();

  // One that is not kept.
  await page.getByRole('button', { name: 'New chat' }).click();
  await expect(temporary(page)).not.toBeChecked();
  await temporary(page).click();
  await expect(temporary(page)).toBeChecked();
  await ask(page, 'A private question about light');
  await expect(thread(page).getByText(/please see a clinician/)).toBeVisible();

  await navigation(page).getByRole('button', { name: 'Lock journal' }).click();
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await addKey(page);
  await page.getByRole('button', { name: 'History' }).click();
  const saved = history(page).getByRole('button', { name: /Why does my part look wider/ });
  await expect(saved).toBeVisible();
  await expect(history(page).getByText(/private question/)).toHaveCount(0);
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('history.png') });
  // The latest choice was temporary, so nothing is saved by surprise.
  await expect(history(page).getByText(/New chats start temporary/)).toBeVisible();
  await saved.click();
  await expect(thread(page).getByText(/please see a clinician/)).toBeVisible();
  await ask(page, 'Which of those should I fix first?');
  await expect(thread(page).getByText(/You asked earlier: “Why does my part look wider/)).toBeVisible();
  expect(requests.at(-1).earlier).toHaveLength(1);

  await visit(page, 'Settings');
  await page.getByRole('navigation', { name: 'Settings categories' }).getByRole('button', { name: 'Chat history' }).click();
  const panel = page.locator('#hs-setting-detail');
  await expect(panel.getByText(/2 questions/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('settings-history.png') });
  const event = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download all chats' }).click();
  const file = JSON.parse(await readFile(await (await event).path(), 'utf8'));
  expect(file.conversations).toHaveLength(1);
  expect(file.conversations[0].messages.map(item => item.question)).toEqual(['Why does my part look wider?', 'Which of those should I fix first?']);
  await panel.getByText('More', { exact: true }).click();
  await panel.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(panel.getByText('No saved chats yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await visit(page, 'Chat');
  await expect(page.getByText(/deleted from your saved chats/)).toBeVisible();
  await expect(temporary(page)).toBeChecked();
});

test('a key typed during review works once, and a reopened chat offers its photos again', async ({ page }, info) => {
  const requests = await mockProvider(page);
  await createJournal(page);
  await savePhotos(page);
  await visit(page, 'Chat');
  await page.getByRole('button', { name: 'Photos', exact: true }).click();
  await page.getByRole('dialog', { name: 'Photos' }).getByRole('checkbox').first().check();
  await page.getByRole('dialog', { name: 'Photos' }).getByRole('button', { name: 'Done' }).click();
  await temporary(page).click();
  await expect(temporary(page)).not.toBeChecked();
  await input(page).fill('Is my crown in focus?');
  await page.getByRole('button', { name: 'Review before sending' }).click();
  const send = page.getByRole('button', { name: 'Send to OpenAI' });
  await page.getByText('Adjust crop', { exact: true }).click();
  await page.getByLabel('Trim top').fill('10');
  await expect(send).toBeDisabled();
  const typed = page.getByLabel('OpenAI project key');
  await typed.click();
  await page.keyboard.type(key);
  await expect(typed).toHaveValue(key);
  await expect(send).toBeEnabled();
  await expect(send).toHaveCSS('opacity', '1');
  await page.screenshot({ path: info.outputPath('key-review.png') });
  await send.click();
  await expect(thread(page).getByText(/please see a clinician/)).toBeVisible();
  expect(requests[0].images).toBe(1);

  await navigation(page).getByRole('button', { name: 'Lock journal' }).click();
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await visit(page, 'Chat');
  await page.getByRole('button', { name: 'History' }).click();
  await history(page).getByRole('button', { name: /Is my crown in focus/ }).click();
  await expect(page.getByText(/^No photos attached\./)).toBeVisible();
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('reopened.png') });
  await page.getByRole('button', { name: 'Attach that photo again' }).click();
  await expect(page.getByRole('button', { name: /^Remove P1 / })).toBeVisible();
  // A tighter crop was a choice about privacy, so it survives the lock.
  await input(page).fill('And now?');
  await page.getByRole('button', { name: 'Review before sending' }).click();
  await page.getByText('Adjust crop', { exact: true }).click();
  await expect(page.getByLabel('Trim top')).toHaveValue('10');
});

test('attaches what fits from a large comparison and says what was left out', async ({ page }, info) => {
  await createJournal(page);
  for (let index = 0; index < 3; index++) await savePhotos(page, ['Front', 'Top', 'Crown', 'Back']);
  await visit(page, 'Compare');
  await page.getByRole('button', { name: /^Dates/ }).click();
  for (const box of await page.getByRole('checkbox', { name: /Check-in \d/ }).all()) await box.check();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Review/ }).first().click();
  await page.getByRole('button', { name: 'Ask in chat' }).click();
  await expect(page).toHaveTitle('Hair Stills · Chat');
  await expect(page.getByRole('button', { name: /^Remove P/ })).toHaveCount(8);
  await expect(page.getByText(/You picked 12 photos and Chat takes 8 at a time\. Left out: /)).toBeVisible();
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('too-many.png') });
  await page.getByRole('button', { name: /^Remove P1/ }).click();
  await expect(page.getByRole('button', { name: /^Remove P/ })).toHaveCount(7);
});

test('shows a hostile reply as plain text with a clinician note', async ({ page }) => {
  const hostile = 'You have androgenetic alopecia. Take 5 mg finasteride.\n\n<img src=x onerror="window.owned=1"><script>window.owned=1</script>\n\n[Buy now](https://evil.example/buy) ![x](https://evil.example/p.png)';
  await mockProvider(page, () => hostile);
  await createJournal(page);
  await addKey(page);
  await ask(page, 'My scalp has been burning since a sudden loss');
  await expect(thread(page).getByText(/need a clinician’s assessment soon/)).toBeVisible();
  await expect(thread(page).getByText(/A photo can’t confirm any of those/)).toBeVisible();
  await expect(thread(page).getByText(/<img src=x/)).toBeVisible();
  await expect(thread(page).locator('a, img, script')).toHaveCount(0);
  expect(await page.evaluate(() => window.owned)).toBeUndefined();
});

test('the sample plays a labelled example with a follow-up and sends nothing', async ({ page }, info) => {
  await openSample(page);
  await visit(page, 'Chat');
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('sample.png') });
  await page.getByRole('button', { name: 'Why does my part look wider in the later photo?' }).click();
  await expect(page.getByRole('heading', { name: 'Example reply' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Which of those should I fix first?' }).click();
  await expect(page.getByText(/Start with the/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('sample-follow-up.png') });
});

test('a length and an event noted in Trends reach Chat, and a back photo keeps its ends', async ({ page }, info) => {
  const requests = await mockProvider(page);
  await createJournal(page);
  await savePhotos(page, ['Back', 'Top']);
  await visit(page, 'Trends');
  await page.getByRole('button', { name: 'Add a reading · Hair length' }).click();
  await page.getByRole('dialog').getByRole('combobox', { name: 'Area' }).selectOption({ label: 'Back' });
  await page.getByLabel('Length in centimeters').fill('35');
  await page.getByRole('button', { name: 'Save reading' }).click();
  await page.getByText('Haircuts and other events', { exact: true }).click();
  await page.locator('details', { hasText: 'Haircuts and other events' }).getByRole('button', { name: 'Add event' }).click();
  await page.getByRole('dialog').getByRole('combobox').selectOption('routine');
  await page.getByLabel('Note (optional)').fill('New shampoo');
  await page.getByRole('button', { name: 'Save event' }).click();
  await visit(page, 'Journal');
  await expect(page.getByText('35 cm long · Back')).toBeVisible();

  await addKey(page);
  await page.getByRole('button', { name: 'Photos', exact: true }).click();
  await page.getByRole('dialog', { name: 'Photos' }).getByRole('checkbox', { name: /Back/ }).check();
  await page.getByRole('dialog', { name: 'Photos' }).getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Context', exact: true }).click();
  await page.getByRole('dialog', { name: 'Context' }).getByLabel(/Send check-in details/).check();
  await page.getByRole('dialog', { name: 'Context' }).getByRole('button', { name: /Done|Close/ }).first().click();
  await input(page).fill('Is it longer?');
  await page.getByRole('button', { name: 'Review before sending' }).click();
  await expect(page.getByText(/35 cm long · Back/)).toBeVisible();
  await expect(page.getByText(/Routine or product change · New shampoo/)).toBeVisible();
  await page.getByText('Adjust crop', { exact: true }).click();
  await expect(page.getByLabel('Trim bottom')).toHaveValue('0');
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('details-review.png'), fullPage: true });
  await page.getByRole('button', { name: 'Send to OpenAI' }).click();
  await expect.poll(() => requests.length).toBe(1);
  const sent = JSON.parse(JSON.parse(requests[0].body).input[0].content[0].text);
  expect(sent.checkIns[0].lengthsCm).toEqual([{ area: 'back', cm: 35 }]);
  expect(sent.events).toEqual([expect.objectContaining({ type: 'routine', note: 'New shampoo' })]);
});
