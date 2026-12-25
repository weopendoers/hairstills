import { newer, readRelease } from './release-notes.mjs';
import { check, recordPath } from './repository.mjs';

const policyPath = 'src/privacy.html';

// Modules that build what is sent to a service or stored outside the journal page.
const senders = /^(?:functions\/.+|src\/(?:ai|ai-photos|ai-provider|chat-request|cloud|google|photo-sync|private-data-store|vault)\.mjs)$/;

const features = {
  fetch: /\bfetch\(|= fetch\b/, XMLHttpRequest: /\bXMLHttpRequest\b/, sendBeacon: /\bsendBeacon\b/,
  WebSocket: /\bnew WebSocket\b/, EventSource: /\bnew EventSource\b/, WebRTC: /\bRTCPeerConnection\b/,
  localStorage: /\blocalStorage\b/, sessionStorage: /\bsessionStorage\b/, indexedDB: /\bindexedDB\b/,
  caches: /\bcaches\./, cookies: /\bdocument\.cookie\b|\bcookieStore\b|['"]set-cookie['"]/i,
  'file picker': /\bshow(?:Directory|OpenFile|SaveFile)Picker\b/, 'camera or microphone': /\bgetUserMedia\b/,
  'media recording': /\bnew MediaRecorder\b/, geolocation: /\bgeolocation\./, clipboard: /\bclipboard\.|\bclipboardData\b/,
  share: /\bnavigator\??\.share\b|"share_target"/, notifications: /\bnew Notification\b|\bpushManager\b/,
  passkeys: /\bcredentials\??\.(?:create|get)\b/,
};

// Read a stored name only where the code states it, directly or in a constant of the same file.
function storedNames(text) {
  const names = [];
  const calls = /\b(setItem|createObjectStore|indexedDB\.open|sealPrivate)\(\s*(?:(['"`])([a-z][^'"`$]{2,})|([A-Za-z_]\w*))/g;
  for (const [, call, , literal, variable] of text.matchAll(calls)) {
    const kind = call === 'setItem' ? 'browser key' : call === 'sealPrivate' ? 'private data' : 'database';
    if (literal) names.push(`${kind} ${literal}`);
    else for (const [, value] of text.matchAll(new RegExp(`\\b(?:const|let) ${variable}\\s*=[^\\n;]*?['"\`]([a-z][^'"\`$\\n]{2,})`, 'g'))) names.push(`${kind} ${value}`);
  }
  return names;
}

// Name each place data can go, each permission and each named store. Files map to {text}.
export function signals(files) {
  const found = new Map();
  for (const [path, { text }] of files) {
    if (!/^(?:src|functions)\/.*\.(?:m?js|html|css|svg|webmanifest)$/.test(path) && path !== 'build.mjs') continue;
    const add = name => found.set(name, [...found.get(name) ?? [], path]);
    const names = [...text.matchAll(/\b(?:https?|wss?):\/\/([a-z0-9.-]+\.[a-z]+)/gi)].map(([, host]) => 'host ' + host.toLowerCase());
    names.push(...[...text.matchAll(/googleapis\.com\/auth\/([\w.-]+)/g)].map(([, scope]) => 'scope ' + scope));
    if (/\bopenid\b/.test(text)) names.push('scope openid');
    if (path === 'build.mjs') {
      for (const directive of ['connect-src', 'form-action']) {
        const sources = new RegExp(`${directive} ([^"\`;\\n]+)`).exec(text)?.[1].trim().split(/\s+/) ?? ['(missing)'];
        names.push(...sources.filter(source => source !== "'self'").map(source => `${directive} ${source}`));
      }
    } else if (path !== policyPath) {
      for (const [name, pattern] of Object.entries(features)) if (pattern.test(text)) names.push('feature ' + name);
      names.push(...storedNames(text));
    }
    new Set(names).forEach(add);
  }
  return found;
}

// Compare what a reader sees. A new version number is not a new disclosure.
const plain = text => text.replace(/\b0\.\d+\.\d+\b/g, '0.x').replace(/\s+/g, ' ').replace(/ ([.,;:])/g, '$1').trim();
const policyText = files => plain((files.get(policyPath)?.text ?? '').replace(/<!--[\s\S]*?-->|<[^>]*>/g, ' ').replaceAll('&amp;', '&'));
const explained = text => typeof text === 'string' && text.trim().length >= 20;

export function checkDataFlows(head, base) {
  let record;
  try { record = JSON.parse(head.get(recordPath).text); } catch { /* Reported below. */ }
  check(record?.signals, `Missing or invalid ${recordPath}.`);
  const now = signals(head);
  const policy = policyText(head);
  const before = base && { signals: signals(base), policy: policyText(base) };
  const errors = [];
  const reviews = [];
  for (const [name, paths] of now) {
    const entry = record.signals[name];
    const isNew = before && !before.signals.has(name);
    const where = `${name} (${paths.join(', ')})`;
    const isLink = typeof entry?.link === 'string';
    const quote = plain(isLink ? entry.link : typeof entry === 'string' ? entry : '');
    if (!explained(quote)) {
      errors.push(`${where} is not disclosed. Describe it in ${policyPath} and quote that sentence under "${name}" in ${recordPath}.`);
    } else if (isLink) {
      if (!name.startsWith('host ')) errors.push(`${where} is not a link. Quote a sentence from ${policyPath}.`);
    } else if (!policy.includes(quote)) {
      errors.push(`${where} quotes a sentence that is not in ${policyPath}.`);
    } else if (isNew && before.policy.includes(quote)) {
      errors.push(`${where} is new, but ${policyPath} already said that. Add or change a sentence and quote it.`);
    }
    if (isNew) reviews.push(`${where}: ${quote}`);
  }
  for (const name of Object.keys(record.signals)) {
    if (!now.has(name)) errors.push(`${name} is no longer in the code. Remove it from ${recordPath} and check ${policyPath}.`);
  }
  if (before && policy === before.policy) {
    const changed = [...new Set([...base.keys(), ...head.keys()])]
      .filter(path => senders.test(path) && base.get(path)?.id !== head.get(path)?.id);
    const { version, note } = record.review ?? {};
    const [last, next] = [base, head].map(files => readRelease(files).version);
    const current = /^0\.\d+\.\d+$/.test(version) && newer(version, last) && !newer(version, next);
    if (changed.length && !(current && explained(note))) {
      errors.push(`These modules send or store data and changed: ${changed.join(', ')}. Update ${policyPath}, or set "review" in ` +
        `${recordPath} to this version and one note on why the policy still holds.`);
    } else if (changed.length) reviews.push(`${changed.join(', ')} changed and the policy did not: ${note}`);
  }
  return { errors, reviews };
}
