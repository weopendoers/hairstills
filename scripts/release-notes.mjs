import { validateAppVersion } from '../build.mjs';
import { check } from './repository.mjs';

const updatePath = 'src/update.mjs';
const privacyPath = 'src/privacy.html';
const notesPattern = /^export const RELEASE_NOTES = \[\n((?: {2}(?:'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"),\n)+)\];?$/m;

export const isShipped = path => /^(?:src|functions)\//.test(path) || path === 'build.mjs';

// Release text is not behavior. Only plain strings are removed, so code cannot hide among the notes.
export function withoutReleaseText(source) {
  return source.replace(notesPattern, '').replace(/^export const APP_VERSION = '[\d.]+';?$/m, '');
}

// Read the notes as text. A release check never needs to run the code it is judging.
export function readRelease(files, label) {
  const source = files.get(updatePath)?.text ?? '';
  const metadata = files.get('package.json')?.text;
  check(metadata, `Missing package.json in ${label}.`);
  let version;
  try { version = validateAppVersion(JSON.parse(metadata), source); }
  catch (error) { throw new Error(`Cannot read the version in ${label}. ${error.message}`); }
  const notes = notesPattern.exec(source)?.[1];
  check(notes && source.match(/RELEASE_NOTES/g).length === 1,
    `Cannot read RELEASE_NOTES in ${label}. Keep one quoted note per line in ${updatePath}.`);
  return { version, notes: notes.trimEnd().split('\n').map(note => note.trim().slice(1, -2)) };
}

// Ignore case and punctuation, so a retouched old note does not count as a new one.
const essence = note => note.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function newer(next, previous) {
  const [a, b] = [next, previous].map(version => version.split('.').map(Number));
  const index = a.findIndex((part, position) => part !== b[position]);
  return index >= 0 && a[index] > b[index];
}

export function checkReleaseNotes(head, base) {
  const next = readRelease(head, 'this revision');
  const errors = [];
  const policy = head.get(privacyPath)?.text ?? '';
  if (!policy.includes(`Hair Stills ${next.version} `)) {
    errors.push(`${privacyPath} does not name version ${next.version}. Review the policy for this release.`);
  }
  if (!base) return errors;
  const previous = readRelease(base, 'the base revision');
  const changed = [...new Set([...base.keys(), ...head.keys()])]
    .filter(path => isShipped(path) && base.get(path)?.id !== head.get(path)?.id).sort();
  if (next.version === previous.version) {
    if (changed.length) {
      errors.push(`These changes would ship under the already published version ${next.version}. ` +
        `Raise the version and add a release note:\n  ${changed.join('\n  ')}`);
    }
    return errors;
  }
  if (!newer(next.version, previous.version)) {
    errors.push(`The app version must increase from ${previous.version}, not change to ${next.version}.`);
  }
  const known = new Set(previous.notes.map(essence));
  if (!next.notes.some(note => essence(note).length >= 20 && !known.has(essence(note)))) {
    errors.push(`Version ${next.version} has no new release note. Describe what changed for users in RELEASE_NOTES.`);
  }
  return errors;
}
