import assert from 'node:assert/strict';
import test from 'node:test';
import { photoZoom } from '../src/compare-zoom.mjs';

function fixture(t, options = {}) {
  const prior = globalThis.document;
  t.after(() => { if (prior === undefined) delete globalThis.document; else globalThis.document = prior; });
  const node = () => Object.assign(new EventTarget(), {
    dataset: {}, append() {}, focus() {}, setAttribute() {},
    click() { this.dispatchEvent(new Event('click')); },
    style: { setProperty(key, value) { this[key] = value; } },
  });
  globalThis.document = { createElement: node };
  const surface = node();
  // Two frames side by side, 100 x 200 each.
  const frame = left => ({ querySelector: () => null, getBoundingClientRect: () => ({ left, top: 0, width: 100, height: 200 }) });
  const frames = [frame(0), frame(110)];
  const life = new AbortController();
  photoZoom(surface, { frameOf: target => target.frame, signal: life.signal, ...options });
  let time = 0;
  function send(type, x, y, { id = 1, target = {}, ...rest } = {}) {
    const event = new Event(type, { cancelable: true });
    const area = { frame: frames[x < 105 ? 0 : 1], setPointerCapture() {}, closest: () => null, ...target };
    const values = { target: area, pointerId: id, isPrimary: id === 1, button: 0, pointerType: 'touch',
      clientX: x, clientY: y, timeStamp: time += 20, ...rest };
    for (const [key, value] of Object.entries(values)) Object.defineProperty(event, key, { value });
    surface.dispatchEvent(event);
    return event;
  }
  const state = () => ['--zoom', '--zoom-x', '--zoom-y'].map(key => Math.round(parseFloat(surface.style[key]) * 100) / 100);
  return { send, state, life, wait: ms => { time += ms; } };
}

test('one finger on each paired photo still pinches both', t => {
  const { send, state } = fixture(t);
  send('pointerdown', 50, 100);
  send('pointerdown', 160, 100, { id: 2 });
  assert.ok(send('touchmove', 160, 100).defaultPrevented);
  for (let i = 1; i <= 10; i++) {
    send('pointermove', 50 - 5 * i, 100);
    send('pointermove', 160 + 5 * i, 100, { id: 2 });
  }
  const [scale, x, y] = state();
  assert.ok(scale > 1.8 && scale < 2);
  assert.deepEqual([Math.abs(x) < 5, y], [true, 0]);
});

test('an unzoomed drag is left to the page and a canceled touch cannot count as a tap', t => {
  const { send, state } = fixture(t);
  send('pointerdown', 50, 100);
  send('pointermove', 52, 60);
  assert.equal(send('touchmove', 52, 60).defaultPrevented, false);
  send('pointercancel', 52, 60);
  send('pointerdown', 50, 100);
  send('pointermove', 80, 100);
  assert.equal(send('touchmove', 80, 100).defaultPrevented, false, 'nothing here moves sideways');
  send('pointercancel', 52, 60);
  send('pointerdown', 50, 100);
  send('pointerup', 50, 100);
  assert.deepEqual(state(), [1, 0, 0]);
});

test('double taps must share a photo and a spot, and return to the full photo', t => {
  const { send, state, wait } = fixture(t);
  const tap = (x, y) => { send('pointerdown', x, y); send('pointerup', x, y); };
  tap(100, 50);
  tap(115, 50);
  assert.equal(state()[0], 1);
  wait(500);
  tap(25, 50);
  tap(25, 50);
  assert.deepEqual(state(), [2.5, 37.5, 37.5]);
  wait(500);
  tap(80, 150);
  tap(80, 150);
  assert.deepEqual(state(), [1, 0, 0]);
});

test('swiping works only on the full photo, with one mostly sideways finger', t => {
  const swipes = [];
  const { send, wait } = fixture(t, { swipe: step => swipes.push(step) });
  const flick = (x, y, end = 'pointerup') => {
    send('pointerdown', 90, 100); send('pointermove', 80, 100); send('pointermove', x, y); send(end, x, y);
    wait(500);
  };
  flick(10, 105);
  flick(170, 100);
  flick(60, 100);
  flick(10, 180);
  flick(10, 100, 'pointercancel');
  assert.deepEqual(swipes, [1, -1]);
  send('pointerdown', 90, 100);
  send('pointerdown', 95, 100, { id: 2 });
  send('pointermove', 10, 100);
  send('pointerup', 10, 100);
  send('pointerup', 95, 100, { id: 2 });
  flick(10, 105);
  assert.deepEqual(swipes, [1, -1], 'a zoomed photo pans');
});

test('a plain wheel scrolls the page while a trackpad pinch zooms at the pointer', t => {
  const { send, state } = fixture(t);
  assert.equal(send('wheel', 25, 100, { deltaY: -40 }).defaultPrevented, false);
  assert.ok(send('wheel', 25, 100, { deltaY: -40, ctrlKey: true }).defaultPrevented);
  assert.ok(state()[0] > 1.4 && state()[1] > 0);
  send('gesturestart', 25, 100, { scale: 1 });
  send('gesturechange', 25, 100, { scale: .1 });
  assert.deepEqual(state(), [1, 0, 0]);
});

test('an aborted view stops responding', t => {
  const { send, state, life } = fixture(t);
  life.abort();
  send('wheel', 25, 100, { deltaY: -40, ctrlKey: true });
  assert.deepEqual(state(), [1, 0, 0]);
});
