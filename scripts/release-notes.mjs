import { check } from './repository.mjs';

const updatePath = 'src/update.mjs';
const privacyPath = 'src/privacy.html';
const notesPattern = /^export const RELEASE_NOTES = \[\n((?: {2}(?:'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"),\n)+)\];?$/m;

const versionPattern = /^export const APP_VERSION = '(\d+\.\d+\.\d+)';?$/m;

const isShipped = path => /^(?:src|functions)\//.test(path) || path === 'build.mjs';

// Read as text. The deploy job holds credentials and must not run the app's code to judge it.
// The build separately requires package.json to have the same version.
export function readRelease(files, label = 'a revision') {
  const source = files.get(updatePath)?.text ?? '';
  const version = versionPattern.exec(source)?.[1];
  check(version, `Cannot read APP_VERSION in ${label}. Expected a version such as 1.0.0 in ${updatePath}.`);
  const notes = notesPattern.exec(source)?.[1];
  check(notes && source.match(/RELEASE_NOTES/g).length === 1,
    `Cannot read RELEASE_NOTES in ${label}. Keep one quoted note per line in ${updatePath}.`);
  return { version, notes: notes.trimEnd().split('\n').map(note => note.trim().slice(1, -2)) };
}

// Ignore case and punctuation, so retouched text does not count as new.
const essence = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const generic = new Set(('a all and app bug bugs change changes enhancements fix fixed fixes general improved improvement improvements ' +
  'experience issues minor more new of other performance release small some stability the things this update updated updates user various version we').split(' '));

function isNewNote(note, previous) {
  const text = essence(note);
  return !previous.some(old => essence(old) === text) &&
    text.split(' ').filter(word => word.length > 2 && !generic.has(word)).length > 1;
}

// The commands that make the shipped files are part of what ships.
function buildCommands(files) {
  const { scripts = {} } = JSON.parse(files.get('package.json')?.text ?? '{}');
  return JSON.stringify([scripts.prebuild, scripts.build, scripts.postbuild]);
}

export function newer(next, previous) {
  const [a, b] = [next, previous].map(version => version.split('.').map(Number));
  const index = a.findIndex((part, position) => part !== b[position]);
  return index >= 0 && a[index] > b[index];
}

export function checkReleaseNotes(head, base) {
  const next = readRelease(head, 'this revision');
  const errors = [];
  const reviews = [];
  const policy = head.get(privacyPath)?.text ?? '';
  if (!policy.includes(`Hair Stills ${next.version} `)) {
    errors.push(`${privacyPath} does not name version ${next.version}. Review the policy for this release.`);
  }
  if (!base) return { errors, reviews };
  const previous = readRelease(base, 'the base revision');
  const changed = [...new Set([...base.keys(), ...head.keys()])]
    .filter(path => isShipped(path) && base.get(path)?.id !== head.get(path)?.id).sort();
  if (buildCommands(head) !== buildCommands(base)) changed.push('package.json (build command)');
  if (next.version === previous.version) {
    if (changed.length) {
      errors.push(`These changes would ship under the already published version ${next.version}. ` +
        `Raise the version and add a release note:\n  ${changed.join('\n  ')}`);
    }
    return { errors, reviews };
  }
  if (!newer(next.version, previous.version)) {
    errors.push(`The app version must increase from ${previous.version}, not change to ${next.version}.`);
  }
  const added = next.notes.filter(note => isNewNote(note, previous.notes));
  if (!added.length) {
    errors.push(`Version ${next.version} has no new release note. Describe in RELEASE_NOTES what changed for users, in words of its own.`);
  }
  reviews.push(...added.map(note => `New release note: ${note}`));
  return { errors, reviews };
}
