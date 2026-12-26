import { newer, readRelease } from './release-notes.mjs';
import { check, recordPath } from './repository.mjs';

const policyPath = 'src/privacy.html';

// Modules that build what is sent to a service or stored outside the journal page.
export const senders = ['ai', 'ai-clarifications', 'ai-observations', 'ai-photos', 'ai-provider', 'chat-request', 'choose-parent',
  'cloud', 'counts', 'drive-access', 'google', 'photo-sync', 'private-data-store', 'vault'].map(name => `src/${name}.mjs`);
const isSender = path => path.startsWith('functions/') || senders.includes(path);

const features = {
  fetch: /\bfetch\(|= fetch\b/, XMLHttpRequest: /\bXMLHttpRequest\b/, sendBeacon: /\bsendBeacon\b/,
  WebSocket: /\bnew WebSocket\b/, EventSource: /\bnew EventSource\b/, WebRTC: /\bRTCPeerConnection\b/,
  localStorage: /\blocalStorage\b/, sessionStorage: /\bsessionStorage\b/, indexedDB: /\bindexedDB\b/,
  caches: /\bcaches\./, cookies: /\bdocument\.cookie\b|\bcookieStore\b|['"]set-cookie['"]/i,
  'file picker': /\bshow(?:Directory|OpenFile|SaveFile)Picker\b/, camera: /\bgetUserMedia\b/,
  microphone: /\baudio:\s*(?:true|\{)|\bmicrophone=\((?!\))/, 'motion sensors': /\bdevice(?:orientation|motion)\b/i,
  'media recording': /\bnew MediaRecorder\b/, geolocation: /\bgeolocation\./, clipboard: /\bclipboard\.|\bclipboardData\b/,
  share: /\bnavigator\??\.share\b|"share_target"/, notifications: /\bnew Notification\b|\bNotification\.requestPermission\b|\bshowNotification\b|\bpushManager\b/,
  passkeys: /\bcredentials\??\.(?:create|get)\b/,
};

// Read a stored name only where the code states it, directly or in a constant of the same file.
function storedNames(text) {
  const names = [];
  const calls = /\b(setItem|createObjectStore|indexedDB\.open|sealPrivate)\(\s*(?:(['"`])([a-z][^'"`$]{2,})|([a-z_]\w*))/gi;
  for (const { index, 1: call, 3: literal, 4: variable } of text.matchAll(calls)) {
    const kind = call === 'setItem' ? 'browser key' : call === 'sealPrivate' ? 'private data' : 'database';
    const constants = variable ? [...text.matchAll(new RegExp(`\\b(?:const|let) ${variable}\\s*=\\s*([^\\n;]*)`, 'g'))] : [];
    // The nearest constant above the call, or one declared later in the file.
    const nearest = constants.findLast(constant => constant.index < index) ?? constants[0];
    const value = literal ?? /['"`]([a-z][^'"`$]{2,})/i.exec(nearest?.[1])?.[1];
    if (value) names.push(`${kind} ${value}`);
  }
  return names;
}

const isScanned = path => path === 'build.mjs' || /^(?:src|functions)\/.*\.(?:m?js|html|css|svg|webmanifest)$/.test(path);

// Name each place data can go, each permission and each named store. Files map to {text}.
export function signals(files) {
  const found = new Map();
  for (const [path, { text }] of files) {
    if (!isScanned(path)) continue;
    const add = name => found.set(name, [...found.get(name) ?? [], path]);
    const names = [...text.matchAll(/\b(?:https?|wss?):\/\/([a-z0-9.-]+\.[a-z]+)/gi)].map(([, host]) => 'host ' + host.toLowerCase());
    names.push(...[...text.matchAll(/googleapis\.com\/auth\/([\w.-]+)/g)].map(([, scope]) => 'scope ' + scope));
    if (/\bopenid\b/.test(text)) names.push('scope openid');
    if (path === 'build.mjs') {
      for (const directive of ['connect-src', 'form-action']) {
        const sources = new RegExp(`${directive} ([^"\`;\\n]+)`).exec(text)?.[1].trim().split(/\s+/) ?? ['(missing)'];
        names.push(...sources.filter(source => source !== "'self'").map(source => `${directive} ${source}`));
      }
    }
    if (path !== policyPath) {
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
      errors.push(`${where} is not disclosed. Describe it in ${policyPath} and quote that sentence under "${name}" in ${recordPath}.` +
        (name.startsWith('host ') ? ' If the app only links to it or mentions it, use {"link": "reason"} instead.' : ''));
    } else if (isLink) {
      if (!name.startsWith('host ')) errors.push(`${where} is not a link. Quote a sentence from ${policyPath}.`);
    } else if (!policy.includes(quote)) {
      errors.push(`${where} quotes a sentence that is not in ${policyPath}.`);
    } else if (isNew && before.policy.includes(quote)) {
      errors.push(`${where} is new, but ${policyPath} already said that. Add or change a sentence and quote it.`);
    }
    if (isNew) reviews.push(`${where}: ${quote}`);
  }
  const code = [...head].filter(([path]) => isScanned(path)).map(([, file]) => file.text).join('\n');
  for (const name of Object.keys(record.signals)) {
    // A stored name can move to a constant in another file. It is only gone when no code has it.
    const stored = /^(?:browser key|database|private data) (.+)$/.exec(name)?.[1];
    if (!now.has(name) && !(stored && code.includes(stored))) errors.push(`${name} is no longer in the code. Remove it from ${recordPath} and check ${policyPath}.`);
  }
  const changed = before ? [...new Set([...base.keys(), ...head.keys()])]
    .filter(path => isSender(path) && base.get(path)?.id !== head.get(path)?.id) : [];
  if (changed.length && policy !== before.policy) {
    reviews.push(`${changed.join(', ')} changed and so did the policy. Check that it covers these modules.`);
  } else if (changed.length) {
    const { version, note } = record.review ?? {};
    const [last, next] = [base, head].map(files => readRelease(files).version);
    if (/^0\.\d+\.\d+$/.test(version) && newer(version, last) && !newer(version, next) && explained(note)) {
      reviews.push(`${changed.join(', ')} changed and the policy did not: ${note}`);
    } else {
      errors.push(`These modules send or store data and changed: ${changed.join(', ')}. Update ${policyPath}, or set "review" in ` +
        `${recordPath} to this version and one note on why the policy still holds.`);
    }
  }
  return { errors, reviews };
}
