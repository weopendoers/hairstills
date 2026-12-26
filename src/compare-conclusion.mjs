import { button, element } from './ui.mjs';
import { sessionLabels } from './compare-selection.mjs';

// What a person concludes about two dates is one line in the note of the newer
// check-in. It shows, syncs and exports like any other text there.
export const VERDICTS = ['Looks the same', 'Looks different', 'Not sure'];
const NOTE_LIMIT = 2000;
const WORDS = 300;
const start = older => 'Compared with ' + older + ':';

export const conclusionLine = (older, verdict, words) => start(older) + ' ' + verdict + '.' + (words ? ' ' + words : '');

// Also reads a line that was edited by hand in the note.
export function readConclusion(notes, older) {
  const line = notes.split('\n').findLast(text => text.startsWith(start(older)));
  if (!line) return;
  const text = line.slice(start(older).length).trim();
  const verdict = VERDICTS.find(name => text === name || text.startsWith(name + '.'));
  return { text, verdict, words: verdict ? text.slice(verdict.length + 1).trim() : text };
}

// Replaces the line for these two dates, or removes it. All other text stays.
export function writeConclusion(notes, older, line) {
  const lines = notes.split('\n');
  const at = lines.findLastIndex(text => text.startsWith(start(older)));
  if (at >= 0) lines.splice(at, 1, ...(line ? [line] : []));
  else if (line) return notes ? notes + '\n' + line : line;
  return lines.join('\n');
}

// Unsaved words belong to one open journal, so locking it forgets them.
const unsaved = new WeakMap();

function field(label, control) {
  const node = element('label', '', 'compare-control');
  node.append(element('span', label), control);
  return node;
}

export function mountConclusion(ctx, { dateLabels, signal }) {
  if (!unsaved.has(ctx.get)) unsaved.set(ctx.get, new Map());
  const drafts = unsaved.get(ctx.get);
  const node = element('section', '', 'panel stack compare-conclusion');
  let pairs = [], chosen, saving = false;

  async function save(older, newer, line, done) {
    if (saving) return;
    saving = true;
    let problem;
    try {
      await ctx.update(next => {
        const titles = sessionLabels(next);
        const session = next.sessions.find(({ id }) => id === newer.id);
        if (!session || [older, newer].some(({ id }) => titles.get(id) !== dateLabels.get(id))) {
          problem = 'These check-ins changed. Refresh Compare and try again.';
          throw Error('Check-in changed');
        }
        // An open edit of this check-in must not bring the old note back.
        for (const item of next.draft?.id === session.id ? [session, next.draft] : [session]) {
          const notes = writeConclusion(item.notes, dateLabels.get(older.id), line);
          if (notes.length > NOTE_LIMIT) {
            problem = 'The note of ' + dateLabels.get(newer.id) + ' is full. Shorten it in Journal, then save again.';
            throw Error('Note full');
          }
          item.notes = notes;
        }
      });
      if (signal.aborted) return;
      drafts.delete(older.id + '/' + newer.id);
      ctx.notify(done);
      render(true);
    } catch (failure) {
      if (!signal.aborted) ctx.notify(problem ?? (failure.code === 'VIEW_STALE' ? failure.message : 'Could not save this. Try again.'));
    } finally {
      saving = false;
    }
  }

  function render(focus) {
    node.hidden = !pairs.length;
    if (node.hidden) return;
    const pair = pairs.find(([older, newer]) => older.id + '/' + newer.id === chosen) ?? pairs.at(-1);
    const [older, newer] = pair;
    const key = older.id + '/' + newer.id;
    const before = dateLabels.get(older.id), after = dateLabels.get(newer.id);
    const title = element('h2', 'What do you see?');
    title.tabIndex = -1;
    const content = [title];
    if (pairs.length > 1) {
      const select = element('select');
      for (const [first, second] of pairs) {
        const option = element('option', dateLabels.get(first.id) + ' and ' + dateLabels.get(second.id));
        option.value = first.id + '/' + second.id;
        select.append(option);
      }
      select.value = key;
      select.addEventListener('change', () => { chosen = select.value; render(); });
      content.push(field('Dates', select));
    }
    const saved = readConclusion(ctx.get().sessions.find(({ id }) => id === newer.id)?.notes ?? '', before);
    const draft = drafts.get(key);
    if (saved && !draft) {
      const actions = element('div', '', 'row');
      actions.append(button('Change', () => {
        drafts.set(key, { verdict: saved.verdict, words: saved.words });
        render(true);
      }), button('Remove', () => save(older, newer, undefined, 'Conclusion removed.'), 'quiet'));
      content.push(element('p', saved.text, 'compare-conclusion-text'),
        element('p', before + ' and ' + after + '. Saved in the note of ' + after + '.', 'hint'), actions);
    } else {
      const now = draft ?? { words: '' };
      const choices = element('fieldset', '', 'compare-verdicts');
      choices.setAttribute('aria-label', 'What do you see?');
      const store = button('Save', () => save(older, newer,
        conclusionLine(before, now.verdict, now.words.replace(/\s+/g, ' ').trim()), 'Conclusion saved.'), 'primary');
      store.disabled = !now.verdict;
      for (const verdict of VERDICTS) {
        const label = element('label', '', 'compare-choice');
        const input = element('input');
        input.type = 'radio';
        input.name = 'compare-verdict';
        input.checked = verdict === now.verdict;
        input.addEventListener('change', () => {
          now.verdict = verdict;
          store.disabled = false;
          drafts.set(key, now);
        });
        label.append(element('span', verdict), input);
        choices.append(label);
      }
      const words = element('input');
      words.type = 'text';
      words.maxLength = WORDS;
      words.value = now.words;
      words.addEventListener('input', () => {
        now.words = words.value;
        drafts.set(key, now);
      });
      const actions = element('div', '', 'row');
      actions.append(store);
      if (saved) actions.append(button('Cancel', () => { drafts.delete(key); render(true); }));
      content.push(element('p', 'Compare ' + before + ' with ' + after + '. Your answer is added to the note of ' + after + '.', 'hint'),
        choices, field('In a few words (optional)', words), actions);
    }
    node.replaceChildren(...content);
    if (focus) title.focus({ preventScroll: true });
  }

  return {
    node,
    // Pairs repeat for every angle. `only` is the other date of the split view.
    show(shown, only) {
      const unique = new Map(shown.map(pair => [pair.map(({ id }) => id).join('/'), pair]));
      pairs = [...unique.values()].filter(pair => !only || pair.some(({ id }) => id === only));
      render();
    },
  };
}
