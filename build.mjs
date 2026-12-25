import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};

export const securityHeaders = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' https://accounts.google.com/gsi/client",
    "style-src 'self' 'unsafe-inline' https://accounts.google.com",
    "img-src 'self' blob: data:",
    "media-src 'self' blob:",
    "connect-src 'self' https://api.openai.com https://www.googleapis.com https://accounts.google.com",
    "frame-src https://accounts.google.com",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'Cache-Control': 'no-cache, no-transform',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

async function sourceFiles(directory, relative = '') {
  const files = [];
  for (const entry of await readdir(join(directory, relative), { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const path = relative + entry.name;
    if (entry.isDirectory()) {
      files.push(...await sourceFiles(directory, path + '/'));
    } else if (entry.isFile() && Object.hasOwn(contentTypes, extname(path))) {
      if (/[\\\r\n]/.test(path)) throw new Error('Unsupported character in an asset path.');
      files.push(path);
    }
  }
  return files;
}

function hash(bytes, encoding = 'hex') {
  return createHash('sha256').update(bytes).digest(encoding);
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
    'hair-stills-header.svg', 'hair-stills-icon.svg']) {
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
    const sameTab = process.env.HAIR_STILLS_SAME_TAB === 'enabled';
    output.set('config.mjs', 'export const GOOGLE_CLIENT_ID = ' + JSON.stringify(client) + ';\n' +
      (sameTab ? 'export const GOOGLE_SAME_TAB = true;\n' : ''));
  }
  const worker = output.get('sw.js').toString('utf8');
  output.delete('sw.js');
  const headers = '/*\n' + Object.entries(securityHeaders)
    .map(([name, value]) => `  ${name}: ${value}\n`).join('')
    + `\n/*.mjs\n  Content-Type: ${contentTypes['.mjs']}\n`;
  // Sign-in is online only. Pages also redirects .html paths to the clean URL.
  const assets = [...output].filter(([path]) => !['signin.html','privacy.html'].includes(path)).map(([path, bytes]) => [
    path === 'index.html' ? './' : './' + path.split('/').map(encodeURIComponent).join('/'),
    'sha256-' + hash(bytes, 'base64'),
  ]);
  // Change compatibility before a storage change that older clients cannot read and write.
  const manifest = { compatibility: 2, appVersion, assets, sourceHash: hash(JSON.stringify([worker, headers])) };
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
