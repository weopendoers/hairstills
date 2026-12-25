import { comparison, labels, sorted } from './shared.mjs';

const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });
const conditions = { dry: 'Dry', damp: 'Damp', wet: 'Wet', unknown: 'Condition unknown' };

export function comparisonSessions(journal, sessionIds) {
  const newest = sorted(journal);
  if (sessionIds === undefined && newest.length < 2) return newest;
  const requested = new Set(sessionIds ?? comparison(journal, newest[0].id));
  return newest.filter(({ id }) => requested.has(id)).reverse();
}

export function comparisonPlan(sessions, views, pinnedId) {
  const baseline = sessions.find(({ id }) => id === pinnedId) ?? sessions[0];
  const others = sessions.filter((session) => session !== baseline);
  let photoCount = 0;
  const observedConditions = new Set();
  const angles = views.map((view) => {
    const frames = sessions.map((session) => {
      const photo = Object.hasOwn(session.photos, view) ? session.photos[view] : null;
      if (photo) {
        photoCount++;
        observedConditions.add(session.condition);
      }
      return { session, photo };
    });
    const baselineFrame = frames.find((frame) => frame.session === baseline);
    return {
      view,
      frames,
      pairs: frames.filter((frame) => frame !== baselineFrame).map((frame) => [baselineFrame, frame]),
    };
  });
  observedConditions.delete('unknown');
  return { baseline, others, angles, photoCount, mixedWetness: observedConditions.size > 1 };
}

function el(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function labeledControl(label, control, className = 'compare-control') {
  const wrapper = el('label', className);
  wrapper.append(el('span', '', label), control);
  return wrapper;
}

function option(value, label) {
  const node = el('option', '', label);
  node.value = value;
  return node;
}

function button(label, className) {
  const node = el('button', className, label);
  node.type = 'button';
  return node;
}

function slider(min, max, value, step = 1) {
  const control = el('input');
  control.type = 'range';
  Object.assign(control, { min, max, value, step });
  return control;
}

export function sessionLabels(journal) {
  const sessions = sorted(journal).reverse();
  const totals = new Map();
  const seen = new Map();
  for (const { date } of sessions) totals.set(date, (totals.get(date) ?? 0) + 1);
  return new Map(sessions.map(({ date, id }) => {
    const ordinal = (seen.get(date) ?? 0) + 1;
    seen.set(date, ordinal);
    const dateLabel = dateFormat.format(new Date(`${date}T00:00:00Z`));
    return [id, totals.get(date) > 1 ? `${dateLabel} · Check-in ${ordinal}` : dateLabel];
  }));
}

export function evidenceJournal(journal, { sessionIds, photoIds } = {}) {
  if (!photoIds) return journal;
  const allowed = new Set(photoIds);
  const requested = new Set(sessionIds);
  const sessions = journal.sessions.filter(session => requested.has(session.id)).flatMap(session => {
    const versions = [
      ...Object.entries(session.photos).map(([view, photo]) => ({
        view, photo, date: session.date, condition: session.condition, archived: false,
      })),
      ...(session.history ?? []).map(version => ({ ...version, archived: true })),
    ].filter(({ photo }) => allowed.has(photo.id));
    const snapshots = [];
    for (const { view, photo, date, condition, archived } of versions) {
      let snapshot = snapshots.find(item => item.date === date && item.condition === condition
        && !Object.hasOwn(item.photos, view));
      if (!snapshot) {
        snapshot = {
          ...session, date, condition, photos: {}, archivedIds: [], sourceSessionId: session.id,
          id: snapshots.length ? session.id + '/version/' + photo.id : session.id,
        };
        snapshots.push(snapshot);
      }
      snapshot.photos[view] = photo;
      if (archived) snapshot.archivedIds.push(photo.id);
    }
    return snapshots;
  });
  return { ...journal, sessions };
}

export function mountCompare(root, ctx) {
  const options = ctx.options ?? {};
  const journal = evidenceJournal(ctx.get(), options);
  const evidence = !!options.photoIds;
  const listeners = new AbortController();
  const { signal } = listeners;
  const urls = new Map();
  const allSessions = sorted(journal).reverse();
  const viewLabels = labels(journal);
  const originals = ctx.get();
  const originalLabels = sessionLabels(originals);
  const dateLabels = new Map(originalLabels);
  if (evidence) {
    const sourceDates = new Map(originals.sessions.map(session => [session.id, session.date]));
    for (const { id, sourceSessionId, date } of allSessions) {
      const originalLabel = originalLabels.get(sourceSessionId);
      dateLabels.set(id, date === sourceDates.get(sourceSessionId) ? originalLabel
        : dateFormat.format(new Date(`${date}T00:00:00Z`)));
    }
  }
  const knownViews = new Set(Object.keys(viewLabels));
  for (const session of allSessions) {
    for (const view of Object.keys(session.photos)) knownViews.add(view);
  }
  const selectedIds = new Set((evidence ? allSessions : comparisonSessions(journal, options.sessionIds)).map(({ id }) => id));
  let selectedViews = options.views === undefined || evidence && !options.views.length ? null
    : new Set(options.views.filter((view) => knownViews.has(view)));
  let choices = [];
  let savedBaseline = journal.prefs.baseline;
  let savingBaseline = false;
  let mode = 'pairs';
  let splitSessionId;
  let timelineSessionId;

  const page = el('div', 'compare-page stack');
  const heading = el('div', 'compare-heading row');
  heading.append(el('h1', '', evidence ? 'Review sources' : 'Compare'));
  page.append(heading);
  if (evidence) {
    const back = button('Back to Insights');
    back.addEventListener('click', () => ctx.go('insights'), {signal});
    heading.append(back);
    page.append(el('p', 'hint', 'These are the saved journal photos behind this report. Crops and covers used for the request are not saved.'));
  }
  root.append(page);

  function cleanup() {
    listeners.abort();
    root.replaceChildren();
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
  }

  if (!allSessions.length) {
    const empty = el('section', 'panel stack compare-empty');
    const capture = button('New check-in', 'primary');
    capture.addEventListener('click', () => ctx.go('capture'), { signal });
    if (evidence) empty.append(el('h2', '', 'Source photos unavailable'));
    else empty.append(el('h2', '', 'No check-ins yet'), el('p', 'hint', 'Add a photo to start your journal.'), capture);
    page.append(empty);
    return cleanup;
  }

  const filters = el('section', 'panel stack compare-filters');
  const datePicker = el('details', 'compare-picker');
  const dateSummary = el('summary');
  const dateChoices = el('div', 'compare-date-choices');
  const viewChoices = el('div', 'compare-view-choices');
  const viewGroup = el('fieldset', 'compare-views');
  const viewAll = el('input');
  viewAll.type = 'checkbox';
  const viewAllLabel = labeledControl('All angles', viewAll, 'compare-choice compare-choice-all');
  viewGroup.append(el('legend', '', 'Angles'), viewAllLabel, viewChoices);
  datePicker.append(dateSummary, dateChoices);
  filters.append(datePicker, viewGroup);
  page.append(filters);

  const viewer = el('section', 'compare-viewer stack');
  const controls = el('div', 'panel compare-toolbar');
  const baselineSelect = el('select');
  const baselineControl = labeledControl('Baseline', baselineSelect);
  const modeSelect = el('select');
  const modeControl = labeledControl('View mode', modeSelect);
  const againstSelect = el('select');
  const againstControl = labeledControl('Compare baseline with', againstSelect);
  const zoomSlider = slider(100, 300, 100, 10);
  const zoomValue = el('span', 'compare-value', '100%');
  zoomValue.setAttribute('aria-hidden', 'true');
  const zoomControl = labeledControl('Zoom photos together', zoomSlider, 'compare-control compare-range');
  zoomControl.firstChild.append(zoomValue);
  zoomSlider.setAttribute('aria-valuetext', '100 percent');
  const splitSlider = slider(0, 100, 50);
  splitSlider.setAttribute('aria-describedby', 'compare-split-help');
  const splitControl = labeledControl('Move the split', splitSlider, 'compare-control compare-range');
  const timelineSlider = slider(1, 1, 1);
  const timelineValue = el('span', 'compare-value');
  timelineValue.setAttribute('aria-hidden', 'true');
  const timelineControl = labeledControl('Timeline date', timelineSlider, 'compare-control compare-range');
  timelineControl.firstChild.append(timelineValue);
  controls.append(baselineControl, modeControl, againstControl, timelineControl, splitControl, zoomControl);
  const splitHelp = el('p', 'hint');
  splitHelp.id = 'compare-split-help';
  const wetness = el('p', 'compare-wetness', 'Hair conditions differ. Damp or wet hair can clump together and make more scalp visible.');
  const photos = el('div', 'stack compare-results');
  const ai = button('Review with AI');
  if (!evidence) heading.append(ai);
  viewer.append(controls, splitHelp, wetness, photos);
  page.append(viewer);

  const angleLabel = (view) => Object.hasOwn(viewLabels, view) ? viewLabels[view] : 'Custom angle';

  for (const session of allSessions.toReversed()) {
    const checkbox = el('input');
    checkbox.type = 'checkbox';
    checkbox.checked = selectedIds.has(session.id);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) selectedIds.add(session.id);
      else selectedIds.delete(session.id);
      renderSelection();
    }, { signal });
    dateChoices.append(labeledControl(dateLabels.get(session.id), checkbox, 'compare-choice'));
  }

  function selection() {
    const sessions = allSessions.filter(({ id }) => selectedIds.has(id));
    const views = choices.filter((view) => selectedViews === null || selectedViews.has(view));
    return { sessions, views };
  }

  function renderSelection() {
    const { sessions } = selection();
    const available = new Set(selectedViews ?? []);
    for (const session of sessions) {
      for (const view of Object.keys(session.photos)) available.add(view);
    }
    choices = [...knownViews].filter((view) => available.has(view));
    const count = sessions.length;
    dateSummary.textContent = count === 1 ? dateLabels.get(sessions[0].id)
      : count ? `${count} check-ins selected` : 'Choose check-ins';
    viewGroup.hidden = count === 0;
    viewAllLabel.hidden = choices.length < 2;
    viewChoices.replaceChildren(...choices.map((view) => {
      const checkbox = el('input');
      checkbox.type = 'checkbox';
      checkbox.checked = selectedViews === null || selectedViews.has(view);
      checkbox.dataset.view = view;
      return labeledControl(angleLabel(view), checkbox, 'compare-choice');
    }));
    renderResults();
  }

  function picture(frame, view, usedUrls) {
    const viewport = el('div', 'compare-viewport');
    if (!frame.photo) {
      viewport.append(el('p', 'compare-missing', evidence ? 'Not used in this report' : 'No photo for this angle'));
      return viewport;
    }
    const { blob } = frame.photo;
    usedUrls.add(blob);
    if (!urls.has(blob)) urls.set(blob, URL.createObjectURL(blob));
    const img = el('img');
    img.alt = `${angleLabel(view)}, ${dateLabels.get(frame.session.id)}`;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.draggable = false;
    img.addEventListener('error', () => viewport.replaceChildren(el('p', 'compare-missing', 'Photo could not be opened')), { once: true });
    img.src = urls.get(blob);
    viewport.append(img);
    return viewport;
  }

  function caption(frame, isBaseline) {
    const { id, condition } = frame.session;
    const content = el('div', 'compare-caption');
    const index = evidence && frame.photo ? options.photoIds.indexOf(frame.photo.id) : -1;
    const prefix = index >= 0 ? 'P' + (index + 1) + ' · ' : '';
    content.append(el('strong', '', prefix + dateLabels.get(id)), el('span', 'hint', conditions[condition]));
    if (frame.photo && frame.session.archivedIds?.includes(frame.photo.id))
      content.append(el('span', 'hint', 'Earlier photo version'));
    if (frame.photo?.remote?.preview) {
      const hd = button('Preview · Get HD');
      hd.addEventListener('click', () => ctx.go('sync', {fileId: frame.photo.remote.fileId}), {signal});
      content.append(hd);
    }
    if (isBaseline) content.append(el('span', 'compare-baseline', 'Baseline'));
    return content;
  }

  function photoCard(frame, view, baseline, usedUrls) {
    const figure = el('figure', 'compare-card');
    const label = el('figcaption');
    label.append(caption(frame, frame.session === baseline));
    figure.append(label, picture(frame, view, usedUrls));
    return figure;
  }

  function angleSection(angle, baseline, usedUrls) {
    const { view, frames, pairs } = angle;
    const section = el('section', 'stack compare-angle');
    section.append(el('h2', '', angleLabel(view)));
    if (mode === 'timeline') {
      const frame = frames.find(({ session }) => session.id === timelineSessionId);
      section.append(photoCard(frame, view, baseline, usedUrls));
      return section;
    }
    if (!pairs.length) {
      section.append(photoCard(frames[0], view, null, usedUrls));
      return section;
    }

    const shownPairs = mode === 'split' ? pairs.filter(([, frame]) => frame.session.id === splitSessionId) : pairs;
    for (const [base, other] of shownPairs) {
      if (mode === 'split' && base.photo && other.photo) {
        const figure = el('figure', 'compare-card');
        const label = el('figcaption', 'compare-pair');
        label.append(caption(base, true), caption(other, false));
        const stage = el('div', 'compare-split-stage');
        stage.append(picture(other, view, usedUrls), picture(base, view, usedUrls));
        const divider = el('span', 'compare-split-divider');
        divider.setAttribute('aria-hidden', 'true');
        stage.append(divider);
        figure.append(label, stage);
        section.append(figure);
      } else {
        const pair = el('div', 'compare-pair');
        pair.append(photoCard(base, view, baseline, usedUrls), photoCard(other, view, baseline, usedUrls));
        section.append(pair);
      }
    }
    return section;
  }

  function renderResults() {
    const { sessions, views } = selection();
    const { baseline, others, angles, photoCount, mixedWetness } = comparisonPlan(sessions, views, savedBaseline);
    viewAll.checked = choices.length > 0 && views.length === choices.length;
    viewAll.indeterminate = views.length > 0 && views.length < choices.length;
    const canPair = sessions.length > 1;
    const canTimeline = canPair && views.length === 1;
    if (!canPair || (mode === 'timeline' && !canTimeline)) mode = 'pairs';
    const splitPairExists = others.some(({ id }) => id === splitSessionId);
    if (!splitPairExists) splitSessionId = others.at(-1)?.id;
    if (!sessions.some(({ id }) => id === timelineSessionId)) timelineSessionId = sessions[0]?.id;

    controls.hidden = !sessions.length || !views.length;
    baselineControl.hidden = !canPair;
    baselineSelect.disabled = savingBaseline;
    baselineSelect.replaceChildren(option('', 'Earliest selected'), ...sessions.map(({ id }) => option(id, dateLabels.get(id))));
    baselineSelect.value = sessions.some(({ id }) => id === savedBaseline) ? savedBaseline : '';
    modeControl.hidden = !canPair;
    modeSelect.replaceChildren(option('pairs', 'Side by side'), option('split', 'Split slider'));
    if (canTimeline) modeSelect.append(option('timeline', 'Timeline'));
    modeSelect.value = mode;
    againstControl.hidden = mode !== 'split' || others.length < 2;
    againstSelect.replaceChildren(...others.map(({ id }) => option(id, dateLabels.get(id))));
    if (splitSessionId) againstSelect.value = splitSessionId;
    const hasSplit = mode === 'split' && angles.some(({ pairs }) => pairs.some(([base, other]) => (
      other.session.id === splitSessionId && base.photo && other.photo
    )));
    splitControl.hidden = !hasSplit;
    splitHelp.hidden = mode !== 'split' || !views.length;
    splitHelp.textContent = hasSplit
      ? 'The baseline is on the left. Move the split to reveal more of either photo.'
      : 'The split view needs a photo from each check-in at the same angle.';
    zoomControl.hidden = !photoCount;
    timelineControl.hidden = mode !== 'timeline';
    if (mode === 'timeline') {
      timelineSlider.max = sessions.length;
      timelineSlider.value = sessions.findIndex(({ id }) => id === timelineSessionId) + 1;
      const date = dateLabels.get(timelineSessionId);
      timelineValue.textContent = date;
      timelineSlider.setAttribute('aria-valuetext', date);
    }
    wetness.hidden = !mixedWetness;
    ai.disabled = photoCount === 0 || savingBaseline;

    const usedUrls = new Set();
    const content = sessions.length ? angles.map((angle) => angleSection(angle, baseline, usedUrls)) : [];
    if (!sessions.length || !views.length) {
      content.push(el('p', 'panel', sessions.length
        ? 'Choose an angle to see its photos.'
        : 'Choose one or more check-ins to see their photos.'));
    }
    photos.replaceChildren(...content);
    for (const [blob, url] of urls) {
      if (usedUrls.has(blob)) continue;
      URL.revokeObjectURL(url);
      urls.delete(blob);
    }
  }

  viewAll.addEventListener('change', () => {
    selectedViews = viewAll.checked ? null : new Set();
    for (const checkbox of viewChoices.querySelectorAll('input')) checkbox.checked = viewAll.checked;
    renderResults();
  }, { signal });
  viewChoices.addEventListener('change', ({ target }) => {
    selectedViews = new Set([...viewChoices.querySelectorAll('input:checked')].map((input) => input.dataset.view));
    renderResults();
  }, { signal });
  baselineSelect.addEventListener('change', async () => {
    const id = baselineSelect.value || null;
    if (evidence) {
      savedBaseline = id;
      renderResults();
      return;
    }
    savingBaseline = true;
    baselineSelect.disabled = true;
    ai.disabled = true;
    try {
      await ctx.update((next) => {
        if (id && !next.sessions.some((session) => session.id === id)) throw new Error('Check-in was removed');
        next.prefs.baseline = id;
      });
      savedBaseline = ctx.get().prefs.baseline;
    } catch {
      if (!signal.aborted) ctx.notify('The baseline could not be saved. Try again.');
    } finally {
      savingBaseline = false;
      if (!signal.aborted) renderResults();
    }
  }, { signal });
  modeSelect.addEventListener('change', () => {
    mode = modeSelect.value;
    renderResults();
  }, { signal });
  againstSelect.addEventListener('change', () => {
    splitSessionId = againstSelect.value;
    renderResults();
  }, { signal });
  timelineSlider.addEventListener('input', () => {
    timelineSessionId = selection().sessions[timelineSlider.valueAsNumber - 1]?.id;
    renderResults();
  }, { signal });
  zoomSlider.addEventListener('input', () => {
    const zoom = zoomSlider.valueAsNumber;
    zoomValue.textContent = `${zoom}%`;
    zoomSlider.setAttribute('aria-valuetext', `${zoom} percent`);
    photos.style.setProperty('--compare-zoom', zoom / 100);
  }, { signal });
  splitSlider.addEventListener('input', () => {
    photos.style.setProperty('--compare-split', `${splitSlider.valueAsNumber}%`);
  }, { signal });
  ai.addEventListener('click', () => {
    const { sessions, views } = selection();
    const { baseline } = comparisonPlan(sessions, views, savedBaseline);
    ctx.go('ai', {
      sessionIds: sessions.map(({ id }) => id), views,
      ...(sessions.length > 1 && baseline ? { baselineId: baseline.id } : {}),
    });
  }, { signal });

  renderSelection();
  return cleanup;
}
