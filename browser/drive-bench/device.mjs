// Pretend phones and laptops for people who try the app against the bench.
// Every action goes through something visible on the screen.
// Usage: node browser/drive-bench/device.mjs --socket <path> phone tap "Save"
import { chromium } from '@playwright/test';
import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { join, resolve } from 'node:path';

export const sizes = { phone: { width: 390, height: 844 }, laptop: { width: 1280, height: 800 } };
const controls = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=radio], [role=tab], [role=slider]';

export class Device {
  constructor({ name, directory, home, files }) {
    Object.assign(this, { name, home, files, profile: join(directory, name), shots: join(directory, 'screens'), downloads: join(directory, name + '-files'), shot: 0, clock: 0 });
  }
  async start() {
    await mkdir(this.shots, { recursive: true });
    await mkdir(this.downloads, { recursive: true });
    const phone = this.name === 'phone';
    this.context = await chromium.launchPersistentContext(this.profile, {handleSIGTERM: false, handleSIGINT: false,  channel: process.env.HAIR_STILLS_BROWSER_CHANNEL ?? 'chrome', headless: true, acceptDownloads: true,
      viewport: sizes[this.name], ...(phone ? { isMobile: true, hasTouch: true } : {}), args: ['--disable-background-networking', '--no-first-run'] });
    // Nothing may leave this computer, whatever a page links to.
    await this.context.route(url => /^https?:$/.test(url.protocol) && url.hostname !== '127.0.0.1', route => route.abort());
    if (this.clock) await this.context.addInitScript((shift) => {
      const Real = Date;
      globalThis.Date = class extends Real {
        constructor(...args) { super(...(args.length ? args : [Real.now() + shift])); }
        static now() { return Real.now() + shift; }
      };
    }, this.clock);
    this.context.on('page', page => this.watch(page));
    this.page = this.context.pages()[0];
    this.watch(this.page);
  }
  watch(page) {
    this.page = page;
    page.on('filechooser', chooser => { this.chooser = chooser; });
    page.on('dialog', dialog => { this.message = dialog.message(); void dialog.accept(); });
    page.on('download', async download => {
      this.message = 'Downloaded ' + download.suggestedFilename();
      await download.saveAs(join(this.downloads, download.suggestedFilename())).catch(() => {});
    });
    page.on('close', () => { this.page = this.context.pages().at(-1); });
  }
  async stop() { await this.context?.close(); this.context = this.chooser = null; }

  // The page may still be drawing, so look again for a moment before giving up.
  async target(name, number) {
    const end = Date.now() + 4000;
    for (;;) {
      const found = await this.find(name, number).catch(error => { if (Date.now() > end) throw error; });
      if (found) return found;
      await this.page.waitForTimeout(200);
    }
  }
  async find(name, number) {
    const { page } = this;
    // A person sees a dialog on top of the page and cannot reach what is behind it.
    const dialogs = page.locator('dialog[open]');
    const area = await dialogs.count() ? dialogs.last() : page.locator('body');
    for (const exact of [true, false]) {
      const options = [...['button', 'link', 'checkbox', 'radio', 'tab', 'combobox', 'option'].map(role => area.getByRole(role, { name, exact })),
        area.locator('summary').filter({ hasText: exact ? new RegExp('^\\s*' + RegExp.escape(name) + '\\s*$') : name }), area.getByLabel(name, { exact }), area.getByPlaceholder(name, { exact }), area.getByText(name, { exact })];
      for (const option of options) {
        const found = option.filter({ visible: true }), count = await found.count();
        if (count > 1 && !number) throw new Error(count + ' things are called “' + name + '”. Add a number from 1 to ' + count + ' (top to bottom).');
        if (count) return found.nth((number || 1) - 1);
      }
    }
    throw new Error('Nothing visible is called “' + name + '”.');
  }
  async look() {
    const { page } = this;
    await page.waitForTimeout(400);
    const path = join(this.shots, this.name + '-' + String(++this.shot).padStart(3, '0') + '.png');
    await page.screenshot({ path, animations: 'disabled' });
    const list = await page.evaluate(selector => {
      const open = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document;
      return [...open.querySelectorAll(selector)].filter(item => item.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && item.getClientRects().length).map(item => {
        const box = item.getBoundingClientRect();
        const name = (item.getAttribute('aria-label') || item.labels?.[0]?.innerText || item.innerText || item.placeholder || item.title || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        const state = [item.disabled && 'grayed out', item.checked && 'ticked', item.matches('input:not([type=checkbox],[type=radio],[type=password]),select') && item.value && '= ' + item.value.slice(0, 40),
          box.top >= innerHeight ? 'further down' : box.bottom <= 0 ? 'further up' : ''].filter(Boolean).join(', ');
        return name && '- ' + name + (state ? ' (' + state + ')' : '');
      }).filter(Boolean);
    }, controls);
    const message = this.message;
    this.message = '';
    return ['Screenshot: ' + path, 'Tab: ' + (await page.title() || page.url()) + ' (' + this.context.pages().length + ' open)', ...(this.chooser ? ['A file picker is open.'] : []),
      ...(message ? ['Message: ' + message] : []), 'Things you can use:', ...list].join('\n');
  }

  async run([command = 'look', ...args]) {
    if (!this.context) await this.start();
    const { page } = this;
    const number = /^\d+$/.test(args.at(-1)) ? Number(args.at(-1)) : 0;
    if (command === 'open') await page.goto(this.home[args[0]] ?? this.fail('Open app, drive or account.'));
    else if (command === 'new-tab') await (await this.context.newPage()).goto(this.home[args[0]] ?? this.fail('Open app, drive or account.'));
    else if (command === 'tab') await (this.page = this.context.pages()[number - 1] ?? this.fail('No such tab.')).bringToFront();
    else if (command === 'close-tab') { if (this.context.pages().length === 1) await this.context.newPage(); await page.close({ runBeforeUnload: false }); }
    else if (command === 'tap') await (await this.target(args[0], number && args.length > 1 ? number : 0)).click({ timeout: 6000 });
    else if (command === 'tap-at') await page.mouse.click(Number(args[0]), Number(args[1]));
    else if (command === 'type') await (await this.target(args[0], args[2] ? number : 0)).fill(args[1], { timeout: 6000 });
    else if (command === 'choose') await (await this.target(args[0], args[2] ? number : 0)).selectOption({ label: args[1] }, { timeout: 6000 });
    else if (command === 'key') await page.keyboard.press(args[0]);
    else if (command === 'scroll') await page.evaluate(up => (document.querySelector('dialog[open]') ?? window).scrollBy(0, up ? -innerHeight * .8 : innerHeight * .8), args[0] === 'up');
    else if (command === 'back') await page.goBack();
    else if (command === 'refresh') await page.reload();
    else if (command === 'wait') await page.waitForTimeout(Math.min(number || 5, 60) * 1000);
    else if (command === 'airplane') await this.context.setOffline(args[0] === 'on');
    else if (command === 'photos' || command === 'files') return (await readdir(command === 'photos' ? this.files : this.downloads)).join('\n') || 'None';
    else if (command === 'pick') await this.pick(args);
    else if (command === 'restart') { await this.stop(); await this.start(); }
    else if (command === 'clear-browser-data') { await this.stop(); await rm(this.profile, { recursive: true, force: true }); await this.start(); }
    else if (command !== 'look') this.fail('Unknown command ' + command);
    return this.look();
  }
  async pick(names) {
    if (!this.chooser) this.fail('No file picker is open. Tap a button that asks for a photo or file first.');
    const known = [[this.files, await readdir(this.files)], [this.downloads, await readdir(this.downloads)]];
    await this.chooser.setFiles(names.map(name => join(known.find(([, list]) => list.includes(name))?.[0] ?? this.fail('No file called ' + name), name)));
    this.chooser = null;
  }
  fail(text) { throw new Error(text); }
}

// Copy a prepared browser profile, so that every story starts from the same day.
export async function useProfile(device, source) {
  await device.stop();
  await rm(device.profile, { recursive: true, force: true });
  if (source) await cp(source, device.profile, { recursive: true });
}

export function serveCommands(socket, run) {
  const server = createServer({ allowHalfOpen: true }, connection => {
    let text = '';
    connection.setEncoding('utf8').on('data', chunk => { text += chunk; }).on('error', () => {}).on('end', async () => {
      connection.end(await Promise.resolve().then(() => run(JSON.parse(text))).catch(error => 'That did not work: ' + error.message.split('\n')[0]) + '\n');
    });
  });
  return new Promise(done => server.listen(resolve(socket), () => done(server)));
}

if (import.meta.main) {
  const [flag, socket, ...command] = process.argv.slice(2);
  if (flag !== '--socket') throw new Error('Start with --socket <path>.');
  const connection = createConnection(resolve(socket));
  connection.end(JSON.stringify(command));
  connection.pipe(process.stdout);
}
