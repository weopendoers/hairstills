// Direct zoom and movement for Compare and the enlarged journal photo. Values
// are CSS variables on the surface, so a gesture never reopens or edits a photo.
// Movement is a percentage of the frame, which keeps paired photos in step.
const maxScale = 5;
const buttonStep = 1.5;
const tapScale = 2.5;
const keyMove = 0.1;
const percent = value => Math.round(value * 1e4) / 100 + '%';
const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

// frameOf(target) finds the photo frame under a pointer, or nothing.
// drag(x) moves a [data-divider] inside the frame. A sideways drag anywhere on an
// unzoomed frame moves it. A zoomed frame needs the divider itself. swipe(±1) takes a sideways flick when unzoomed.
// initial restores an earlier state().
export function photoZoom(surface, { frameOf, drag, swipe, wheel = false, onUse = () => {}, initial, signal }) {
  let { scale, x, y } = initial ?? { scale: 1, x: 0, y: 0 };
  const pointers = new Map();
  let owner, start, previous, lastTap;
  const listen = (type, handler, options) => surface.addEventListener(type, handler, { signal, ...options });

  const bar = element('div', 'zoom-bar');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Zoom');
  const out = element('button', '', '−');
  const level = element('span', 'zoom-level');
  level.setAttribute('aria-live', 'polite');
  const into = element('button', '', '+');
  const full = element('button', '', 'Full photo');
  const hint = element('span', 'hint');
  for (const control of [out, into, full]) control.type = 'button';
  out.setAttribute('aria-label', 'Zoom out');
  into.setAttribute('aria-label', 'Zoom in');
  bar.append(out, level, into, full, hint);
  const touchFirst = globalThis.matchMedia?.('(pointer: coarse)').matches;

  function render() {
    // Scaling about the center adds half the extra size on either side.
    const limit = (scale - 1) / 2;
    x = clamp(x, limit);
    y = clamp(y, limit);
    surface.style.setProperty('--zoom', scale);
    surface.style.setProperty('--zoom-x', percent(x));
    surface.style.setProperty('--zoom-y', percent(y));
    const zoomed = scale > 1;
    surface.dataset.zoomed = bar.dataset.zoomed = String(zoomed);
    level.textContent = Math.round(scale * 100) + '%';
    full.hidden = !zoomed;
    // Keep focus on a button at its limit. It works again after one step back.
    out.setAttribute('aria-disabled', String(!zoomed));
    into.setAttribute('aria-disabled', String(scale === maxScale));
    hint.textContent = zoomed ? 'Drag to move' : touchFirst ? 'Pinch or double-tap to zoom' : 'Double-click a photo to zoom';
  }

  // The content under `from` ends up under `to`. Both are offsets from the center.
  function zoomTo(next, from = [0, 0], to = from) {
    next = Math.max(1, Math.min(maxScale, next));
    if (next < 1.01) next = 1;
    x = to[0] - (from[0] - x) / scale * next;
    y = to[1] - (from[1] - y) / scale * next;
    scale = next;
    render();
  }
  function ease(on) { surface.dataset.eased = String(on); }
  function step(next, at) {
    onUse();
    ease(true);
    zoomTo(next, at);
  }
  function reset() {
    pointers.clear();
    lastTap = undefined;
    owner = 'none';
    ease(false);
    zoomTo(1);
  }

  const offset = (rect, clientX, clientY) =>
    [(clientX - rect.left) / rect.width - .5, (clientY - rect.top) / rect.height - .5];
  // Two fingers can land on different photos. Average their places within each frame.
  function grip() {
    const held = [...pointers.values()];
    const places = held.map(point => offset(point.rect, point.x, point.y));
    return {
      at: [0, 1].map(axis => places.reduce((sum, place) => sum + place[axis], 0) / places.length),
      spread: held.length > 1 ? Math.hypot(held[0].x - held[1].x, held[0].y - held[1].y) : 0,
    };
  }

  function chooseOwner(event) {
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    const mouse = event.pointerType === 'mouse';
    if (Math.hypot(dx, dy) < (mouse ? 3 : 8)) return;
    const sideways = Math.abs(dx) > Math.abs(dy);
    if (start.divided && (scale === 1 ? mouse || sideways : start.divider)) return 'drag';
    if (scale > 1) return 'zoom';
    return swipe && sideways ? 'swipe' : 'none';
  }

  listen('pointerdown', event => {
    if (event.button) return;
    // A lost release must not leave a second finger behind.
    if (event.isPrimary) pointers.clear();
    const frame = frameOf(event.target);
    if (!frame || pointers.size > 1) return;
    event.target.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, rect: frame.getBoundingClientRect() });
    if (pointers.size === 1) {
      owner = undefined;
      start = {
        x: event.clientX, y: event.clientY, time: event.timeStamp, frame,
        divided: !!frame.querySelector('[data-divider]'), divider: !!event.target.closest('[data-divider]'),
      };
    } else {
      owner = 'zoom';
      onUse();
    }
    previous = grip();
  });
  listen('pointermove', event => {
    const point = pointers.get(event.pointerId);
    if (!point) return;
    point.x = event.clientX;
    point.y = event.clientY;
    if (!owner) {
      owner = chooseOwner(event);
      if (owner === 'zoom' || owner === 'drag') onUse();
    }
    if (owner === 'drag') return drag((point.x - point.rect.left) / point.rect.width);
    if (owner !== 'zoom') return;
    ease(false);
    const now = grip();
    zoomTo(previous.spread && now.spread ? scale * now.spread / previous.spread : scale, previous.at, now.at);
    previous = now;
  });
  function release(event) {
    if (!pointers.delete(event.pointerId)) return false;
    if (pointers.size) previous = grip();
    return !pointers.size;
  }
  listen('pointerup', event => {
    if (!release(event)) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (owner === 'swipe' && Math.abs(dx) > Math.max(48, 2 * Math.abs(dy))) swipe(dx < 0 ? 1 : -1);
    const tap = !owner && event.timeStamp - start.time < 350 && start;
    const twice = tap && lastTap && tap.frame === lastTap.frame && tap.time - lastTap.time < 400 &&
      Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) < 30;
    lastTap = twice ? undefined : tap;
    if (twice) step(scale > 1 ? 1 : tapScale, offset(tap.frame.getBoundingClientRect(), tap.x, tap.y));
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    listen(type, event => { if (release(event)) lastTap = undefined; });
  }
  // Without this the browser can take a pinch or a claimed drag as page scrolling.
  for (const type of ['touchstart', 'touchmove']) {
    listen(type, event => {
      if (event.cancelable && (pointers.size > 1 || pointers.size && owner && owner !== 'none')) event.preventDefault();
    }, { passive: false });
  }

  function wheelZoom(event, next) {
    const frame = frameOf(event.target);
    if (!frame || pointers.size) return;
    event.preventDefault();
    onUse();
    ease(false);
    zoomTo(next, offset(frame.getBoundingClientRect(), event.clientX, event.clientY));
  }
  // A trackpad pinch arrives as Ctrl and wheel. A plain wheel keeps scrolling the page.
  listen('wheel', event => {
    if (!wheel && !event.ctrlKey && !event.metaKey) return;
    if (!event.ctrlKey && !event.metaKey && scale === 1 && event.deltaY > 0) return;
    const lines = event.deltaMode ? event.deltaY * 16 : event.deltaY;
    wheelZoom(event, scale * Math.exp(-clamp(lines, 40) * .01));
  }, { passive: false });
  // Safari on a Mac reports a trackpad pinch with its own events.
  let pinchStart;
  listen('gesturestart', event => { pinchStart = scale; wheelZoom(event, scale); }, { passive: false });
  listen('gesturechange', event => wheelZoom(event, pinchStart * event.scale), { passive: false });

  out.addEventListener('click', () => { if (scale > 1) step(scale / buttonStep); }, { signal });
  into.addEventListener('click', () => { if (scale < maxScale) step(scale * buttonStep); }, { signal });
  full.addEventListener('click', () => {
    step(1);
    // The bar stops floating at full size and may be far up the page.
    into.focus({ preventScroll: true });
  }, { signal });

  // Returns whether the key belonged to the photo.
  function key(event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return false;
    const moves = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    const move = scale > 1 && moves[event.key];
    if (move) {
      onUse();
      ease(true);
      x += move[0] * keyMove * scale;
      y += move[1] * keyMove * scale;
      render();
    } else if (event.key === '+' || event.key === '=') into.click();
    else if (event.key === '-') out.click();
    else if (event.key === '0' && scale > 1) step(1);
    else return false;
    event.preventDefault();
    return true;
  }

  render();
  return { bar, key, reset, state: () => ({ scale, x, y }) };
}
