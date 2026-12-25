import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const recordPath = 'scripts/data-flows.json';
// Everything that ships, plus the version and the review record.
const paths = ['src', 'functions', 'build.mjs', 'package.json', recordPath];

export function check(condition, message) {
  if (!condition) throw new Error(message);
}

function git(root, args, options = {}) {
  return execFileSync('git', ['--no-replace-objects', ...args], {
    cwd: root, maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'], ...options,
  });
}

function line(root, ...args) {
  try { return git(root, args).toString().trim(); }
  catch { throw new Error('Run this from a Git checkout with at least one commit.'); }
}

const file = bytes => ({ id: createHash('sha256').update(bytes).digest('hex'), text: bytes.toString('utf8') });

// Read a commit straight from Git, so nothing generated during a job can change the result.
export function readCommit(root, revision) {
  const entries = git(root, ['ls-tree', '-rz', '--full-tree', revision, '--', ...paths]).toString()
    .split('\0').filter(Boolean).map(row => {
      const [, mode, id, path] = /^(\d+) \w+ ([0-9a-f]+)\t(.+)$/s.exec(row) ?? [];
      check(['100644', '100755'].includes(mode), `Expected a regular file, not a link: ${path}`);
      return { id, path };
    });
  const output = git(root, ['cat-file', '--batch'], { input: entries.map(entry => entry.id + '\n').join('') });
  const files = new Map();
  let offset = 0;
  for (const { id, path } of entries) {
    const end = output.indexOf('\n', offset);
    const [found, type, size] = output.toString('utf8', offset, end).split(' ');
    check(found === id && type === 'blob', `Cannot read ${path} from Git.`);
    files.set(path, file(output.subarray(end + 1, end + 1 + Number(size))));
    offset = end + 2 + Number(size);
  }
  return files;
}

// Local runs also cover edits that are not committed yet.
export function readWorkingTree(root) {
  const files = new Map();
  for (const path of git(root, ['ls-files', '-coz', '--exclude-standard', '--', ...paths]).toString().split('\0')) {
    const info = path && lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!info) continue;
    check(info.isFile(), `Expected a regular file, not a link: ${path}`);
    files.set(path, file(readFileSync(join(root, path))));
  }
  return files;
}

export function requireBase(root, base) {
  check(/^[0-9a-f]{40}$/.test(base ?? ''), 'Cannot determine the base revision. Provide a full commit SHA.');
  check(line(root, 'rev-parse', '--is-shallow-repository') === 'false',
    'Cannot verify the base revision in a shallow checkout. Fetch the full history.');
  check(!/^0+$/.test(base), 'There is no base revision, as in a first push. Compare with a known commit by hand.');
  try { git(root, ['cat-file', '-e', base + '^{commit}']); }
  catch { throw new Error(`Base revision ${base} is not in this checkout. It may have been replaced by a force-push.`); }
  try { git(root, ['merge-base', '--is-ancestor', base, 'HEAD']); }
  catch { throw new Error(`Base revision ${base} is not an ancestor of this revision.`); }
  return base;
}

// Resolve what this CI run must be compared with. A dispatch has no base here. Its deploy
// job compares with the live commit, which only the production credentials can read.
export function eventBase(root, env) {
  const [head, ...parents] = line(root, 'rev-list', '--parents', '-n', '1', 'HEAD').split(' ');
  check(head === env.GITHUB_SHA, 'This checkout does not match the revision under test.');
  switch (env.GITHUB_EVENT_NAME) {
    case 'push':
      return requireBase(root, env.PUSH_BEFORE);
    case 'pull_request': {
      check(line(root, 'rev-parse', '--is-shallow-repository') === 'false',
        'Cannot verify the base revision in a shallow checkout. Fetch the full history.');
      check(parents.length === 2, 'Expected the merge commit that GitHub tests for a pull request.');
      // The event can name an older main tip. The merge commit always has the one being merged into.
      const base = requireBase(root, parents[0]);
      try { git(root, ['merge-base', '--is-ancestor', env.PR_BASE_SHA, base]); }
      catch { throw new Error('The pull request base is not part of the merge commit.'); }
      return base;
    }
    case 'workflow_dispatch':
      return null;
    default:
      throw new Error('Cannot determine a base revision for this event.');
  }
}
