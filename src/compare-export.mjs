import { VIEWS } from './shared.mjs';

const header = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hair Stills comparison</title>
<style>
body{max-width:58rem;margin:2rem auto;padding:0 1rem;color:#183c31;font:1rem/1.5 system-ui,sans-serif}
section{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.75rem}
h3{grid-column:1/-1;font-size:1.25rem;margin-bottom:0}
figure{margin:0;padding:.5rem;border:1px solid #bdcfc5;border-radius:.5rem;break-inside:avoid}
figcaption{overflow-wrap:anywhere}img{width:100%;max-height:23rem;object-fit:contain}
@media(max-width:32rem){section{grid-template-columns:minmax(0,1fr)}}
</style></head><body>`;

function node(tag, text) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
}

// Re-encode one frame at a time. Never embed the stored bytes or file metadata.
async function reducedCopy(blob, side, signal) {
  const bitmap = await createImageBitmap(blob);
  try {
    signal.throwIfAborted();
    const canvas = node('canvas');
    const ratio = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const copy = canvas.toDataURL('image/jpeg', .84);
    if (!copy.startsWith('data:image/jpeg;base64,')) throw Error('Could not create a copy.');
    return copy;
  } finally {
    bitmap.close();
  }
}

async function reportPreview(plan, withPhotos, signal) {
  const report = node('article');
  report.className = 'compare-sheet';
  report.append(node('h2', plan.demo ? 'Hair Stills comparison · Fictional sample' : 'Hair Stills comparison'));
  if (plan.mixedWetness) report.append(node('p', 'Hair conditions differ. Damp or wet hair can make more scalp visible.'));
  if (!withPhotos) report.append(node('p', 'Photos omitted.'));
  let custom = 0;
  // Bound the combined pixel count of the decoded preview on long histories.
  const side = Math.min(800, Math.floor(Math.sqrt(24_000_000 / plan.photoCount)));
  let size = 0;
  for (const { view, frames } of plan.angles) {
    const name = Object.hasOwn(VIEWS, view) ? VIEWS[view] : 'Custom angle ' + (++custom);
    const section = node('section');
    section.append(node('h3', name));
    for (const { session, photo } of frames) {
      const caption = [plan.dateLabels.get(session.id)];
      if (session === plan.baseline && frames.length > 1) caption.push('Baseline');
      caption.push(session.condition === 'unknown' ? 'Condition unknown' : session.condition);
      if (!photo) caption.push(plan.evidence ? 'Outside this selection' : 'No photo');
      else {
        const number = plan.photoNumbers?.[photo.id];
        if (Number.isSafeInteger(number) && number > 0) caption.push('P' + number);
        caption.push(session.archivedIds?.includes(photo.id) ? 'Earlier photo version' : 'Current photo');
        if (photo.remote?.preview) caption.push('Local preview');
      }
      const card = node('figure');
      card.append(node('figcaption', caption.join(' · ')));
      if (withPhotos && photo) {
        const image = node('img');
        image.alt = name + ' · ' + caption.join(' · ');
        const copy = await reducedCopy(photo.blob, side, signal);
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

export function previewComparison(page, ctx, plan, isCurrent, signal) {
  const dialog = node('dialog');
  dialog.className = 'compare-export';
  dialog.setAttribute('aria-labelledby', 'compare-export-title');
  const title = node('h2', 'Preview comparison');
  title.id = 'compare-export-title';
  const warning = node('p', 'This HTML file is unencrypted. Anyone with it can read the dates, angles and hair conditions. Notes, custom names and review text stay out.');
  const include = node('input');
  include.type = 'checkbox';
  include.autocomplete = 'off';
  const label = node('label');
  label.className = 'compare-choice';
  label.append(node('span', 'Include reduced photo copies'), include);
  const hint = node('p', 'Full frames may show faces. Zoom, alignment and AI privacy covers do not apply. Check the entire preview before downloading.');
  hint.className = 'hint';
  const preview = node('div');
  const status = node('p');
  status.setAttribute('role', 'status');
  const download = node('button');
  download.type = 'button';
  download.className = 'primary';
  const cancel = node('button', 'Close');
  cancel.type = 'button';
  const heading = node('div');
  heading.className = 'compare-export-heading';
  heading.append(title, cancel);
  const body = node('div');
  body.className = 'compare-export-body';
  body.append(warning, label, hint, preview, status, download);
  dialog.append(heading, body);
  page.append(dialog);

  let job, url;
  function clear() {
    job?.controller.abort();
    job = undefined;
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    preview.replaceChildren();
    download.disabled = true;
  }
  function close() {
    dialog.removeEventListener('close', close);
    clear();
    signal.removeEventListener('abort', close);
    ctx.signal?.removeEventListener('abort', close);
    if (dialog.open) dialog.close();
    dialog.remove();
  }
  function active(task) {
    return dialog.open && task === job && !signal.aborted && !ctx.signal?.aborted;
  }
  function stale() {
    clear();
    status.textContent = 'The selection changed. Close this preview and refresh Compare.';
  }
  async function prepare(withPhotos = false) {
    clear();
    // Only an explicit checkbox change opts in. Restored form state cannot add photos.
    include.checked = withPhotos;
    download.textContent = withPhotos ? 'Download with photos' : 'Download without photos';
    const task = { controller: new AbortController(), withPhotos };
    job = task;
    if (!isCurrent()) return stale();
    status.textContent = 'Preparing the preview on this device…';
    try {
      const report = await reportPreview(plan, withPhotos, task.controller.signal);
      if (!active(task)) return;
      if (!isCurrent()) return stale();
      if (include.checked !== task.withPhotos) return prepare();
      // Freeze the exact preview before mounting it. The file has no active content.
      task.file = new Blob([header, report.outerHTML, '</body></html>'], { type: 'text/html;charset=utf-8' });
      preview.append(report);
      status.textContent = 'Review all selected dates and angles above.';
      download.disabled = false;
    } catch {
      if (active(task)) status.textContent = 'Could not prepare the report. Try fewer dates or leave photos out.';
    }
  }
  download.addEventListener('click', async () => {
    if (!job?.file || download.disabled) return;
    const task = job;
    download.disabled = true;
    try {
      await ctx.assertCurrent?.();
      if (!active(task)) return;
      if (!isCurrent()) return stale();
      if (include.checked !== task.withPhotos) return prepare();
      const link = node('a');
      url = URL.createObjectURL(task.file);
      link.href = url;
      link.download = 'Hair-Stills-comparison.html';
      link.click();
      status.textContent = 'Download requested. Check your downloads for the report.';
    } catch {
      if (!active(task)) return;
      clear();
      status.textContent = 'Could not verify the journal or start the download. Close this preview and try again.';
    }
  });
  signal.addEventListener('abort', close, { once: true });
  ctx.signal?.addEventListener('abort', close, { once: true });
  dialog.addEventListener('close', close, { once: true });
  cancel.addEventListener('click', close);
  include.addEventListener('change', () => prepare(include.checked));
  dialog.showModal();
  prepare();
}
