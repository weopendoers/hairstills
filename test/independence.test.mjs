import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { extname } from 'node:path';
import test from 'node:test';
import { contentTypes, validateAppVersion } from '../build.mjs';
import { APP_VERSION } from '../src/update.mjs';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const metadata = JSON.parse(await read('package.json'));

test('the package and visible version are the same normal version', async () => {
  const source = await read('src/update.mjs');
  assert.equal(validateAppVersion(metadata, source), APP_VERSION);
  assert.match(APP_VERSION, /^\d+\.\d+\.\d+$/);
  for (const version of ['0.21.1', '1.0.0', '1.10.2', '12.0.0']) {
    assert.equal(validateAppVersion({ version }, source.replace(APP_VERSION, version)), version);
  }
  for (const version of ['1.0', '01.0.0', '1.01.0', '1.0.0-beta', 'v1.0.0', '1.0.0.0', undefined]) {
    assert.throws(() => validateAppVersion({ version }, source.replace(APP_VERSION, String(version))), /same version/);
  }
  assert.throws(() => validateAppVersion({ version: APP_VERSION + '1' }, source), /same version/);
});

// Ask Node to parse static imports and re-exports without executing app code.
function moduleImports(sources) {
  const result = spawnSync(process.execPath, ['--experimental-vm-modules', '--input-type=module', '-e', `
    import { readFileSync } from 'node:fs';
    import { SourceTextModule } from 'node:vm';
    const modules = JSON.parse(readFileSync(0, 'utf8'));
    console.log(JSON.stringify(modules.map(source =>
      new SourceTextModule(source).moduleRequests.map(request => request.specifier))));
  `], { input: JSON.stringify(sources), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function checkReferences(path, text, files, imports = []) {
  assert.doesNotMatch(text, /menumoir|yummary|daily[-_ ]?bites|pwa-public/i, path);
  const reference = specifier => {
    if (path === 'build.mjs' && specifier.startsWith('node:')) return;
    assert.match(specifier, /^\.\.?\//, path + ' must use local files');
    const url = new URL(specifier, 'https://fixture.invalid/' + path);
    assert.ok(!url.search && !url.hash && files.has(decodeURIComponent(url.pathname.slice(1))),
      path + ' has a missing or out-of-tree dependency');
  };
  if (/\.m?js$/.test(path)) {
    for (const specifier of imports) reference(specifier);
    assert.doesNotMatch(text, /\b(?:require|importScripts)\s*\(|\bimport\s*\((?!\s*['"])/);
    for (const match of text.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]/g)) reference(match[1]);
  } else if (path.endsWith('.html')) {
    for (const match of text.matchAll(/<(?:script|link|img)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)) reference(match[1]);
  } else if (path.endsWith('.css')) {
    for (const match of text.matchAll(/(?:@import\s+|url\(\s*)["']?([^\s"')]+)/gi)) {
      if (!match[1].startsWith('data:')) reference(match[1]);
    }
  } else if (path.endsWith('.webmanifest')) {
    for (const icon of JSON.parse(text).icons) reference(icon.src);
  }
}

test('the app and builder have no package, linked or sibling project dependencies', async () => {
  for (const key of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'workspaces', 'imports']) {
    assert.deepEqual(Object.keys(metadata[key] ?? {}), [], key);
  }
  assert.equal(metadata.scripts.build, 'node build.mjs');
  assert.ok(!metadata.scripts.prebuild && !metadata.scripts.postbuild);
  assert.ok((await lstat(new URL('src/', root))).isDirectory());
  const files = new Set();
  for (const name of await readdir(new URL('src/', root), { recursive: true })) {
    const path = 'src/' + name;
    const entry = await lstat(new URL(path, root));
    assert.ok(!entry.isSymbolicLink(), path);
    if (entry.isFile() && Object.hasOwn(contentTypes, extname(name)) && !/(^|\/)\./.test(name)) files.add(path);
  }
  const scripts = ['build.mjs', ...[...files].filter(path => /\.m?js$/.test(path))];
  const parsed = moduleImports(await Promise.all(scripts.map(read)));
  const imports = new Map(scripts.map((path, index) => [path, parsed[index]]));
  for (const path of ['build.mjs', ...files]) {
    assert.ok((await lstat(new URL(path, root))).isFile());
    assert.doesNotMatch(path, /menumoir|yummary/i);
    if (!/\.(?:jpg|png)$/.test(path)) checkReferences(path, await read(path), files, imports.get(path));
  }
});

test('a sibling import, shared stylesheet or foreign link breaks independence', () => {
  const cases = [
    ['src/app.mjs', 'import { x } from "../../shared.mjs"'],
    ['src/app.mjs', 'export * from "external"'],
    ['src/app.mjs', 'import("./missing.mjs")'],
    ['src/style.css', '@import url(https://fixture.invalid/shared.css)'],
    ['src/index.html', '<a href="https://fixture.invalid/menumoir">Other journal</a>'],
    ['build.mjs', 'import "../shared.mjs"'],
  ];
  const imports = moduleImports(cases.map(([path, text]) => path.endsWith('.mjs') ? text : ''));
  cases.forEach(([path, text], index) => {
    assert.throws(() => checkReferences(path, text, new Set(), imports[index]), assert.AssertionError);
  });
});
