import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkApproval, checkDist, checkMain, checkTarget, publish } from '../.github/deploy/release.mjs';
import { onRequest as relay } from '../functions/oauth-return.js';
import { onRequest as session } from '../functions/oauth/session.js';

const sha = 'a'.repeat(40);
const stale = 'b'.repeat(40);
const live = 'c'.repeat(40);
const previous = '11111111-1111-4111-8111-111111111111';
const next = '22222222-2222-4222-8222-222222222222';
const approved = {
  GITHUB_REPOSITORY: 'weopendoers/hairstills',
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
const clientId = '123-abc.apps.googleusercontent.com';
const bindings = {
  GOOGLE_CLIENT_ID: { type: 'plain_text', value: clientId },
  GOOGLE_CLIENT_SECRET: { type: 'secret_text' },
};
const functions = {
  'functions/oauth-return.js': 'export const onRequest = () => new Response(null, {status: 303});',
  'functions/oauth/session.js': 'export const onRequest = () => new Response(null, {status: 405});',
};
const target = {
  name: 'hairmoir-v0', subdomain: 'hairmoir-v0.pages.dev', production_branch: 'main', source: null,
  domains: ['hairmoir-v0.pages.dev', 'hairstills.weopendoers.org'],
  canonical_deployment: { id: previous, deployment_trigger: { metadata: { branch: 'main', commit_hash: live } } },
  deployment_configs: { production: { env_vars: bindings }, preview: { env_vars: {} } },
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
    GITHUB_REPOSITORY: 'fictional/hairstills', GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/tags/main',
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

test('binds publication to the pre-existing Pages target and records the previous deployment', () => {
  assert.equal(checkTarget(target, clientId), previous);
  for (const change of [
    { name: 'different-project' }, { subdomain: 'different.pages.dev' }, { production_branch: 'preview' },
    { source: { type: 'github' } }, { canonical_deployment: undefined },
    { canonical_deployment: { id: 'unrecognized' } },
  ]) {
    assert.throws(() => checkTarget({ ...target, ...change }, clientId));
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
    'manifest.webmanifest': ['{}', 'application/manifest+json'],
    'app.mjs': ['import "./update.mjs";', 'text/javascript; charset=utf-8'],
    'update.mjs': ['export {};', 'application/javascript'],
    'sw.js': ['// Fictional shell worker', 'application/javascript'],
    'style.css': ['body { color: green; }', 'text/css'],
    'icon.png': [Buffer.from([0, 137, 255]), 'image/png'],
    'guide-long.jpg': [Buffer.from([255, 216, 255]), 'image/jpeg'],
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
  for (const path of ['_worker.js', '_routes.json', '_redirects', '.assetsignore', 'wrangler.toml']) {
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
  for (const invalid of ['export const GOOGLE_CLIENT_ID = "";\n',
    `export const GOOGLE_CLIENT_ID = "${clientId}";\nexport const EXTRA = true;\n`]) {
    files['config.mjs'][0] = invalid;
    writeFileSync(join(dist, 'config.mjs'), invalid);
    writeManifest();
    assert.throws(() => checkDist(dist), /public Google client ID/);
  }
});

test('rejects retired branding in public assets even when the manifest matches', t => {
  const { dist, files, writeManifest } = fixture(t);
  files['app.mjs'][0] = `export const origin = "https://${target.subdomain}";`;
  writeFileSync(join(dist, 'app.mjs'), files['app.mjs'][0]);
  writeManifest();
  assert.throws(() => checkDist(dist), /retired product name/);
});

function rehearsal(t, options = {}) {
  const { root, dist, files } = fixture(t);
  const env = { ...approved, RUNNER_TEMP: root, PATH: '/path/to/tools', GH_TOKEN: 'synthetic-git-token',
    CLOUDFLARE_API_TOKEN: 'synthetic-pages-token', CLOUDFLARE_ACCOUNT_ID: 'f'.repeat(32),
    CLOUDFLARE_PROJECT_NAME: 'hairmoir-v0' };
  const calls = [];
  const messages = [];
  mkdirSync(join(root, 'functions'));
  writeFileSync(join(root, 'functions/unreviewed.js'), 'unreviewed');
  writeFileSync(join(root, 'wrangler.toml'), 'unreviewed');
  let uploads = 0;
  let postUploadReads = 0;
  const execute = (file, args, config) => {
    if (file === 'git') {
      if (args[0] === 'cat-file') {
        const path = args[2].slice(sha.length + 1);
        assert.ok(Object.hasOwn(functions, path));
        assert.deepEqual(args, ['cat-file', 'blob', `${sha}:${path}`]);
        assert.equal(config.cwd, root);
        calls.push(path);
        if (options.missingFunction === path) throw new Error('missing');
        return Buffer.from(functions[path]);
      }
      calls.push('local revision');
      assert.deepEqual(args, ['rev-parse', 'HEAD']);
      return `${options.head ?? sha}\n`;
    }
    assert.equal(file, join(root, '.github/deploy/node_modules/.bin/wrangler'));
    const output = join(config.cwd, 'public');
    assert.deepEqual(args, ['pages', 'deploy', output, '--project-name', 'hairmoir-v0',
      '--branch', 'main', '--commit-hash', sha, '--commit-message', `Hair Stills ${sha.slice(0, 12)} prior Pages ${previous}`]);
    assert.deepEqual(readdirSync(config.cwd).sort(), ['functions', 'public']);
    assert.deepEqual(readdirSync(join(config.cwd, 'functions'), { recursive: true }).sort(),
      ['oauth', 'oauth-return.js', 'oauth/session.js']);
    for (const [path, contents] of Object.entries(functions)) {
      assert.equal(readFileSync(join(config.cwd, path), 'utf8'), contents);
    }
    assert.deepEqual(readdirSync(output, { recursive: true }).sort(),
      [...Object.keys(files), 'parts', '_routes.json', '_redirects'].sort());
    assert.equal(readdirSync(dist).includes('_routes.json'), false);
    assert.equal(readdirSync(dist).includes('_redirects'), false);
    assert.equal(readFileSync(join(output, '_redirects'), 'utf8'),
      `https://${target.subdomain}/ https://hairstills.weopendoers.org/ 301\n` +
      `https://${target.subdomain}/* https://hairstills.weopendoers.org/:splat 301\n`);
    assert.deepEqual(JSON.parse(readFileSync(join(output, '_routes.json'), 'utf8')),
      { version: 1, include: ['/oauth-return', '/oauth/session'], exclude: [] });
    for (const path of Object.keys(files)) assert.deepEqual(readFileSync(join(output, path)), Buffer.from(files[path][0]));
    assert.equal(config.env.CLOUDFLARE_API_TOKEN, env.CLOUDFLARE_API_TOKEN);
    assert.equal(config.env.GH_TOKEN, undefined);
    assert.equal(config.env.GOOGLE_CLIENT_SECRET, undefined);
    assert.equal(config.env.WRANGLER_SEND_METRICS, 'false');
    calls.push('upload');
    uploads++;
    if (options.uploadError) throw new Error(env.CLOUDFLARE_API_TOKEN);
    return 'fictional upload output';
  };
  const send = async (url, config) => {
    if (config.redirect === 'manual') {
      assert.equal(config.method, 'GET');
      assert.equal(config.cache, 'no-store');
      assert.equal(config.body, undefined);
      assert.equal(config.headers, undefined);
      const { origin, pathname } = new URL(url);
      assert.equal(origin, 'https://hairstills.weopendoers.org');
      calls.push(pathname);
      const context = { request: new Request(url, config),
        env: { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: 'fictional' } };
      if (pathname === '/oauth-return') {
        assert.match(url, /^https:\/\/hairstills\.weopendoers\.org\/oauth-return\?state=[a-f0-9]{64}&error=access_denied$/);
        const response = await relay(context);
        return new Response(response.body, { status: options.callbackStatus ?? response.status,
          headers: { ...Object.fromEntries(response.headers), ...options.callbackHeaders } });
      }
      assert.equal(url, 'https://hairstills.weopendoers.org/oauth/session');
      const response = await session(context);
      return new Response(response.body, { status: options.sessionStatus ?? response.status,
        headers: { ...Object.fromEntries(response.headers), ...options.sessionHeaders } });
    }
    assert.equal(config.redirect, 'error');
    if (url === `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/pages/projects/hairmoir-v0`) {
      assert.equal(config.headers.Authorization, `Bearer ${env.CLOUDFLARE_API_TOKEN}`);
      calls.push('Pages target');
      if (!uploads) return Response.json({ success: true, result: options.target ?? target });
      postUploadReads++;
      const result = options.afterUpload ?? (postUploadReads > (options.staleReads ?? 0) ? deployed : target);
      return Response.json({ success: true, result });
    }
    if (url === 'https://api.github.com/repos/weopendoers/hairstills/git/ref/heads/main') {
      assert.equal(config.headers.Authorization, `Bearer ${env.GH_TOKEN}`);
      calls.push('remote main');
      if (options.githubStatus) return Response.json({}, { status: options.githubStatus });
      return Response.json(options.main ?? main);
    }
    assert.equal(config.headers, undefined);
    const { origin, pathname } = new URL(url);
    assert.equal(origin, 'https://hairstills.weopendoers.org');
    calls.push(pathname);
    const path = { '/': 'index.html', '/privacy': 'privacy.html' }[pathname]
      ?? decodeURIComponent(pathname.slice(1));
    assert.notEqual(path, '_headers');
    if (pathname === options.missingRoute) return new Response(null, { status: 404 });
    const [body, type] = files[path];
    const content = pathname === options.differentRoute ? 'Fictional stale response' : body;
    return new Response(content, { headers: { 'content-type': options.contentTypes?.[pathname] ?? type } });
  };
  const review = (...args) => {
    calls.push('release review');
    assert.deepEqual(args, [root, live, sha]);
    if (options.undisclosed) throw new Error('Fictional undisclosed change');
    return ['Fictional review passed.'];
  };
  const run = config => publish({ ...env, ...config }, { send, execute, ...(options.realReview ? {} : { review }), directory: root,
    pause: async () => calls.push('pause'), log: message => messages.push(message) });
  return { run, calls, messages, root };
}

test('publishes once after checking main and verifies the active revision and live files', async t => {
  const { run, calls, messages, root } = rehearsal(t, { staleReads: 1 });
  await run();
  assert.deepEqual(calls, ['Pages target', 'release review', 'local revision', ...Object.keys(functions), 'remote main', 'upload', 'Pages target',
    'pause', 'Pages target', '/SHA256SUMS', '/', '/privacy', '/manifest.webmanifest', '/app.mjs',
    '/update.mjs', '/sw.js', '/style.css', '/icon.png', '/guide-long.jpg', '/parts/angled%20view.svg', '/release.txt', '/config.mjs',
    '/oauth-return', '/oauth/session']);
  assert.equal(messages[0], 'Fictional review passed.');
  assert.match(messages[1], new RegExp(`${sha}, manifest sha256:[a-f0-9]{64}`));
  assert.match(messages[1], new RegExp(`${previous} → ${next}`));
  assert.deepEqual(readdirSync(root).sort(), ['dist', 'functions', 'wrangler.toml']);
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
    [{ target: { ...target, name: 'different-project' } }, /approved direct-upload Pages project/],
    [{ target: { ...target, domains: ['different.example.invalid'] } }, /Attach hairstills\.weopendoers\.org/],
    [{ undisclosed: true }, /undisclosed change/],
    // The fixture is not a Git checkout, so the real check cannot find the live commit there.
    [{ realReview: true }, /Git checkout/],
    [{ target: { ...target, canonical_deployment: { id: previous } } }, /live commit/],
    [{ target: { ...target, canonical_deployment: { id: previous, deployment_trigger: { metadata: { commit_hash: 'main' } } } } }, /live commit/],
    [{ head: stale }, /approved SHA/],
    [{ main: { ...main, object: { ...main.object, sha: stale } } }, /approved SHA/],
    [{ githubStatus: 403 }, /GitHub main request failed \(HTTP 403\)/],
    [{ missingFunction: 'functions/oauth/session.js' }, /Cannot read approved Pages Function/],
    [{ missingFunction: 'functions/oauth-return.js' }, /Cannot read approved Pages Function/],
  ]) {
    const { run, calls } = rehearsal(t, options);
    await assert.rejects(run(), message);
    assert.equal(calls.includes('upload'), false);
  }
});

test('requires a matching public client and encrypted secret only in production before staging', async t => {
  for (const [production, preview, message] of [
    [undefined, {}, /same Google client ID/],
    [{ ...bindings, GOOGLE_CLIENT_ID: { type: 'plain_text', value: '456-def.apps.googleusercontent.com' } }, {}, /same Google client ID/],
    [{ ...bindings, GOOGLE_CLIENT_SECRET: undefined }, {}, /encrypted Google client secret/],
    [{ ...bindings, GOOGLE_CLIENT_SECRET: { type: 'plain_text' } }, {}, /encrypted Google client secret/],
    [bindings, { GOOGLE_CLIENT_SECRET: bindings.GOOGLE_CLIENT_SECRET }, /production only/],
    [bindings, { GOOGLE_CLIENT_ID: bindings.GOOGLE_CLIENT_ID }, /production only/],
  ]) {
    const deployment_configs = { production: { env_vars: production }, preview: { env_vars: preview } };
    const { run, calls } = rehearsal(t, { target: { ...target, deployment_configs } });
    await assert.rejects(run(), message);
    assert.deepEqual(calls, ['Pages target']);
  }
});

test('reports an uncertain upload once and keeps Wrangler diagnostics out of output', async t => {
  const { run, calls, messages } = rehearsal(t, { uploadError: true });
  await assert.rejects(run(), { message: 'Pages upload failed or timed out. Inspect Cloudflare deployment history before a fresh approval.' });
  assert.equal(calls.filter(call => call === 'upload').length, 1);
  assert.deepEqual(messages, ['Fictional review passed.']);
});

test('fails after bounded read retries when production still differs from the release', async t => {
  for (const [options, message] of [
    [{ afterUpload: target }, /has not reported the approved commit/],
    [{ differentRoute: '/sw.js' }, /content mismatch for \/sw.js/],
    [{ differentRoute: '/parts/angled%20view.svg' }, /content mismatch for \/parts\/angled%20view.svg/],
    [{ contentTypes: { '/icon.png': 'text/plain' } }, /wrong content type for \/icon.png/],
    [{ callbackStatus: 302 }, /OAuth cancellation/],
    [{ callbackHeaders: { location: 'https:\/\/example.invalid/' } }, /OAuth cancellation/],
    [{ callbackHeaders: { 'Cache-Control': 'public' } }, /OAuth privacy/],
    [{ sessionStatus: 200 }, /OAuth session/],
    [{ sessionHeaders: { Allow: 'GET' } }, /OAuth session/],
    [{ sessionHeaders: { 'Referrer-Policy': 'origin' } }, /OAuth privacy/],
  ]) {
    const { run, calls, messages } = rehearsal(t, options);
    await assert.rejects(run(), message);
    assert.equal(calls.filter(call => call === 'pause').length, 5);
    assert.equal(calls.filter(call => call === 'upload').length, 1);
    assert.deepEqual(messages, ['Fictional review passed.']);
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
    assert.deepEqual(messages, ['Fictional review passed.']);
  }
});
