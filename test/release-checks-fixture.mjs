import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after } from 'node:test';
import { run as check } from '../scripts/check-release.mjs';

export const record = 'scripts/data-flows.json';
const identity = ['-c', 'user.name=Fictional', '-c', 'user.email=fictional@example.invalid', '-c', 'commit.gpgsign=false'];

const fetchLine = "export const send = body => fetch('https://api.photos.example/v1', { method: 'POST', body })\n";
const project = {
  'package.json': '{ "version": "0.1.0" }\n',
  'build.mjs': `export const csp = ["default-src 'self'", "connect-src 'self' https://api.photos.example", "form-action 'self'"]\nexport const permissions = 'geolocation=()'\n`,
  'functions/session.js': 'export const onRequest = () => new Response(null)\n',
  'src/update.mjs': "export const APP_VERSION = '0.1.0'\n\nexport const RELEASE_NOTES = [\n  'Compare two photos of the same angle side by side.',\n]\n",
  'src/provider.mjs': fetchLine,
  'src/page.mjs': "export const title = 'Journal'\n",
  'src/help.html': '<!doctype html><a href="https://help.example/guide">Help</a>\n',
  'src/privacy.html': '<!doctype html><html><head><title>Privacy</title></head><body>\n'
    + '<h1>Privacy</h1><p>Hair Stills 0.1.0 is a personal photo journal.</p>\n'
    + '<p>Photos you select go to Photos Example for analysis.</p>\n'
    + '<p>Cloudflare serves the app and receives normal web requests.</p></body></html>\n',
};

// Build the starting repository once and give every test its own copy.
let template;
after(() => template && rmSync(template.root, { recursive: true, force: true }));

export function repository(t) {
  template ??= create();
  const root = mkdtempSync(join(tmpdir(), 'hair-stills-checks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(template.root, root, { recursive: true });
  return { ...tools(root), base: template.base };
}

function tools(root) {
  const git = (...args) => execFileSync('git', [...identity, ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const read = path => readFileSync(join(root, path), 'utf8');
  const replace = (path, from, to) => {
    assert.ok(read(path).includes(from), `${path} fixture is out of date`);
    write(path, read(path).replaceAll(from, to));
  };
  const commit = (message = 'change') => {
    git('add', '-A');
    git('commit', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  const run = (args, env = {}, cwd = root) => {
    try { return { ok: true, output: check(cwd, args, env).join('\n') }; }
    catch (error) { return { ok: false, output: error.message }; }
  };
  const passes = (base, pattern = /passed/) => {
    const { ok, output } = run(['check', base]);
    assert.ok(ok, output);
    assert.match(output, pattern);
  };
  const fails = (base, pattern) => {
    const { ok, output } = run(['check', base]);
    assert.equal(ok, false, output);
    assert.match(output, pattern);
  };
  const edit = change => {
    const flows = JSON.parse(read(record));
    change(flows);
    write(record, JSON.stringify(flows, null, 2) + '\n');
  };
  const update = () => {
    const { ok, output } = run(['update']);
    assert.ok(ok, output);
  };
  // A complete, honest release of whatever else changed.
  const release = (note = 'Open the journal faster on older phones.', version = '0.2.0') => {
    const old = JSON.parse(read('package.json')).version;
    replace('package.json', old, version);
    replace('src/update.mjs', old, version);
    replace('src/privacy.html', old, version);
    if (note) replace('src/update.mjs', 'NOTES = [\n', `NOTES = [\n  '${note}',\n`);
  };
  return { root, git, write, read, replace, commit, run, passes, fails, edit, update, release };
}

function create() {
  const root = mkdtempSync(join(tmpdir(), 'hair-stills-checks-'));
  const { git, write, edit, update, commit } = tools(root);
  git('init', '-q', '-b', 'main');
  for (const [path, text] of Object.entries(project)) write(path, text);
  update();
  edit(flows => {
    const photos = 'Photos you select go to Photos Example for analysis.';
    const hosting = 'Cloudflare serves the app and receives normal web requests.';
    flows.signals = {
      'api fetch': { disclosure: photos },
      'host api.photos.example': { disclosure: photos },
      'host help.example': { link: 'Opens the help page when tapped.' },
    };
    for (const [path, entry] of Object.entries(flows.files)) entry.disclosure = path.startsWith('src/') ? photos : hosting;
  });
  return { root, base: commit('base') };
}
