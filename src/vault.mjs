import { cloneJournal, VIEWS } from './shared.mjs'
import { METRIC_BY_ID, validMeasure, validObservationValue } from './metrics.mjs'
import { openDevice, protectDevice } from './passkey.mjs'
import { vaultDatabase } from './accounts.mjs'
import { newPasswordProblem } from './new-password.mjs'
import { absentPhoto, missingId, missingPicture } from './photo-copies.mjs'

const VAULT_STORE = 'vault'
const PHOTO_STORE = 'photos'
const HEADER_KEY = 'journal'
const DEVICE_KEY = 'device-unlock'
const HISTORY_KEY = 'local-key-history'
const REPAIR_KEY = 'photo-repair-revision'
const MAX_PHOTO = 4 * 1024 * 1024
const MAX_MANIFEST = 64 * 1024 * 1024
const JPEG = 'image/jpeg'
const SALT_BYTES = 16
const IV_BYTES = 12
const OVERHEAD = IV_BYTES + 16 // AES-GCM nonce and authentication tag.
const ITERATIONS = 600_000
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const MAGIC = encoder.encode('HAIRST1\n')
const REVISION_BYTES = 36
const BACKUP_HEADER_BYTES = MAGIC.length + SALT_BYTES + REVISION_BYTES + 4
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CONDITIONS = new Set(['dry', 'damp', 'wet', 'unknown'])
const QUALITIES = new Set(['compact', 'balanced', 'detail'])
const EVENTS = new Set(['cut', 'color', 'routine', 'other'])
const UNCERTAINTY = new Set(['low', 'moderate', 'high'])
const ISSUES = new Set(['lighting', 'framing', 'styling', 'focus', 'hidden', 'condition', 'unclear'])

function failure(code, message) {
  return Object.assign(new Error(message), { code })
}

function requireValue(condition, message) {
  if (!condition) throw failure('INVALID_JOURNAL', message)
}

function isRecord(value) {
  return value !== null && typeof value === 'object'
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
}

function record(value, fields, message, optional = []) {
  requireValue(isRecord(value)
    && Reflect.ownKeys(value).every(field => fields.includes(field) || optional.includes(field))
    && fields.every(field => Object.hasOwn(value, field)), message)
}

function uuid(value) {
  return typeof value === 'string' && value.length === REVISION_BYTES && UUID.test(value)
}

function list(value) {
  if (!Array.isArray(value) || Reflect.ownKeys(value).length !== value.length + 1) return false
  for (let index = 0; index < value.length; index++) {
    if (!Object.hasOwn(value, index)) return false
  }
  return true
}

function selection(value, permits) {
  return list(value) && new Set(value).size === value.length && value.every(permits)
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00.000Z')
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
}

function photoSize(photo, stored) {
  return stored ? photo.size : photo.blob.size
}

function validateRemote(remote) {
  const message = 'A photo has an invalid Drive reference.'
  record(remote, ['fileId', 'sha256', 'sourceId', 'preview'], message, ['keep'])
  if (Object.hasOwn(remote, 'keep')) requireValue(remote.keep === true && !remote.preview, message)
  const { fileId, sha256, sourceId, preview } = remote
  requireValue(typeof fileId === 'string' && fileId.length >= 1 && fileId.length <= 200
    && !/[^a-zA-Z0-9_-]/.test(fileId)
    && typeof sha256 === 'string' && sha256.length === 64 && !/[^0-9a-f]/.test(sha256)
    && uuid(sourceId) && typeof preview === 'boolean', message)
}

function sameRemote(left, right) {
  if (!left || !right) return left === right
  return left.fileId === right.fileId && left.sha256 === right.sha256
    && left.sourceId === right.sourceId && left.preview === right.preview && left.keep === right.keep
}

function metricDefinition(id) {
  return typeof id === 'string' && Object.hasOwn(METRIC_BY_ID, id) ? METRIC_BY_ID[id] : undefined
}

function inspectNotes(session) {
  if (Object.hasOwn(session, 'observations')) {
    const message = 'A session has invalid observations.'
    requireValue(list(session.observations), message)
    const entries = new Set()
    for (const observation of session.observations) {
      record(observation, ['metric', 'view', 'value'], message, ['measure'])
      const { metric, view, value } = observation
      const definition = metricDefinition(metric)
      if (Object.hasOwn(observation, 'measure')) {
        requireValue(validMeasure(metric, observation.measure) && definition.views.includes(view) &&
          Object.hasOwn(session.photos, view), message)
      }
      requireValue(validObservationValue(definition, value)
        && typeof view === 'string' && (view === '' || Object.hasOwn(VIEWS, view)), message)
      const slot = metric + ':' + view
      requireValue(!entries.has(slot), 'A session has duplicate observations for the same topic and view.')
      entries.add(slot)
    }
  }
  if (Object.hasOwn(session, 'events')) {
    const message = 'A session has invalid events.'
    requireValue(list(session.events), message)
    for (const event of session.events) {
      record(event, ['type', 'note'], message)
      requireValue(EVENTS.has(event.type) && typeof event.note === 'string' && event.note.length <= 200, message)
    }
  }
}

function inspectFindings(report, evidence) {
  if (!Object.hasOwn(report, 'findings')) return
  const message = 'A report has invalid findings.'
  requireValue(list(report.findings), message)
  const reportPhotos = new Set(report.photoIds)
  const entries = new Set()
  for (const finding of report.findings) {
    record(finding, ['metric', 'view', 'value', 'photoIds', 'comparability', 'uncertainty', 'issues'], message,
      ['clarifiedCondition'])
    const { metric, view, value, photoIds, comparability, uncertainty, issues, clarifiedCondition } = finding
    const definition = metricDefinition(metric)
    requireValue(typeof view === 'string' && selection(photoIds, id => reportPhotos.has(id) && evidence.get(id).view === view)
      && (photoIds.length === 1 || photoIds.length === 2), 'A finding refers to invalid photo evidence.')
    const single = photoIds.length === 1
    const levels = single ? definition?.labels.length : 5
    requireValue(definition && (value === null || Number.isInteger(value) && value >= 0 && value < levels)
      && UNCERTAINTY.has(uncertainty) && selection(issues, issue => ISSUES.has(issue))
      && issues.length <= 3, message)

    if (single) {
      requireValue(comparability === 'single', message)
    } else {
      const [older, newer] = photoIds.map(id => evidence.get(id))
      requireValue(older.date < newer.date || older.date === newer.date && older.created <= newer.created,
        'Finding photo evidence must be in chronological order.')
      requireValue(['matched', 'limited', 'unusable'].includes(comparability), message)
      const changedCondition = older.condition !== 'unknown' && newer.condition !== 'unknown'
        && older.condition !== newer.condition
      requireValue(issues.includes('condition') === changedCondition && (!changedCondition || comparability === 'unusable'), message)
      if (value === 0 || value === 4) {
        requireValue(comparability === 'matched' && uncertainty === 'low', message)
      }
    }
    requireValue(value === null ? uncertainty === 'high' && issues.length > 0 && (single || comparability === 'unusable')
      : uncertainty !== 'high' && comparability !== 'unusable', message)
    requireValue(comparability !== 'matched' || issues.length === 0, message)
    requireValue(comparability !== 'limited' || issues.length > 0, message)
    if (Object.hasOwn(finding, 'clarifiedCondition')) {
      const conditions = photoIds.map(id => evidence.get(id).condition)
      requireValue(!single && value !== null && ['matched', 'limited'].includes(comparability)
        && clarifiedCondition !== 'unknown' && CONDITIONS.has(clarifiedCondition)
        && conditions.includes('unknown')
        && conditions.every(condition => condition === 'unknown' || condition === clarifiedCondition),
      'A finding has an invalid clarified hair condition.')
    }
    const slot = [metric, ...photoIds].join(':')
    requireValue(!entries.has(slot), 'A report contains a duplicate finding.')
    entries.add(slot)
  }
}

// Both representations share validation. The manifest contains opaque object keys
// and sizes where the in-memory journal contains Blobs.
function inspect(journal, stored = false) {
  record(journal, ['sessions', 'prefs', 'draft', 'reports'], 'The journal has invalid fields.')
  record(journal.prefs, ['views', 'custom', 'baseline'], 'The journal preferences are invalid.', ['quality', 'favorites'])
  const { prefs, draft, reports, sessions } = journal
  if (Object.hasOwn(prefs, 'quality')) {
    requireValue(QUALITIES.has(prefs.quality), 'The photo quality preference is invalid.')
  }
  if (Object.hasOwn(prefs, 'favorites')) {
    requireValue(selection(prefs.favorites, metricDefinition), 'The favorite topics are invalid.')
  }
  const views = new Set(Object.keys(VIEWS))
  requireValue(list(prefs.custom), 'The custom view list is invalid.')
  for (const custom of prefs.custom) {
    record(custom, ['id', 'label'], 'A custom view has invalid fields.')
    const { id, label } = custom
    requireValue(typeof id === 'string' && id.startsWith('custom-') && uuid(id.slice(7))
      && !views.has(id) && typeof label === 'string' && label.length <= 40,
    'A custom view is invalid or duplicated.')
    views.add(id)
  }
  requireValue(selection(prefs.views, view => views.has(view)), 'The selected views are invalid.')

  const photos = new Map()
  const evidence = new Map()
  const sessionIds = new Set()
  const keys = new Set()
  requireValue(list(sessions), 'The session list is invalid.')
  for (const session of sessions) {
    inspectSession(session, false)
    requireValue(!sessionIds.has(session.id), 'A session ID is duplicated.')
    sessionIds.add(session.id)
  }
  if (draft !== null) inspectSession(draft, true)
  requireValue(prefs.baseline === null || sessionIds.has(prefs.baseline),
    'The baseline must refer to a saved session.')

  const reportIds = new Set()
  requireValue(list(reports), 'The report list is invalid.')
  for (const report of reports) {
    record(report, ['id', 'created', 'sessionIds', 'photoIds', 'text'], 'A report has invalid fields.', ['findings', 'model'])
    requireValue(uuid(report.id) && !reportIds.has(report.id) && Number.isSafeInteger(report.created)
      && typeof report.text === 'string' && report.text.length <= 12_000, 'A report is invalid.')
    requireValue(selection(report.sessionIds, id => sessionIds.has(id))
      && selection(report.photoIds, id => evidence.has(id)
        && report.sessionIds.includes(evidence.get(id).session)),
    'A report refers to sessions or photos that are no longer saved.')
    if (Object.hasOwn(report, 'model')) {
      requireValue(typeof report.model === 'string' && report.model.trim().length > 0
        && report.model.length <= 200, 'A report has an invalid model name.')
    }
    inspectFindings(report, evidence)
    reportIds.add(report.id)
  }
  return photos

  function inspectSession(session, isDraft) {
    record(session, ['id', 'date', 'created', 'notes', 'condition', 'photos'], 'A session has invalid fields.',
      ['observations', 'events', 'history'])
    requireValue(uuid(session.id) && validDate(session.date) && Number.isSafeInteger(session.created)
      && typeof session.notes === 'string' && session.notes.length <= 2000
      && CONDITIONS.has(session.condition) && isRecord(session.photos), 'A session is invalid.')
    const slots = Object.entries(session.photos)
    requireValue(slots.length === Reflect.ownKeys(session.photos).length
      && slots.length <= 16 && (isDraft || slots.length > 0), 'A session has an invalid number of photos.')
    inspectNotes(session)
    const ids = new Set()
    for (const [view, photo] of slots) {
      inspectPhoto(view, photo, session.date, session.condition)
    }
    if (Object.hasOwn(session, 'history')) {
      const message = 'A session has invalid photo history.'
      requireValue(list(session.history), message)
      for (const version of session.history) {
        record(version, ['view', 'photo', 'date', 'condition'], message)
        requireValue(validDate(version.date) && CONDITIONS.has(version.condition), message)
        inspectPhoto(version.view, version.photo, version.date, version.condition)
      }
    }

    function inspectPhoto(view, photo, date, condition) {
      record(photo, stored ? ['id', 'key', 'size'] : ['id', 'blob'], 'A photo has invalid fields.', ['remote'])
      requireValue(views.has(view) && uuid(photo.id)
        && (stored ? uuid(photo.key) : photo.blob instanceof Blob && photo.blob.type === JPEG),
      'A photo must be a JPEG in a recognized view.')
      if (Object.hasOwn(photo, 'remote')) validateRemote(photo.remote)
      const size = photoSize(photo, stored)
      requireValue(Number.isInteger(size) && size > 0 && size <= MAX_PHOTO,
        'A photo must contain at most 4 MiB.')
      requireValue(!ids.has(photo.id), 'A photo is repeated in the same saved check-in or draft.')
      ids.add(photo.id)
      const previous = photos.get(photo.id)
      if (previous) {
        requireValue(previous.session === session.id && previous.view === view && previous.size === size
          && (!stored || previous.photo.key === photo.key), 'A photo ID is reused in another slot.')
        requireValue(sameRemote(previous.photo.remote, photo.remote),
          'The draft Drive reference differs from the saved photo reference.')
        if (!stored && previous.photo.blob !== photo.blob) previous.draftCopy = photo.blob
      } else {
        requireValue(!stored || !keys.has(photo.key), 'An encrypted photo key is duplicated.')
        photos.set(photo.id, { session: session.id, view, size, photo })
        if (stored) keys.add(photo.key)
      }
      if (!isDraft) evidence.set(photo.id, { session: session.id, view, date, condition, created: session.created })
    }
  }
}

export function validate(journal) {
  inspect(journal)
}

// Opening, restoring or adopting a journal. Earlier versions accepted these
// passwords, so this limit must never rise.
function requirePassword(password) {
  // Reject unpaired UTF-16 surrogates before TextEncoder can replace them.
  const unpairedSurrogate = /[\uD800-\uDFFF]/u
  if (typeof password !== 'string' || password.length < 6 || password.length > 256 || unpairedSurrogate.test(password)) {
    throw failure('PASSWORD', 'Enter your password (6 to 256 characters).')
  }
}

function requireNewPassword(password) {
  const problem = newPasswordProblem(password)
  if (problem) throw failure('PASSWORD', problem)
}

function derivation(salt) {
  return { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }
}

async function deriveKey(password, salt, forRotation = false) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    derivation(salt),
    material,
    { name: 'AES-GCM', length: 256 },
    forRotation,
    ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey'],
  )
}

// A refresh of the same tab may reopen the journal. Wrap the key with a random
// secret for that, and use a copy that cannot be exported.
const reloadPasses = new WeakMap()
const RELOAD_USAGES = ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey']

async function usableKey(exportable) {
  const secret = crypto.getRandomValues(new Uint8Array(32))
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const wrapping = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['wrapKey', 'unwrapKey'])
  const wrapped = await crypto.subtle.wrapKey('raw', exportable, wrapping, gcm(iv, 'reload', ''))
  const key = await crypto.subtle.unwrapKey('raw', wrapped, wrapping, gcm(iv, 'reload', ''), 'AES-GCM', false, RELOAD_USAGES)
  reloadPasses.set(key, { secret, iv, wrapped })
  return key
}

const openingKey = async (password, salt) => usableKey(await deriveKey(password, salt, true))

function gcm(iv, purpose, key) {
  return { name: 'AES-GCM', iv, additionalData: encoder.encode(`hair-stills/v1/${purpose}/${key}`), tagLength: 128 }
}

async function seal(key, purpose, id, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const ciphertext = await crypto.subtle.encrypt(gcm(iv, purpose, id), key, bytes)
  return new Blob([iv, ciphertext])
}

async function readBytes(blob) {
  try {
    return await blob.arrayBuffer()
  } catch (error) {
    if (typeof FileReader !== 'function') throw error
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.onerror = reader.onabort = () => reject(error)
      reader.readAsArrayBuffer(blob)
    })
  }
}

async function unseal(key, purpose, id, blob) {
  return decrypt(key, purpose, id, new Uint8Array(await readBytes(blob)))
}

function decrypt(key, purpose, id, bytes) {
  return crypto.subtle.decrypt(gcm(bytes.subarray(0, IV_BYTES), purpose, id), key, bytes.subarray(IV_BYTES))
}

function mapPhotos(journal, transform) {
  function session(value) {
    const mapped = {
      ...value,
      photos: Object.fromEntries(Object.entries(value.photos).map(([view, photo]) => [view, transform(photo)])),
    }
    if (value.history) mapped.history = value.history.map(entry => ({ ...entry, photo: transform(entry.photo) }))
    return mapped
  }
  return { ...journal, sessions: journal.sessions.map(session), draft: journal.draft && session(journal.draft) }
}

function equalBytes(left, right) {
  return left.length === right.length && left.every((byte, index) => byte === right[index])
}

async function sameBlob(left, right) {
  if (left === right) return true
  return equalBytes(new Uint8Array(await left.arrayBuffer()), new Uint8Array(await right.arrayBuffer()))
}

async function prepare(key, salt, journal, previous = new Map()) {
  const incoming = inspect(journal)
  const refs = new Map()
  const writes = []
  for (const [id, item] of incoming) {
    const blob = item.photo.blob
    if (item.draftCopy) {
      requireValue(await sameBlob(blob, item.draftCopy), 'The draft uses a saved photo ID for different bytes.')
    }
    const existing = previous.get(id)
    if (existing) {
      // A photo ID identifies an immutable object. Retakes must use a new ID.
      requireValue(existing.session === item.session && existing.view === item.view && existing.size === item.size
        && await sameBlob(blob, existing.blob),
        'A replacement photo needs a new ID.')
    }
    const photo = { id, key: existing?.photo.key ?? crypto.randomUUID(), size: item.size }
    if (item.photo.remote) photo.remote = { ...item.photo.remote }
    if (!existing) {
      const ciphertext = await seal(key, 'photo', photo.key, await blob.arrayBuffer())
      writes.push({ key: photo.key, ciphertext })
    }
    refs.set(id, { session: item.session, view: item.view, size: item.size, photo, blob })
  }
  const revision = crypto.randomUUID()
  const manifest = mapPhotos(journal, photo => refs.get(photo.id).photo)
  const bytes = encoder.encode(JSON.stringify(manifest))
  requireValue(bytes.length <= MAX_MANIFEST, 'The journal metadata is too large.')
  const ciphertext = await seal(key, 'manifest', revision, bytes)
  const deletes = [...previous].filter(([id]) => !refs.has(id)).map(([, item]) => item.photo.key)
  return { refs, header: { salt, revision, ciphertext }, writes, deletes }
}

function usableHeader(header) {
  return header?.salt instanceof Uint8Array && header.salt.length === SALT_BYTES
    && uuid(header.revision) && header.ciphertext instanceof Blob
    && header.ciphertext.size > OVERHEAD && header.ciphertext.size <= MAX_MANIFEST + OVERHEAD
    && (!Object.hasOwn(header, 'syncMarker') || uuid(header.syncMarker))
}

async function readManifest(key, header) {
  let bytes
  try {
    bytes = await unseal(key, 'manifest', header.revision, header.ciphertext)
  } catch {
    throw failure('AUTH', 'Check your password and try again.')
  }
  try {
    const manifest = JSON.parse(decoder.decode(bytes))
    return { manifest, refs: inspect(manifest, true) }
  } catch {
    throw failure('CORRUPT', 'The encrypted journal metadata is damaged or unsupported.')
  }
}

function photoFailure(message) {
  return Object.assign(failure('CORRUPT', message), { photoFailure: true })
}

async function readPhoto(key, photo, ciphertext) {
  if (!(ciphertext instanceof Blob) || ciphertext.size !== photo.size + OVERHEAD) {
    throw photoFailure('An encrypted photo is missing or incomplete.')
  }
  let bytes
  try {
    bytes = new Uint8Array(await readBytes(ciphertext))
  } catch {
    throw photoFailure('The browser could not read an encrypted photo. Try opening the journal again.')
  }
  try {
    return await decrypt(key, 'photo', photo.key, bytes)
  } catch (error) {
    if (error.name !== 'OperationError') throw error
    throw photoFailure('An encrypted photo could not be authenticated.')
  }
}

async function hydrate(key, manifest, refs, objects) {
  if (objects.size > refs.size) throw failure('CORRUPT', 'The encrypted journal photo count is inconsistent.')
  for (const item of refs.values()) {
    const { photo } = item
    const bytes = await readPhoto(key, photo, objects.get(photo.key))
    item.blob = new Blob([bytes], { type: JPEG })
  }
  return mapPhotos(manifest, ({ id, remote }) => {
    const photo = { id, blob: refs.get(id).blob }
    if (remote) photo.remote = { ...remote }
    return photo
  })
}

function openDatabase(options) {
  const name = vaultDatabase(options)
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(failure('STORAGE', 'This browser does not provide local journal storage.'))
      return
    }
    const request = indexedDB.open(name, 1)
    let blocked = false
    request.onupgradeneeded = () => {
      request.result.createObjectStore(VAULT_STORE)
      request.result.createObjectStore(PHOTO_STORE, { keyPath: 'key' })
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => {
      blocked = true
      reject(failure('STORAGE', 'Close other Hair Stills tabs and try again.'))
    }
    request.onsuccess = () => {
      const db = request.result
      if (blocked) {
        db.close()
        return
      }
      db.onversionchange = () => db.close()
      resolve(db)
    }
  })
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve
    transaction.onabort = () => reject(transaction.error ?? failure('STORAGE', 'The local storage transaction was interrupted.'))
  })
}

async function readSnapshot(db, includePhotos = true, forRepair = false) {
  const stores = includePhotos ? [VAULT_STORE, PHOTO_STORE] : [VAULT_STORE]
  const transaction = db.transaction(stores, 'readonly')
  const header = transaction.objectStore(VAULT_STORE).get(HEADER_KEY)
  const history = includePhotos ? transaction.objectStore(VAULT_STORE).get(HISTORY_KEY) : null
  const repair = forRepair ? transaction.objectStore(VAULT_STORE).get(REPAIR_KEY) : null
  const photos = includePhotos ? transaction.objectStore(PHOTO_STORE).getAll() : null
  await transactionDone(transaction)
  return {
    header: header.result,
    history: history?.result,
    repair: repair?.result,
    objects: new Map(photos?.result.map(record => [record.key, record.ciphertext])),
  }
}

async function commit(db, expected, { header, writes, deletes }, activeWrites, rotation) {
  const transaction = db.transaction([VAULT_STORE, PHOTO_STORE], 'readwrite', { durability: 'strict' })
  activeWrites?.add(transaction)
  const done = transactionDone(transaction)
  const vaultStore = transaction.objectStore(VAULT_STORE)
  const photoStore = transaction.objectStore(PHOTO_STORE)
  const current = vaultStore.get(HEADER_KEY)
  const device = rotation && vaultStore.get(DEVICE_KEY)
  const abort = () => {
    try { transaction.abort() } catch { /* Already committed. */ }
  }
  rotation?.signal.addEventListener('abort', abort, { once: true })
  let error

  function write() {
    try {
      for (const { key, ciphertext } of writes) photoStore.add({ key, ciphertext })
      for (const key of deletes) photoStore.delete(key)
      if (rotation) {
        vaultStore.put(rotation.history, HISTORY_KEY)
        vaultStore.put({ revision: crypto.randomUUID() }, DEVICE_KEY)
      }
      vaultStore.put(header, HEADER_KEY)
    } catch (cause) {
      error = cause
      transaction.abort()
    }
  }

  const ready = device || current
  ready.onsuccess = () => {
    if (rotation && (device.result?.revision !== rotation.device?.revision || rotation.signal.aborted)) {
      error = rotation.signal.reason ?? deviceConflict()
      transaction.abort()
      return
    }
    if (expected !== undefined) {
      if (current.result?.revision === expected) {
        write()
        return
      }
      error = failure('CONFLICT', 'The journal changed in another tab. Reopen it before saving again.')
      transaction.abort()
      return
    }
    if (current.result !== undefined) {
      error = failure('EXISTS', 'This browser already has a journal.')
      transaction.abort()
      return
    }
    const count = photoStore.count()
    count.onsuccess = () => {
      if (count.result === 0) {
        write()
        return
      }
      error = failure('CORRUPT', 'This browser already contains encrypted photo data.')
      transaction.abort()
    }
  }

  try {
    await done
  } catch (cause) {
    throw error ?? cause
  } finally {
    rotation?.signal.removeEventListener('abort', abort)
    activeWrites?.delete(transaction)
  }
}

function journalId(header) {
  return Array.from(header.salt, byte => byte.toString(16).padStart(2, '0')).join('')
}

function deviceScope(db, header) {
  return db.name + ':' + journalId(header)
}

function deviceConflict() {
  return failure('CONFLICT', 'The journal or device setting changed. Reopen the journal and try again.')
}

// Keep device data in its own local record. A revision-only tombstone prevents
// an older enrollment from restoring access after another tab revoked it.
async function deviceState(db) {
  const tx = db.transaction([VAULT_STORE], 'readonly')
  const store = tx.objectStore(VAULT_STORE)
  const header = store.get(HEADER_KEY)
  const device = store.get(DEVICE_KEY)
  await transactionDone(tx)
  return { header: header.result, device: device.result }
}

async function saveDevice(db, expected, next, signal) {
  signal.throwIfAborted()
  const tx = db.transaction([VAULT_STORE], 'readwrite', { durability: 'strict' })
  const done = transactionDone(tx)
  const abort = () => {
    try { tx.abort() } catch { /* Already committed or aborted. */ }
  }
  signal.addEventListener('abort', abort, { once: true })
  const store = tx.objectStore(VAULT_STORE)
  const header = store.get(HEADER_KEY)
  const device = store.get(DEVICE_KEY)
  let conflict = false
  device.onsuccess = () => {
    if (header.result?.revision !== expected.header.revision ||
        device.result?.revision !== expected.device?.revision) {
      conflict = true
      tx.abort()
      return
    }
    store.put(next, DEVICE_KEY)
  }
  try {
    await done
  } catch (error) {
    if (conflict) throw deviceConflict()
    throw error
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

// Keep prior keys wrapped only in this browser. Their sole uses are reading
// older private rows and the common base of concurrent offline edits.
async function wrapPreviousKey(scope, proof, nextKey) {
  const id = crypto.randomUUID()
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const wrapped = await crypto.subtle.wrapKey('raw', proof, nextKey, gcm(iv, 'previous', scope + '/' + id))
  return { id, iv, wrapped }
}

async function previousKey(scope, link, current) {
  return crypto.subtle.unwrapKey('raw', link.wrapped, current, gcm(link.iv, 'previous', scope + '/' + link.id),
    'AES-GCM', false, ['decrypt', 'unwrapKey'])
}

function vault(db, key, journal, header, refs, history) {
  const activeWrites = new Set()
  const lifetime = new AbortController()

  function checkOpen() {
    if (!key) throw failure('CLOSED', 'The journal is locked.')
  }

  async function withLocalHistory(read, retry) {
    const scope = deviceScope(db, header)
    let candidate = key
    for (const link of history?.links ?? []) {
      try { return await read(candidate) }
      catch (error) { if (!retry(error)) throw error }
      checkOpen()
      candidate = await previousKey(scope, link, candidate)
    }
    checkOpen()
    return read(candidate)
  }

  async function changeDevice(password, enable, signal) {
    checkOpen()
    requirePassword(password)
    const operation = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal
    operation.throwIfAborted()
    const expected = await deviceState(db)
    operation.throwIfAborted()
    if (expected.header?.revision !== header.revision || (enable && expected.device?.wrapped)) {
      throw deviceConflict()
    }

    // Confirm possession independently of the open session. Only enrollment
    // needs temporary raw key bytes. Never export the in-use CryptoKey.
    const salt = expected.header.salt
    let next
    if (enable) {
      const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
      const bytes = new Uint8Array(await crypto.subtle.deriveBits(derivation(salt), material, 256))
      try {
        const candidate = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['decrypt'])
        await readManifest(candidate, expected.header)
        next = await protectDevice(deviceScope(db, expected.header), bytes, operation)
      } finally {
        bytes.fill(0)
      }
    } else {
      const candidate = await deriveKey(password, salt)
      await readManifest(candidate, expected.header)
      next = { revision: crypto.randomUUID() }
    }
    await saveDevice(db, expected, next, operation)
  }

  return {
    // Only a fresh password check or fresh platform verification can authorize
    // a rotation. Re-seal every object and validate the new image set before
    // replacing the active vault and device shortcut in a single transaction.
    // adopt means newPassword already protects this journal in Drive. The
    // caller verifies that in beforeCommit.
    async changePassword({ currentPassword, newPassword, useDevice = false, adopt = false, signal,
      syncParent = null, beforeCommit, commitGuard }) {
      checkOpen()
      if (adopt && !beforeCommit) throw new TypeError('Adopting a password needs a check against Drive.')
      if (adopt) requirePassword(newPassword)
      else requireNewPassword(newPassword)
      const operation = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal
      const revision = header.revision
      const check = () => {
        operation.throwIfAborted()
        if (header?.revision !== revision) throw deviceConflict()
      }
      check()
      const { header: prior, device } = await deviceState(db)
      check()
      if (prior?.revision !== revision) throw deviceConflict()
      const scope = deviceScope(db, prior)
      if (!useDevice) requirePassword(currentPassword)
      // This separate, transient key can only be wrapped after reauthentication.
      // The live vault key always remains non-extractable.
      const proof = useDevice ? await openDevice(scope, device, operation, true) :
        await deriveKey(currentPassword, prior.salt, true)
      await readManifest(proof, prior)
      check()
      const nextKey = await openingKey(newPassword, prior.salt)
      try {
        await readManifest(nextKey, prior)
        throw failure('PASSWORD', 'Choose a different password.')
      } catch (error) {
        if (error.code !== 'AUTH') throw error
      }
      check()
      const snapshot = await readSnapshot(db)
      check()
      if (snapshot.header?.revision !== revision) throw deviceConflict()
      const { manifest, refs: saved } = await readManifest(key, snapshot.header)
      const source = await hydrate(key, manifest, saved, snapshot.objects)
      check()
      const next = await prepare(nextKey, prior.salt, source)
      next.deletes = [...saved.values()].map(row => row.photo.key)
      if (prior.syncMarker) next.header.syncMarker = prior.syncMarker
      const verification = await readManifest(nextKey, next.header)
      const objects = new Map(next.writes.map(row => [row.key, row.ciphertext]))
      for (const { photo } of verification.refs.values()) {
        check()
        await readPhoto(nextKey, photo, objects.get(photo.key))
      }
      const link = await wrapPreviousKey(scope, proof, nextKey)
      await readManifest(await previousKey(scope, link, nextKey), prior)
      const nextHistory = { links: [link, ...(history?.links ?? [])], syncParent }
      check()
      await beforeCommit?.()
      check()
      const replace = async () => {
        check()
        await commit(db, revision, next, activeWrites, { history: nextHistory, device, signal: operation })
        if (key) {
          key = nextKey
          header = next.header
          refs = next.refs
          journal = source
          history = nextHistory
        }
      }
      if (commitGuard) await commitGuard(replace)
      else await replace()
      return { deviceRemoved: Boolean(device?.wrapped) }
    },

    get passwordChange() {
      return history?.syncParent ? { id: history.links[0].id, parent: history.syncParent } : null
    },

    // A prior key is eligible only for a verified sync ancestor, never the
    // password form, a current Drive head, or a user-supplied backup.
    async readAncestor(file) {
      checkOpen()
      const { header: incoming, end } = await parseBackup(file)
      checkOpen()
      if (!equalBytes(header.salt, incoming.salt)) throw failure('DIFFERENT_JOURNAL', 'Choose the same journal.')
      const result = await withLocalHistory(candidate => decodeBackup(candidate, file, incoming, end),
        error => error.code === 'AUTH')
      checkOpen()
      return result
    },

    async hasDeviceUnlock() {
      checkOpen()
      const state = await deviceState(db)
      checkOpen()
      return Boolean(state.device?.wrapped)
    },

    enableDeviceUnlock(password, { signal } = {}) {
      return changeDevice(password, true, signal)
    },

    revokeDeviceUnlock(password, { signal } = {}) {
      return changeDevice(password, false, signal)
    },

    get journal() {
      return journal
    },

    get journalId() {
      return header ? journalId(header) : null
    },

    // Per-installation checkpoint namespace. Keep old local checkpoints intact.
    get storageId() {
      if (!header) return null
      return db.name === vaultDatabase() ? journalId(header) : deviceScope(db, header)
    },

    get revision() {
      return header?.revision ?? null
    },

    get syncMarker() {
      return header?.syncMarker ?? null
    },

    async save(nextJournal, { syncMarker } = {}) {
      checkOpen()
      if (syncMarker !== undefined && !uuid(syncMarker)) {
        throw failure('INVALID_SYNC_MARKER', 'The journal sync marker must be a UUID.')
      }
      const expected = header.revision
      const marker = syncMarker ?? header.syncMarker
      const copy = cloneJournal(nextJournal)
      const next = await prepare(key, header.salt, copy, refs)
      checkOpen()
      // Keep the marker alongside the local revision, outside the encrypted manifest.
      if (marker !== undefined) next.header.syncMarker = marker
      await commit(db, expected, next, activeWrites)
      if (key) {
        header = next.header
        refs = next.refs
        journal = copy
      }
    },

    // Start the request synchronously from the read event. IndexedDB orders
    // competing writer transactions after this read, even in another tab.
    // Never hold a database transaction open waiting for the network.
    async withCurrentForDispatch(revision, signal, start) {
      checkOpen()
      signal.throwIfAborted()
      const transaction = db.transaction([VAULT_STORE], 'readonly')
      const request = transaction.objectStore(VAULT_STORE).get(HEADER_KEY)
      let started = false
      await new Promise((resolve, reject) => {
        transaction.onabort = () => reject(failure('STORAGE', 'Cannot check this journal.'))
        transaction.oncomplete = () => started ? resolve() : reject(failure('STORAGE', 'Cannot check this journal.'))
        request.onsuccess = () => {
          try {
            checkOpen()
            signal.throwIfAborted()
            if (request.result?.revision !== revision || header.revision !== revision) {
              throw failure('CONFLICT', 'The journal changed before sending. Reopen it and try again.')
            }
            start()
            started = true
            resolve()
          } catch (error) { reject(error) }
        }
      })
    },

    async assertCurrent() {
      checkOpen()
      const expected = header.revision
      const snapshot = await readSnapshot(db, false)
      checkOpen()
      if (snapshot.header?.revision !== expected || header.revision !== expected) {
        throw failure('CONFLICT', 'The journal changed. Reopen it before sharing photos.')
      }
    },

    // What a refresh of this tab needs. A new password replaces it.
    get reloadPass() {
      return key ? reloadPasses.get(key) ?? null : null
    },

    async sealPrivate(slot, value) {
      checkOpen()
      const scope = this.storageId + '/' + slot
      const blob = await seal(key, 'private', scope, encoder.encode(JSON.stringify(value)))
      checkOpen()
      return blob
    },

    async openPrivate(slot, blob) {
      checkOpen()
      const scope = this.storageId + '/' + slot
      const bytes = await withLocalHistory(candidate => unseal(candidate, 'private', scope, blob),
        error => error.name === 'OperationError')
      checkOpen()
      return JSON.parse(decoder.decode(bytes))
    },

    // Linked Drive indexes use a separate authenticated purpose. Standalone
    // HAIRST1 files and the browser vault always contain encrypted JPEGs.
    async linkedIndex(source, links, revision = crypto.randomUUID(), original) {
      checkOpen()
      const keys = original ? (await readManifest(key, (await parseBackup(original)).header)).refs : refs
      const remap = new Map()
      const manifest = mapPhotos(source, photo => {
        const id = photo.remote?.preview ? photo.remote.sourceId : photo.id
        if (id !== photo.id) remap.set(photo.id, id)
        const link = links.get(id)
        requireValue(link, 'Missing Drive photo.')
        const stored = { id, size: link.size, key: keys.get(photo.id)?.photo.key ?? crypto.randomUUID() }
        if (photo.remote) {
          stored.remote = { ...photo.remote, fileId: link.fileId, sha256: link.sha256, preview: false }
          if (!original) delete stored.remote.keep
        }
        return stored
      })
      const transform = item => ({ ...item, photoIds: item.photoIds.map(id => remap.get(id) ?? id) })
      manifest.reports = source.reports.map(report => ({
        ...transform(report), ...(report.findings ? { findings: report.findings.map(transform) } : {}),
      }))
      const saved = inspect(manifest, true)
      const rows = [...saved.keys()].map(id => links.get(id))
      const bytes = encoder.encode(JSON.stringify({ manifest, rows }))
      requireValue(bytes.length <= MAX_MANIFEST, 'The journal index is too large.')
      const ciphertext = await seal(key, 'drive-index', revision, bytes)
      checkOpen()
      return new Blob([backupHeader({ ...header, revision, ciphertext }), ciphertext], { type: 'application/octet-stream' })
    },

    // The Drive files an index of this journal names, without loading them.
    async indexRows(file) {
      checkOpen()
      const { header: incoming } = await parseBackup(file)
      if (!equalBytes(header.salt, incoming.salt)) throw failure('DIFFERENT_JOURNAL', 'Choose the same journal.')
      const bytes = await withLocalHistory(candidate => unseal(candidate, 'drive-index', incoming.revision, incoming.ciphertext),
        error => error.name === 'OperationError')
      checkOpen()
      return JSON.parse(decoder.decode(bytes)).rows
    },

    async expandIndex(file, download, ancestor = false) {
      checkOpen()
      const parsed = await parseBackup(file)
      if (!equalBytes(header.salt, parsed.header.salt)) throw failure('DIFFERENT_JOURNAL', 'Choose the same journal.')
      const read = candidate => expandIndex(candidate, parsed, file, download)
      const result = ancestor ? await withLocalHistory(read, error => error.code === 'AUTH') : await read(key)
      checkOpen()
      return result
    },

    // Project only committed records out of the authenticated local manifest.
    // Reuse their ciphertext, never a draft-only object or the full manifest.
    async committedBackup() {
      checkOpen()
      const expected = header.revision
      const snapshot = await readSnapshot(db)
      checkOpen()
      if (snapshot.header?.revision !== expected || header.revision !== expected) {
        throw failure('CONFLICT', 'The journal changed before syncing. Reopen it and try again.')
      }
      const { manifest } = await readManifest(key, snapshot.header)
      manifest.draft = null
      const saved = inspect(manifest, true)
      const revision = crypto.randomUUID()
      checkOpen()
      const ciphertext = await seal(key, 'manifest', revision, encoder.encode(JSON.stringify(manifest)))
      const parts = [backupHeader({ ...snapshot.header, revision, ciphertext }), ciphertext]
      for (const { photo } of saved.values()) {
        checkOpen()
        const bytes = snapshot.objects.get(photo.key)
        await readPhoto(key, photo, bytes)
        parts.push(bytes)
      }
      checkOpen()
      await this.assertCurrent()
      if (header.revision !== expected) throw failure('CONFLICT', 'The journal changed before syncing.')
      return { revision, blob: new Blob(parts, { type: 'application/octet-stream' }) }
    },

    async backup() {
      checkOpen()
      const expected = header.revision
      const expectedRefs = refs
      const snapshot = await readSnapshot(db)
      checkOpen()
      if (snapshot.header?.revision !== expected) {
        throw failure('CONFLICT', 'The journal changed in another tab. Reopen it before making a backup.')
      }
      if (!usableHeader(snapshot.header) || snapshot.objects.size !== expectedRefs.size) {
        throw failure('CORRUPT', 'The encrypted journal is incomplete.')
      }
      await readManifest(key, snapshot.header)
      const parts = [backupHeader(snapshot.header), snapshot.header.ciphertext]
      for (const { photo } of expectedRefs.values()) {
        checkOpen()
        const ciphertext = snapshot.objects.get(photo.key)
        await readPhoto(key, photo, ciphertext)
        parts.push(ciphertext)
      }
      checkOpen()
      await this.assertCurrent()
      if (header.revision !== expected) throw failure('CONFLICT', 'The journal changed before backup.')
      return new Blob(parts, { type: 'application/octet-stream' })
    },

    // A standalone copy gets a new salt (journal ID), never a new key
    // on the existing sync history. Authenticate and re-seal one photo
    // at a time so a large journal needs no second plaintext image set.
    async passwordCopy(password, { signal } = {}) {
      requireNewPassword(password)
      checkOpen()
      const expected = header.revision
      const check = () => {
        checkOpen()
        signal?.throwIfAborted()
        if (header.revision !== expected) throw deviceConflict()
      }
      check()
      const snapshot = await readSnapshot(db)
      check()
      if (snapshot.header?.revision !== expected) throw deviceConflict()
      if (!usableHeader(snapshot.header)) throw failure('CORRUPT', 'The journal cannot be read.')
      const { manifest, refs: saved } = await readManifest(key, snapshot.header)
      if (saved.size !== snapshot.objects.size) throw failure('CORRUPT', 'The photo count differs.')
      check()
      const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES))
      const target = await deriveKey(password, salt)
      check()
      const revision = crypto.randomUUID()
      const ciphertext = await seal(target, 'manifest', revision, encoder.encode(JSON.stringify(manifest)))
      const parts = [backupHeader({ salt, revision, ciphertext }), ciphertext]
      for (const { photo } of saved.values()) {
        check()
        const bytes = new Uint8Array(await readPhoto(key, photo, snapshot.objects.get(photo.key)))
        try {
          check()
          parts.push(await seal(target, 'photo', photo.key, bytes))
        } finally {
          bytes.fill(0)
        }
      }
      check()
      await this.assertCurrent()
      check()
      return new Blob(parts, { type: 'application/octet-stream' })
    },

    async readBackup(file) {
      checkOpen()
      const { header: incoming, end } = await parseBackup(file)
      checkOpen()
      if (!equalBytes(header.salt, incoming.salt)) {
        throw failure('DIFFERENT_JOURNAL', 'This backup belongs to a different journal.')
      }
      const decoded = await decodeBackup(key, file, incoming, end)
      checkOpen()
      return decoded
    },

    close() {
      key = history = null
      lifetime.abort()
      journal = null
      header = null
      refs = null
      for (const transaction of activeWrites) {
        try {
          transaction.abort()
        } catch (error) {
          if (error.name !== 'InvalidStateError') throw error
        }
      }
      db.close()
    },
  }
}

// The file is a fixed header, the authenticated manifest, then encrypted photo
// objects in manifest order. Each encrypted photo length is declared inside
// the manifest, so the file can be read one object at a time.
function backupHeader({ salt, revision, ciphertext }) {
  const bytes = new Uint8Array(BACKUP_HEADER_BYTES)
  bytes.set(MAGIC)
  bytes.set(salt, MAGIC.length)
  bytes.set(encoder.encode(revision), MAGIC.length + SALT_BYTES)
  new DataView(bytes.buffer).setUint32(BACKUP_HEADER_BYTES - 4, ciphertext.size)
  return bytes
}

async function parseBackup(file) {
  const invalid = failure('INVALID_BACKUP', 'Choose a complete, supported Hair Stills backup file.')
  if (!(file instanceof Blob) || file.size < BACKUP_HEADER_BYTES + OVERHEAD + 1) throw invalid
  const bytes = new Uint8Array(await readBytes(file.slice(0, BACKUP_HEADER_BYTES)))
  if (!equalBytes(bytes.subarray(0, MAGIC.length), MAGIC)) throw invalid
  const revision = new TextDecoder().decode(bytes.subarray(MAGIC.length + SALT_BYTES, BACKUP_HEADER_BYTES - 4))
  const length = new DataView(bytes.buffer).getUint32(BACKUP_HEADER_BYTES - 4)
  const end = BACKUP_HEADER_BYTES + length
  if (!uuid(revision) || length <= OVERHEAD || length > MAX_MANIFEST + OVERHEAD || end > file.size) throw invalid
  const salt = bytes.slice(MAGIC.length, MAGIC.length + SALT_BYTES)
  return { header: { salt, revision, ciphertext: file.slice(BACKUP_HEADER_BYTES, end) }, end }
}

export async function expandDriveIndex(file, password, download) {
  requirePassword(password)
  const parsed = await parseBackup(file)
  return expandIndex(await deriveKey(password, parsed.header.salt), parsed, file, download)
}

// Rebuild a normal standalone backup with fresh nonces, reusing the same
// object identities for photo repair. Never install a partly resolved index.
async function expandIndex(key, { header, end }, file, download) {
  if (end !== file.size) throw failure('INVALID_BACKUP', 'Unexpected data after the Drive index.')
  let bytes
  try {
    bytes = await unseal(key, 'drive-index', header.revision, header.ciphertext)
  } catch {
    throw failure('AUTH', 'Check your password and try again.')
  }
  const { manifest, rows } = JSON.parse(decoder.decode(bytes))
  const refs = inspect(manifest, true)
  requireValue(!manifest.draft && Array.isArray(rows) && rows.length === refs.size, 'Incomplete Drive index.')
  const parts = [], replaced = new Map()
  let i = 0
  for (const { photo, session, view } of refs.values()) {
    const row = rows[i++]
    requireValue(row?.photoId === photo.id && row.sessionId === session && row.viewId === view &&
      row.size === photo.size && (!photo.remote || (photo.remote.fileId === row.fileId &&
      photo.remote.sha256 === row.sha256)), 'The Drive photo reference changed.')
    // null: the JPEG is gone. undefined: it stays in Drive for now. Keep its
    // reference and say so in its place.
    let blob = await download(row, manifest)
    if (!blob) {
      const gone = blob === null, stand = absentPhoto(row)
      blob = gone ? missingPicture() : stand.blob
      replaced.set(photo.id, { id: gone ? missingId(photo.id) : stand.id, key: photo.key, size: blob.size, remote: stand.remote })
    }
    requireValue(blob.type === JPEG && (replaced.has(photo.id) || blob.size === photo.size), 'The Drive photo is incomplete.')
    parts.push(await seal(key, 'photo', photo.key, await readBytes(blob)))
  }
  let saved = manifest
  if (replaced.size) {
    saved = mapPhotos(manifest, photo => replaced.get(photo.id) ?? photo)
    const rename = item => ({ ...item, photoIds: item.photoIds.map(id => replaced.get(id)?.id ?? id) })
    saved.reports = manifest.reports.map(report => ({
      ...rename(report), ...(report.findings ? { findings: report.findings.map(rename) } : {}),
    }))
    inspect(saved, true)
  }
  const ciphertext = await seal(key, 'manifest', header.revision, encoder.encode(JSON.stringify(saved)))
  return new Blob([backupHeader({ ...header, ciphertext }), ciphertext, ...parts], { type: 'application/octet-stream' })
}

async function backupObjects(key, file, header, offset) {
  const { manifest, refs } = await readManifest(key, header)
  const objects = new Map()
  for (const { photo } of refs.values()) {
    const next = offset + photo.size + OVERHEAD
    if (next > file.size) throw failure('INVALID_BACKUP', 'The backup has an incomplete photo.')
    objects.set(photo.key, file.slice(offset, next))
    offset = next
  }
  if (offset !== file.size) throw failure('INVALID_BACKUP', 'The backup has unexpected extra data.')
  return { manifest, refs, objects }
}

async function decodeBackup(key, file, header, offset) {
  const { manifest, refs, objects } = await backupObjects(key, file, header, offset)
  return hydrate(key, manifest, refs, objects)
}

// Identify the original installation without reading photos or unlocking it.
async function originalHeader(options) {
  const db = await openDatabase(options)
  try {
    const { header } = await readSnapshot(db, false)
    if (header === undefined) return null
    if (!usableHeader(header)) throw failure('CORRUPT', 'The original journal header is damaged or unsupported.')
    return header
  } finally {
    db.close()
  }
}

export async function originalId(options) {
  const header = await originalHeader(options)
  return header && journalId(header)
}

export async function originalRevision(options) {
  return (await originalHeader(options))?.revision ?? null
}

// Removes the journal with its key, photos and device unlock. Another tab that
// saved something since then stops it, so nothing unseen is lost.
export async function eraseVault(options, revision) {
  const db = await openDatabase(options)
  try {
    const transaction = db.transaction([VAULT_STORE, PHOTO_STORE], 'readwrite', { durability: 'strict' })
    const store = transaction.objectStore(VAULT_STORE), read = store.get('journal')
    let changed = false
    read.onsuccess = () => {
      changed = read.result !== undefined && read.result.revision !== revision
      if (changed) return transaction.abort()
      store.clear()
      transaction.objectStore(PHOTO_STORE).clear()
    }
    await transactionDone(transaction).catch(error => {
      throw changed ? failure('CONFLICT', 'The journal changed in another tab. Reopen it before deleting it.') : error
    })
  } finally {
    db.close()
  }
  // It is empty by now. An open tab can hold on to the empty shell.
  try { indexedDB.deleteDatabase(vaultDatabase(options)) } catch {}
}

export async function exists(options) {
  const db = await openDatabase(options)
  try {
    const { header } = await readSnapshot(db, false)
    return header !== undefined
  } finally {
    db.close()
  }
}

export async function create(password, journal, options) {
  requireNewPassword(password)
  const initial = structuredClone(journal)
  validate(initial)
  const db = await openDatabase(options)
  try {
    const { header } = await readSnapshot(db, false)
    if (header !== undefined) throw failure('EXISTS', 'This browser already has a journal.')
    const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES))
    const key = await openingKey(password, salt)
    const prepared = await prepare(key, salt, initial)
    await commit(db, undefined, prepared)
    return vault(db, key, initial, prepared.header, prepared.refs)
  } catch (error) {
    db.close()
    throw error
  }
}

export async function unlock(password, options) {
  requirePassword(password)
  const db = await openDatabase(options)
  try {
    const snapshot = await readSnapshot(db)
    const { header } = snapshot
    if (header === undefined) throw failure('MISSING', 'This browser does not have a journal yet.')
    if (!usableHeader(header)) throw failure('CORRUPT', 'The encrypted journal header is damaged or unsupported.')
    const key = await openingKey(password, header.salt)
    return await openSnapshot(db, key, snapshot)
  } catch (error) {
    db.close()
    throw error
  }
}

// Open the journal this tab had open before a refresh. The pass comes from
// the open vault and must still match the saved journal.
export async function unlockAfterReload({ secret, iv, wrapped }, options) {
  const db = await openDatabase(options)
  try {
    const snapshot = await readSnapshot(db)
    if (!usableHeader(snapshot.header)) throw failure('MISSING', 'Open a saved journal first.')
    const wrapping = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['unwrapKey'])
    const exportable = await crypto.subtle.unwrapKey('raw', wrapped, wrapping, gcm(iv, 'reload', ''), 'AES-GCM', true, RELOAD_USAGES)
    return await openSnapshot(db, await usableKey(exportable), snapshot)
  } catch (error) {
    db.close()
    throw error
  }
}

async function openSnapshot(db, key, { header, objects, history }, signal) {
  const { manifest, refs } = await readManifest(key, header)
  const journal = await hydrate(key, manifest, refs, objects)
  if ((await readSnapshot(db, false)).header?.revision !== header.revision) throw deviceConflict()
  signal?.throwIfAborted()
  return vault(db, key, journal, header, refs, history)
}

// A backup can be a File or a single large download. Persist independent
// encrypted bytes, never sliced views sharing the backup's backing store.
async function independentBlob(slice) {
  return new Blob([await readBytes(slice)])
}

// Authenticate the whole file in memory. Only a confirmed restore may claim
// an empty slot, even if a second tab finishes while the user is reviewing.
export async function inspectBackup(file, password) {
  requirePassword(password)
  const { header, end } = await parseBackup(file)
  const key = await openingKey(password, header.salt)
  header.ciphertext = await independentBlob(header.ciphertext)
  const { manifest, refs, objects } = await backupObjects(key, file, header, end)
  for (const [id, slice] of objects) objects.set(id, await independentBlob(slice))
  const journal = await hydrate(key, manifest, refs, objects)
  return {
    journal: cloneJournal(journal), journalId: journalId(header), revision: header.revision,
    async install(options, signal) {
      const db = await openDatabase(options)
      try {
        signal?.throwIfAborted()
        const writes = [...objects].map(([key, ciphertext]) => ({ key, ciphertext }))
        await commit(db, undefined, { header, writes, deletes: [] })
        // Authenticate what this browser saved before reporting success.
        // Check one row at a time to avoid a second full plaintext copy.
        const stored = await readSnapshot(db)
        if (stored.header?.revision !== header.revision || !equalBytes(stored.header.salt, header.salt)) throw deviceConflict()
        const saved = await readManifest(key, stored.header)
        if (stored.objects.size > saved.refs.size) throw failure('CORRUPT', 'The encrypted journal photo count is inconsistent.')
        for (const { photo } of saved.refs.values()) {
          signal?.throwIfAborted()
          await readPhoto(key, photo, stored.objects.get(photo.key))
        }
        if ((await readSnapshot(db, false)).header?.revision !== header.revision) throw deviceConflict()
        signal?.throwIfAborted()
        return vault(db, key, journal, stored.header, refs)
      } catch (error) {
        db.close()
        throw error
      }
    },
  }
}

export async function restore(file, password, options) {
  requirePassword(password)
  if (await exists(options)) throw failure('EXISTS', 'This browser already has a journal.')
  return (await inspectBackup(file, password)).install(options)
}

// Repairs keep the journal revision and sync checkpoint. A separate local
// stamp prevents two concurrent repairs from replacing the same rows.
async function writeRepairs(db, snapshot, writes, signal) {
  signal?.throwIfAborted()
  const tx = db.transaction([VAULT_STORE, PHOTO_STORE], 'readwrite', { durability: 'strict' })
  const done = transactionDone(tx)
  const metadata = tx.objectStore(VAULT_STORE)
  const photos = tx.objectStore(PHOTO_STORE)
  const current = metadata.get(HEADER_KEY)
  const stamp = metadata.get(REPAIR_KEY)
  const abort = () => {
    try { tx.abort() } catch { /* Already committed. */ }
  }
  signal?.addEventListener('abort', abort, { once: true })
  let error
  stamp.onsuccess = () => {
    try {
      signal?.throwIfAborted()
      if (stamp.result !== snapshot.repair || current.result?.revision !== snapshot.header.revision ||
          !equalBytes(current.result.salt, snapshot.header.salt)) throw deviceConflict()
      for (const row of writes) photos.put(row)
      metadata.put(crypto.randomUUID(), REPAIR_KEY)
    } catch (cause) {
      error = cause
      abort()
    }
  }
  try {
    await done
  } catch (cause) {
    throw signal?.reason ?? error ?? cause
  } finally {
    signal?.removeEventListener('abort', abort)
  }
}

// The caller selects the verified account's existing writer. Authenticate
// both manifests with the local password. Never import the remote manifest,
// discard local edits, or match a photo by date, angle or size alone.
export async function repairPhotos(password, options, file, signal) {
  requirePassword(password)
  signal?.throwIfAborted()
  const db = await openDatabase(options)
  try {
    const snapshot = await readSnapshot(db, true, true)
    const { header, objects } = snapshot
    if (!usableHeader(header)) throw failure('CORRUPT', 'A saved journal is required to repair photos.')
    const key = await deriveKey(password, header.salt)
    const { refs } = await readManifest(key, header)
    const { header: incoming, end } = await parseBackup(file)
    if (!equalBytes(header.salt, incoming.salt)) throw failure('DIFFERENT_JOURNAL', 'Choose the same journal.')
    const source = await backupObjects(key, file, incoming, end)
    const needed = new Set()
    let found = 0
    for (const [id, item] of refs) {
      signal?.throwIfAborted()
      if (objects.has(item.photo.key)) found++
      try {
        await readPhoto(key, item.photo, objects.get(item.photo.key))
      } catch (error) {
        if (!error.photoFailure) throw error
        const match = source.refs.get(id)
        if (!match || match.photo.key !== item.photo.key || match.session !== item.session ||
            match.view !== item.view || match.size !== item.size) {
          throw failure('CORRUPT', 'This version cannot repair every affected photo. Keep your site data and try another version.')
        }
        needed.add(id)
      }
    }
    if (found !== objects.size) throw failure('CORRUPT', 'The encrypted journal photo count is inconsistent.')
    const writes = []
    for (const [id, { photo }] of source.refs) {
      signal?.throwIfAborted()
      const slice = source.objects.get(photo.key)
      const ciphertext = needed.has(id) ? await independentBlob(slice) : slice
      await readPhoto(key, photo, ciphertext)
      if (needed.has(id)) writes.push({ key: photo.key, ciphertext })
    }
    if (writes.length) await writeRepairs(db, snapshot, writes, signal)
    signal?.throwIfAborted()
    const stored = await readSnapshot(db)
    if (stored.header?.revision !== header.revision || !equalBytes(stored.header.salt, header.salt)) throw deviceConflict()
    return await openSnapshot(db, key, stored, signal)
  } catch (error) {
    db.close()
    throw error
  }
}

// HAIRST1 uses a fixed-width UUID per encrypted object. A draft never
// contributes bytes to a Drive snapshot, even if it shares a saved photo.
export function committedSize(journal) {
  let size = BACKUP_HEADER_BYTES + OVERHEAD
  const manifest = mapPhotos({ ...journal, draft: null }, ({ id, blob, remote }) => {
    size += blob.size + OVERHEAD
    return { id, key: id, size: blob.size, remote }
  })
  return size + encoder.encode(JSON.stringify(manifest)).length
}

export async function hasDeviceUnlock(options) {
  const db = await openDatabase(options)
  try {
    const { header, device } = await deviceState(db)
    return usableHeader(header) && Boolean(device?.wrapped)
  } finally {
    db.close()
  }
}

export async function unlockWithDevice(options) {
  const signal = options?.signal
  signal?.throwIfAborted()
  const db = await openDatabase(options)
  try {
    const { header, device } = await deviceState(db)
    if (!usableHeader(header)) throw failure('MISSING', 'Open a saved journal first.')
    const key = await usableKey(await openDevice(deviceScope(db, header), device, signal, true))
    signal?.throwIfAborted()
    const snapshot = await readSnapshot(db)
    if (snapshot.header?.revision !== header.revision) throw deviceConflict()
    const { manifest, refs } = await readManifest(key, header)
    const journal = await hydrate(key, manifest, refs, snapshot.objects)
    // A lock, account switch or revocation may race a prompt or photo read.
    const current = await deviceState(db)
    signal?.throwIfAborted()
    if (current.device?.revision !== device.revision || current.header?.revision !== header.revision) {
      throw deviceConflict()
    }
    return vault(db, key, journal, header, refs, snapshot.history)
  } catch (error) {
    db.close()
    throw error
  }
}
