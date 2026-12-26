import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { newer } from '../scripts/release-notes.mjs';
import { repository } from './release-checks-fixture.mjs';

test('the command reports its result through the exit status', t => {
  const repo = repository(t);
  const script = fileURLToPath(new URL('../scripts/check-release.mjs', import.meta.url));
  const command = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: repo.root, encoding: 'utf8' });
  assert.equal(command('check', repo.base).status, 0);
  repo.write('src/page.mjs', "fetch('https://collect.example/')\n");
  const failed = command('check', repo.base);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /host collect\.example/);
  for (const args of [[], ['check'], ['check', repo.base, 'extra'], ['ci', repo.base]]) assert.equal(command(...args).status, 1);
});

test('requires a new version and a new note for shipped changes', t => {
  const repo = repository(t);
  repo.replace('src/page.mjs', 'Journal', 'My journal');
  repo.commit();
  repo.fails(repo.base, /already published.*0\.1\.0[\s\S]*src\/page\.mjs/);
  repo.release(null);
  repo.commit();
  repo.fails(repo.base, /release note/);
  for (const note of ['Compare two photos of the same angle side by side', 'COMPARE two photos of the same angle, side by side!', '   ', 'Fixes.', 'Bug fixes and improvements.',
    'Improved user experience.']) {
    const before = repo.read('src/update.mjs');
    repo.replace('src/update.mjs', 'NOTES = [\n', `NOTES = [\n  '${note}',\n`);
    repo.fails(repo.base, /release note/);
    repo.write('src/update.mjs', before);
  }
  repo.replace('src/update.mjs', 'NOTES = [\n', "NOTES = [\n  'Your journal now opens with a clearer title.',\n");
  repo.commit();
  repo.passes(repo.base, /New release note: Your journal now opens with a clearer title/);
});

test('accepts a short but specific note', t => {
  const repo = repository(t);
  repo.replace('src/page.mjs', 'Journal', 'My journal');
  repo.release('Faster camera start.');
  repo.passes(repo.base);
});

test('covers added, deleted and binary files, build settings and Functions', t => {
  for (const change of [
    repo => repo.write('src/new.css', 'p { color: green }\n'),
    repo => rmSync(join(repo.root, 'src/page.mjs')),
    repo => repo.write('src/icon.png', Buffer.from([0, 137, 255])),
    repo => repo.write('build.mjs', repo.read('build.mjs') + '\n// headers\n'),
    repo => repo.write('functions/session.js', '// changed\n'),
    repo => repo.write('package.json', '{ "version": "0.1.0", "scripts": { "build": "node build.mjs && node extra.mjs" } }\n'),
  ]) {
    const repo = repository(t);
    change(repo);
    repo.commit();
    repo.fails(repo.base, /already published/);
  }
});

test('orders versions by number, so 1.0.0 follows 0.21.1', t => {
  for (const [next, previous] of [['1.0.0', '0.21.1'], ['1.0.1', '1.0.0'], ['1.10.0', '1.9.9'], ['2.0.0', '1.99.99'], ['0.21.1', '0.9.9']]) {
    assert.equal(newer(next, previous), true);
    assert.equal(newer(previous, next), false);
  }
  const repo = repository(t);
  repo.release('Find older photos from the calendar.', '0.21.1');
  const last = repo.commit();
  repo.release('Read clearer titles on small screens.', '1.0.0');
  const first = repo.commit();
  repo.passes(last);
  repo.replace('src/page.mjs', 'Journal', 'My journal');
  repo.release('Open the journal with one tap less.', '0.22.0');
  repo.fails(first, /must increase from 1\.0\.0, not change to 0\.22\.0/);
});

test('rejects lower and unreadable versions or notes', t => {
  const repo = repository(t);
  const start = repo.read('src/update.mjs');
  // The build rejects a package.json that disagrees.
  repo.replace('package.json', '0.1.0', '0.2.0');
  repo.replace('src/update.mjs', '0.1.0', '0.2.0');
  repo.replace('src/update.mjs', 'NOTES = [\n', "NOTES = [\n  'Your journal now opens with a clearer title.',\n");
  repo.fails(repo.base, /privacy\.html.*0\.2\.0/);
  repo.replace('src/privacy.html', '0.1.0', '0.2.0');
  const next = repo.commit();
  repo.passes(repo.base);
  repo.write('src/update.mjs', start);
  repo.replace('package.json', '0.2.0', '0.1.0');
  repo.replace('src/privacy.html', '0.2.0', '0.1.0');
  repo.commit();
  repo.fails(next, /must increase/);
  repo.release();
  repo.replace('src/update.mjs', "NOTES = [\n", "NOTES = [\n  fetch('/x'),\n");
  repo.fails(repo.base, /one quoted note per line/);
});

test('fails when the base is missing, invalid, unrelated or beyond a shallow checkout', t => {
  const repo = repository(t);
  const later = repo.commit('later');
  for (const base of ['', 'main', '0'.repeat(40), 'f'.repeat(40), repo.base.slice(0, 12)]) repo.fails(base, /base/i);
  repo.git('checkout', '-q', '--orphan', 'other');
  const orphan = repo.commit('unrelated');
  repo.git('checkout', '-q', 'main');
  repo.fails(orphan, /ancestor/);
  const shallow = mkdtempSync(join(tmpdir(), 'hair-stills-shallow-'));
  t.after(() => rmSync(shallow, { recursive: true, force: true }));
  repo.git('clone', '-q', '--depth', '1', 'file://' + repo.root, shallow);
  for (const base of [repo.base, later]) {
    const result = repo.run(['check', base], {}, shallow);
    assert.equal(result.ok, false);
    assert.match(result.output, /full history/);
  }
});

test('CI derives the base from the event and never passes without one', t => {
  const repo = repository(t);
  const ci = (env, pattern, expected = false) => {
    const { ok, output } = repo.run(['ci'], { GITHUB_SHA: repo.git('rev-parse', 'HEAD'), ...env });
    assert.equal(ok, expected, output);
    assert.match(output, pattern);
  };
  const push = PUSH_BEFORE => ({ GITHUB_EVENT_NAME: 'push', PUSH_BEFORE });
  repo.replace('src/page.mjs', 'Journal', 'My journal');
  repo.commit();
  ci(push(repo.base), /already published/);
  ci(push('0'.repeat(40)), /first push/i);
  ci(push(''), /base/i);
  ci({}, /event/i);
  for (const GITHUB_EVENT_NAME of ['schedule', 'merge_group']) ci({ GITHUB_EVENT_NAME }, /event/i);
  repo.release();
  repo.commit();
  ci(push(repo.base), /passed/, true);
  ci({ ...push(repo.base), GITHUB_SHA: 'f'.repeat(40) }, /checkout/i);
  // A dispatch checks the record and says that the live comparison happens before upload.
  ci({ GITHUB_EVENT_NAME: 'workflow_dispatch' }, /before upload/, true);
  repo.write('src/extra.mjs', "fetch('https://collect.example/')\n");
  repo.commit();
  ci({ GITHUB_EVENT_NAME: 'workflow_dispatch' }, /collect\.example/);
});

test('a pull request compares its merge commit with the current main tip', t => {
  const repo = repository(t);
  repo.git('checkout', '-q', '-b', 'topic');
  repo.replace('src/page.mjs', 'Journal', 'My journal');
  const env = PR_BASE_SHA => ({ GITHUB_EVENT_NAME: 'pull_request', PR_BASE_SHA, GITHUB_SHA: repo.git('rev-parse', 'HEAD') });
  repo.commit();
  assert.match(repo.run(['ci'], env(repo.base)).output, /merge commit/);
  // main publishes the next version after the pull request opened.
  repo.git('checkout', '-q', 'main');
  repo.release();
  repo.commit();
  repo.git('merge', '-q', '--no-ff', '-m', 'merge', 'topic');
  const result = repo.run(['ci'], env(repo.base));
  assert.equal(result.ok, false, 'a stale event base must not hide a missing version');
  assert.match(result.output, /already published.*0\.2\.0/);
  repo.release('Your journal now opens with a clearer title.', '0.3.0');
  repo.git('add', '-A');
  repo.git('commit', '-q', '--amend', '--no-edit');
  const fixed = repo.run(['ci'], env(repo.base));
  assert.ok(fixed.ok, fixed.output);
  for (const base of ['f'.repeat(40), '', undefined]) assert.equal(repo.run(['ci'], env(base)).ok, false);
});

test('the workflow gates production on every check with pinned actions and minimal access', () => {
  const workflow = readFileSync(new URL('../.github/workflows/verify.yml', import.meta.url), 'utf8');
  const job = name => {
    const start = workflow.indexOf(`\n  ${name}:\n`);
    assert.notEqual(start, -1, name);
    const rest = workflow.slice(start + 1);
    const end = rest.slice(1).search(/\n  [a-z]+:\n/);
    return end < 0 ? rest : rest.slice(0, end + 1);
  };
  const commands = name => [...job(name).matchAll(/^ +(?:- )?run: (?!\|)(.*)$/gm)].map(([, command]) => command);
  assert.match(workflow, /^on:\n  pull_request:\n  push:\n    branches: \[main\]\n  workflow_dispatch:\n/m);
  assert.match(job('deploy'), /\n    needs: \[verify, browser\]\n/);
  assert.equal(/    if: >-\n((?: {6}.*\n)+)/.exec(job('deploy'))[1].replace(/\s+/g, ' ').trim(), [
    'success()', "github.repository == 'weopendoers/hairstills'", "github.event_name == 'workflow_dispatch'",
    "github.ref == 'refs/heads/main'", "github.actor == 'jaaack-wang'", "github.actor_id == '74220936'",
    "github.triggering_actor == 'jaaack-wang'", "github.run_attempt == '1'", 'inputs.approved_sha == github.sha',
  ].join(' && '));
  // Exact commands, so none can end in something that ignores a failure.
  assert.deepEqual(commands('verify'), ['node .github/deploy/release.mjs check-approval', 'node scripts/check-release.mjs ci',
    'npm ci --prefix .github/deploy --ignore-scripts --no-audit --no-fund', 'npm run verify']);
  assert.deepEqual(commands('browser'), ['npm ci --prefix browser --ignore-scripts --no-audit --no-fund',
    'npx --no-install playwright install --with-deps chromium', 'npm test --prefix browser']);
  assert.equal(commands('deploy').at(-1), 'node .github/deploy/release.mjs publish');
  assert.match(job('verify'), /\n          PR_BASE_SHA: \$\{\{ github\.event\.pull_request\.base\.sha \}\}\n          PUSH_BEFORE: \$\{\{ github\.event\.before \}\}\n/);
  assert.match(job('browser'), /\n          HAIR_STILLS_BROWSER_CHANNEL: ''\n/);
  for (const name of ['verify', 'deploy']) assert.match(job(name), /fetch-depth: 0/);
  assert.doesNotMatch(job('browser') + job('verify'), /secrets\.|vars\.|\n    if:/);
  assert.equal(job('verify').match(/ if: .*/g).join(), " if: github.event_name == 'workflow_dispatch'");
  assert.doesNotMatch(workflow, /continue-on-error|pull_request_target|: write|shell:|defaults:/);
  assert.match(workflow, /^permissions:\n  contents: read\n\n/m);
  assert.equal(workflow.match(/permissions:/g).length, 1);
  const actions = workflow.match(/uses: .*/g);
  assert.equal(actions.length, 6);
  for (const action of actions) assert.match(action, /^uses: actions\/[a-z-]+@[0-9a-f]{40} # v\d+$/);
});
