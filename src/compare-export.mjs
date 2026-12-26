import { copyLabel, onlySmaller } from './photo-copies.mjs';
import { PhotoWaiting, photoBytes } from './photo-loader.mjs';
import { comparisonPicture, drawFrame } from './compare-picture.mjs';
import { conditions } from './compare-selection.mjs';
import { VIEWS } from './shared.mjs';
import { element as node } from './ui.mjs';

const header = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hair Stills comparison</title>
<style>
body{max-width:58rem;margin:2rem auto;padding:0 1rem;color:#183c31;font:1rem/1.5 system-ui,sans-serif}
section{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.75rem}
h3{grid-column:1/-1;font-size:1.25rem;margin-bottom:0}
figure{display:grid;grid-row:span 2;grid-template-rows:subgrid;align-content:start;margin:0;padding:.5rem;border:1px solid #bdcfc5;border-radius:.5rem;break-inside:avoid}
figcaption{overflow-wrap:anywhere}img{width:100%;max-height:23rem;object-fit:contain}
</style></head><body>`;

function jpeg(canvas) {
  const copy = canvas.toDataURL('image/jpeg', .84);
  if (!copy.startsWith('data:image/jpeg;base64,')) throw Error('Could not create a copy.');
  return copy;
}

// Re-encode one frame at a time. Never embed the stored bytes or file metadata.
async function reducedCopy(photo, side, alignment, aspect, signal) {
  const canvas = node('canvas');
  if (alignment) {
    // Photos that were lined up share one frame, as in Compare.
    canvas.width = Math.round(side * Math.min(1, aspect));
    canvas.height = Math.round(canvas.width / aspect);
    await drawFrame(canvas.getContext('2d'), { x: 0, y: 0, width: canvas.width, height: canvas.height },
      { photo, alignment }, { scale: 1, x: 0, y: 0 }, signal);
    return jpeg(canvas);
  }
  const bitmap = await createImageBitmap(await photoBytes(photo, signal));
  try {
    signal.throwIfAborted();
    const ratio = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return jpeg(canvas);
  } finally {
    bitmap.close();
  }
}

async function reportPreview(plan, withPhotos, signal) {
  const report = node('article');
  report.className = 'compare-sheet';
  report.append(node('h2', plan.demo ? 'Hair Stills comparison · Fictional sample' : 'Hair Stills comparison'));
  if (plan.mixedWetness) report.append(node('p', 'Hair was not equally dry. Damp or wet hair can make more scalp visible.'));
  if (!withPhotos) report.append(node('p', 'Dates, angles and dry or wet hair only. Photos are left out.'));
  let custom = 0;
  // Bound the combined pixel count of the decoded preview on long histories.
  const side = Math.min(800, Math.floor(Math.sqrt(24_000_000 / plan.photoCount)));
  let size = 0;
  for (const { view, frames } of plan.angles) {
    const name = Object.hasOwn(VIEWS, view) ? VIEWS[view] : 'Custom angle ' + (++custom);
    const section = node('section');
    section.append(node('h3', name));
    const alignments = new Map(frames.map(({ session, photo }) => {
      const reference = frames.find(frame => frame.session === plan.baseline)?.photo;
      return [session, photo && reference && session !== plan.baseline ? plan.alignmentFor(reference, photo) : {}];
    }));
    const linedUp = [...alignments.values()].some(values => Object.keys(values).length);
    for (const { session, photo } of frames) {
      const caption = [plan.dateLabels.get(session.id)];
      if (session === plan.baseline && frames.length > 1) caption.push('Starting photo');
      if (conditions[session.condition]) caption.push(conditions[session.condition]);
      if (!photo) caption.push(plan.evidence ? 'Outside this selection' : 'No photo');
      else {
        const number = plan.photoNumbers?.[photo.id];
        if (Number.isSafeInteger(number) && number > 0) caption.push('P' + number);
        if (session.archivedIds?.includes(photo.id)) caption.push('Earlier photo version');
        // Where the file is matters only in the app.
        if (onlySmaller(photo)) caption.push(copyLabel(photo));
      }
      const card = node('figure');
      card.append(node('figcaption', caption.join(' · ')));
      if (withPhotos && photo) {
        const image = node('img');
        image.alt = name + ' · ' + caption.join(' · ');
        const copy = await reducedCopy(photo, side, linedUp && alignments.get(session), plan.aspects.get(view), signal);
        signal.throwIfAborted();
        size += copy.length;
        if (size > 24_000_000) throw Error('Too many copies.');
        image.src = copy;
        await image.decode();
        signal.throwIfAborted();
        card.append(image);
      }
      section.append(card);
    }
    report.append(section);
  }
  return report;
}

// One file at a time: prepare it, show exactly that file, then save or share it.
function fileOutput(ctx, { make, choice, isCurrent, isOpen, preview, status, buttons, messages }) {
  let job, url;
  function clear() {
    job?.controller.abort();
    job = undefined;
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    preview.replaceChildren();
    for (const control of buttons) control.disabled = true;
  }
  const active = task => isOpen() && task === job;
  function stale() {
    clear();
    status.textContent = 'The selection changed. Close this preview and refresh Compare.';
  }
  async function prepare() {
    clear();
    const task = { controller: new AbortController(), choice: choice() };
    job = task;
    if (!isCurrent()) return stale();
    status.textContent = 'Preparing the preview on this device…';
    try {
      const { file, view } = await make(task.choice, task.controller.signal);
      if (!active(task)) return;
      if (!isCurrent()) return stale();
      if (choice() !== task.choice) return prepare();
      task.file = file;
      url = URL.createObjectURL(file);
      preview.append(view(url));
      status.textContent = '';
      for (const control of buttons) control.disabled = false;
    } catch (error) {
      if (active(task)) status.textContent = error instanceof PhotoWaiting ? error.message : messages.failed;
    }
  }
  async function use(deliver) {
    if (!job?.file || buttons[0].disabled) return;
    const task = job;
    for (const control of buttons) control.disabled = true;
    try {
      await ctx.assertCurrent?.();
      if (!active(task)) return;
      if (!isCurrent()) return stale();
      if (choice() !== task.choice) return prepare();
    } catch {
      if (!active(task)) return;
      clear();
      status.textContent = 'Could not verify the journal. Close this preview and try again.';
      return;
    }
    let message;
    try {
      message = await deliver(task.file);
    } catch (error) {
      message = error.name === 'AbortError' ? 'Not shared.' : messages.undelivered;
    }
    if (!active(task)) return;
    status.textContent = message;
    for (const control of buttons) control.disabled = false;
  }
  function save(file) {
    const link = node('a');
    link.href = url;
    link.download = file.name;
    link.click();
    return 'Check your downloads for ' + file.name + '.';
  }
  return { prepare, clear, save: () => use(save), share: () => use(async file => {
    await navigator.share({ files: [file] });
    return 'Passed to the app you chose.';
  }) };
}

function button(label, className) {
  const control = node('button', label, className);
  control.type = 'button';
  return control;
}

function statusLine() {
  const status = node('p');
  status.setAttribute('role', 'status');
  return status;
}

function canShare(type) {
  try { return !!navigator.canShare?.({ files: [new File([''], 'x.jpg', { type })] }); }
  catch { return false; }
}

export function previewComparison(page, ctx, plan, isCurrent, signal) {
  const dialog = node('dialog');
  dialog.className = 'compare-export';
  dialog.setAttribute('aria-labelledby', 'compare-export-title');
  const title = node('h2', 'Save or share');
  title.id = 'compare-export-title';
  const cancel = button('Close');
  const heading = node('div');
  heading.className = 'compare-export-heading';
  heading.append(title, cancel);
  const body = node('div');
  body.className = 'compare-export-body';
  const isOpen = () => dialog.open && !signal.aborted && !ctx.signal?.aborted;
  const outputs = [];

  if (plan.scenes.length) {
    const pick = node('select');
    for (const [i, { name }] of plan.scenes.entries()) {
      const choice = node('option', name);
      choice.value = String(i);
      pick.append(choice);
    }
    pick.value = String(Math.max(0, plan.scenes.indexOf(plan.scene)));
    const pickLabel = node('label');
    pickLabel.className = 'compare-control';
    pickLabel.append(node('span', 'Photos in this picture'), pick);
    pickLabel.hidden = plan.scenes.length < 2;
    const preview = node('div');
    preview.className = 'compare-picture';
    const status = statusLine();
    const save = button('Save picture', 'primary');
    const share = button('Share picture…');
    share.hidden = !canShare('image/jpeg');
    const actions = node('div');
    actions.className = 'row';
    actions.append(save, share);
    const picture = fileOutput(ctx, {
      isCurrent, isOpen, preview, status, buttons: [save, share], choice: () => pick.value,
      messages: {
        failed: 'Could not prepare this picture. Close and try again.',
        undelivered: 'The picture was not shared. Try again, or save it and send it yourself.',
      },
      async make(index, job) {
        const scene = plan.scenes[index];
        const blob = await comparisonPicture(scene, plan.zoom, job);
        const file = new File([blob], scene.file, { type: 'image/jpeg' });
        return { file, view: url => {
          const image = node('img');
          image.alt = 'Picture to save: ' + scene.name;
          image.src = url;
          return image;
        } };
      },
    });
    outputs.push(picture);
    save.addEventListener('click', picture.save);
    share.addEventListener('click', picture.share);
    pick.addEventListener('change', picture.prepare);
    body.append(pickLabel, preview,
      node('p', 'This is the whole picture, with your zoom and alignment. Your journal password does not protect it, so anyone who gets it can see the photos and dates.' +
        (share.hidden ? '' : ' Nothing is sent until you choose an app and send it there.')),
      actions, status);
  }

  const count = plan.photoCount === 1 ? '1 photo' : plan.photoCount + ' photos';
  const more = node('details');
  more.className = 'compare-report';
  const include = node('input');
  include.type = 'checkbox';
  include.autocomplete = 'off';
  include.checked = true;
  const label = node('label');
  label.className = 'compare-choice';
  label.append(node('span', 'Include photos'), include);
  const preview = node('div');
  const status = statusLine();
  const save = button('');
  const report = fileOutput(ctx, {
    isCurrent, isOpen, preview, status, buttons: [save], choice: () => include.checked,
    messages: { failed: 'Could not prepare the page. Try fewer dates or leave photos out.' },
    async make(withPhotos, job) {
      save.textContent = withPhotos ? 'Save page with photos' : 'Save page without photos';
      const sheet = await reportPreview(plan, withPhotos, job);
      // Freeze the exact preview before mounting it. The file has no active content.
      const file = new File([header, sheet.outerHTML, '</body></html>'], 'Hair-Stills-comparison.html', { type: 'text/html;charset=utf-8' });
      return { file, view: () => sheet };
    },
  });
  outputs.push(report);
  save.addEventListener('click', report.save);
  include.addEventListener('change', report.prepare);
  more.append(node('summary', `All selected dates and angles on one page (${count})`),
    node('p', 'A web page to print or open in any browser. It shows the full photos, including any faces and parts outside your zoom. Alignment is kept. Your journal password does not protect it. Notes, custom angle names and review text stay out.'),
    label, save, status, preview);
  more.addEventListener('toggle', async () => {
    if (!more.open) return report.clear();
    await report.prepare();
    // The preview makes the room to scroll into.
    if (more.open) more.scrollIntoView({ block: 'start' });
  });
  body.append(more);
  dialog.append(heading, body);
  page.append(dialog);

  function close() {
    dialog.removeEventListener('close', close);
    for (const output of outputs) output.clear();
    signal.removeEventListener('abort', close);
    ctx.signal?.removeEventListener('abort', close);
    if (dialog.open) dialog.close();
    dialog.remove();
  }
  signal.addEventListener('abort', close, { once: true });
  ctx.signal?.addEventListener('abort', close, { once: true });
  dialog.addEventListener('close', close, { once: true });
  cancel.addEventListener('click', close);
  dialog.showModal();
  if (plan.scenes.length) outputs[0].prepare();
  else more.open = true;
}
