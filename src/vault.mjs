import { VIEWS } from './shared.mjs'

const DATABASE = 'hairmoir-vault'
const VAULT_STORE = 'vault'
const PHOTO_STORE = 'photos'
const HEADER_KEY = 'journal'
const MAX_PHOTO = 4 * 1024 * 1024
const MAX_MANIFEST = 64 * 1024 * 1024
const JPEG = 'image/jpeg'
const SALT_BYTES = 16
const IV_BYTES = 12
const OVERHEAD = IV_BYTES + 16 // AES-GCM nonce and authentication tag.
const ITERATIONS = 600_000
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const MAGIC = encoder.encode('HAIRMO1\n')
const REVISION_BYTES = 36
const BACKUP_HEADER_BYTES = MAGIC.length + SALT_BYTES + REVISION_BYTES + 4
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CONDITIONS = new Set(['dry', 'damp', 'wet', 'unknown'])
const QUALITIES = new Set(['compact', 'balanced', 'detail'])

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

function record(value, fields, message, optional) {
  requireValue(isRecord(value)
    && Reflect.ownKeys(value).length === fields.length + Number(optional !== undefined && Object.hasOwn(value, optional))
    && fields.every(field => Object.hasOwn(value, field)), message)
}

function uuid(value) {
  return typeof value === 'string' && value.length === REVISION_BYTES && UUID.test(value)
}

function list(value) {
  if (!Array.isArray(value) || Object.keys(value).length !== value.length) return false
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
  record(remote, ['fileId', 'sha256', 'sourceId', 'preview'], message)
  const { fileId, sha256, sourceId, preview } = remote
  requireValue(typeof fileId === 'string' && fileId.length >= 1 && fileId.length <= 200
    && !/[^a-zA-Z0-9_-]/.test(fileId)
    && typeof sha256 === 'string' && sha256.length === 64 && !/[^0-9a-f]/.test(sha256)
    && uuid(sourceId) && typeof preview === 'boolean', message)
}

function sameRemote(left, right) {
  if (!left || !right) return left === right
  return left.fileId === right.fileId && left.sha256 === right.sha256
    && left.sourceId === right.sourceId && left.preview === right.preview
}

// Both representations share validation. The manifest contains opaque object keys
// and sizes where the in-memory journal contains Blobs.
function inspect(journal, stored = false) {
  record(journal, ['sessions', 'prefs', 'draft', 'reports'], 'The journal has invalid fields.')
  record(journal.prefs, ['views', 'custom', 'baseline'], 'The journal preferences are invalid.', 'quality')
  const { prefs, draft, reports, sessions } = journal
  if (Object.hasOwn(prefs, 'quality')) {
    requireValue(QUALITIES.has(prefs.quality), 'The photo quality preference is invalid.')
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
  const committedPhotoSessions = new Map()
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
    record(report, ['id', 'created', 'sessionIds', 'photoIds', 'text'], 'A report has invalid fields.')
    requireValue(uuid(report.id) && !reportIds.has(report.id) && Number.isSafeInteger(report.created)
      && typeof report.text === 'string' && report.text.length <= 12_000, 'A report is invalid.')
    requireValue(selection(report.sessionIds, id => sessionIds.has(id))
      && selection(report.photoIds, id => committedPhotoSessions.has(id)
        && report.sessionIds.includes(committedPhotoSessions.get(id))),
    'A report refers to sessions or photos that are no longer saved.')
    reportIds.add(report.id)
  }
  return photos

  function inspectSession(session, isDraft) {
    record(session, ['id', 'date', 'created', 'notes', 'condition', 'photos'], 'A session has invalid fields.')
    requireValue(uuid(session.id) && validDate(session.date) && Number.isSafeInteger(session.created)
      && typeof session.notes === 'string' && session.notes.length <= 2000
      && CONDITIONS.has(session.condition) && isRecord(session.photos), 'A session is invalid.')
    const slots = Object.entries(session.photos)
    requireValue(slots.length === Reflect.ownKeys(session.photos).length
      && slots.length <= 16 && (isDraft || slots.length > 0), 'A session has an invalid number of photos.')
    for (const [view, photo] of slots) {
      record(photo, stored ? ['id', 'key', 'size'] : ['id', 'blob'], 'A photo has invalid fields.', 'remote')
      requireValue(views.has(view) && uuid(photo.id)
        && (stored ? uuid(photo.key) : photo.blob instanceof Blob && photo.blob.type === JPEG),
      'A photo must be a JPEG in a recognized view.')
      if (Object.hasOwn(photo, 'remote')) validateRemote(photo.remote)
      const size = photoSize(photo, stored)
      requireValue(Number.isInteger(size) && size > 0 && size <= MAX_PHOTO,
        'A photo must contain at most 4 MiB.')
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
      if (!isDraft) committedPhotoSessions.set(photo.id, session.id)
    }
  }
}

export function validate(journal) {
  inspect(journal)
}

function requirePassword(password) {
  // Reject unpaired UTF-16 surrogates before TextEncoder can replace them.
  const unpairedSurrogate = /[\uD800-\uDFFF]/u
  if (typeof password !== 'string' || password.length < 6 || password.length > 256 || unpairedSurrogate.test(password)) {
    throw failure('PASSWORD', 'Enter a password with 6 to 256 characters.')
  }
}

async function deriveKey(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

function gcm(iv, purpose, key) {
  return { name: 'AES-GCM', iv, additionalData: encoder.encode(`hairmoir/v1/${purpose}/${key}`), tagLength: 128 }
}

async function seal(key, purpose, id, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const ciphertext = await crypto.subtle.encrypt(gcm(iv, purpose, id), key, bytes)
  return new Blob([iv, ciphertext])
}

async function unseal(key, purpose, id, blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  return crypto.subtle.decrypt(gcm(bytes.subarray(0, IV_BYTES), purpose, id), key, bytes.subarray(IV_BYTES))
}

function mapPhotos(journal, transform) {
  function session(value) {
    return {
      ...value,
      photos: Object.fromEntries(Object.entries(value.photos).map(([view, photo]) => [view, transform(photo)])),
    }
  }
  return { ...journal, sessions: journal.sessions.map(session), draft: journal.draft && session(journal.draft) }
}

function equalBytes(left, right) {
  return left.length === right.length && left.every((byte, index) => byte === right[index])
}

async function prepare(key, salt, journal, previous = new Map()) {
  const incoming = inspect(journal)
  const refs = new Map()
  const writes = []
  for (const [id, item] of incoming) {
    if (item.draftCopy) {
      const left = new Uint8Array(await item.photo.blob.arrayBuffer())
      const right = new Uint8Array(await item.draftCopy.arrayBuffer())
      requireValue(equalBytes(left, right), 'The draft uses a saved photo ID for different bytes.')
    }
    const existing = previous.get(id)
    if (existing) {
      // A photo ID identifies an immutable object. Retakes must use a new ID.
      requireValue(existing.session === item.session && existing.view === item.view && existing.size === item.size,
        'A replacement photo needs a new ID.')
    }
    const photo = { id, key: existing?.photo.key ?? crypto.randomUUID(), size: item.size }
    if (item.photo.remote) photo.remote = { ...item.photo.remote }
    if (!existing) {
      const ciphertext = await seal(key, 'photo', photo.key, await item.photo.blob.arrayBuffer())
      writes.push({ key: photo.key, ciphertext })
    }
    refs.set(id, { session: item.session, view: item.view, size: item.size, photo })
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
}

async function readManifest(key, header) {
  let bytes
  try {
    bytes = await unseal(key, 'manifest', header.revision, header.ciphertext)
  } catch {
    throw failure('AUTH', 'The password is incorrect or the encrypted journal could not be authenticated.')
  }
  try {
    const manifest = JSON.parse(decoder.decode(bytes))
    return { manifest, refs: inspect(manifest, true) }
  } catch {
    throw failure('CORRUPT', 'The encrypted journal metadata is damaged or unsupported.')
  }
}

async function readPhoto(key, photo, ciphertext) {
  if (!(ciphertext instanceof Blob) || ciphertext.size !== photo.size + OVERHEAD) {
    throw failure('CORRUPT', 'An encrypted photo is missing or incomplete.')
  }
  try {
    return await unseal(key, 'photo', photo.key, ciphertext)
  } catch {
    throw failure('CORRUPT', 'An encrypted photo could not be authenticated.')
  }
}

async function hydrate(key, manifest, refs, objects) {
  if (objects.size !== refs.size) throw failure('CORRUPT', 'The encrypted journal photo count is inconsistent.')
  const blobs = new Map()
  for (const [id, { photo }] of refs) {
    const bytes = await readPhoto(key, photo, objects.get(photo.key))
    blobs.set(id, new Blob([bytes], { type: JPEG }))
  }
  return mapPhotos(manifest, ({ id, remote }) => {
    const photo = { id, blob: blobs.get(id) }
    if (remote) photo.remote = { ...remote }
    return photo
  })
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(failure('STORAGE', 'This browser does not provide local journal storage.'))
      return
    }
    const request = indexedDB.open(DATABASE, 1)
    let blocked = false
    request.onupgradeneeded = () => {
      request.result.createObjectStore(VAULT_STORE)
      request.result.createObjectStore(PHOTO_STORE, { keyPath: 'key' })
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => {
      blocked = true
      reject(failure('STORAGE', 'Close other Hairmoir tabs and try again.'))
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

async function readSnapshot(db, includePhotos = true) {
  const stores = includePhotos ? [VAULT_STORE, PHOTO_STORE] : [VAULT_STORE]
  const transaction = db.transaction(stores, 'readonly')
  const header = transaction.objectStore(VAULT_STORE).get(HEADER_KEY)
  const photos = includePhotos ? transaction.objectStore(PHOTO_STORE).getAll() : null
  await transactionDone(transaction)
  return {
    header: header.result,
    objects: new Map(photos?.result.map(record => [record.key, record.ciphertext])),
  }
}

async function commit(db, expected, { header, writes, deletes }, activeWrites) {
  const transaction = db.transaction([VAULT_STORE, PHOTO_STORE], 'readwrite', { durability: 'strict' })
  activeWrites?.add(transaction)
  const done = transactionDone(transaction)
  const vaultStore = transaction.objectStore(VAULT_STORE)
  const photoStore = transaction.objectStore(PHOTO_STORE)
  const current = vaultStore.get(HEADER_KEY)
  let error

  function write() {
    try {
      for (const { key, ciphertext } of writes) photoStore.add({ key, ciphertext })
      for (const key of deletes) photoStore.delete(key)
      vaultStore.put(header, HEADER_KEY)
    } catch (cause) {
      error = cause
      transaction.abort()
    }
  }

  current.onsuccess = () => {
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
    activeWrites?.delete(transaction)
  }
}

function vault(db, key, journal, header, refs) {
  const activeWrites = new Set()

  function checkOpen() {
    if (!key) throw failure('CLOSED', 'The journal is locked.')
  }

  return {
    get journal() {
      return journal
    },

    async save(nextJournal) {
      checkOpen()
      const expected = header.revision
      const next = await prepare(key, header.salt, structuredClone(nextJournal), refs)
      checkOpen()
      await commit(db, expected, next, activeWrites)
      if (key) {
        header = next.header
        refs = next.refs
      }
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
      return new Blob(parts, { type: 'application/octet-stream' })
    },

    close() {
      key = null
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
  const invalid = failure('INVALID_BACKUP', 'Choose a complete, supported Hairmoir backup file.')
  if (!(file instanceof Blob) || file.size < BACKUP_HEADER_BYTES + OVERHEAD + 1) throw invalid
  const bytes = new Uint8Array(await file.slice(0, BACKUP_HEADER_BYTES).arrayBuffer())
  if (!equalBytes(bytes.subarray(0, MAGIC.length), MAGIC)) throw invalid
  const revision = new TextDecoder().decode(bytes.subarray(MAGIC.length + SALT_BYTES, BACKUP_HEADER_BYTES - 4))
  const length = new DataView(bytes.buffer).getUint32(BACKUP_HEADER_BYTES - 4)
  const end = BACKUP_HEADER_BYTES + length
  if (!uuid(revision) || length <= OVERHEAD || length > MAX_MANIFEST + OVERHEAD || end > file.size) throw invalid
  const salt = bytes.slice(MAGIC.length, MAGIC.length + SALT_BYTES)
  return { header: { salt, revision, ciphertext: file.slice(BACKUP_HEADER_BYTES, end) }, end }
}

export async function exists() {
  const db = await openDatabase()
  try {
    const { header } = await readSnapshot(db, false)
    return header !== undefined
  } finally {
    db.close()
  }
}

export async function create(password, journal) {
  requirePassword(password)
  const initial = structuredClone(journal)
  validate(initial)
  const db = await openDatabase()
  try {
    const { header } = await readSnapshot(db, false)
    if (header !== undefined) throw failure('EXISTS', 'This browser already has a journal.')
    const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES))
    const key = await deriveKey(password, salt)
    const prepared = await prepare(key, salt, initial)
    await commit(db, undefined, prepared)
    return vault(db, key, initial, prepared.header, prepared.refs)
  } catch (error) {
    db.close()
    throw error
  }
}

export async function unlock(password) {
  requirePassword(password)
  const db = await openDatabase()
  try {
    const { header, objects } = await readSnapshot(db)
    if (header === undefined) throw failure('MISSING', 'This browser does not have a journal yet.')
    if (!usableHeader(header)) throw failure('CORRUPT', 'The encrypted journal header is damaged or unsupported.')
    const key = await deriveKey(password, header.salt)
    const { manifest, refs } = await readManifest(key, header)
    const journal = await hydrate(key, manifest, refs, objects)
    return vault(db, key, journal, header, refs)
  } catch (error) {
    db.close()
    throw error
  }
}

export async function restore(file, password) {
  requirePassword(password)
  const db = await openDatabase()
  try {
    const { header: current } = await readSnapshot(db, false)
    if (current !== undefined) throw failure('EXISTS', 'This browser already has a journal.')
    const { header, end } = await parseBackup(file)
    const key = await deriveKey(password, header.salt)
    const { manifest, refs } = await readManifest(key, header)
    const objects = new Map()
    let offset = end
    for (const { photo } of refs.values()) {
      const next = offset + photo.size + OVERHEAD
      if (next > file.size) throw failure('INVALID_BACKUP', 'The backup has an incomplete photo.')
      objects.set(photo.key, file.slice(offset, next))
      offset = next
    }
    if (offset !== file.size) throw failure('INVALID_BACKUP', 'The backup has unexpected extra data.')
    const journal = await hydrate(key, manifest, refs, objects)
    const writes = [...objects].map(([key, ciphertext]) => ({ key, ciphertext }))
    await commit(db, undefined, { header, writes, deletes: [] })
    return vault(db, key, journal, header, refs)
  } catch (error) {
    db.close()
    throw error
  }
}
