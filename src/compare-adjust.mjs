// Alignment changes only how Compare shows a photo. It never edits a photo or
// the evidence used for a review. It stays in this page's memory across a lock,
// under photo IDs, and holds nothing but offsets, a tilt and a size. Never store it.
const kept = new Map();
let owner;
export function forgetAlignments() { kept.clear(); }
globalThis.addEventListener?.('pagehide', forgetAlignments);

// Opening the same journal again keeps its alignments. Any other journal forgets them.
export function openAlignments(journalId) {
  if (journalId !== owner) forgetAlignments();
  owner = journalId;
}

// Freeing up space swaps a photo for a smaller copy with a new ID. It is still the same photo.
const identity = photo => photo.remote?.sourceId ?? photo.id;

export function alignmentsFor(journalId) {
  openAlignments(journalId);
  return (baseline, photo) => {
    const pair = identity(baseline) + '/' + identity(photo);
    if (!kept.has(pair)) kept.set(pair, {});
    return kept.get(pair);
  };
}

function show(target, key, value) {
  target.style.setProperty('--compare-' + key, key === 'scale' ? value / 100 : value + (key === 'tilt' ? 'deg' : '%'));
}
export function showAlignment(target, values) {
  for (const [key, value] of Object.entries(values)) show(target, key, value);
}

const FIELDS = [
  ['shift-x', 'Left / right', -50, 50, 0, 1],
  ['shift-y', 'Up / down', -50, 50, 0, 1],
  ['tilt', 'Tilt', -20, 20, 0, .5],
  ['scale', 'Size', 50, 200, 100, 1],
];

function adjustments(target, values, onChange) {
  const group = document.createElement('div');
  group.className = 'compare-toolbar';
  const setters = {};
  for (const [key, name, min, max, initial, step] of FIELDS) {
    const label = document.createElement('label');
    label.className = 'compare-control compare-range';
    const text = document.createElement('span');
    text.textContent = name;
    const display = document.createElement('span');
    display.className = 'compare-value';
    display.setAttribute('aria-hidden', 'true');
    text.append(display);
    const input = document.createElement('input');
    input.type = 'range';
    Object.assign(input, { min, max, step });
    // A finger sets finer values than the slider can show.
    const set = value => {
      value = Math.max(min, Math.min(max, Math.round(value * 10) / 10));
      if (value === initial) delete values[key];
      else values[key] = value;
      show(target, key, value);
      input.value = value;
      const whole = key === 'tilt' ? value : Math.round(value);
      display.textContent = whole + (key === 'tilt' ? '°' : '%');
      input.setAttribute('aria-valuetext', whole + (key === 'tilt' ? ' degrees' : ' percent'));
      onChange();
    };
    input.addEventListener('input', () => set(input.valueAsNumber));
    setters[key] = set;
    set(values[key] ?? initial);
    label.append(text, input);
    group.append(label);
  }
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.textContent = 'Reset';
  reset.addEventListener('click', () => { for (const [key, , , , initial] of FIELDS) setters[key](initial); });
  group.append(reset);
  return { group, set: changes => { for (const [key, value] of Object.entries(changes)) setters[key](value); } };
}

// One finger or the mouse moves the photo. Two fingers also turn and resize it
// around the point between them. While Align is open, the zoom gestures of
// Compare do not see these pointers.
function dragPhoto(surface, values, { active, zoom, change, signal }) {
  const pointers = new Map();
  let start;
  const grip = () => {
    const box = surface.getBoundingClientRect();
    const { scale, x, y } = zoom();
    // Points in the unzoomed frame, measured from its center in pixels.
    const [one, two] = [...pointers.values()].map(point => [
      (point.x - box.left - box.width * (.5 + x)) / scale, (point.y - box.top - box.height * (.5 + y)) / scale,
    ]);
    return {
      width: box.width, height: box.height,
      at: two ? [(one[0] + two[0]) / 2, (one[1] + two[1]) / 2] : one,
      spread: two && Math.hypot(two[0] - one[0], two[1] - one[1]),
      angle: two && Math.atan2(two[1] - one[1], two[0] - one[0]),
    };
  };
  const begin = () => {
    start = pointers.size ? { ...grip(), shift: [values['shift-x'] ?? 0, values['shift-y'] ?? 0],
      tilt: values.tilt ?? 0, scale: values.scale ?? 100 } : undefined;
  };
  const listen = (type, handler, options) => surface.addEventListener(type, handler, { signal, capture: true, ...options });
  listen('pointerdown', event => {
    if (!active() || event.button || event.target.closest('[data-divider]')) return;
    event.stopPropagation();
    if (event.isPrimary) pointers.clear();
    if (pointers.size > 1) return;
    event.target.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    begin();
  });
  listen('pointermove', event => {
    const point = pointers.get(event.pointerId);
    if (!point) return;
    event.stopPropagation();
    point.x = event.clientX;
    point.y = event.clientY;
    const now = grip();
    const pinch = start.spread && now.spread;
    const scale = Math.max(50, Math.min(200, pinch ? start.scale * now.spread / start.spread : start.scale));
    let turn = pinch ? (now.angle - start.angle) * 180 / Math.PI : 0;
    if (Math.abs(turn) > 180) turn -= Math.sign(turn) * 360;
    const tilt = Math.max(-20, Math.min(20, start.tilt + turn));
    // The spot under the fingers stays under them.
    const size = scale / start.scale, angle = (tilt - start.tilt) * Math.PI / 180;
    const [x, y] = [0, 1].map(axis => start.at[axis] - start.shift[axis] / 100 * [start.width, start.height][axis]);
    change({
      'shift-x': (now.at[0] - size * (x * Math.cos(angle) - y * Math.sin(angle))) / now.width * 100,
      'shift-y': (now.at[1] - size * (x * Math.sin(angle) + y * Math.cos(angle))) / now.height * 100,
      ...(pinch && { tilt, scale }),
    });
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    listen(type, event => {
      if (!pointers.delete(event.pointerId)) return;
      event.stopPropagation();
      begin();
    });
  }
  for (const type of ['touchstart', 'touchmove']) {
    listen(type, event => { if (event.cancelable && pointers.size) event.preventDefault(); }, { passive: false });
  }
}

// `place` names the photo that moves. Its date label says so while the controls are open.
export function alignPhoto(target, values, { date, place, label, surface, zoom, signal }) {
  const details = document.createElement('details');
  details.className = 'compare-alignment';
  const summary = document.createElement('summary');
  const update = () => {
    summary.textContent = (Object.keys(values).length ? 'Adjusted · ' : 'Not lined up? Align ') + date;
  };
  let controls;
  function mountControls() {
    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = 'Drag the ' + place + ', ' + date + '. Turn or resize it with two fingers, or use the sliders. ' +
      'Your saved photo does not change. It stays lined up until you close or refresh this page or log out.';
    controls = adjustments(target, values, update);
    details.append(hint, controls.group);
    dragPhoto(surface, values, { active: () => details.open, zoom, change: controls.set, signal });
  }
  details.append(summary);
  update();
  // Most pairs are never adjusted. Only restore controls eagerly for a
  // saved in-memory adjustment that needs to be applied on this render.
  if (Object.keys(values).length) mountControls();
  else details.addEventListener('toggle', mountControls, { once: true });
  details.addEventListener('toggle', () => {
    label.textContent = date + (details.open ? ' · Moving' : '');
    surface.dataset.aligning = String(!!details.open);
    if (!details.open) return;
    details.scrollIntoView({ block: 'nearest' });
    // On a small screen the photo matters more than the last slider.
    if (surface.getBoundingClientRect().top < 0) surface.scrollIntoView({ block: 'start' });
  });
  return details;
}
