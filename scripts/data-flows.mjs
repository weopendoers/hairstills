import { createHash } from 'node:crypto';
import { withoutReleaseText } from './release-notes.mjs';
import { check, recordPath } from './repository.mjs';

const policyPath = 'src/privacy.html';

// Browser features that move, keep or read data. The third value marks features that send or
// store it. Any file using one of those is fingerprinted as a whole.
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
  ['navigation', /\blocation\.(?:assign|replace)\b|\blocation(?:\.href)?\s*=(?!=)|\bwindow\.open\b/, true],
  ['file picker', /\bshow(?:Directory|OpenFile|SaveFile)Picker\b/],
  ['camera or microphone', /\bgetUserMedia\b/],
  ['screen capture', /\bgetDisplayMedia\b/],
  // The header that denies location access is not a use of it.
  ['geolocation', /\bgeolocation\b(?!=\(\))/],
  ['clipboard', /\bclipboard\b/],
  ['share', /\bnavigator\??\.share\b/],
  ['contacts', /\bnavigator\??\.contacts\b/],
  ['notifications', /\bNotification\b|\bpushManager\b/],
  ['passkeys', /\bcredentials\??\.(?:create|get)\b/],
  ['generated code', /\beval\(|\bnew Function\b|\bimportScripts\b/],
];

// These modules choose or shape what another module sends or stores.
const feeders = ['src/ai-observations.mjs', 'src/ai-clarifications.mjs', 'src/journal-sync-merge.mjs',
  'src/portability.mjs', 'src/private-data.mjs'];
const importsSender = /['"]\.\/(?:cloud|ai-provider|chat-request|ai-photos)\.mjs['"]/;

const isText = path => !/\.(?:png|jpe?g)$/i.test(path);
const isCode = path => /^(?:src|functions)\//.test(path) || path === 'build.mjs';
// The policy describes these features, so only its links count.
const prose = path => path === policyPath;

function contacts(path, text) {
  return path === 'build.mjs' || path.startsWith('functions/') ||
    (!prose(path) && features.some(([, pattern, moves]) => moves && pattern.test(text)));
}

const feeds = (path, text) => feeders.includes(path) || (!prose(path) && importsSender.test(text));

function hosts(path, text) {
  const found = [];
  const source = text.replaceAll('\\/', '/');
  for (const [, , address] of source.matchAll(/\b(https?|wss?):(?:\/\/([^\s/"'`?#<>\\);]*))?/gi)) {
    // A template, a joined string or user information hides the real host.
    found.push(/^[a-z0-9*.-]+(?::\d+)?$/i.test(address ?? '') ? address.toLowerCase() : '(built at run time)');
  }
  for (const [, address] of source.matchAll(/["'`(=]\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)) found.push(address.toLowerCase());
  if (path === 'build.mjs') {
    // A missing directive and a wildcard both allow every host.
    for (const name of ['default-src', 'connect-src', 'form-action']) {
      if (!new RegExp(`["'\`]${name} `).test(source)) found.push('*');
    }
    for (const [, sources] of source.matchAll(/["'`](?:[a-z]+-src|form-action) ([^"`\n]*)/g)) {
      for (const item of sources.split(/[\s,;]+/)) if (/^\*|^[a-z0-9*-]+(?:\.[a-z0-9*-]+)+/i.test(item)) found.push(item.toLowerCase());
    }
  }
  return found;
}

const fingerprint = (path, text) => createHash('sha256')
  .update((path === 'src/update.mjs' ? withoutReleaseText(text) : text).replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 16);

export function analyze(files) {
  const signals = new Map();
  const flows = new Map();
  for (const [path, { text }] of files) {
    if (!isCode(path) || !isText(path)) continue;
    const contact = contacts(path, text);
    const add = signal => {
      const seen = signals.get(signal) ?? { paths: new Set(), contacted: false };
      seen.paths.add(path);
      seen.contacted ||= contact;
      signals.set(signal, seen);
    };
    if (contact || feeds(path, text)) flows.set(path, fingerprint(path, text));
    for (const host of hosts(path, text)) add('host ' + host);
    for (const [, scope] of text.replaceAll('\\/', '/').matchAll(/googleapis\.com\/auth\/([\w.-]+)/g)) add('scope ' + scope);
    if (prose(path)) continue;
    for (const [name, pattern] of features) if (pattern.test(text)) add('api ' + name);
  }
  return { signals, flows };
}

const squash = text => text.replace(/\s+/g, ' ').trim();

// Compare what a reader sees. A new version number is not a new disclosure.
function policyText(files) {
  const html = files.get(policyPath)?.text;
  check(html, `Missing ${policyPath}.`);
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html.replace(/<!--[\s\S]*?(?:-->|$)/g, ''))?.[1] ?? '';
  check(!/<[^>]*(?:\shidden\b|\saria-hidden\b|\sstyle\s*=)|<(?:script|style|template|noscript)\b/i.test(body),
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

  function cites(name, entry) {
    if (!explained(entry?.disclosure)) errors.push(`${name} has no disclosure in ${recordPath}.`);
    else if (!policy.includes(unversioned(entry.disclosure))) errors.push(`${name} cites text that is not visible in ${policyPath}.`);
    else return true;
  }
  const isNew = entry => old && !old.policy.includes(unversioned(entry.disclosure));

  for (const missing of feeders.filter(path => !head.has(path))) {
    if (old?.flows.has(missing)) errors.push(`${missing} moved. Update the list of feeders in scripts/data-flows.mjs.`);
  }
  for (const [name, { paths, contacted }] of signals) {
    const entry = record.signals[name];
    const where = `${name} (${[...paths].join(', ')})`;
    if (entry && Object.hasOwn(entry, 'link')) {
      if (contacted || !name.startsWith('host ')) errors.push(`${where} is more than a plain link. Disclose it.`);
      else if (!explained(entry.link)) errors.push(`${where} needs a reason for the link in ${recordPath}.`);
      continue;
    }
    if (!cites(where, entry)) continue;
    const known = old?.signals.has(name) && !Object.hasOwn(old.record.signals[name] ?? {}, 'link');
    if (old && !known && !isNew(entry)) errors.push(`${where} is new. Disclose it in a new sentence in ${policyPath} and cite that.`);
  }

  const oldDigests = new Set(old?.flows.values());
  const oldReasons = new Set(Object.values(old?.record.files ?? {}).map(entry => squash(entry.unchanged ?? '')));
  for (const [path, digest] of flows) {
    const entry = record.files[path];
    if (!cites(path, entry)) continue;
    if (entry.digest !== digest) {
      errors.push(`${path} changed after its last data-flow review. Run npm run flows:update and review it.`);
    } else if (old && !oldDigests.has(digest) && !isNew(entry)) {
      if (explained(entry.unchanged) && !oldReasons.has(squash(entry.unchanged))) reviews.push(`${path}: ${squash(entry.unchanged)}`);
      else {
        errors.push(`${path} can send or store data and changed. Disclose the change in ${policyPath} and cite the new sentence, ` +
          `or explain in "unchanged" why the disclosure still holds.`);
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
