import { readFile } from 'node:fs/promises';
import { reply, readRequest } from '../mock-provider.mjs';
import { createJournal, expect, fingers, importPhotos, navigation, openSample, password, syntheticPhoto, test, touch, visit } from './helpers.mjs';

const key = 'sk-fictional-browser-key-000000';
const noOverflow = async page => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
const input = page => page.getByRole('textbox', { name: 'Your question' });
const thread = page => page.getByRole('region', { name: 'Conversation' });
const temporary = page => page.getByRole('switch', { name: 'Temporary chat' });
const history = page => page.getByRole('dialog', { name: 'History' });
const options = page => history(page).getByText('Options', { exact: true });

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
  await expect(page.getByRole('button', { name: 'What to share' })).toHaveCount(1);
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
  await expect(thread(page).getByText(/^Cost about \$0\.\d{4}$/)).toBeVisible();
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

test('a slow reply finishes past the lock time, also in the background, and stays to be read', async ({ page }) => {
  await page.clock.install();
  await mockProvider(page);
  await createJournal(page);
  await addKey(page);
  await page.evaluate(() => { window.mock.hold = true; });
  await ask(page, 'Why does hair look thinner when wet?');
  await expect.poll(() => page.evaluate(() => !!window.mock.release)).toBe(true);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.runFor(150_000);
  await page.evaluate(() => window.mock.release());
  await expect(thread(page).getByText(/^Cost about/)).toBeVisible();
  await page.clock.runFor(90_000);
  await expect(page).toHaveTitle('Hair Stills · Chat');
  // Showing the reply scrolls, which counts as use. On a busy machine that event
  // can arrive while the clock already runs, so allow a full wait from here.
  await page.clock.runFor(125_000);
  await expect(page.getByRole('heading', { name: 'Unlock your journal' })).toBeVisible();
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
  await expect(history(page).getByText(/New chats start temporary/)).toBeHidden();
  await options(page).click();
  await expect(history(page).getByText(/New chats start temporary/)).toBeVisible();
  await saved.click();
  await expect(thread(page).getByText(/please see a clinician/)).toBeVisible();
  await ask(page, 'Which of those should I fix first?');
  await expect(thread(page).getByText(/You asked earlier: “Why does my part look wider/)).toBeVisible();
  expect(requests.at(-1).earlier).toHaveLength(1);

  await page.getByRole('button', { name: 'History', exact: true }).click();
  await expect(history(page).getByText(/2 questions/)).toBeVisible();
  await options(page).click();
  const event = page.waitForEvent('download');
  await history(page).getByRole('button', { name: 'Download all chats' }).click();
  const file = JSON.parse(await readFile(await (await event).path(), 'utf8'));
  expect(file.conversations).toHaveLength(1);
  expect(file.conversations[0].messages.map(item => item.question)).toEqual(['Why does my part look wider?', 'Which of those should I fix first?']);
  await history(page).getByText('More', { exact: true }).click();
  await history(page).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(history(page).getByText('No saved chats yet.')).toBeVisible();
  await history(page).getByRole('button', { name: 'Close' }).click();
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
  await page.getByText('Adjust photo', { exact: true }).click();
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
  await page.getByText('Adjust photo', { exact: true }).click();
  await expect(page.getByLabel('Trim top')).toHaveValue('10');
});

test('attaches what fits from a large comparison and says what was left out', async ({ page }, info) => {
  await createJournal(page);
  for (let index = 0; index < 3; index++) await savePhotos(page, ['Front', 'Top', 'Crown', 'Back']);
  await visit(page, 'Compare');
  await page.getByRole('button', { name: /^Dates/ }).click();
  for (const box of await page.getByRole('checkbox', { name: /Check-in \d/ }).all()) await box.check();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Ask AI', exact: true }).first().click();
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
  await page.getByRole('button', { name: 'What to share', exact: true }).click();
  await page.getByRole('dialog', { name: 'What to share' }).getByLabel(/Send check-in details/).check();
  await page.getByRole('dialog', { name: 'What to share' }).getByRole('button', { name: /Done|Close/ }).first().click();
  await input(page).fill('Is it longer?');
  await page.getByRole('button', { name: 'Review before sending' }).click();
  await expect(page.getByText(/35 cm long · Back/)).toBeVisible();
  await expect(page.getByText(/Routine or product change · New shampoo/)).toBeVisible();
  await page.getByText('Adjust photo', { exact: true }).click();
  await expect(page.getByLabel('Trim bottom')).toHaveValue('0');
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('details-review.png'), fullPage: true });
  await page.getByRole('button', { name: 'Send to OpenAI' }).click();
  await expect.poll(() => requests.length).toBe(1);
  const sent = JSON.parse(JSON.parse(requests[0].body).input[0].content[0].text);
  expect(sent.checkIns[0].lengthsCm).toEqual([{ area: 'back', cm: 35 }]);
  expect(sent.events).toEqual([expect.objectContaining({ type: 'routine', note: 'New shampoo' })]);
});

// How much of the drawer is in view, from 0 to 1. Null while it is closed.
const inView = page => history(page).evaluateAll(([dialog]) => {
  if (!dialog?.open) return null;
  const { right, width } = dialog.getBoundingClientRect();
  return Math.round(right / width * 100) / 100;
});
const swipe = (page, from, to, steps) => fingers(page, [from], [to], steps);
// 80 pixels in 64 milliseconds, however long the test itself takes.
const flick = (page, [x, y], way) => touch(page, async send => {
  const start = Date.now() / 1000;
  await send('touchStart', [[x, y]], start);
  for (let i = 1; i <= 4; i++) await send('touchMove', [[x + way * 20 * i, y]], start + i * .016);
  await send('touchEnd', [], start + .08);
});
const phoneOnly = info => test.skip(info.project.name !== 'phone', 'Touch needs the phone project');
const openHistory = async page => {
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await expect.poll(() => inView(page)).toBe(1);
};

// Moves in small steps and keeps the finger down for the caller.
async function pull(page, send, from, to) {
  await send('touchStart', [from]);
  for (let i = 1; i <= 10; i++) await send('touchMove', [[from[0] + (to[0] - from[0]) * i / 10, from[1] + (to[1] - from[1]) * i / 10]]);
  await page.waitForTimeout(150);
}

// Saves chats through the app and returns to the last one.
async function saveChats(page, questions) {
  await temporary(page).click();
  await expect(temporary(page)).not.toBeChecked();
  for (const [index, question] of questions.entries()) {
    if (index) await page.getByRole('button', { name: 'New chat' }).click();
    await ask(page, question);
    await expect(thread(page).getByText(/please see a clinician/)).toBeVisible();
  }
}

test('History follows a finger, then opens or closes by distance or a flick', async ({ page }, info) => {
  phoneOnly(info);
  await createJournal(page);
  await visit(page, 'Chat');
  await expect(temporary(page)).toBeEnabled();
  await page.evaluate(() => document.activeElement.blur());
  await touch(page, async send => {
    await pull(page, send, [60, 300], [240, 310]);
    const half = await inView(page);
    expect(half).toBeCloseTo(172 / 343, 1);
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath('half-open.png') });
    await send('touchEnd', []);
  });
  await expect.poll(() => inView(page), 'half way opens').toBe(1);
  await expect(history(page).getByText(/^No saved chats\. Saving is off\./)).toBeVisible();
  await page.screenshot({ path: info.outputPath('open-empty.png') });

  await touch(page, async send => {
    await pull(page, send, [300, 400], [250, 400]);
    await send('touchEnd', []);
  });
  await expect.poll(() => inView(page), 'a short slow drag goes back').toBe(1);
  await touch(page, async send => {
    await pull(page, send, [300, 400], [150, 400]);
    await send('touchEnd', []);
  });
  await expect(history(page)).toBeHidden();
  await expect(page.getByRole('button', { name: 'History', exact: true })).toBeFocused();

  await touch(page, async send => {
    await pull(page, send, [60, 300], [120, 300]);
    await send('touchEnd', []);
  });
  await expect(history(page), 'a short slow drag does not open it').toBeHidden();
  await flick(page, [60, 300], 1);
  await expect.poll(() => inView(page), 'a flick opens').toBe(1);
  await flick(page, [300, 400], -1);
  await expect(history(page)).toBeHidden();
  // Caught on its way open, it stays with the finger.
  const slow = await page.addStyleTag({ content: '.chat-drawer:not([data-dragging]) { transition-duration:3s !important; }' });
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await touch(page, async send => {
    await pull(page, send, [300, 400], [250, 400]);
    const caught = await inView(page);
    expect(caught).toBeLessThan(0.95);
    await page.waitForTimeout(300);
    expect(await inView(page), 'waits for the finger').toBe(caught);
    await slow.evaluate(node => node.remove());
    await send('touchMove', [[60, 400]]);
    await page.waitForTimeout(120);
    await send('touchEnd', []);
  });
  await expect(history(page)).toBeHidden();
  await flick(page, [60, 300], 1);
  await expect.poll(() => inView(page)).toBe(1);
  await flick(page, [300, 400], -1);
  await expect(history(page), 'a flick closes').toBeHidden();
  // Far enough to open, then thrown back.
  await touch(page, async send => {
    await pull(page, send, [60, 300], [300, 300]);
    const start = Date.now() / 1000;
    for (const [i, x] of [280, 260, 240].entries()) await send('touchMove', [[x, 300]], start + i * .016);
    await send('touchEnd', [], start + .05);
  });
  await expect(history(page), 'the last direction wins').toBeHidden();
});

test('History never stays half open after an interrupted drag', async ({ page }, info) => {
  phoneOnly(info);
  await mockProvider(page);
  await createJournal(page);
  await addKey(page);
  await saveChats(page, ['How should I light the photo?']);
  const interrupted = async (from, to, interrupt) => {
    await touch(page, async send => {
      await pull(page, send, from, to);
      expect(await inView(page)).toBeGreaterThan(0.1);
      expect(await inView(page)).toBeLessThan(0.9);
      await interrupt(send);
    });
  };
  await interrupted([60, 300], [260, 300], send => send('touchCancel', []));
  await expect(history(page)).toBeHidden();
  await interrupted([60, 300], [260, 300], async send => {
    await send('touchStart', [[260, 300], [300, 500]]);
    await expect(history(page)).toBeHidden();
    await send('touchEnd', []);
  });
  await expect(history(page)).toBeHidden();
  await interrupted([60, 300], [260, 300], async send => {
    await page.keyboard.press('Escape');
    await expect(history(page)).toBeHidden();
    await send('touchMove', [[280, 300]]);
    await send('touchEnd', []);
  });
  await expect(history(page)).toBeHidden();

  // The list redraws while the finger rests on one of its rows.
  await openHistory(page);
  const row = history(page).getByRole('button', { name: /How should I light/ });
  const box = await row.boundingBox();
  for (const [x, open] of [[200, true], [90, false]]) {
    await interrupted([250, box.y + 20], [x, box.y + 20], async send => {
      await row.evaluate(node => node.closest('ul').replaceWith(node.closest('ul').cloneNode(true)));
      await send('touchMove', [[x - 5, box.y + 20]]);
      await page.waitForTimeout(120);
      await send('touchEnd', []);
    });
    if (open) await expect.poll(() => inView(page)).toBe(1);
    else await expect(history(page)).toBeHidden();
  }

  // Leaving Chat takes the drawer along, and it works again afterwards.
  await interrupted([60, 300], [260, 300], async send => {
    await page.evaluate(() => [...document.querySelectorAll('#bar button')].find(node => node.textContent.trim() === 'Journal').click());
    await expect(page).toHaveTitle('Hair Stills · Journal');
    await send('touchEnd', []);
  });
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await visit(page, 'Chat');
  await expect(temporary(page)).toBeEnabled();
  await swipe(page, [60, 300], [260, 300]);
  await expect.poll(() => inView(page)).toBe(1);
});

test('a swipe leaves scrolling, selection, typing, buttons and the browser edges alone', async ({ page }, info) => {
  phoneOnly(info);
  const long = 'Match the camera height. '.repeat(90) + '\n\n```\n' + 'wide '.repeat(60) + '\n```\n\nThe end.';
  await mockProvider(page, () => long);
  await createJournal(page);
  await savePhotos(page, ['Front', 'Top', 'Crown', 'Back']);
  await addKey(page);
  await page.getByRole('button', { name: 'Photos', exact: true }).click();
  for (const box of await page.getByRole('dialog', { name: 'Photos' }).getByRole('checkbox').all()) await box.check();
  const photos = await page.getByRole('dialog', { name: 'Photos' }).boundingBox();
  await swipe(page, [60, photos.y + 60], [300, photos.y + 60]);
  await expect(page.getByRole('dialog', { name: 'Photos' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Photos' }).getByRole('button', { name: 'Done' }).click();
  await ask(page, 'How do I keep photos the same?');
  await expect(thread(page).getByText('The end.')).toBeVisible();
  const none = async why => { await page.waitForTimeout(300); await expect(history(page), why).toBeHidden(); };

  const strip = page.locator('.chat-strip');
  const photo = await strip.boundingBox();
  await swipe(page, [300, photo.y + 25], [100, photo.y + 25]);
  await expect.poll(() => strip.evaluate(node => node.scrollLeft)).toBeGreaterThan(30);
  await swipe(page, [100, photo.y + 25], [300, photo.y + 25]);
  await none('photo strip');
  const field = await input(page).boundingBox();
  await swipe(page, [80, field.y + 20], [300, field.y + 20]);
  await none('question field');

  const code = thread(page).locator('pre');
  await code.scrollIntoViewIfNeeded();
  const wide = await code.boundingBox();
  await swipe(page, [300, wide.y + 15], [80, wide.y + 15]);
  await expect.poll(() => code.evaluate(node => node.scrollLeft)).toBeGreaterThan(30);
  await swipe(page, [80, wide.y + 15], [300, wide.y + 15]);
  await none('sideways code');

  const talk = await thread(page).boundingBox();
  const middle = talk.y + talk.height / 2;
  await thread(page).evaluate(node => { node.scrollTop = 200; });
  await swipe(page, [150, middle + 80], [175, middle - 80]);
  await expect.poll(() => thread(page).evaluate(node => node.scrollTop)).toBeGreaterThan(250);
  await none('vertical scrolling');
  await swipe(page, [10, middle], [250, middle]);
  await none('left edge');
  await swipe(page, [300, middle], [80, middle]);
  await none('swiping left while closed');
  await thread(page).evaluate(node => getSelection().selectAllChildren(node.querySelector('.chat-answer p')));
  await swipe(page, [80, middle], [300, middle]);
  await none('selected text');
  await page.evaluate(() => getSelection().removeAllRanges());

  // Over a message and from a button, which must not be pressed as well.
  await swipe(page, [80, middle], [300, middle]);
  await expect.poll(() => inView(page), 'over messages').toBe(1);
  await history(page).getByRole('button', { name: 'Close' }).click();
  await expect(history(page)).toBeHidden();
  const start = await page.getByRole('button', { name: 'New chat' }).boundingBox();
  await swipe(page, [start.x + 20, start.y + 20], [start.x - 60, start.y + 20]);
  await none('left from a button');
  const chat = await page.locator('.chat-temporary').boundingBox();
  await swipe(page, [chat.x + 30, chat.y + 20], [chat.x + 270, chat.y + 20]);
  await expect.poll(() => inView(page), 'from the switch').toBe(1);
  await expect(temporary(page)).toBeChecked();
});

test('an installed app leaves the very edge to the phone’s Back swipe', async ({ page }, info) => {
  phoneOnly(info);
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = query => query === '(display-mode: standalone)' ? { matches: true, addEventListener() {} } : real(query);
  });
  await createJournal(page);
  await visit(page, 'Chat');
  await expect(temporary(page)).toBeEnabled();
  await swipe(page, [4, 300], [250, 300]);
  await page.waitForTimeout(300);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await swipe(page, [60, 300], [300, 300]);
  await expect.poll(() => inView(page)).toBe(1);
});

test('no swipe opens History during a reply, in the review or in the sample', async ({ page }, info) => {
  phoneOnly(info);
  await mockProvider(page);
  await createJournal(page);
  await addKey(page);
  await page.evaluate(() => { window.mock.hold = true; });
  const still = async () => {
    await swipe(page, [60, 300], [300, 300]);
    await page.waitForTimeout(300);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  };
  await input(page).fill('How should I light the photo?');
  await page.getByRole('button', { name: 'Review before sending' }).click();
  await expect(page.getByRole('heading', { name: 'Review before sending' })).toBeVisible();
  await still();
  await page.getByRole('button', { name: 'Send to OpenAI' }).click();
  await expect(thread(page).getByText('Writing…')).toBeVisible();
  await expect(page.getByRole('button', { name: 'History', exact: true })).toBeDisabled();
  await still();
  await page.evaluate(() => window.mock.release());
  await expect(thread(page).getByText(/please see a clinician/)).toBeVisible();
  await swipe(page, [60, 300], [300, 300]);
  await expect.poll(() => inView(page)).toBe(1);
});

test('the sample has no History to swipe to', async ({ page }, info) => {
  phoneOnly(info);
  await openSample(page);
  await visit(page, 'Chat');
  await swipe(page, [60, 300], [300, 300]);
  await page.waitForTimeout(300);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('History slides for the button, Close, Escape and a tap beside it, and returns focus', async ({ page }, info) => {
  await createJournal(page);
  await visit(page, 'Chat');
  await expect(temporary(page)).toBeEnabled();
  const opener = page.getByRole('button', { name: 'History', exact: true });
  // Slow every slide down enough to catch it on the way.
  await page.addStyleTag({ content: '.chat-drawer { transition-duration:.6s !important; }' });
  const moving = () => history(page).evaluateAll(([dialog]) => dialog.getAnimations().some(item => item.transitionProperty === 'transform'));
  const outside = () => page.mouse.click(page.viewportSize().width - 12, 400);
  for (const close of [
    () => history(page).getByRole('button', { name: 'Close' }).click(),
    () => page.keyboard.press('Escape'),
    outside,
  ]) {
    await opener.click();
    expect(await moving(), 'slides in').toBe(true);
    await expect.poll(() => inView(page)).toBe(1);
    await close();
    expect(await moving(), 'slides out').toBe(true);
    await expect(history(page)).toBeHidden();
    await expect(opener).toBeFocused();
  }
  // Closing before it finished opening still closes.
  await opener.click();
  await page.keyboard.press('Escape');
  await expect(history(page)).toBeHidden();
  // A press inside the drawer's own padding is not beside it.
  await openHistory(page);
  await page.mouse.click(6, 500);
  await page.waitForTimeout(700);
  expect(await inView(page)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(history(page)).toBeHidden();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await opener.click();
  expect(await moving()).toBe(false);
  expect(await inView(page)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(history(page)).toBeHidden({ timeout: 300 });
});

test('History does everything a saved chat needs, and Settings no longer lists chats', async ({ page }, info) => {
  await mockProvider(page);
  const answers = { accept: true }, asked = [];
  page.on('dialog', dialog => { asked.push(dialog.message()); return answers.accept ? dialog.accept() : dialog.dismiss(); });
  await createJournal(page);
  await addKey(page);
  await saveChats(page, ['First question', 'Second question', 'Third question']);
  const drawer = history(page), rows = drawer.locator('.chat-saved > li'), keep = drawer.getByLabel('Saved chats');
  await openHistory(page);
  await expect(rows).toHaveCount(3);
  // The list comes first. Everything rare waits behind one word.
  await expect(keep).toBeHidden();
  await expect(drawer.getByRole('button', { name: 'Delete all chats' })).toBeHidden();
  await page.screenshot({ path: info.outputPath('list.png') });

  await rows.first().getByText('More', { exact: true }).click();
  const event = page.waitForEvent('download');
  await rows.first().getByRole('button', { name: 'Download', exact: true }).click();
  const file = JSON.parse(await readFile(await (await event).path(), 'utf8'));
  expect(file.conversations.map(chat => chat.messages[0].question)).toEqual(['Third question']);

  await options(page).click();
  await page.screenshot({ path: info.outputPath('options.png') });
  await keep.selectOption('5');
  await drawer.getByRole('button', { name: 'Apply' }).click();
  await expect(drawer.getByText('Saving new chats. Keeping the latest 5.')).toBeVisible();
  // The options stay open while someone works with them.
  await expect(keep).toHaveValue('5');
  await expect(keep).toBeVisible();

  answers.accept = false;
  await drawer.getByRole('button', { name: 'Delete all chats' }).click();
  expect(asked.at(-1)).toMatch(/Delete 3 saved chats\? This cannot be undone/);
  await expect(rows).toHaveCount(3);
  answers.accept = true;
  await drawer.getByRole('button', { name: 'Delete all chats' }).click();
  await expect(drawer.getByText('No saved chats yet.')).toBeVisible();
  await expect(keep).toHaveValue('5');
  await keep.selectOption('0');
  await drawer.getByRole('button', { name: 'Apply' }).click();
  await expect(drawer.getByText(/Saving is off\. To keep a chat/)).toBeVisible();
  await drawer.getByRole('button', { name: 'Close' }).click();

  await visit(page, 'Settings');
  const index = page.getByRole('navigation', { name: 'Settings categories' });
  await expect(index.getByRole('button', { name: /^Usage & cost/ })).toBeVisible();
  await expect(index.getByRole('button', { name: /chat/i })).toHaveCount(0);
});

test('long titles and many chats fit the drawer, and its chats still open and delete', async ({ page }, info) => {
  test.setTimeout(90_000);
  await mockProvider(page);
  page.on('dialog', dialog => dialog.accept());
  await createJournal(page);
  await addKey(page);
  const long = 'Pneumonoultramicroscopicsilicovolcanoconiosis'.repeat(3);
  await saveChats(page, [long, ...Array.from({ length: 8 }, (_, i) => 'Question number ' + (i + 1) + ' about how my hairline looks in the light of the bathroom')]);
  await openHistory(page);
  const rows = history(page).locator('.chat-saved > li');
  await expect(rows).toHaveCount(9);
  await page.screenshot({ path: info.outputPath('many.png') });
  await options(page).click();
  const sizes = info.project.name === 'phone' ? [[390, 844], [320, 568], [844, 390]] : [[1280, 800], [1280, 480]];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await noOverflow(page);
    expect(await history(page).evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
    await history(page).evaluate(node => { node.scrollTop = node.scrollHeight; });
    await expect(history(page).getByRole('button', { name: 'Delete all chats' })).toBeInViewport({ ratio: 1 });
    await expect(history(page).getByRole('button', { name: 'Close' })).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath(`end-${width}x${height}.png`) });
  }
  await page.setViewportSize({ width: sizes[0][0], height: sizes[0][1] });

  if (info.project.name === 'phone') {
    await history(page).evaluate(node => { node.scrollTop = 0; });
    await swipe(page, [200, 600], [215, 300]);
    await expect.poll(() => history(page).evaluate(node => node.scrollTop), 'the list scrolls').toBeGreaterThan(100);
    expect(await inView(page)).toBe(1);
    // A drag that starts on a saved chat moves the drawer and opens nothing.
    await history(page).evaluate(node => { node.scrollTop = 0; });
    const box = await rows.nth(3).boundingBox();
    await swipe(page, [250, box.y + 25], [60, box.y + 25]);
    await expect(history(page)).toBeHidden();
    await expect(thread(page).getByText(/^Question number 8 /)).toBeVisible();
    await swipe(page, [60, 300], [300, 300]);
    await expect.poll(() => inView(page)).toBe(1);
  }
  await rows.nth(1).getByText('More', { exact: true }).click();
  await rows.nth(1).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(rows).toHaveCount(8);
  await rows.filter({ hasText: 'Pneumono' }).getByRole('button').first().click();
  await expect(history(page)).toBeHidden();
  await expect(thread(page).getByText(long)).toBeVisible();
  await expect(input(page)).toBeFocused();

  // An unsaved chat asks first, once the drawer is out of the way.
  await temporary(page).click();
  await expect(temporary(page)).toBeChecked();
  await openHistory(page);
  await rows.first().getByRole('button').first().click();
  await expect(page.getByRole('dialog', { name: 'This chat isn’t saved' })).toBeVisible();
  await expect(history(page)).toBeHidden();
  await page.getByRole('button', { name: 'Continue without saving' }).click();
  await expect(thread(page).getByText(/^Question number/)).toBeVisible();
});

test('a phone leaves room to read an answer with two photos attached, and still says what it costs', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'phone layout');
  await mockProvider(page, () => 'The later crown photo shows a little more scalp near the whorl. '.repeat(12));
  await createJournal(page);
  await savePhotos(page, ['Front', 'Crown']);
  await addKey(page);
  await expect(page.getByText(/Clears when you lock or reload/)).toBeInViewport();
  await page.getByRole('button', { name: 'Photos', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Photos' });
  for (const box of await picker.getByRole('checkbox').all()) await box.check();
  await picker.getByRole('button', { name: 'Done' }).click();
  await ask(page, 'What changed at the crown?');
  await expect(thread(page).getByText(/^Cost about/)).toBeAttached();
  for (const [width, height, room] of [[390, 844, 440], [320, 568, 160]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => (await thread(page).boundingBox()).height).toBeGreaterThan(room);
    await noOverflow(page);
    for (const control of [page.getByRole('button', { name: 'History' }), page.getByRole('button', { name: 'New chat' }),
      temporary(page), page.getByRole('button', { name: 'What to share' }), page.getByRole('button', { name: /^Remove P?.*Front/ }),
      page.getByText(/You check it first\. Costs up to about \$[\d.]+ \(GPT 6\.2 Sol\)\./)]) await expect(control).toBeInViewport();
    for (const name of ['History', 'New chat', 'Photos', 'What to share']) {
      const box = await page.getByRole('button', { name, exact: true }).boundingBox();
      expect(Math.min(box.width, box.height), name).toBeGreaterThanOrEqual(43.5);
    }
  }
});

test('two attached photos both keep their whole Remove button once a chat has started', async ({ page }, info) => {
  await mockProvider(page);
  await createJournal(page);
  await savePhotos(page, ['Front', 'Back']);
  await addKey(page);
  await page.getByRole('button', { name: 'Photos', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Photos' });
  for (const box of await picker.getByRole('checkbox').all()) await box.click();
  await picker.getByRole('button', { name: 'Done' }).click();
  await ask(page, 'Which photo is sharper?');
  await expect(thread(page).getByText(/^Cost about/)).toBeVisible();
  const strip = await page.locator('.chat-strip').boundingBox();
  const removes = page.getByRole('button', { name: /^Remove P/ });
  await expect(removes).toHaveCount(2);
  for (const remove of await removes.all()) {
    const box = await remove.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(strip.x + strip.width + 1);
  }
  expect(await page.locator('.chat-taken').evaluateAll(dates => dates.every(date => date.scrollWidth <= date.clientWidth))).toBe(true);
  await page.screenshot({ path: info.outputPath('two-photos.png') });
});
