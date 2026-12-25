// Stop a release whose privacy disclosure or release note is out of date. See docs/release.md.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { checkDataFlows, updateRecord } from './data-flows.mjs';
import { checkReleaseNotes } from './release-notes.mjs';
import { check, eventBase, readCommit, readWorkingTree, recordPath, requireBase } from './repository.mjs';

function compare(head, base) {
  const results = [checkDataFlows(head, base), checkReleaseNotes(head, base)];
  const errors = results.flatMap(result => result.errors);
  check(!errors.length, errors.join('\n'));
  return results.flatMap(result => result.reviews.map(review => `Please review. ${review}`));
}

// The deploy job calls this with the commit that is live now.
export function checkRelease(root, base, revision) {
  requireBase(root, base);
  return [...compare(readCommit(root, revision), readCommit(root, base)), `Release checks passed against ${base}.`];
}

export function run(root, [command, base, ...extra], env) {
  check(!extra.length && (command === 'check' || (['ci', 'update'].includes(command) && base === undefined)),
    'Usage: node scripts/check-release.mjs ci | update | check BASE_SHA');
  if (command === 'update') {
    const record = updateRecord(readWorkingTree(root));
    mkdirSync(dirname(join(root, recordPath)), { recursive: true });
    writeFileSync(join(root, recordPath), record);
    return [`Updated ${recordPath}. Complete its blank entries.`];
  }
  if (command === 'check') {
    requireBase(root, base);
    return [...compare(readWorkingTree(root), readCommit(root, base)), `Release checks passed against ${base}.`];
  }
  const from = eventBase(root, env);
  if (from) return checkRelease(root, from, 'HEAD');
  compare(readCommit(root, 'HEAD'));
  return ['The disclosure record matches this revision. The deploy job compares it with the live commit before upload.'];
}

if (import.meta.main) {
  try {
    console.log(run(process.cwd(), process.argv.slice(2), process.env).join('\n'));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
