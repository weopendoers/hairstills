import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { checkRelease } from '../../scripts/check-release.mjs';

const repository = 'weopendoers/hairstills';
const mainRef = 'refs/heads/main';
const owner = 'jaaack-wang';
const ownerId = '74220936';
const project = 'hairmoir-v0';
const pagesHostname = `${project}.pages.dev`;
const hostname = 'hairstills.weopendoers.org';
const checksumFile = 'SHA256SUMS';
const routes = ['/oauth-return', '/oauth/session'];

const requiredFiles = ['index.html', 'privacy.html', 'manifest.webmanifest', 'app.mjs',
  'sw.js', 'release.txt', checksumFile, '_headers', 'config.mjs'];
const javascript = ['text/javascript', 'application/javascript'];
const contentTypes = {
  '.css': ['text/css'],
  '.html': ['text/html'],
  '.js': javascript,
  '.json': ['application/json'],
  '.mjs': javascript,
  '.jpg': ['image/jpeg'],
  '.png': ['image/png'],
  '.svg': ['image/svg+xml'],
  '.webmanifest': ['application/manifest+json', 'application/json'],
};

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function checkApproval(env) {
  check(env.GITHUB_REPOSITORY === repository && env.GITHUB_REF === mainRef
    && env.GITHUB_EVENT_NAME === 'workflow_dispatch',
  'Production requires a manual dispatch on repository main.');
  check(env.GITHUB_ACTOR === owner && env.GITHUB_ACTOR_ID === ownerId
    && env.TRIGGERING_ACTOR === owner, 'Only the owner may dispatch a production release.');
  check(env.GITHUB_RUN_ATTEMPT === '1', 'Dispatch a fresh approval for each release attempt.');
  const sha = env.APPROVED_SHA;
  check(/^[0-9a-f]{40}$/.test(sha) && sha === env.GITHUB_SHA,
    'Enter the complete lowercase SHA selected by the dispatch on main.');
  return sha;
}

export function checkMain(sha, head, remote) {
  check(sha === head && remote?.ref === mainRef && remote.object?.type === 'commit'
    && remote.object.sha === sha, 'Checked-out or remote main differs from the approved SHA.');
}

export function checkTarget(target, clientId) {
  check(target?.name === project && target.subdomain === pagesHostname
    && target.production_branch === 'main' && target.source == null,
  'Expected the approved direct-upload Pages project with production branch main.');
  check(Array.isArray(target.domains) && target.domains.includes(hostname),
    `Attach ${hostname} to the approved Pages project before publishing.`);
  const id = target.canonical_deployment?.id;
  check(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id),
    'Expected an identifiable existing Pages production deployment.');
  const bindings = target.deployment_configs?.production?.env_vars;
  check(clientId && bindings?.GOOGLE_CLIENT_ID?.type === 'plain_text'
    && bindings.GOOGLE_CLIENT_ID.value === clientId,
  'Production Pages must use the same Google client ID as the build.');
  check(bindings.GOOGLE_CLIENT_SECRET?.type === 'secret_text',
    'Production Pages requires an encrypted Google client secret.');
  const preview = target.deployment_configs?.preview?.env_vars ?? {};
  check(!Object.hasOwn(preview, 'GOOGLE_CLIENT_ID') && !Object.hasOwn(preview, 'GOOGLE_CLIENT_SECRET'),
    'Keep Google bindings in production only.');
  return id;
}

function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function staticFiles(dir, prefix = '') {
  const files = [];
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.isDirectory() && !/^[_.]|^functions$/i.test(entry.name)) {
      files.push(...staticFiles(dir, `${path}/`));
      continue;
    }
    const asset = !/^[_.]/.test(entry.name) && Object.hasOwn(contentTypes, extname(path));
    check(entry.isFile() && (asset || ['_headers', checksumFile, 'release.txt'].includes(path)),
      'dist contains a symlink, Cloudflare runtime configuration or unsupported entry.');
    files.push(path);
  }
  return files;
}

export function checkDist(dir) {
  check(lstatSync(dir).isDirectory(), 'Expected a regular dist directory.');
  const files = new Set(staticFiles(dir));
  const read = file => readFileSync(join(dir, file));
  for (const file of requiredFiles) {
    check(files.has(file), `Production build is missing ${file}.`);
  }
  const manifest = read(checksumFile);
  const manifestHash = hash(manifest);
  const servedHashes = new Map([[checksumFile, manifestHash]]);
  const assets = new Map([[checksumFile, manifest]]);
  files.delete(checksumFile);
  for (const line of manifest.toString('utf8').trimEnd().split('\n')) {
    const entry = /^([0-9a-f]{64})  (.+)$/.exec(line);
    check(entry && files.delete(entry[2]), 'Production asset checksums do not match dist.');
    const bytes = read(entry[2]);
    check(hash(bytes) === entry[1], 'Production asset checksums do not match dist.');
    assets.set(entry[2], bytes);
    if (entry[2] !== '_headers') servedHashes.set(entry[2], entry[1]);
  }
  check(files.size === 0, 'dist includes files absent from SHA256SUMS.');
  for (const bytes of assets.values()) {
    check(!/hair[ _-]*moir/i.test(bytes.toString('utf8')), 'Production assets contain a retired product name.');
  }
  const config = /^export const GOOGLE_CLIENT_ID = "([0-9]+-[a-z0-9-]+\.apps\.googleusercontent\.com)";\s*$/i
    .exec(assets.get('config.mjs').toString('utf8'));
  check(config, 'Expected the public Google client ID in the production build.');
  return { servedHashes, manifestHash, assets, clientId: config[1] };
}

function stageUpload(workspace, assets, directory, sha, execute) {
  const output = join(workspace, 'public');
  const write = (path, bytes) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes, { flag: 'wx' });
  };
  for (const [file, bytes] of assets) write(join(output, file), bytes);
  write(join(output, '_routes.json'), JSON.stringify({ version: 1, include: routes, exclude: [] }));
  // The project alias is not a supported entry point. Check the rules in
  // staging and keep all public release probes on the canonical origin.
  write(join(output, '_redirects'), [
    `https://${pagesHostname}/ https://${hostname}/ 301`,
    `https://${pagesHostname}/* https://${hostname}/:splat 301`, '',
  ].join('\n'));
  // Read only the approved Git blobs. Never copy a working tree or follow a source link.
  for (const route of routes) {
    const file = `functions${route}.js`;
    let bytes;
    try {
      bytes = execute('git', ['cat-file', 'blob', `${sha}:${file}`], {
        cwd: directory, stdio: 'pipe', timeout: 10000,
      });
    } catch {
      throw new Error(`Cannot read approved Pages Function ${file}.`);
    }
    write(join(workspace, file), bytes);
  }
  return output;
}

async function requestJson(send, url, headers, label) {
  let response;
  try {
    response = await send(url, { headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000) });
  } catch {
    throw new Error(`${label} request failed.`);
  }
  check(response.ok, `${label} request failed (HTTP ${response.status}).`);
  try {
    return await response.json();
  } catch {
    throw new Error(`${label} returned invalid JSON.`);
  }
}

async function verifyLiveFile(file, expectedHash, send) {
  // Pages serves HTML at canonical paths and reserves _headers for host configuration.
  const route = `/${file.split('/').map(encodeURIComponent).join('/')}`
    .replace(/\/index\.html$/, '/').replace(/\.html$/, '');
  let response;
  let bytes;
  try {
    response = await send(`https://${hostname}${route}`, {
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
    });
    if (response.status === 200) bytes = Buffer.from(await response.arrayBuffer());
  } catch {
    throw new Error(`Live request failed for ${route}.`);
  }
  check(response.status === 200, `Live request failed for ${route} (HTTP ${response.status}).`);
  check(hash(bytes) === expectedHash, `Live content mismatch for ${route}.`);
  const allowedTypes = file === checksumFile ? ['text/plain', 'application/octet-stream']
    : file === 'release.txt' ? ['text/plain'] : contentTypes[extname(file)];
  const mime = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  check(allowedTypes.includes(mime), `Live file has the wrong content type for ${route}.`);
}

export async function verifySite(servedHashes, send = fetch) {
  const entries = [...servedHashes];
  for (let start = 0; start < entries.length; start += 8) {
    const results = await Promise.allSettled(entries.slice(start, start + 8)
      .map(([file, expectedHash]) => verifyLiveFile(file, expectedHash, send)));
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  }
}

async function probe(url, send) {
  try {
    return await send(url, {
      method: 'GET', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new Error('Live route request failed.');
  }
}

async function verifyOAuth(send) {
  const state = randomBytes(32).toString('hex');
  const callback = `https://${hostname}/oauth-return?state=${state}&error=access_denied`;
  const session = `https://${hostname}/oauth/session`;
  for (const url of [callback, session]) {
    const { status, headers } = await probe(url, send);
    if (url === callback) {
      check(status === 303 && headers.get('location') === `https://${hostname}/#hsreturn=${state}&code=`,
        'Live OAuth cancellation did not return to the approved app.');
    } else {
      check(status === 405 && headers.get('allow') === 'POST' && !headers.has('location'),
        'Live OAuth session route did not reject GET.');
    }
    check(headers.get('cache-control') === 'no-store' && headers.get('referrer-policy') === 'no-referrer'
      && headers.get('x-content-type-options') === 'nosniff', 'Live OAuth privacy headers are missing.');
  }
}

async function verifyPublished(getTarget, previous, sha, build, send, pause) {
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const current = await getTarget();
      const id = checkTarget(current, build.clientId);
      const live = current.canonical_deployment;
      const metadata = live.deployment_trigger?.metadata;
      check(id !== previous && live.environment === 'production'
        && metadata?.branch === 'main' && metadata.commit_hash === sha,
      'Cloudflare production has not reported the approved commit.');
      await verifySite(build.servedHashes, send);
      await verifyOAuth(send);
      return id;
    } catch (error) {
      if (attempt === 6) throw error;
      await pause(attempt * 5000);
    }
  }
}

export async function publish(env, { send = fetch, execute = execFileSync, pause = delay,
  directory = process.cwd(), log = console.log, review = checkRelease } = {}) {
  const sha = checkApproval(env);
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token, GH_TOKEN: gitToken } = env;
  check(/^[a-f0-9]{32}$/.test(account) && token && gitToken && env.CLOUDFLARE_PROJECT_NAME === project,
    'Check production Pages variables and release credentials.');

  const dist = resolve(directory, 'dist');
  const build = checkDist(dist);
  const getTarget = async () => {
    const url = `https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/${project}`;
    const body = await requestJson(send, url, { Authorization: `Bearer ${token}` }, 'Cloudflare Pages');
    check(body?.success === true && body.result, 'Cloudflare Pages returned no project details.');
    return body.result;
  };
  const target = await getTarget();
  const previous = checkTarget(target, build.clientId);
  // Earlier checks compared with main. This one compares with what people use today.
  const live = target.canonical_deployment.deployment_trigger?.metadata?.commit_hash;
  check(/^[0-9a-f]{40}$/.test(live), 'Cannot determine the live commit to compare this release with.');
  for (const line of review(directory, live, sha)) log(line);
  const head = execute('git', ['rev-parse', 'HEAD'], { cwd: directory, encoding: 'utf8', timeout: 10000 }).trim();
  const wrangler = resolve(directory, '.github/deploy/node_modules/.bin/wrangler');
  // Isolate Wrangler from repository configuration and unrelated Functions.
  const workspace = mkdtempSync(join(env.RUNNER_TEMP, 'hair-stills-pages-'));
  try {
    const output = stageUpload(workspace, build.assets, directory, sha, execute);
    const main = await requestJson(send, `https://api.github.com/repos/${repository}/git/ref/heads/main`, {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${gitToken}`,
    }, 'GitHub main');
    checkMain(sha, head, main);
    try {
      execute(wrangler, ['pages', 'deploy', output, '--project-name', project,
        '--branch', 'main', '--commit-hash', sha, '--commit-message', `Hair Stills ${sha.slice(0, 12)} prior Pages ${previous}`], {
        cwd: workspace,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 180000,
        env: {
          PATH: env.PATH,
          HOME: workspace,
          CI: 'true',
          WRANGLER_SEND_METRICS: 'false',
          CLOUDFLARE_ACCOUNT_ID: account,
          CLOUDFLARE_API_TOKEN: token,
        },
      });
    } catch {
      throw new Error('Pages upload failed or timed out. Inspect Cloudflare deployment history before a fresh approval.');
    }
    const current = await verifyPublished(getTarget, previous, sha, build, send, pause);
    log(`Verified Hair Stills production commit ${sha}, manifest sha256:${build.manifestHash}. Pages ${previous} → ${current}.`);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    switch (process.argv[2]) {
      case 'check-approval':
        checkApproval(process.env);
        break;
      case 'publish':
        await publish(process.env);
        break;
      default:
        throw new Error('Expected check-approval or publish.');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
