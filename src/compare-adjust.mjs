// Apply only to the viewer. Each slider changes a CSS variable on the target,
// so dragging never reopens a photo or changes evidence used for a review.
export function adjustments(target, values, fields, onChange) {
  const group = document.createElement('div');
  group.className = 'compare-toolbar';
  const inputs = [];
  const pans = [];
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
    const pan = key === 'pan-x' || key === 'pan-y';
    const apply = () => {
      let value = input.valueAsNumber;
      if (pan) {
        // Scaling about the center adds half the extra width on either side.
        const limit = ((values.zoom ?? 100) - 100) / 2;
        input.disabled = limit === 0;
        input.min = limit ? -limit : min;
        input.max = limit || max;
        value = Math.max(-limit, Math.min(limit, value));
        input.value = value;
      }
      if (value === initial) delete values[key];
      else values[key] = value;
      target.style.setProperty('--compare-' + key, key === 'scale' || key === 'zoom' ? value / 100 : value + '%');
      display.textContent = value + '%';
      input.setAttribute('aria-valuetext', value + ' percent');
      if (key === 'zoom') pans.forEach(refresh => refresh());
      onChange();
    };
    if (pan) pans.push(apply);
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

export function alignPhoto(target, values, date) {
  const details = document.createElement('details');
  details.className = 'compare-alignment';
  const summary = document.createElement('summary');
  const update = () => {
    summary.textContent = (Object.keys(values).length ? 'Adjusted · ' : 'Align · ') + date;
  };
  function mountControls() {
    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = 'Move this photo to match the baseline. Only this view changes. Reset to undo.';
    details.append(hint, adjustments(target, values, [
      ['shift-x', 'Left / right', -50, 50, 0, 1],
      ['shift-y', 'Up / down', -50, 50, 0, 1],
      ['scale', 'Size', 50, 200, 100, 1],
    ], update));
  }
  details.append(summary);
  update();
  // Most pairs are never adjusted. Only restore controls eagerly for a
  // saved in-memory adjustment that needs to be applied on this render.
  if (Object.keys(values).length) mountControls();
  else details.addEventListener('toggle', mountControls, { once: true });
  return details;
}
