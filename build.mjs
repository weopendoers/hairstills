import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};

export const securityHeaders = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "media-src 'self' blob:",
    "connect-src 'self' https://api.openai.com https://www.googleapis.com",
    "frame-src 'none'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'Cache-Control': 'no-cache, no-transform',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

const examplePhotos = ['guide-long.jpg', 'sample-history.jpg'];
// One woman and one man for each built-in angle, listed in src/angle-photos.mjs.
const anglePhoto = /^angle-photos\/[a-z-]+-(?:woman|man)\.jpg$/;

async function sourceFiles(directory, relative = '') {
  const files = [];
  for (const entry of await readdir(join(directory, relative), { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const path = relative + entry.name;
    if (entry.isDirectory()) {
      files.push(...await sourceFiles(directory, path + '/'));
    } else if (entry.isFile() && Object.hasOwn(contentTypes, extname(path))) {
      // Never include arbitrary local photos in the offline shell.
      if (extname(path) === '.jpg' && !examplePhotos.includes(path) && !anglePhoto.test(path)) continue;
      if (/[\\\r\n]/.test(path)) throw new Error('Unsupported character in an asset path.');
      files.push(path);
    }
  }
  return files;
}

function hash(bytes, encoding = 'hex') {
  return createHash('sha256').update(bytes).digest(encoding);
}

// Cloudflare tells browsers to reuse these types for hours, whatever _headers says.
// Scripts, pages and the web manifest keep our no-cache rule and their plain names.
const cachedTypes = ['.css', '.jpg', '.png', '.svg'];
const cachedReference = /(?<=["'(`])\.\/([\w./-]+\.(?:css|jpg|png|svg))(?=["')`])/g;

// Put a digest of the content in each name, so new code never runs with an old file.
// The offline worker rejects query strings, so the digest belongs to the path.
function nameByContent(output) {
  const names = new Map();
  const link = (path, bytes) => bytes.toString('utf8').replace(cachedReference, (_, target) => {
    if (!names.has(target)) throw new Error(`Missing asset ./${target} in src/${path}`);
    return './' + names.get(target);
  });
  const rename = path => {
    const type = extname(path);
    const bytes = output.get(path);
    names.set(path, `${path.slice(0, -type.length)}.${hash(bytes).slice(0, 12)}${type}`);
    output.delete(path);
    output.set(names.get(path), bytes);
  };
  const cached = [...output.keys()].filter(path => cachedTypes.includes(extname(path)));
  // Stylesheets name pictures, so their own digest has to come last.
  for (const path of cached.filter(path => extname(path) !== '.css')) rename(path);
  for (const path of cached.filter(path => extname(path) === '.css')) {
    output.set(path, link(path, output.get(path)));
    rename(path);
  }
  for (const [path, bytes] of output) {
    if (!cachedTypes.includes(extname(path))) output.set(path, link(path, bytes));
  }
}

// An angle without its pair keeps the drawing, so adding both files is all it takes.
function keepReadyAngles(output) {
  const path = 'angle-photos.mjs';
  if (!output.has(path)) return;
  const listed = new Set();
  output.set(path, Buffer.from(output.get(path).toString('utf8').replace(/^  '[a-z-]+': \[.*\],\n/gm, line => {
    const files = [...line.matchAll(cachedReference)].map(([, target]) => target);
    const present = files.filter(file => output.has(file));
    if (present.length === 1) throw new Error(`Add both example photos. Only src/${present[0]} is there.`);
    for (const file of present) listed.add(file);
    return present.length ? line : '';
  })));
  for (const file of output.keys()) {
    if (anglePhoto.test(file) && !listed.has(file)) throw new Error(`No angle in src/${path} uses src/${file}.`);
  }
}

// Keep the public version independent of journal formats and build identifiers.
export function validateAppVersion(metadata, source) {
  const exported = /^export const APP_VERSION\s*=\s*(['"])([^'"]+)\1;?$/m.exec(source)?.[2];
  if (!/^0\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(exported) || exported !== metadata.version) {
    throw new Error('Expected matching prelaunch 0.x.y versions in package.json and APP_VERSION.');
  }
  return exported;
}

async function build() {
  const root = dirname(fileURLToPath(import.meta.url));
  const src = join(root, 'src');
  const dist = join(root, 'dist');
  const files = (await sourceFiles(src)).sort();
  for (const required of ['index.html', 'sw.js', 'update.mjs', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
    'hair-stills-header.svg', 'hair-stills-icon.svg', 'chat-camera.png', ...examplePhotos]) {
    if (!files.includes(required)) throw new Error(`Missing required PWA asset: src/${required}`);
  }

  const output = new Map();
  for (const path of files) output.set(path, await readFile(join(src, path)));
  const metadata = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const appVersion = validateAppVersion(metadata, output.get('update.mjs').toString());
  const client = process.env.GOOGLE_CLIENT_ID?.trim();
  if (client && output.has('config.mjs')) {
    if (!/^[0-9]+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(client)) {
      throw new Error('Expected a public Google web client ID.');
    }
    output.set('config.mjs', 'export const GOOGLE_CLIENT_ID = ' + JSON.stringify(client) + ';\n');
  }
  const worker = output.get('sw.js').toString('utf8');
  output.delete('sw.js');
  keepReadyAngles(output);
  nameByContent(output);
  const headers = '/*\n' + Object.entries(securityHeaders)
    .map(([name, value]) => `  ${name}: ${value}\n`).join('')
    + `\n/*.mjs\n  Content-Type: ${contentTypes['.mjs']}\n`;
  // Pages redirects the privacy document to its clean URL.
  const assets = [...output].sort(([a], [b]) => a < b ? -1 : 1).filter(([path]) => !['privacy.html', 'update.html', 'install.mjs'].includes(path)).map(([path, bytes]) => [
    path === 'index.html' ? './' : './' + path.split('/').map(encodeURIComponent).join('/'),
    'sha256-' + hash(bytes, 'base64'),
  ]);
  // Change compatibility before a storage change that older clients cannot read and write.
  const manifest = { compatibility: 3, appVersion, assets, sourceHash: hash(JSON.stringify([worker, headers])) };
  const version = hash(JSON.stringify(manifest));
  output.set('sw.js', worker
    .replace('BUILD_VERSION', () => JSON.stringify(version))
    .replace('BUILD_MANIFEST', () => JSON.stringify(manifest, null, 2)));
  output.set('_headers', headers);
  if (output.has('config.mjs')) output.set('release.txt', version + '\n');
  output.set('SHA256SUMS', [...output.keys()].sort()
    .map(path => `${hash(output.get(path))}  ${path}\n`).join(''));

  const staging = await mkdtemp(join(root, '.dist-'));
  try {
    for (const [path, bytes] of output) {
      const target = join(staging, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, bytes);
    }
    await rm(dist, { recursive: true, force: true });
    await rename(staging, dist);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  console.log(`Built ${assets.length} shell assets (${version.slice(0, 12)}).`);
}

if (import.meta.main) await build();
