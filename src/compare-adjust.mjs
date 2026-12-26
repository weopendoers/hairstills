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

function adjustments(target, values, fields, onChange) {
  const group = document.createElement('div');
  group.className = 'compare-toolbar';
  const inputs = [];
  for (const [key, name, min, max, initial, step] of fields) {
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
    Object.assign(input, { min, max, step, value: values[key] ?? initial });
    const apply = () => {
      const value = input.valueAsNumber;
      if (value === initial) delete values[key];
      else values[key] = value;
      show(target, key, value);
      display.textContent = value + (key === 'tilt' ? '°' : '%');
      input.setAttribute('aria-valuetext', value + (key === 'tilt' ? ' degrees' : ' percent'));
      onChange();
    };
    input.addEventListener('input', apply);
    inputs.push(() => { input.value = initial; apply(); });
    apply();
    label.append(text, input);
    group.append(label);
  }
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.textContent = 'Reset';
  reset.addEventListener('click', () => inputs.forEach(restore => restore()));
  group.append(reset);
  return group;
}

// `place` names the photo that moves. Its date label says so while the controls are open.
export function alignPhoto(target, values, date, place, label) {
  const details = document.createElement('details');
  details.className = 'compare-alignment';
  const summary = document.createElement('summary');
  const update = () => {
    summary.textContent = (Object.keys(values).length ? 'Adjusted · ' : 'Not lined up? Align ') + date;
  };
  function mountControls() {
    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = 'You are moving the ' + place + ', ' + date + '. The other one stays still. Your saved photo does not change. It stays lined up until you close or refresh this page or log out.';
    details.append(hint, adjustments(target, values, [
      ['shift-x', 'Left / right', -50, 50, 0, 1],
      ['shift-y', 'Up / down', -50, 50, 0, 1],
      ['tilt', 'Tilt', -20, 20, 0, .5],
      ['scale', 'Size', 50, 200, 100, 1],
    ], update));
  }
  details.append(summary);
  update();
  // Most pairs are never adjusted. Only restore controls eagerly for a
  // saved in-memory adjustment that needs to be applied on this render.
  if (Object.keys(values).length) mountControls();
  else details.addEventListener('toggle', mountControls, { once: true });
  // After the controls exist, so the scroll makes room for them.
  details.addEventListener('toggle', () => { label.textContent = date + (details.open ? ' · Moving' : ''); });
  details.addEventListener('toggle', () => { if (details.open) details.scrollIntoView({ block: 'nearest' }); });
  return details;
}
