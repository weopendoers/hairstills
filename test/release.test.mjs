import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkApproval, checkDist, checkMain, checkTarget, publish } from '../.github/deploy/release.mjs';

const sha = 'a'.repeat(40);
const stale = 'b'.repeat(40);
const previous = '11111111-1111-4111-8111-111111111111';
const next = '22222222-2222-4222-8222-222222222222';
const approved = {
  GITHUB_REPOSITORY: 'weopendoers/hair-stills',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_SHA: sha,
  GITHUB_ACTOR: 'jaaack-wang',
  GITHUB_ACTOR_ID: '74220936',
  TRIGGERING_ACTOR: 'jaaack-wang',
  GITHUB_RUN_ATTEMPT: '1',
  APPROVED_SHA: sha,
};
const main = { ref: 'refs/heads/main', object: { type: 'commit', sha } };
const target = {
  name: 'hairmoir-v0', subdomain: 'hairmoir-v0.pages.dev', production_branch: 'main', source: null,
  domains: ['hairmoir-v0.pages.dev', 'hairstills.weopendoers.org'],
  canonical_deployment: { id: previous },
};
const deployed = {
  ...target,
  canonical_deployment: {
    id: next, environment: 'production', deployment_trigger: { metadata: { branch: 'main', commit_hash: sha } },
  },
};

test('requires a fresh manual approval by the owner for the exact SHA on upstream main', () => {
  assert.equal(checkApproval(approved), sha);
  for (const [field, value] of Object.entries({
    GITHUB_REPOSITORY: 'fictional/hair-stills', GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/tags/main',
    GITHUB_SHA: stale, GITHUB_ACTOR: 'other-user', GITHUB_ACTOR_ID: '1234',
    TRIGGERING_ACTOR: 'other-user', GITHUB_RUN_ATTEMPT: '2', APPROVED_SHA: sha.slice(0, 12),
  })) {
    assert.throws(() => checkApproval({ ...approved, [field]: value }), undefined, field);
    assert.throws(() => checkApproval({ ...approved, [field]: undefined }), undefined, field);
  }
  assert.throws(() => checkApproval({ ...approved, APPROVED_SHA: sha.toUpperCase() }), /lowercase SHA/);
});

test('requires both local HEAD and the GitHub main ref to match the approval', () => {
  assert.doesNotThrow(() => checkMain(sha, sha, main));
  assert.throws(() => checkMain(sha, stale, main), /approved SHA/);
  for (const remote of [undefined, { ...main, ref: 'refs/heads/other' },
    { ...main, object: { type: 'tag', sha } }, { ...main, object: { type: 'commit', sha: stale } }]) {
    assert.throws(() => checkMain(sha, sha, remote), /approved SHA/);
  }
});

test('binds publication to the pre-existing static Pages target and records the previous deployment', () => {
  assert.equal(checkTarget(target), previous);
  for (const change of [
    { name: 'different-project' }, { subdomain: 'different.pages.dev' }, { production_branch: 'preview' },
    { source: { type: 'github' } }, { canonical_deployment: undefined },
    { canonical_deployment: { id: 'unrecognized' } },
  ]) {
    assert.throws(() => checkTarget({ ...target, ...change }));
  }
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'hair-stills-release-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dist = join(root, 'dist');
  mkdirSync(dist);
  const files = {
    'index.html': ['Fictional homepage', 'text/html; charset=utf-8'],
    'privacy.html': ['Fictional privacy page', 'text/html'],
    'signin.html': ['Fictional sign-in page', 'text/html'],
    'manifest.webmanifest': ['{}', 'application/manifest+json'],
    'app.mjs': ['import "./update.mjs";', 'text/javascript; charset=utf-8'],
    'update.mjs': ['export {};', 'application/javascript'],
    'sw.js': ['// Fictional shell worker', 'application/javascript'],
    'style.css': ['body { color: green; }', 'text/css'],
    'icon.png': [Buffer.from([0, 137, 255]), 'image/png'],
    'parts/angled view.svg': ['<svg/>', 'image/svg+xml'],
    'release.txt': ['fictional-release\n', 'text/plain'],
    '_headers': ['/*\n  Cache-Control: no-cache\n'],
    'config.mjs': ['export const GOOGLE_CLIENT_ID = "123-abc.apps.googleusercontent.com";\n', 'text/javascript'],
  };
  const writeManifest = () => {
    const manifest = Object.entries(files).filter(([path]) => path !== 'SHA256SUMS')
      .map(([path, [body]]) => `${createHash('sha256').update(body).digest('hex')}  ${path}\n`).join('');
    files.SHA256SUMS = [manifest, 'application/octet-stream'];
    writeFileSync(join(dist, 'SHA256SUMS'), manifest);
  };
  mkdirSync(join(dist, 'parts'));
  for (const [path, [body]] of Object.entries(files)) writeFileSync(join(dist, path), body);
  writeManifest();
  return { root, dist, files, writeManifest };
}

test('checks complete dist hashes and rejects altered files, Workers, Functions and links', t => {
  const { dist, files, writeManifest } = fixture(t);
  const { servedHashes, manifestHash } = checkDist(dist);
  assert.equal(servedHashes.get('SHA256SUMS'), manifestHash);
  assert.equal(servedHashes.has('_headers'), false);
  assert.equal(servedHashes.size, Object.keys(files).length - 1);
  writeFileSync(join(dist, 'extra.mjs'), 'unlisted');
  assert.throws(() => checkDist(dist), /absent from SHA256SUMS/);
  rmSync(join(dist, 'extra.mjs'));
  for (const path of ['_worker.js', '_routes.json', '.assetsignore', 'wrangler.toml']) {
    writeFileSync(join(dist, path), 'fictional');
    assert.throws(() => checkDist(dist), /unsupported entry/);
    rmSync(join(dist, path));
  }
  mkdirSync(join(dist, 'functions'));
  assert.throws(() => checkDist(dist), /unsupported entry/);
  rmSync(join(dist, 'functions'), { recursive: true });
  symlinkSync('app.mjs', join(dist, 'linked.mjs'));
  assert.throws(() => checkDist(dist), /symlink/);
  rmSync(join(dist, 'linked.mjs'));
  writeFileSync(join(dist, 'app.mjs'), 'altered');
  assert.throws(() => checkDist(dist), /checksums do not match/);
  writeFileSync(join(dist, 'app.mjs'), files['app.mjs'][0]);
  files['config.mjs'][0] = 'export const GOOGLE_CLIENT_ID = "";\n';
  writeFileSync(join(dist, 'config.mjs'), files['config.mjs'][0]);
  writeManifest();
  assert.throws(() => checkDist(dist), /public Google client ID/);
});

function rehearsal(t, options = {}) {
  const { root, dist, files } = fixture(t);
  const env = { ...approved, RUNNER_TEMP: root, PATH: '/path/to/tools', GH_TOKEN: 'synthetic-git-token',
    CLOUDFLARE_API_TOKEN: 'synthetic-pages-token', CLOUDFLARE_ACCOUNT_ID: 'f'.repeat(32),
    CLOUDFLARE_PROJECT_NAME: 'hairmoir-v0' };
  const calls = [];
  const messages = [];
  let uploads = 0;
  let postUploadReads = 0;
  const execute = (file, args, config) => {
    if (file === 'git') {
      calls.push('local revision');
      assert.deepEqual(args, ['rev-parse', 'HEAD']);
      return `${options.head ?? sha}\n`;
    }
    assert.equal(file, join(root, '.github/deploy/node_modules/.bin/wrangler'));
    assert.deepEqual(args, ['pages', 'deploy', dist, '--no-bundle', '--project-name', 'hairmoir-v0',
      '--branch', 'main', '--commit-hash', sha, '--commit-message', `Hair Stills ${sha.slice(0, 12)} prior Pages ${previous}`]);
    assert.deepEqual(readdirSync(config.cwd), []);
    assert.equal(config.env.CLOUDFLARE_API_TOKEN, env.CLOUDFLARE_API_TOKEN);
    assert.equal(config.env.GH_TOKEN, undefined);
    assert.equal(config.env.WRANGLER_SEND_METRICS, 'false');
    calls.push('upload');
    uploads++;
    if (options.uploadError) throw new Error(env.CLOUDFLARE_API_TOKEN);
    return 'fictional upload output';
  };
  const send = async (url, config) => {
    assert.equal(config.redirect, 'error');
    if (url === `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/pages/projects/hairmoir-v0`) {
      assert.equal(config.headers.Authorization, `Bearer ${env.CLOUDFLARE_API_TOKEN}`);
      calls.push('Pages target');
      if (!uploads) return Response.json({ success: true, result: options.target ?? target });
      postUploadReads++;
      const result = options.afterUpload ?? (postUploadReads > (options.staleReads ?? 0) ? deployed : target);
      return Response.json({ success: true, result });
    }
    if (url === 'https://api.github.com/repos/weopendoers/hair-stills/git/ref/heads/main') {
      assert.equal(config.headers.Authorization, `Bearer ${env.GH_TOKEN}`);
      calls.push('remote main');
      if (options.githubStatus) return Response.json({}, { status: options.githubStatus });
      return Response.json(options.main ?? main);
    }
    assert.equal(config.headers, undefined);
    const { origin, pathname } = new URL(url);
    assert.equal(origin, 'https://hairstills.weopendoers.org');
    calls.push(pathname);
    const path = { '/': 'index.html', '/signin': 'signin.html', '/privacy': 'privacy.html' }[pathname]
      ?? decodeURIComponent(pathname.slice(1));
    assert.notEqual(path, '_headers');
    if (pathname === options.missingRoute) return new Response(null, { status: 404 });
    const [body, type] = files[path];
    const content = pathname === options.differentRoute ? 'Fictional stale response' : body;
    return new Response(content, { headers: { 'content-type': options.contentTypes?.[pathname] ?? type } });
  };
  const run = config => publish({ ...env, ...config }, { send, execute, directory: root,
    pause: async () => calls.push('pause'), log: message => messages.push(message) });
  return { run, calls, messages };
}

test('publishes once after checking main and verifies the active revision and live files', async t => {
  const { run, calls, messages } = rehearsal(t, { staleReads: 1 });
  await run();
  assert.deepEqual(calls, ['Pages target', 'local revision', 'remote main', 'upload', 'Pages target',
    'pause', 'Pages target', '/SHA256SUMS', '/', '/privacy', '/signin', '/manifest.webmanifest', '/app.mjs',
    '/update.mjs', '/sw.js', '/style.css', '/icon.png', '/parts/angled%20view.svg', '/release.txt', '/config.mjs']);
  assert.match(messages[0], new RegExp(`${sha}, manifest sha256:[a-f0-9]{64}`));
});

test('rejects invalid identity or environment before reading any remote state', async t => {
  const { run, calls } = rehearsal(t);
  await assert.rejects(run({ GITHUB_RUN_ATTEMPT: '2' }), /fresh approval/);
  await assert.rejects(run({ CLOUDFLARE_PROJECT_NAME: 'other' }), /Pages variables/);
  await assert.rejects(run({ CLOUDFLARE_API_TOKEN: '' }), /release credentials/);
  assert.deepEqual(calls, []);
});

test('does not upload when the project, checkout or GitHub tip fails verification', async t => {
  for (const [options, message] of [
    [{ target: { ...target, name: 'different-project' } }, /existing hairmoir-v0/],
    [{ target: { ...target, domains: ['different.example.invalid'] } }, /Attach hairstills\.weopendoers\.org/],
    [{ head: stale }, /approved SHA/],
    [{ main: { ...main, object: { ...main.object, sha: stale } } }, /approved SHA/],
    [{ githubStatus: 403 }, /GitHub main request failed \(HTTP 403\)/],
  ]) {
    const { run, calls } = rehearsal(t, options);
    await assert.rejects(run(), message);
    assert.equal(calls.includes('upload'), false);
  }
});

test('reports an uncertain upload once and keeps Wrangler diagnostics out of output', async t => {
  const { run, calls, messages } = rehearsal(t, { uploadError: true });
  await assert.rejects(run(), { message: 'Pages upload failed or timed out. Inspect Cloudflare deployment history before a fresh approval.' });
  assert.equal(calls.filter(call => call === 'upload').length, 1);
  assert.deepEqual(messages, []);
});

test('fails after bounded read retries when production still differs from the release', async t => {
  for (const [options, message] of [
    [{ afterUpload: target }, /has not reported the approved commit/],
    [{ differentRoute: '/sw.js' }, /content mismatch for \/sw.js/],
    [{ differentRoute: '/parts/angled%20view.svg' }, /content mismatch for \/parts\/angled%20view.svg/],
    [{ contentTypes: { '/icon.png': 'text/plain' } }, /wrong content type for \/icon.png/],
  ]) {
    const { run, calls, messages } = rehearsal(t, options);
    await assert.rejects(run(), message);
    assert.equal(calls.filter(call => call === 'pause').length, 5);
    assert.equal(calls.filter(call => call === 'upload').length, 1);
    assert.deepEqual(messages, []);
  }
});

test('fails the release when an imported shell module is missing or served as HTML', async t => {
  for (const [options, message] of [
    [{ missingRoute: '/update.mjs' }, /\/update\.mjs \(HTTP 404\)/],
    [{ contentTypes: { '/update.mjs': 'text/html' } }, /wrong content type for \/update\.mjs/],
  ]) {
    const { run, calls, messages } = rehearsal(t, options);
    await assert.rejects(run(), message);
    assert.equal(calls.filter(call => call === '/update.mjs').length, 6);
    assert.equal(calls.filter(call => call === 'upload').length, 1);
    assert.deepEqual(messages, []);
  }
});
