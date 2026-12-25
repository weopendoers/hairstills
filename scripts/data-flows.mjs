import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { essence, withoutReleaseText } from './release-notes.mjs';
import { check, recordPath } from './repository.mjs';

const policyPath = 'src/privacy.html';

// Browser features that move, keep or read data. The third value marks features that send or
// store it. A file using one of those is tracked as a whole.
const features = [
  ['fetch', /\bfetch\b/, true],
  ['XMLHttpRequest', /\bXMLHttpRequest\b/, true],
  ['sendBeacon', /\bsendBeacon\b/, true],
  ['WebSocket', /\bWebSocket(?:Stream)?\b/, true],
  ['WebTransport', /\bWebTransport\b/, true],
  ['WebRTC', /\bRTCPeerConnection\b/, true],
  ['EventSource', /\bEventSource\b/, true],
  ['localStorage', /\blocalStorage\b/, true],
  ['sessionStorage', /\bsessionStorage\b/, true],
  ['indexedDB', /\bindexedDB\b/, true],
  ['caches', /\bcaches\b/, true],
  ['cookies', /\bdocument\.cookie\b|\bcookieStore\b|\bset-cookie\b/i, true],
  ['file system storage', /\bstorage\??\.getDirectory\b/, true],
  ['navigation', /\blocation\.(?:assign|replace)\b|\blocation(?:\.href)?\s*=(?!=)|(?<![.\w])(?:window\.)?open\(/, true],
  ['form submission', /<form\b[^>]*\saction\s*=|\.(?:requestSubmit|submit)\(/i, true],
  ['email draft', /\bmailto:[^"'`]*(?:\$\{|[?&]body=|["'`]\s*\+)/i, true],
  ['file picker', /\bshow(?:Directory|OpenFile|SaveFile)Picker\b/],
  ['camera or microphone', /\bgetUserMedia\b/],
  ['media recording', /\bMediaRecorder\b/],
  ['motion sensors', /\bdevice(?:orientation|motion)\b|\bDevice(?:Orientation|Motion)Event\b/],
  ['screen capture', /\bgetDisplayMedia\b/],
  // The header that denies location access is not a use of it.
  ['geolocation', /\bgeolocation\b(?!=\(\))/],
  ['clipboard', /\bclipboard(?:Data)?\b/],
  ['share', /\bnavigator\??\.share\b|\bshare_target\b/],
  ['contacts', /\bnavigator\??\.contacts\b/],
  ['notifications', /\bNotification\b|\bpushManager\b/],
  ['passkeys', /\bcredentials\??\.(?:create|get)\b/],
  ['generated code', /\beval\(|\bnew Function\b|\bimportScripts\b/],
];

// These hold data or start transfers without calling such a feature themselves.
const listed = ['src/app.mjs', 'src/drive.mjs', 'src/settings.mjs', 'src/portability.mjs', 'src/private-data.mjs',
  'src/manifest.webmanifest'];
// Anything that imports one of these can hand it more data.
const senders = ['src/ai-photos.mjs', 'src/ai-provider.mjs', 'src/chat-request.mjs', 'src/cloud.mjs',
  'src/private-data-store.mjs', 'src/vault.mjs'];

const isText = path => !/\.(?:png|jpe?g)$/i.test(path);
const isCode = path => /^(?:src|functions)\//.test(path) || path === 'build.mjs';
// The policy describes these features, so only its links count.
const prose = path => path === policyPath;

function imports(path, text) {
  return [...text.matchAll(/["'](\.{1,2}\/[^"'\n]+\.m?js)["']/g)].map(([, target]) => posix.join(posix.dirname(path), target));
}

// Track modules that send or store data, those that hand them data, and what all of these import directly.
function trackedPaths(sources) {
  const tracked = new Set();
  for (const [path, text] of sources) {
    if (prose(path)) continue;
    if (path === 'build.mjs' || path.startsWith('functions/') || listed.includes(path) || senders.includes(path) ||
      imports(path, text).some(target => senders.includes(target)) ||
      features.some(([, pattern, moves]) => moves && pattern.test(text))) tracked.add(path);
  }
  // The page shell imports every page, which would track the whole app.
  for (const path of [...tracked].filter(path => path !== 'src/app.mjs')) {
    for (const target of imports(path, sources.get(path))) if (sources.has(target)) tracked.add(target);
  }
  return tracked;
}

// An address right inside one of these is opened or contacted, not just shown as a link.
const opens = /(?:\b(?:fetch|request|send|sendBeacon|WebSocket|WebTransport|EventSource|Worker|assign|replace|open|import)\(\s*(?:new URL\(\s*)?|\blocation(?:\.href)?\s*=\s*|\s(?:src|action)\s*=\s*)["'`]?$/;

function hosts(path, text) {
  const found = [];
  const everywhere = path === 'build.mjs' || path.startsWith('functions/');
  const source = text.replaceAll('\\/', '/');
  for (const { index, 1: scheme, 2: address } of source.matchAll(/\b(https?|wss?):(?:\/\/([^\s/"'`?#<>\\);]*))?/gi)) {
    // A template, a joined string or user information hides the real host.
    const host = scheme && /^[a-z0-9*.-]+(?::\d+)?$/i.test(address ?? '') ? address.toLowerCase() : '(built at run time)';
    found.push([host, everywhere || opens.test(source.slice(0, index).slice(-120))]);
  }
  for (const [, address] of source.matchAll(/["'`(=]\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)) found.push([address.toLowerCase(), true]);
  if (path === 'build.mjs') {
    // A missing directive and a wildcard both allow every host.
    for (const name of ['default-src', 'connect-src', 'form-action']) {
      if (!new RegExp(`["'\`]${name} `).test(source)) found.push(['*', true]);
    }
    for (const [, sources] of source.matchAll(/["'`](?:[a-z]+-src|form-action) ([^"`\n]*)/g)) {
      for (const item of sources.split(/[\s,;]+/)) if (/^\*|^[a-z0-9*-]+(?:\.[a-z0-9*-]+)+/i.test(item)) found.push([item.toLowerCase(), true]);
    }
  }
  return found;
}

const fingerprint = text => createHash('sha256').update(text).digest('hex').slice(0, 16);

export function analyze(files) {
  const sources = new Map();
  for (const [path, { text }] of files) {
    if (isCode(path) && isText(path)) {
      sources.set(path, (path === 'src/update.mjs' ? withoutReleaseText(text) : text).replaceAll('\r\n', '\n'));
    }
  }
  const signals = new Map();
  for (const [path, text] of sources) {
    const add = (signal, contacted = false) => {
      const seen = signals.get(signal) ?? { paths: new Set(), contacted: false };
      seen.paths.add(path);
      seen.contacted ||= contacted;
      signals.set(signal, seen);
    };
    for (const [host, contacted] of hosts(path, text)) add('host ' + host, contacted);
    for (const [, scope] of text.replaceAll('\\/', '/').matchAll(/googleapis\.com\/auth\/([\w.-]+)/g)) add('scope ' + scope);
    if (/\bopenid\b/.test(text)) add('scope openid');
    if (prose(path)) continue;
    for (const [name, pattern] of features) if (pattern.test(text)) add('api ' + name);
  }
  const digests = new Map([...sources].map(([path, text]) => [path, fingerprint(text)]));
  return { signals, digests, flows: new Map([...trackedPaths(sources)].map(path => [path, digests.get(path)])) };
}

const squash = text => text.replace(/\s+/g, ' ').trim();

// Compare what a reader sees. A new version number is not a new disclosure.
function policyText(files) {
  const html = files.get(policyPath)?.text;
  check(html, `Missing ${policyPath}.`);
  const [page = '', body = ''] = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html.replace(/<!--[\s\S]*?(?:-->|$)/g, '')) ?? [];
  // A class on ordinary text could hide it from the stylesheet.
  check(!/<[^>]*(?:\shidden\b|\saria-hidden\b|\sstyle\s*=)|<(?:script|style|template|noscript)\b|<(?!main\b|section\b|a\b)\w+[^>]*\sclass\s*=/i.test(page),
    `${policyPath} has hidden, styled or scripted content. Keep the policy plain so everyone can read it.`);
  return unversioned(body.replace(/<[^>]*>/g, ' ').replaceAll('&amp;', '&').replaceAll('&nbsp;', ' '));
}
const unversioned = text => squash(text.replace(/\b0\.\d+\.\d+\b/g, '0.x').replace(/\s+([.,;:])/g, '$1'));

function readRecord(files, label) {
  let record;
  try { record = JSON.parse(files.get(recordPath).text); } catch { /* Reported below. */ }
  check(record?.signals && record.files, `Missing or invalid ${recordPath} in ${label}.`);
  return record;
}

const explained = text => typeof text === 'string' && squash(text).length >= 20 && !/\b(?:todo|tbd|fixme)\b/i.test(text);

// Check the record against this revision. With a base, also require a new disclosure for whatever changed since.
export function checkDataFlows(head, base) {
  const record = readRecord(head, 'this revision');
  const { signals, flows } = analyze(head);
  const policy = policyText(head);
  const old = base && { ...analyze(base), policy: policyText(base),
    record: base.has(recordPath) ? readRecord(base, 'the base revision') : { signals: {}, files: {} } };
  const errors = [];
  const reviews = [];
  if (old) {
    const now = essence(policy);
    for (const sentence of old.policy.split(/(?<=[.!?]) /)) {
      if (essence(sentence) && !now.includes(essence(sentence))) reviews.push(`Privacy page no longer says: ${sentence}`);
    }
  }

  function cites(name, entry) {
    if (!explained(entry?.disclosure)) errors.push(`${name} has no disclosure in ${recordPath}.`);
    else if (!policy.includes(unversioned(entry.disclosure))) errors.push(`${name} cites text that is not visible in ${policyPath}.`);
    else return true;
  }
  // Case and punctuation alone do not make a sentence new.
  const isNew = entry => !` ${essence(old.policy)} `.includes(` ${essence(unversioned(entry.disclosure))} `);

  for (const path of new Set([...listed, ...senders])) {
    if (old?.flows.has(path) && !head.has(path)) errors.push(`${path} moved. Update its name in scripts/data-flows.mjs.`);
  }
  for (const [name, { paths, contacted }] of signals) {
    const entry = record.signals[name];
    const where = `${name} (${[...paths].join(', ')})`;
    if (entry && Object.hasOwn(entry, 'link')) {
      if (contacted || !name.startsWith('host ')) errors.push(`${where} is more than a plain link. Disclose it.`);
      else if (!explained(entry.link)) errors.push(`${where} needs a reason for the link in ${recordPath}.`);
      else if (old && squash(old.record.signals[name]?.link ?? '') !== squash(entry.link)) reviews.push(`${where} is listed as a link only: ${squash(entry.link)}`);
      continue;
    }
    if (!cites(where, entry)) continue;
    const known = old?.signals.has(name) && !Object.hasOwn(old.record.signals[name] ?? {}, 'link');
    if (old && !known) {
      if (isNew(entry)) reviews.push(`${where} is newly disclosed by: ${squash(entry.disclosure)}`);
      else errors.push(`${where} is new. Disclose it in a new sentence in ${policyPath} and cite that.`);
    }
  }

  const oldDigests = new Set(old?.digests.values());
  const usedReasons = new Set(Object.values(old?.record.files ?? {}).map(entry => essence(entry.unchanged ?? '')));
  for (const [path, digest] of flows) {
    const entry = record.files[path];
    if (!cites(path, entry)) continue;
    if (entry.digest !== digest) {
      errors.push(`${path} changed after its last data-flow review. Run npm run flows:update and review it.`);
    } else if (old && !oldDigests.has(digest)) {
      if (isNew(entry)) reviews.push(`${path} is newly disclosed by: ${squash(entry.disclosure)}`);
      else if (explained(entry.unchanged) && !usedReasons.has(essence(entry.unchanged))) {
        usedReasons.add(essence(entry.unchanged));
        reviews.push(`${path} changed without a new disclosure: ${squash(entry.unchanged)}`);
      } else {
        errors.push(`${path} can send or store data and changed. Disclose the change in ${policyPath} and cite the new sentence, ` +
          `or explain in "unchanged", in words not used for another file or release, why the disclosure still holds.`);
      }
    }
  }
  for (const name of Object.keys(record.signals)) {
    if (!signals.has(name)) errors.push(`${name} is no longer in the code. Remove it from ${recordPath} and check the policy.`);
  }
  for (const path of Object.keys(record.files)) {
    if (!flows.has(path)) errors.push(`${path} no longer sends or stores data here. Remove it from ${recordPath} and check the policy.`);
  }
  return { errors, reviews };
}

// Refresh names and fingerprints. Changed entries come back blank for a person to complete.
export function updateRecord(files) {
  const { signals, flows } = analyze(files);
  let old = { signals: {}, files: {} };
  if (files.has(recordPath)) old = readRecord(files, 'this checkout');
  const next = { signals: {}, files: {} };
  for (const name of [...signals.keys()].sort()) next.signals[name] = old.signals[name] ?? { disclosure: '' };
  for (const path of [...flows.keys()].sort()) {
    const entry = old.files[path];
    next.files[path] = entry?.digest === flows.get(path) ? entry :
      { digest: flows.get(path), disclosure: entry?.disclosure ?? '', ...(entry ? { unchanged: '' } : {}) };
  }
  return JSON.stringify(next, null, 2) + '\n';
}
