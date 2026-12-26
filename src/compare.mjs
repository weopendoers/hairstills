import { copyLabel, hasFullInDrive } from './photo-copies.mjs';
import { getFullPhoto, photoNow, showPhoto, waitReason, watchWait, whenHere } from './photo-loader.mjs';
import { samePhotos, samePhotoTexts } from './same-photo.mjs';
import { previewComparison } from './compare-export.mjs';
import { alignmentsFor, alignPhoto, showAlignment } from './compare-adjust.mjs';
import { photoZoom } from './compare-zoom.mjs';
import { mountConclusion } from './compare-conclusion.mjs';
import { startOfRange } from './insights-data.mjs';
import { chronologicalSessions, conditions, currentEvidence, openSelection, selectionSource, sessionLabels } from './compare-selection.mjs';
import { comparison, VIEWS } from './shared.mjs';

const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });

export function comparisonSessions(journal, sessionIds) {
  const sessions = chronologicalSessions(journal);
  if (sessionIds === undefined && sessions.length < 2) return sessions;
  const requested = new Set(sessionIds ?? openingPair(journal, sessions));
  return sessions.filter(({ id }) => requested.has(id));
}

// Start with photos that can be compared. A pinned baseline always stays. When
// the two newest check-ins share no angle, use the newest pair that does.
function openingPair(journal, sessions) {
  const newest = comparison(journal, sessions.at(-1).id);
  if (sessions.some(({ id }) => id === journal.prefs.baseline)) return newest;
  for (let later = sessions.length - 1; later > 0; later--) {
    for (let earlier = later - 1; earlier >= 0; earlier--) {
      if (Object.keys(sessions[later].photos).some(view => Object.hasOwn(sessions[earlier].photos, view))) {
        return [sessions[earlier].id, sessions[later].id];
      }
    }
  }
  return newest;
}

// Check-ins are chronological. Never bridge a missing month or infer a
// matching angle. The picker shows the candidate's actual date before use.
export function previousCheckIn(sessions, anchor, months = 0) {
  const end = sessions.indexOf(anchor);
  if (end <= 0) return;
  const earlier = sessions.slice(0, end);
  if (!months) return earlier.at(-1);
  const target = startOfRange(anchor.date, months);
  const distance = session => Math.abs(Number(session.date.slice(-2)) - Number(target.slice(-2)));
  return earlier.filter(session => session.date.slice(0, 7) === target.slice(0, 7))
    .reduce((best, session) => !best || distance(session) <= distance(best) ? session : best, undefined);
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
      // The older photo comes first, also when the baseline is the newer one.
      pairs: frames.filter((frame) => frame !== baselineFrame).map((frame) =>
        frames.indexOf(frame) < frames.indexOf(baselineFrame) ? [frame, baselineFrame] : [baselineFrame, frame]),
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

export { sessionLabels };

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

// The last comparison in each open journal. The reader function belongs to one
// open journal, so closing it forgets the view.
const lastVisit = new WeakMap();
const checkIns = journal => journal.sessions.map(({ id }) => id).join();

export function mountCompare(root, ctx) {
  let options = ctx.options ?? {};
  const last = lastVisit.get(ctx.get);
  // Opening Compare without a selection resumes it. A new check-in or a sync starts fresh.
  if (!options.sessionIds && !options.photoIds && last?.revision === ctx.revision && last?.checkIns === checkIns(ctx.get())) {
    options = last.options;
  }
  const originals = ctx.get();
  options = currentEvidence(originals, options);
  const journal = evidenceJournal(originals, options);
  const evidence = !!options.photoIds;
  const alignmentFor = alignmentsFor(ctx.vault?.journalId);
  const listeners = new AbortController();
  const { signal } = listeners;
  const urls = new Map();
  const failedPhotos = new Set();
  let activeRender;
  let scenes = [];
  let lastTouched;
  let split = options.split ?? 50;
  const usable = frame => frame.photo && !failedPhotos.has(frame.photo.id);
  const allSessions = chronologicalSessions(journal);
  const source = selectionSource(journal, originals);
  const { viewNames: viewLabels, sessionNames: originalLabels } = source;
  const dateLabels = new Map(originalLabels);
  const missingSources = new Set(options.photoIds);
  if (evidence) {
    const sourceDates = new Map(originals.sessions.map(session => [session.id, session.date]));
    const byLabel = new Map();
    for (const { id, sourceSessionId, date, photos } of allSessions) {
      for (const photo of Object.values(photos)) missingSources.delete(photo.id);
      const label = date === sourceDates.get(sourceSessionId) ? originalLabels.get(sourceSessionId)
        : dateFormat.format(new Date(`${date}T00:00:00Z`));
      if (!byLabel.has(label)) byLabel.set(label, []);
      byLabel.get(label).push(id);
    }
    // Retakes from the same day may share a date and a check-in number.
    // Use a local ordinal only for collisions, never a private photo ID.
    for (const [label, ids] of byLabel) {
      ids.forEach((id, i) => dateLabels.set(id, ids.length === 1 ? label : label + ' · Source ' + (i + 1)));
    }
  }
  const knownViews = new Set(Object.keys(viewLabels));
  for (const session of allSessions) {
    for (const view of Object.keys(session.photos)) knownViews.add(view);
  }
  const changed = options.revision !== undefined && options.revision !== ctx.revision;
  const initial = evidence ? allSessions : changed ? [] : comparisonSessions(journal, options.sessionIds);
  const selectedIds = new Set(initial.map(({ id }) => id));
  let selectedViews = options.views === undefined || evidence && !options.views.length ? null
    : new Set(options.views.filter((view) => knownViews.has(view)));
  let choices = [];
  let savedBaseline = journal.prefs.baseline;
  let savingBaseline = false;
  let preferredMode = options.mode ?? 'pairs';
  let mode;
  let {splitSessionId, timelineSessionId} = options;
  let timer;

  const page = el('div', 'compare-page stack');
  const heading = el('div', 'compare-heading row');
  heading.append(el('h1', '', evidence ? 'Review sources' : 'Compare'));
  page.append(heading);
  if (evidence) {
    const back = button('Back to Trends');
    back.addEventListener('click', () => ctx.go('insights'), {signal});
    heading.append(back);
    page.append(el('p', 'hint', options.photoNumbers
      ? 'Photo numbers match the saved review. These are journal sources without any request crops or covers.'
      : 'Only the selected source photos are shown.'));
  }
  root.append(page);

  function cleanup() {
    if (!evidence && ctx.snapshot) {
      lastVisit.set(ctx.get, { options: ctx.snapshot(), revision: ctx.revision, checkIns: checkIns(originals) });
    }
    clearInterval(timer);
    listeners.abort();
    root.replaceChildren();
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
  }

  if (!allSessions.length || missingSources.size) {
    const empty = el('section', 'panel stack compare-empty');
    if (evidence) {
      empty.append(el('h2', '', 'Source photos unavailable'),
        el('p', 'hint', 'Go back to Trends and reopen the selection to check the original photos.'));
    } else {
      const capture = button('New check-in', 'primary');
      capture.addEventListener('click', () => ctx.go('capture'), { signal });
      empty.append(el('h2', '', 'No check-ins yet'), el('p', 'hint', 'Add a photo to start your journal.'), capture);
    }
    page.append(empty);
    return cleanup;
  }

  if (!evidence) ctx.snapshot = () => ({
    sessionIds: selection().sessions.map(session => session.id),
    views: selectedViews === null ? undefined : [...selectedViews],
    mode: preferredMode, splitSessionId, timelineSessionId, zoom: zoom.state(), split,
  });

  const filters = el('div', 'compare-filters');
  const modeSelect = el('select');
  modeSelect.setAttribute('aria-label', 'View mode');
  modeSelect.append(option('pairs', 'Side by side'), option('stacked', 'Stacked'), option('split', 'Slide to compare'), option('timeline', 'Timeline'));
  heading.append(modeSelect);

  // Everything that changes the view sits below the photos, always within reach.
  const tools = el('div', 'compare-tools');
  const panels = new Map();
  function tool(name, title, ...children) {
    const toggle = button(title);
    const panel = el('section', 'panel stack compare-panel');
    panel.id = 'compare-' + name;
    panel.hidden = true;
    toggle.setAttribute('aria-controls', panel.id);
    toggle.setAttribute('aria-expanded', 'false');
    toggle.addEventListener('click', () => {
      pause();
      const opening = panel.hidden;
      for (const [trigger, group] of panels) {
        group.hidden = group !== panel || !opening;
        trigger.setAttribute('aria-expanded', String(!group.hidden));
      }
      ctx.onBack?.(opening ? () => done.click() : null);
    }, { signal });
    const done = button('Done');
    done.addEventListener('click', () => {
      toggle.click();
      toggle.focus();
    }, { signal });
    panel.append(...children, done);
    panels.set(toggle, panel);
    filters.append(toggle);
    tools.append(panel);
    return toggle;
  }

  const shortcuts = el('div', 'stack compare-shortcuts');
  const dateChoices = el('div', 'compare-date-choices');
  const baselineSelect = el('select');
  const baselineControl = labeledControl(evidence ? 'Starting photo for these sources' : 'Starting photo', baselineSelect);
  const pinHint = el('p', 'hint', evidence
    ? 'Your starting photo is not one of these sources. The earliest one is used here.'
    : 'Your starting photo is not in these dates. The earliest one chosen is used here.');
  const dateButton = tool('dates', 'Dates', shortcuts, dateChoices, baselineControl, pinHint);
  const viewChoices = el('div', 'compare-view-choices');
  const viewGroup = el('fieldset', 'compare-views');
  const viewAll = el('input');
  viewAll.type = 'checkbox';
  const viewAllLabel = labeledControl('All angles', viewAll, 'compare-choice compare-choice-all');
  viewGroup.append(el('legend', '', 'Angles'), viewAllLabel, viewChoices);
  const viewButton = tool('angles', 'Angles', viewGroup);
  const photos = el('div', 'stack compare-results');
  const ai = button('AI review');
  const chat = button('Ask in chat');
  const scope = el('p');
  const actions = el('div', 'row');
  actions.append(ai, chat);
  const reviewButton = evidence ? null : tool('review', 'Ask AI', scope, actions,
    el('p', 'hint', 'An AI review uses only the photos its topics need. You can preview what to share before sending. It does not use your zoom or alignment.'));

  const exportButton = button('Share');
  exportButton.setAttribute('aria-label', 'Share or save this comparison');
  filters.append(exportButton);

  const viewer = el('section', 'compare-viewer stack');
  const againstSelect = el('select');
  const againstControl = labeledControl('Compare with', againstSelect);
  const timelineSlider = slider(1, 1, 1);
  const timelineValue = el('span', 'compare-value');
  timelineValue.setAttribute('aria-live', 'polite');
  timelineSlider.setAttribute('aria-label', 'Timeline date');
  const timelineControl = labeledControl('Timeline date', timelineSlider, 'compare-control compare-range');
  timelineControl.firstChild.append(timelineValue);
  const playback = el('div', 'compare-playback');
  const play = button('Play');
  playback.append(play, timelineControl);
  const splitHelp = el('p', 'hint', 'The split view needs a photo from each check-in at the same angle.');
  const wetness = el('p', 'compare-wetness', 'Hair was not equally dry. Damp or wet hair can clump together and make more scalp visible.');
  const sameNote = el('p', 'compare-wetness');
  let noted;
  sameNote.hidden = true;
  const zoom = photoZoom(photos, {
    frameOf(target) {
      const frame = target.closest('.compare-split-stage') ?? target.closest('.compare-viewport');
      return frame?.querySelector('img') ? frame : null;
    },
    drag: position => moveSplit(Math.max(0, Math.min(100, Math.round(position * 1000) / 10))),
    onUse: pause,
    initial: options.zoom,
    signal,
  });
  // Notes about the pair move below the first photos on every render.
  const notes = el('div', 'stack compare-notes');
  notes.append(splitHelp, wetness, sameNote);
  tools.append(againstControl, playback, zoom.bar, filters);
  const conclusion = evidence ? null : mountConclusion(ctx, { dateLabels, signal });
  viewer.append(photos, ...(conclusion ? [conclusion.node] : []), tools);
  if (globalThis.ResizeObserver) {
    const sizes = new ResizeObserver(() => page.style.setProperty('--compare-tools', tools.offsetHeight + 'px'));
    sizes.observe(tools);
    signal.addEventListener('abort', () => sizes.disconnect(), { once: true });
  }
  viewer.addEventListener('keydown', event => {
    if (event.target.dataset?.divider !== undefined) return moveDivider(event);
    // Sliders, menus and disclosure buttons keep their own keys.
    if (!['INPUT', 'SELECT', 'SUMMARY'].includes(event.target.tagName)) zoom.key(event);
  }, { signal });
  page.append(viewer);

  const angleLabel = (view) => Object.hasOwn(viewLabels, view) ? viewLabels[view] : 'Custom angle';

  const dateInputs = new Map();
  for (const session of allSessions.toReversed()) {
    const checkbox = el('input');
    checkbox.type = 'checkbox';
    checkbox.checked = selectedIds.has(session.id);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) selectedIds.add(session.id);
      else selectedIds.delete(session.id);
      renderSelection();
    }, { signal });
    dateInputs.set(session.id, checkbox);
    dateChoices.append(labeledControl(dateLabels.get(session.id), checkbox, 'compare-choice'));
  }

  function selection() {
    const sessions = allSessions.filter(({ id }) => selectedIds.has(id));
    const views = choices.filter((view) => selectedViews === null || selectedViews.has(view));
    return { sessions, views };
  }

  function renderShortcuts(anchor) {
    shortcuts.hidden = evidence || !anchor || anchor === allSessions[0];
    if (shortcuts.hidden) return;
    const row = el('div', 'compare-shortcut-grid');
    shortcuts.replaceChildren(el('strong', '', 'Compare ' + dateLabels.get(anchor.id) + ' with'), row);
    const offered = new Set();
    for (const months of [0, 3, 6, 12]) {
      const earlier = previousCheckIn(allSessions, anchor, months);
      // The check-in before this one can also be the one from 3 months ago.
      if (offered.has(earlier)) continue;
      if (earlier) offered.add(earlier);
      const pick = button(months ? months + ' months ago' : 'Previous');
      pick.append(el('small', '', earlier ? dateLabels.get(earlier.id) : 'No check-in'));
      pick.disabled = !earlier;
      pick.addEventListener('click', () => {
        selectedIds.clear();
        selectedIds.add(earlier.id);
        selectedIds.add(anchor.id);
        for (const [id, checkbox] of dateInputs) checkbox.checked = selectedIds.has(id);
        renderSelection();
        dateButton.click();
        dateButton.focus();
      });
      row.append(pick);
    }
  }

  function renderSelection() {
    const { sessions } = selection();
    const available = new Set(selectedViews ?? []);
    for (const session of sessions) {
      for (const view of Object.keys(session.photos)) available.add(view);
    }
    choices = [...knownViews].filter((view) => available.has(view));
    const count = sessions.length;
    dateButton.textContent = 'Dates · ' + count;
    renderShortcuts(sessions.at(-1));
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
      viewport.append(el('p', 'compare-missing', evidence ? 'Outside this selection' : 'No photo for this angle'));
      return viewport;
    }
    const description = `${angleLabel(view)}, ${dateLabels.get(frame.session.id)}`;
    if (!usable(frame)) {
      const error = el('div', 'compare-missing');
      const retry = button('Retry');
      retry.setAttribute('aria-label', 'Retry opening ' + description);
      retry.addEventListener('click', () => {
        failedPhotos.delete(frame.photo.id);
        renderResults();
      });
      error.append(el('p', '', 'Photo could not be opened.'), retry);
      viewport.append(error);
      return viewport;
    }
    const { blob } = frame.photo;
    usedUrls.add(blob);
    if (!urls.has(blob)) urls.set(blob, URL.createObjectURL(blob));
    const img = el('img');
    img.alt = description;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.draggable = false;
    img.addEventListener('error', () => {
      // A late event must not invalidate a new pair, even if it reuses the same URL.
      if (signal.aborted || ctx.signal?.aborted || usedUrls !== activeRender) return;
      failedPhotos.add(frame.photo.id);
      renderResults();
    }, { once: true });
    img.addEventListener('load', () => {
      if (img.naturalWidth >= img.naturalHeight) viewport.dataset.landscape = 'true';
    });
    img.src = urls.get(blob);
    showPhoto(img, frame.photo, signal);
    viewport.append(img);
    return viewport;
  }

  function caption(frame, isBaseline, sharedCondition) {
    const { id, condition } = frame.session;
    const content = el('div', 'compare-caption');
    const number = evidence && frame.photo && options.photoNumbers?.[frame.photo.id];
    const prefix = Number.isSafeInteger(number) && number > 0 ? 'P' + number + ' · ' : '';
    content.append(el('strong', usable(frame) && !prefix ? 'compare-dated' : '', prefix + dateLabels.get(id)));
    if (!sharedCondition && conditions[condition]) content.append(el('span', 'hint', conditions[condition]));
    if (frame.photo && frame.session.archivedIds?.includes(frame.photo.id))
      content.append(el('span', 'hint', 'Earlier photo version'));
    if (copyLabel(frame.photo) && !hasFullInDrive(frame.photo)) content.append(el('span', 'hint', copyLabel(frame.photo)));
    // Only a baseline the person chose carries the name. The earliest check-in just stands in for it.
    if (isBaseline && savedBaseline === frame.session.id) content.append(el('span', 'compare-baseline', 'Starting photo'));
    // Last, so that the buttons of two photos share a line.
    const hd = button('Get full photo');
    const offerFull = () => { if (hasFullInDrive(photoNow(frame.photo))) content.append(hd); };
    hd.addEventListener('click', () => void getFullPhoto(ctx, photoNow(frame.photo), hd, signal));
    offerFull();
    // A photo that is still on its way gets the button when it is here.
    if (frame.photo) watchWait(frame.photo, signal, text => { if (!text && !hd.hidden) offerFull(); });
    return content;
  }

  // The caption scrolls away before a tall photo does. This one stays with it.
  function dateOn(frame) {
    const date = el('span', 'compare-date', dateLabels.get(frame.session.id));
    date.setAttribute('aria-hidden', 'true');
    return date;
  }

  function photoCard(frame, view, baseline, usedUrls, sharedCondition, date = dateOn(frame)) {
    const figure = el('figure', 'compare-card');
    const label = el('figcaption');
    label.append(caption(frame, frame.session === baseline, sharedCondition));
    const shown = picture(frame, view, usedUrls);
    if (usable(frame)) shown.append(date);
    figure.append(label, shown);
    return figure;
  }

  // What one shown angle needs to become a picture. Custom names stay private.
  function addScene(node, view, layout, frames, reference, belowPhoto) {
    if (!frames.some(usable)) return;
    const shared = frames.every(frame => frame.session.condition === frames[0].session.condition);
    const scene = {
      node, layout,
      name: angleLabel(view) + ' · ' + frames.map(frame => dateLabels.get(frame.session.id)).join(' and '),
      file: ['Hair-Stills', Object.hasOwn(VIEWS, view) && view, ...frames.filter(usable).map(frame => frame.session.date)]
        .filter(Boolean).join('-') + '.jpg',
      title: [Object.hasOwn(VIEWS, view) && VIEWS[view], shared && frames[0].session.condition !== 'unknown' &&
        conditions[frames[0].session.condition], ctx.demo && 'Fictional sample'].filter(Boolean).join(' · '),
      photos: frames.map(frame => ({
        date: dateLabels.get(frame.session.id),
        note: shared ? '' : conditions[frame.session.condition],
        photo: usable(frame) ? frame.photo : undefined,
        missing: frame.photo ? 'Photo could not be opened' : evidence ? 'Outside this selection' : 'No photo for this angle',
        alignment: frame !== reference && usable(frame) && reference && usable(reference)
          ? alignmentFor(reference.photo, frame.photo) : undefined,
      })),
    };
    scenes.push(scene);
    const save = button('Save picture');
    save.setAttribute('aria-label', 'Save picture of ' + scene.name);
    save.disabled = savingBaseline;
    save.addEventListener('click', () => share(scene));
    belowPhoto.append(save);
  }

  function angleSection(angle, baseline, usedUrls) {
    const { view, frames, pairs } = angle;
    const section = el('section', 'stack compare-angle');
    const title = el('div', 'row compare-angle-title');
    title.append(el('h2', '', angleLabel(view)));
    section.append(title);
    if (mode === 'timeline') {
      const frame = frames.find(({ session }) => session.id === timelineSessionId);
      const card = photoCard(frame, view, baseline, usedUrls);
      const reference = frames.find(({ session }) => session === baseline);
      if (frame !== reference && usable(frame) && usable(reference)) {
        const alignment = alignmentFor(reference.photo, frame.photo);
        showAlignment(card, alignment);
        if (Object.keys(alignment).length) card.querySelectorAll('.compare-caption')[0].append(el('span', 'hint', 'Aligned'));
      }
      const below = el('div', 'compare-below');
      section.append(card, below);
      addScene(card, view, 'pairs', [frame], reference, below);
      return section;
    }
    if (!pairs.length) {
      const card = photoCard(frames[0], view, null, usedUrls);
      const below = el('div', 'compare-below');
      section.append(card, below);
      addScene(card, view, 'pairs', [frames[0]], undefined, below);
      return section;
    }

    const sharedCondition = frames.every(frame => frame.session.condition === baseline.condition);
    if (sharedCondition && baseline.condition !== 'unknown') title.append(el('span', 'hint', conditions[baseline.condition]));
    const shownPairs = mode === 'split' ? pairs.filter(pair => pair.some(({ session }) => session.id === splitSessionId)) : pairs;
    for (const pair of shownPairs) {
      const [older, newer] = pair;
      const base = pair.find(({ session }) => session === baseline);
      // Every other photo is lined up with the baseline, on whichever side it is.
      const moving = pair.find(frame => frame !== base);
      const below = el('div', 'compare-below');
      const complete = pair.every(usable);
      const movingDate = dateOn(moving);
      const dateFor = frame => frame === moving ? movingDate : dateOn(frame);
      let target, shown, surface;
      if (mode === 'split' && complete) {
        const figure = el('figure', 'compare-card');
        const label = el('figcaption', 'compare-pair');
        label.append(caption(older, older === base, sharedCondition), caption(newer, newer === base, sharedCondition));
        surface = el('div', 'compare-split-stage');
        const under = picture(newer, view, usedUrls), over = picture(older, view, usedUrls);
        target = moving === newer ? under : over;
        const divider = el('span', 'compare-split-divider');
        divider.dataset.divider = '';
        divider.tabIndex = 0;
        divider.setAttribute('role', 'slider');
        divider.setAttribute('aria-label', 'Divider');
        divider.setAttribute('aria-valuemin', '0');
        divider.setAttribute('aria-valuemax', '100');
        surface.append(under, over, divider, dateFor(older), dateFor(newer));
        figure.append(label, surface);
        shown = figure;
      } else {
        shown = el('div', mode === 'stacked' ? 'stack compare-stacked' : 'compare-pair');
        const cards = pair.map(frame => photoCard(frame, view, baseline, usedUrls, sharedCondition, dateFor(frame)));
        shown.append(...cards);
        target = cards[pair.indexOf(moving)];
        surface = target.querySelectorAll('.compare-viewport')[0];
      }
      section.append(shown, below);
      if (complete) {
        const first = moving === older;
        // Nobody can line up a photo that is not here yet.
        whenHere([base.photo, moving.photo], signal, () => below.prepend(alignPhoto(target, alignmentFor(base.photo, moving.photo), {
          date: dateLabels.get(moving.session.id), label: movingDate, surface, zoom: () => zoom.state(), signal,
          place: mode === 'stacked' ? (first ? 'upper photo' : 'lower photo') : first ? 'photo on the left' : 'photo on the right',
        })));
      }
      addScene(shown, view, mode === 'split' && !complete ? 'pairs' : mode, pair, base, below);
    }
    return section;
  }

  function pause() {
    clearInterval(timer);
    timer = undefined;
    play.textContent = 'Play';
  }

  function renderResults() {
    pause();
    const { sessions, views } = selection();
    const { baseline, others, angles, photoCount, mixedWetness } = comparisonPlan(sessions, views, savedBaseline);
    viewAll.checked = choices.length > 0 && views.length === choices.length;
    viewAll.indeterminate = views.length > 0 && views.length < choices.length;
    const canPair = sessions.length > 1;
    mode = canPair && views.length ? preferredMode : 'pairs';
    viewer.dataset.mode = mode;
    const splitPairExists = others.some(({ id }) => id === splitSessionId);
    if (!splitPairExists) splitSessionId = others.at(-1)?.id;
    if (!sessions.some(({ id }) => id === timelineSessionId)) timelineSessionId = sessions[0]?.id;

    viewButton.textContent = 'Angles · ' + views.length;
    viewButton.disabled = !sessions.length;
    baselineControl.hidden = !canPair;
    baselineSelect.disabled = savingBaseline;
    const pinned = sessions.some(({ id }) => id === savedBaseline);
    pinHint.hidden = !canPair || !savedBaseline || pinned;
    baselineSelect.replaceChildren(option('', 'The earliest one chosen'), ...sessions.map(({ id }) => option(id, dateLabels.get(id))));
    baselineSelect.value = pinned ? savedBaseline : '';
    modeSelect.hidden = !canPair || !views.length;
    modeSelect.value = mode;
    againstControl.hidden = mode !== 'split' || others.length < 2;
    if (baseline) againstControl.firstChild.textContent = 'Compare ' + dateLabels.get(baseline.id) + ' with';
    againstSelect.replaceChildren(...others.map(({ id }) => option(id, dateLabels.get(id))));
    if (splitSessionId) againstSelect.value = splitSessionId;
    const hasSplit = mode === 'split' && angles.some(({ pairs }) => pairs.some(pair =>
      pair.every(usable) && pair.some(({ session }) => session.id === splitSessionId)));
    splitHelp.hidden = mode !== 'split' || !views.length || hasSplit;
    zoom.bar.hidden = !photoCount;
    playback.hidden = mode !== 'timeline';
    // Only two of the selected dates are on screen in the split view.
    const onScreen = hasSplit ? sessions.filter(session => session === baseline || session.id === splitSessionId) : sessions;
    wetness.hidden = !(hasSplit ? comparisonPlan(onScreen, views, baseline.id).mixedWetness : mixedWetness);
    void noteSamePhotos(onScreen, views);
    if (reviewButton) reviewButton.disabled = !photoCount;
    exportButton.disabled = ai.disabled = chat.disabled = photoCount === 0 || savingBaseline;
    const total = photoCount === 1 ? '1 photo' : photoCount + ' photos';
    scope.textContent = `${total} across all selected dates and angles, including any off screen.`;
    renderPhotos(sessions, angles, baseline);
    const pairs = angles.flatMap(({ pairs }) => pairs).filter(pair => pair.every(({ photo }) => photo));
    const current = activeRender;
    // Ask what a person sees only once both photos are here.
    const ask = () => {
      if (current !== activeRender) return;
      conclusion.show(pairs.filter(pair => !pair.some(({ photo }) => waitReason(photo)))
        .map(pair => pair.map(({ session }) => session)), mode === 'split' ? splitSessionId : undefined);
    };
    if (conclusion) {
      ask();
      for (const pair of pairs.filter(pair => pair.some(({ photo }) => waitReason(photo)))) {
        // A new pair must not take the field away that someone is typing in.
        whenHere(pair.map(({ photo }) => photo), signal, () => { if (!conclusion.node.contains(document.activeElement)) ask(); });
      }
    }
  }

  async function noteSamePhotos(sessions, views) {
    const ticket = noted = Symbol();
    const texts = samePhotoTexts(await samePhotos(sessions.flatMap(session => views.map(view => ({
      photo: session.photos[view], view, name: angleLabel(view), title: dateLabels.get(session.id),
    })))));
    if (signal.aborted || ticket !== noted) return;
    sameNote.hidden = !texts.length;
    sameNote.textContent = texts.join(' ') + ' Choose another date to see a change.';
  }

  function renderPhotos(sessions, angles, baseline) {
    if (mode === 'timeline') {
      timelineSlider.max = sessions.length;
      timelineSlider.value = sessions.findIndex(({ id }) => id === timelineSessionId) + 1;
      const date = dateLabels.get(timelineSessionId);
      timelineValue.textContent = date;
      timelineSlider.setAttribute('aria-valuetext', date);
    }
    const usedUrls = new Set();
    activeRender = usedUrls;
    scenes = [];
    lastTouched = undefined;
    const content = sessions.length ? angles.map((angle) => angleSection(angle, baseline, usedUrls)) : [];
    if (!sessions.length || !angles.length) {
      content.push(el('p', 'panel', sessions.length
        ? 'Choose an angle to see its photos.'
        : changed ? 'Your journal changed. Open Dates to choose the check-ins again.'
        : 'Open Dates to choose one or more check-ins.'));
    }
    // Before Align and Save picture, right under what the notes are about.
    const first = content[0];
    if (first?.children?.length > 2) first.replaceChildren(...[...first.children].slice(0, 2), notes, ...[...first.children].slice(2));
    else content.push(notes);
    photos.replaceChildren(...content);
    moveSplit(split);
    for (const [blob, url] of urls) {
      if (usedUrls.has(blob)) continue;
      URL.revokeObjectURL(url);
      urls.delete(blob);
    }
  }

  viewAll.addEventListener('change', () => {
    selectedViews = viewAll.checked ? null : new Set();
    for (const checkbox of viewChoices.querySelectorAll('input')) checkbox.checked = viewAll.checked;
    zoom.reset();
    renderResults();
  }, { signal });
  viewChoices.addEventListener('change', () => {
    selectedViews = new Set([...viewChoices.querySelectorAll('input:checked')].map((input) => input.dataset.view));
    // The spot being looked at means nothing at another angle.
    zoom.reset();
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
    pause();
    exportButton.disabled = ai.disabled = chat.disabled = true;
    try {
      await ctx.update((next) => {
        if (next.prefs.baseline !== savedBaseline) throw new Error('Starting photo changed');
        if (id) {
          const chosen = allSessions.find(session => session.id === id);
          if (!chosen || !source.matches(next, [chosen], [...knownViews])) throw new Error('Check-in changed');
        }
        next.prefs.baseline = id;
      });
      savedBaseline = ctx.get().prefs.baseline;
      if (id && !signal.aborted) ctx.counts?.record('feature_used');
    } catch {
      if (!signal.aborted) ctx.notify('The starting photo could not be saved. Refresh Compare and try again.');
    } finally {
      savingBaseline = false;
      if (!signal.aborted) renderResults();
    }
  }, { signal });
  modeSelect.addEventListener('change', () => {
    preferredMode = modeSelect.value;
    renderResults();
  }, { signal });
  againstSelect.addEventListener('change', () => {
    splitSessionId = againstSelect.value;
    renderResults();
  }, { signal });
  timelineSlider.addEventListener('input', () => {
    pause();
    const { sessions, views } = selection();
    timelineSessionId = sessions[timelineSlider.valueAsNumber - 1].id;
    const { angles, baseline } = comparisonPlan(sessions, views, savedBaseline);
    renderPhotos(sessions, angles, baseline);
  }, { signal });
  play.addEventListener('click', () => {
    if (timer !== undefined) return pause();
    const { sessions, views } = selection();
    const { angles, baseline } = comparisonPlan(sessions, views, savedBaseline);
    let index = sessions.findIndex(session => session.id === timelineSessionId);
    play.textContent = 'Pause';
    // Repeats until paused. Two dates played once would end after a single photo.
    timer = setInterval(() => {
      index = (index + 1) % sessions.length;
      timelineSessionId = sessions[index].id;
      renderPhotos(sessions, angles, baseline);
    }, 1500);
  }, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
  }, { signal });
  ctx.signal?.addEventListener('abort', pause, { once: true, signal });
  function moveSplit(percent) {
    split = percent;
    photos.style.setProperty('--compare-split', percent + '%');
    for (const divider of photos.querySelectorAll('.compare-split-divider')) {
      divider.setAttribute('aria-valuenow', String(Math.round(percent)));
      divider.setAttribute('aria-valuetext', Math.round(percent) + '% older photo');
    }
  }
  function moveDivider(event) {
    const steps = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10, Home: -100, End: 100 };
    const step = steps[event.key];
    if (!step || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    moveSplit(Math.max(0, Math.min(100, Math.round(split) + step)));
  }
  function share(scene) {
    pause();
    const { sessions, views } = selection();
    const plan = comparisonPlan(sessions, views, savedBaseline);
    if (!plan.photoCount || savingBaseline) return;
    const baselineAtOpen = savedBaseline;
    function isCurrent() {
      const current = ctx.get();
      if (savedBaseline !== baselineAtOpen ||
          (!evidence && current.prefs.baseline !== baselineAtOpen) ||
          sessions.length !== selectedIds.size || !sessions.every(session => selectedIds.has(session.id)) ||
          selection().views.join('/') !== views.join('/')) return false;
      return source.matches(evidenceJournal(current, currentEvidence(current, options)), sessions, views, current);
    }
    if (!isCurrent()) {
      ctx.notify('The photos or labels changed. Refresh Compare before exporting.');
      return;
    }
    // The shape of the frame on this screen, which zoom and alignment are relative to.
    const aspects = new Map(plan.angles.map(({ view }, i) => {
      const box = photos.children[i].querySelectorAll('.compare-viewport')[0]?.getBoundingClientRect();
      return [view, box?.height ? box.width / box.height : 4 / 5];
    }));
    for (const item of scenes) {
      const box = item.node.querySelectorAll('.compare-viewport')[0].getBoundingClientRect();
      item.aspect = box.height ? box.width / box.height : 4 / 5;
      item.split = split;
    }
    previewComparison(page, ctx, {
      ...plan, demo: ctx.demo, evidence, dateLabels, photoNumbers: evidence ? options.photoNumbers : undefined,
      alignmentFor, aspects, scenes, scene, zoom: zoom.state(),
    }, isCurrent, signal);
  }
  exportButton.addEventListener('click', () => share(lastTouched ?? scenes[0]), { signal });
  photos.addEventListener('pointerdown', event => {
    lastTouched = scenes.find(({ node }) => node.contains(event.target)) ?? lastTouched;
  }, { signal, capture: true });
  function prepare(page) {
    const { sessions, views } = selection();
    const { baseline } = comparisonPlan(sessions, views, savedBaseline);
    openSelection(ctx, source, page, sessions, views, sessions.length > 1 ? { baselineId: baseline.id } : {});
  }
  if (!evidence) {
    ai.addEventListener('click', () => prepare('ai'), { signal });
    chat.addEventListener('click', () => prepare('chat'), { signal });
  }

  renderSelection();
  return cleanup;
}
