import { adoptPhotos, downloadVersion, fetchPicture, installPictures, latestPhotos, resolveIndex, localize, linkPhotos, localEdge, onlyPicturesDiffer, pictures, repairLinks, smallerLocalCopy, unavailable } from './linked-photos.mjs';
import { JOURNAL_LIMIT, OLDER_LIMIT, sha256 } from './cloud.mjs';
import { commonBase, describeGraph, journalGraph, replacementIds, replacedVersions, replacementLimit, shortId, takeoverGraph } from './journal-graph.mjs';
import { eraseInDrive, fileKey, photoKeys, trashFiles } from './drive-erase.mjs';
import { equivalent, mergeJournals, normalized, unordered } from './journal-sync-merge.mjs';
import { JournalSyncError, addNotice, withSyncSettings } from './journal-sync-state.mjs';
import { driveIds, fullId, isAbsent, isMissing, missingId, missingPicture, photoIdentity, smallerId } from './photo-copies.mjs';
import { cloneJournal, removeSession } from './shared.mjs';

export { describeGraph, journalGraph, mergeJournals };

const localEdit = () => new JournalSyncError('LOCAL_EDIT', 'New changes were saved here. Checking again…');

const tooManyWrites = () => new JournalSyncError('SUPERSESSION_LIMIT',
  'Drive has not confirmed several uploads. Your changes are saved here. Keep a backup and choose Sync now when Drive catches up.');

function checkVersion(saved, record) {
  const compacted = saved?.physicalId && !record.linked && saved.originalId === record.id && saved.originalHash === record.sha256;
  if ((!compacted && (saved?.linked !== record.linked || saved?.size !== record.size || saved?.sha256 !== record.sha256)) ||
      saved?.id !== record.id || saved.journalId !== record.journalId ||
      saved.revision !== record.revision || !equivalent(saved.parents, record.parents) ||
      !equivalent(replacementIds(saved), replacementIds(record))) {
    throw new JournalSyncError('JOURNAL_REMOTE', 'The Drive version differs from the expected upload. Check the encrypted files before retrying.');
  }
}

// How often a device may return to the same state while a question is open,
// and how many states it remembers. Undoing a change is one return.
const returnLimit = 2, takenLimit = 50;

export function journalFingerprint(journal, journalId) {
  // The local checkpoint keeps a salted content fingerprint instead of a
  // plaintext base journal or a full download for every small local edit.
  return sha256(new Blob([journalId, JSON.stringify(normalized(committed(journal)))]));
}

function committed(journal) {
  return journal.draft ? { ...journal, draft: null } : journal;
}

function protectsDraft(current, next) {
  if (!current.draft) return true;
  const target = journal => journal.sessions.find(session => session.id === current.draft.id);
  return equivalent(target(current), target(next)) &&
    ['views', 'custom', 'quality'].every(key => equivalent(current.prefs[key], next.prefs[key]));
}

// The checkpoint of a finished or interrupted change that is no edit.
async function settledIntent({ applying: { marker, lineage, fingerprint } }, vault, store) {
  // The durable intent can exist without its vault transaction.
  if (vault.syncMarker !== marker) return { applying: null };
  if (lineage.parents) return { applying: null, mergeParents: lineage.parents };
  if (lineage.took) return { applying: null, ...lineage };
  const revision = vault.revision;
  const signature = await journalFingerprint(store.get(), vault.journalId);
  // Additional edits can exist by the time this runs. Keep the newly
  // installed Drive version as their base and upload the newer local data.
  return { ...lineage, applying: null, fingerprint, revision: signature === fingerprint ? revision : null };
}

// Keep pictures fetched from Drive on this device. The journal in Drive stays
// the same, so this must not look like an edit. Never run it beside a sync.
// Returns false while an unfinished upload still describes this journal.
export async function savePictures({ vault, store, persistence, changes, signal, allowed = () => true, onSaved = () => {} }) {
  await store.settled();
  signal.throwIfAborted();
  let state = await persistence.read();
  if (state?.applying) state = await persistence.write(state, { ...state, ...await settledIntent(state, vault, store) }, signal);
  if (state?.pending) return false;
  const revision = vault.revision, before = store.get();
  const next = installPictures(before, changes);
  if (!next) return true;
  const synced = state && (state.revision === revision || state.fingerprint === await journalFingerprint(store.get(), vault.journalId));
  const marker = crypto.randomUUID();
  if (synced) {
    state = await persistence.write(state, { ...state, applying: { marker, fingerprint: await journalFingerprint(next, vault.journalId),
      lineage: { head: state.head, equivalentHead: state.equivalentHead } } }, signal);
  }
  await store.update(value => {
    signal.throwIfAborted();
    if (vault.revision !== revision || !allowed()) throw localEdit();
    Object.assign(value, next);
  }, signal, { syncMarker: marker });
  onlyPicturesDiffer(before, store.get());
  // An edit that is already saved on top has no marker, so it is not hidden.
  if (vault.syncMarker === marker) onSaved(revision, vault.revision);
  if (synced) await persistence.write(state, { ...state, ...await settledIntent(state, vault, store) });
  return true;
}

// Photos this device knows from the last common version or sent since then.
export async function rememberedPhotos(vault, state) {
  const base = state?.base && vault.openPrivate ? photoKeys(await vault.openPrivate('sync-base', state.base.content)) : [];
  return new Set([...base, ...(state?.sent ?? [])]);
}

export async function reconcileJournal(options) {
  try {
    return await reconcile(options);
  } catch (error) {
    if (error?.code === 'DRAFT') return { kind: 'draft' };
    throw error;
  }
}

async function reconcile({
  vault, store, api, persistence, state: original, signal, progress, reservePhoto, measure, encode, onRemoteChange, onInventory = () => {}, resolve, asked, checkRemote = false,
}) {
  let state = original, graph;
  const journalId = vault.journalId;
  const rotating = () => vault.passwordChange && vault.passwordChange.id !== state.passwordChange;
  const readCache = new Map(), rows = new Map();
  // Full photos on this device where the Drive version has a smaller copy.
  const kept = [];
  const local = () => committed(store.get());
  const lost = () => Boolean(state.head) && !graph.files.has(state.head);
  const follows = head => graph.ancestors(head.id).has(shortId(state.head));
  const canUpload = () => !store.get().draft || typeof vault.committedBackup === 'function';
  let links;
  async function synced() {
    await verify();
    if (state.revision !== vault.revision) return { kind: 'again' };
    await noteDeletedPhotos();
    await remember();
    if (state.taken) await save({ taken: null });
    // Say that the journal was emptied on purpose before forgetting it.
    if (state.emptied) {
      await api.noteDeletion?.(journalId, state.emptied, verifySettings);
      await save({ emptied: null });
    }
    const newest = graph?.files.get(state.head);
    if (newest && state.noted !== state.head) {
      await api.noteLatest?.(newest);
      await save({ noted: state.head });
    }
    if (state.notices?.some(item => item.waiting)) {
      await save({ notices: state.notices.map(({ waiting, ...item }) => item) });
    }
    // The version that no longer has these photos is safe in Drive by now.
    await clearPhotos();
    if (state.readable && !store.get().draft) {
      const revision = vault.revision;
      const source = store.get();
      const edge = localEdge(vault.storageId ?? journalId);
      if (source.sessions.length) {
        if (!links) {
          const repairs = [];
          const found = await linkPhotos(source, api, {signal, measure, repairs, ...deletions()});
          if (await askAbout(repairs)) return { kind: 'again' };
          if (await repair(source, repairs, revision)) return { kind: 'again' };
          if (repairs.some(({ kind }) => kind === 'upload')) {
            await save({ republish: true });
            return { kind: 'again' };
          }
          links = found;
        }
        const next = await smallerLocalCopy(source, links, api, edge, signal, encode, measure);
        if (next) {
          await verify();
          if (localEdge(vault.storageId ?? journalId) !== edge) throw localEdit();
          if (!await apply(next, revision, {head:state.head, equivalentHead:state.equivalentHead}, true)) throw localEdit();
        }
      }
    }
    return { kind: 'synced', at: state.lastSynced, draft: Boolean(store.get().draft) };
  }
  const knownPhotos = () => rememberedPhotos(vault, state);
  // Photos of the last common version, or sent since then, that this device no
  // longer has. That covers every way to delete: a check-in, an earlier photo,
  // all. A photo that another check-in still uses is not deleted.
  async function noteDeletedPhotos() {
    const before = await knownPhotos();
    const now = photoKeys(local()), spared = new Set(state.spared);
    const listed = new Set((state.trash ?? []).map(({ key }) => key));
    const keys = [...before].filter(key => !now.has(key) && !spared.has(key.split(' ')[0]) && !listed.has(key));
    if (!keys.length && !state.sent?.length) return;
    // Drive can list a new file late, so remember which file it is.
    const files = keys.length ? await savedFiles(state.base?.head) : new Map();
    await save({ sent: [], trash: [...(state.trash ?? []), ...keys.map(key => ({ key, files: files.get(key) ?? [] }))] });
  }
  // What vanished here because another device deleted it. That device asked its
  // person about the pictures in Drive, so this one leaves them alone.
  const spare = next => {
    const after = photoKeys(next), gone = [...photoKeys(local())].filter(key => !after.has(key)).map(key => key.split(' ')[0]);
    return gone.length ? { spared: [...new Set([...(state.spared ?? []), ...gone])] } : {};
  };
  // A deleted check-in can come back, for example with Keep both. What this
  // device moved to Trash for it goes back too, without a question.
  async function returnPhotos() {
    const used = new Set([...photoKeys(local())].map(key => key.split(' ')[0]));
    const back = (state.cleared ?? []).filter(({ photoId }) => used.has(photoId));
    if (!back.length) return;
    for (const { fileId } of back) {
      await verify();
      try { await api.putBack(fileId); }
      // The next check of the photos asks about this one.
      catch (error) { if (error.code !== 'RESTORE_REFUSED') throw error; }
    }
    links = undefined;
    await save({ cleared: state.cleared.filter(item => !back.includes(item)) });
  }
  async function clearPhotos() {
    await returnPhotos();
    if (!state.trash?.length || !api.photoFiles) return;
    const revision = vault.revision, draft = store.get().draft;
    const used = photoKeys(local()), open = draft ? photoKeys({ sessions: [draft] }) : new Set();
    const ids = new Set([...used].map(key => key.split(' ')[0]));
    // Keep a photo that is in use again, and wait for an open draft.
    const wanted = state.trash.filter(({ key }) => !ids.has(key.split(' ')[0]));
    const now = wanted.filter(({ key }) => !open.has(key));
    let refused = [], moved = [];
    if (now.length) {
      progress('Moving deleted photos to Drive Trash…');
      const keys = new Set(now.map(({ key }) => key));
      const files = (await api.photoFiles(now.flatMap(item => item.files))).filter(file => keys.has(fileKey(file)));
      refused = await trashFiles(api, files, async () => {
        await verify();
        if (vault.revision !== revision) throw localEdit();
      });
      moved = files.filter(file => !refused.includes(file)).map(({ photoId, id }) => ({ photoId: fullId(photoId), fileId: id }));
    }
    await save({ cleared: [...(state.cleared ?? []), ...moved].slice(-500), trash: wanted.filter(item => !now.includes(item)),
      ...(refused.length ? { notices: addNotice(state.notices, { kind: 'refused', photos: refused.map(({ photoId }) => photoId) }) } : {}) });
  }
  async function verifySettings() {
    signal.throwIfAborted();
    const saved = await persistence.read();
    if (!saved?.enabled || saved.stamp !== state.stamp) {
      throw new JournalSyncError('CHECKPOINT_CHANGED', 'Journal sync settings or progress changed in another tab.');
    }
    signal.throwIfAborted();
  }
  async function verify() {
    await verifySettings();
    await vault.assertCurrent();
    signal.throwIfAborted();
  }
  async function save(fields) {
    signal.throwIfAborted();
    state = await persistence.write(state, { ...state, ...fields }, signal);
  }
  async function acknowledge(saved) {
    const { record, fingerprint } = state.pending;
    checkVersion(saved, record);
    await verify();
    const revision = state.pending.localRevision ?? record.revision;
    const covered = new Set(replacementIds(saved));
    const superseded = (state.superseded ?? []).filter(item => !covered.has(item.id));
    const rotation = state.pending.passwordChange;
    const emptied = state.count > 0 && !local().sessions.length && await pendingMatches();
    await save({ ...(rotation ? {passwordChange:rotation} : {}), ...(emptied ? { emptied: saved.id } : {}), head: saved.id, equivalentHead: null, revision, fingerprint, superseded,
      republish: false, pending: null, mergeParents: null, took: null, lastSynced: Date.now() });
  }
  async function pendingMatches() {
    const { record, localRevision, fingerprint } = state.pending;
    const revision = vault.revision;
    if (revision === (localRevision ?? record.revision)) return true;
    // A draft can open while a previously committed snapshot is in flight.
    // Only that exact committed content is eligible to continue.
    if (!store.get().draft || !fingerprint) return false;
    const current = await journalFingerprint(local(), journalId);
    if (revision !== vault.revision) throw localEdit();
    return fingerprint === current;
  }
  async function publishPending() {
    const { record, blob } = state.pending;
    async function beforeSend() {
      await store.settled();
      const revision = vault.revision;
      if (!await pendingMatches()) throw localEdit();
      await verify();
      if (vault.revision !== revision) throw localEdit();
      return revision;
    }
    async function dispatch(start, sendsBytes) {
      const revision = await beforeSend();
      if (start === undefined) return; // Preflight only.
      if (typeof start !== 'function' || typeof sendsBytes !== 'boolean') throw new TypeError('Invalid journal dispatch.');
      if (!globalThis.navigator?.locks) {
        throw new JournalSyncError('SYNC_LOCK', 'This browser cannot coordinate uploads across tabs. Keep an encrypted backup and retry in an updated browser.');
      }
      let response;
      await withSyncSettings(vault.storageId ?? journalId, signal, async () => {
        await verifySettings();
        const first = sendsBytes && state.pending.dispatched === false;
        if (first) await save({ pending: { ...state.pending, dispatched: true } });
        function begin() {
          signal.throwIfAborted();
          if (vault.revision !== revision) throw localEdit();
          response = Promise.resolve(start());
          // The response can reject before the short locks finish releasing.
          response.catch(() => {});
        }
        try {
          if (vault.withCurrentForDispatch) await vault.withCurrentForDispatch(revision, signal, begin);
          else {
            await vault.assertCurrent();
            begin();
          }
          if (!response) throw localEdit();
        } catch (error) {
          if (first && !response) {
            // No bytes left this tab. Undo only this exact checkpoint, even
            // if cancellation raced the final guard. Never overwrite a pause.
            state = await persistence.write(state, { ...state, pending: { ...state.pending, dispatched: false } });
          }
          throw error;
        }
      });
      return response;
    }
    dispatch.supportsDispatch = true;
    await beforeSend();
    if (record.linked && !links) {
      // A pending index can outlive a connection. Recheck exact file IDs
      // and hashes before a retry, even if the local revision is unchanged.
      await resolvePending();
    }
    progress('Uploading encrypted journal…');
    const saved = await api.publishJournal(record, blob, dispatch, (sent, total) => {
      progress('Uploading encrypted journal · ' + Math.round(100 * sent / total) + '%');
    });
    await acknowledge(saved);
  }
  async function resolvePending() {
    const {record, blob} = state.pending;
    await resolveIndex(api, record, blob, {vault, wanted: () => new Set()});
  }
  // One JPEG that is gone from Drive must not hold up anything else. Correct
  // its reference like any other edit. The next upload stores what is left.
  async function repair(source, repairs, revision) {
    if (!repairs.some(({ kind }) => !['keep', 'upload'].includes(kind))) return false;
    // An open draft can show the same photo. Finish it first.
    if (store.get().draft) throw new JournalSyncError('DRAFT', 'Finish or discard your draft to continue syncing.');
    const next = await repairLinks(source, repairs, api, measure);
    await verify();
    // A file that someone replaced in Drive is theirs now. Leave it there.
    await save(spare(next));
    await store.update(value => {
      signal.throwIfAborted();
      if (vault.revision !== revision || value.draft) throw localEdit();
      Object.assign(value, next);
    }, signal);
    onRemoteChange(true);
    const photos = repairs.filter(({ kind }) => kind === 'smaller').map(({ photo }) => smallerId(photoIdentity(photo)));
    if (photos.length) await save({ notices: addNotice(state.notices, { kind: 'smaller', photos, waiting: true }) });
    if (repairs.some(({ kind }) => kind === 'lose')) await save({ notices: addNotice(state.notices, { kind: 'missing', waiting: true }) });
    return true;
  }
  // Every check-in was deleted on purpose on another device, and that version
  // is gone as well. Remove what was synced before. Keep what is new here.
  async function followDeletion(revision) {
    const notes = await api.listDeletions?.(journalId) ?? [];
    const past = graph.ancestors(state.head);
    const unread = notes.filter(id => !past.has(shortId(id)));
    if (!unread.length || !state.base) return false;
    if (store.get().draft) throw new JournalSyncError('DRAFT', 'Finish or discard your draft to continue syncing.');
    const synced = new Map((await recall()).sessions.map(row => [row.id, row]));
    const next = cloneJournal(local());
    // A check-in that was edited here afterwards is new work, not an old copy.
    const removed = next.sessions.filter(row => synced.has(row.id) && equivalent(synced.get(row.id), row));
    for (const { id } of removed) removeSession(next, id);
    await verify();
    if (removed.length) {
      await save(spare(next));
      await store.update(value => {
        signal.throwIfAborted();
        if (vault.revision !== revision || value.draft) throw localEdit();
        Object.assign(value, next);
      }, signal);
      onRemoteChange();
    }
    await save({ seen: [...unread.map(shortId), ...(state.seen ?? [])], count: 0,
      notices: removed.length ? addNotice(state.notices, { kind: 'deleted', waiting: true }) : state.notices });
    return true;
  }
  // Which photos the last version of this device found in Drive, by photo ID.
  const indexRows = async id => {
    const record = graph.files.get(id);
    return record?.linked ? vault.indexRows(await api.downloadJournal(record)) : [];
  };
  const savedPhotos = async () => new Map((await indexRows(state.head)).map(row => [row.photoId, row.fileId]));
  async function savedFiles(id) {
    const files = new Map();
    for (const row of await indexRows(id)) files.set(fileKey(row), [...files.get(fileKey(row)) ?? [], row.fileId]);
    return files;
  }
  // Photos that a newer version from another device no longer has. Their files
  // are gone on purpose, so they must neither come back nor raise a question.
  async function droppedPhotos() {
    const dropped = new Set();
    if (!state.base || state.base.head !== state.head || !vault.openPrivate) return dropped;
    let before;
    for (const head of graph.heads) {
      if (head.id === state.head || !follows(head)) continue;
      before ??= [...photoKeys(await vault.openPrivate('sync-base', state.base.content))].map(key => key.split(' ')[0]);
      const after = new Set([...photoKeys(await read(head))].map(key => key.split(' ')[0]));
      for (const id of before) if (!after.has(id)) dropped.add(id);
    }
    return dropped;
  }
  function deletions() {
    return { saved: savedPhotos, restore: state.restore, left: state.left,
      lostFolder: Boolean(state.notices?.some(({ kind, waiting }) => kind === 'folder' && waiting)),
      onLost: ids => save({ restore: [...new Set([...(state.restore ?? []), ...ids])] }) };
  }
  // Photos that were deleted in Drive and wait for the person's answer.
  async function askAbout(repairs) {
    const gone = repairs.filter(({ asks }) => asks).map(({ photoId }) => photoId);
    const left = (state.left ?? []).filter(id => gone.includes(id));
    // One answer counts for every device. The journal in Drive remembers it,
    // and also which photos went with a lost folder and need no question.
    // Leave deleted wins, because someone chose it.
    const returning = [];
    if (gone.length > left.length) {
      for (const head of graph.heads.filter(({ linked }) => linked)) {
        for (const { photoId: id, left: stays, wanted } of await vault.indexRows(await api.downloadJournal(head))) {
          if (!gone.includes(id)) continue;
          if (stays === true && !left.includes(id)) left.push(id);
          if (wanted === true && !returning.includes(id)) returning.push(id);
        }
      }
    }
    const back = returning.filter(id => !left.includes(id));
    const next = { gone: gone.filter(id => !left.includes(id) && !returning.includes(id)), left,
      restore: [...(state.restore ?? []).filter(id => repairs.some(({ photo }) => photoIdentity(photo) === id)), ...back] };
    if (Object.entries(next).some(([key, list]) => !equivalent(list, state[key] ?? []))) await save(next);
    return back.length > 0;
  }
  // Rows of lost JPEGs stay in the index, so the photo returns if its file does.
  async function keepRows(repairs) {
    const lost = repairs.filter(({ kind }) => kind === 'keep');
    if (!lost.length) return;
    const named = ({ photo, fileId }) => photo.remote?.fileId ?? fileId;
    const wanted = new Set(lost.map(named));
    const rows = new Map();
    const indexes = [...graph.files.values()].filter(file => file.linked).sort((a, b) => b.created - a.created);
    for (const record of indexes) {
      if (rows.size === wanted.size) break;
      for (const row of await vault.indexRows(await api.downloadJournal(record))) {
        if (wanted.has(row.fileId) && !rows.has(row.fileId)) rows.set(row.fileId, row);
      }
    }
    for (const item of lost) {
      const { photo, session, view, date } = item, fileId = named(item), photoId = photoIdentity(photo);
      const digest = photo.remote?.sha256 ?? await sha256(photo.blob);
      links.set(photoId, { ...rows.get(fileId) ?? { fileId, sha256: digest, size: photo.blob.size, photoId,
        sessionId: session.id, viewId: view, date, created: session.created, edge: 1 },
        ...(state.left?.includes(photoId) ? { left: true } : state.restore?.includes(photoId) ? { wanted: true } : {}) });
    }
  }
  async function linkedSnapshot(revision) {
    const source = local();
    const guard = async () => {
      await store.settled();
      await verify();
      if (vault.revision !== revision) throw localEdit();
    };
    guard.dispatch = async start => {
      await guard();
      let response;
      await withSyncSettings(vault.storageId ?? journalId, signal, async () => {
        await verifySettings();
        await vault.withCurrentForDispatch(revision, signal, () => {
          signal.throwIfAborted();
          response = Promise.resolve(start());
          response.catch(() => {});
        });
      });
      return response;
    };
    const locks = globalThis.navigator?.locks;
    if (!locks) throw new JournalSyncError('SYNC_LOCK', 'A browser with coordinated uploads is required.');
    progress('Checking readable Drive photos…');
    // A photo can reach Drive and be deleted here before its version does.
    const sent = new Set([...(state.sent ?? []), ...photoKeys(source)]);
    // Before its first sync a device compares with the version it opened.
    if (!state.base) for (const row of await indexRows(state.head)) sent.add(fileKey(row));
    if (sent.size > (state.sent?.length ?? 0)) await save({ sent: [...sent] });
    const repairs = [], dropped = await droppedPhotos();
    links = await locks.request('hair-stills-photo-export-google', {signal}, async () => {
      await guard();
      return linkPhotos(source, api, {signal, measure, repairs, dropped, ...deletions(), upload: items =>
        api.upload(items, guard, (count, total) => progress('Saved ' + count + ' of ' + total + ' photos…'),
          undefined, reservePhoto, journalId)});
    });
    await guard();
    if (await askAbout(repairs) || await repair(source, repairs, revision)) throw localEdit();
    await keepRows(repairs);
    const id = crypto.randomUUID();
    return {revision:id, blob:await vault.linkedIndex(source, links, id)};
  }
  // Name only parents that still exist.
  // The list of older versions keeps the order when a file is deleted.
  function placeAfter(base) {
    const history = [...graph.ancestors(...base)];
    let parents = base.filter(id => graph.files.has(id));
    if (!parents.length) {
      parents = graph.heads.filter(head => history.includes(shortId(head.id))).slice(0, 2).map(head => head.id);
    }
    const named = new Set(parents.map(shortId));
    const unseen = history.flatMap(id => {
      const record = graph.present.get(id);
      return record ? replacementIds(record).map(shortId) : [];
    });
    const older = [...new Set([...history, ...unseen])].filter(id => !named.has(id)).slice(0, OLDER_LIMIT);
    return { parents, older: older.length ? older : undefined };
  }
  async function upload(base, revision) {
    // Check the limit before reserving a new ID or touching the saved intent.
    const ids = (state.superseded ?? []).map(item => item.id);
    if (ids.length > replacementLimit) throw tooManyWrites();
    progress('Preparing encrypted journal…');
    if (vault.revision !== revision) throw localEdit();
    const fingerprint = await journalFingerprint(store.get(), journalId);
    if (vault.revision !== revision) throw localEdit();
    // Full backups contain drafts. Only a dedicated vault projection may
    // produce a new upload while a draft is open. Its header has its own ID.
    const drafting = Boolean(store.get().draft);
    const snapshot = state.readable ? await linkedSnapshot(revision) :
      drafting ? await vault.committedBackup() : { blob: await vault.backup(), revision };
    const { blob } = snapshot;
    // An encrypted copy must be complete. It has no list of photos in Drive.
    if (!state.readable && [...pictures(local())].some(({ photo }) => isAbsent(photo))) throw new JournalSyncError('PHOTOS_IN_DRIVE',
      'Some photos of this journal are only in Google Drive. Use ordinary pictures for this journal to continue syncing.');
    if (blob.size > JOURNAL_LIMIT) {
      throw new JournalSyncError('TOO_LARGE', 'This journal exceeds the 256 MiB Drive sync limit. You can still download an encrypted backup.');
    }
    if (drafting && !state.readable) {
      const decoded = await vault.readBackup(blob);
      if (!equivalent(decoded.journal ?? decoded, local())) {
        throw new JournalSyncError('INVALID_SNAPSHOT', 'The encrypted copy does not match the saved journal. Sync paused.');
      }
    }
    if (vault.revision !== revision) throw localEdit();
    const id = await api.reserveJournalId();
    const { parents, older } = placeAfter(base);
    const record = { id, journalId, revision: snapshot.revision, parents, older, size: blob.size, sha256: await sha256(blob) };
    if (state.readable) record.linked = true;
    if (state.took) record.took = state.took;
    if (ids.length) record.supersedes = ids[0];
    if (ids.length > 1) record.supersededIds = ids.slice(1);
    replacementIds(record);
    await verify();
    if (vault.revision !== revision) throw localEdit();
    await save({ pending: { record, blob, fingerprint, localRevision: revision, dispatched: false,
      ...(rotating() ? {passwordChange:vault.passwordChange.id} : {}) } });
    await publishPending();
  }
  // Fetch the photos of the latest check-ins, and those this device shows
  // already in another version. The rest stays in Drive until it is needed.
  async function fill(next) {
    const latest = latestPhotos(next);
    const here = new Map([...pictures(local())].map(({ photo }) => [photoIdentity(photo), photo]));
    // Another device can have replaced a lost photo with its smaller version.
    const shown = id => here.get(id) ?? here.get(fullId(id)) ?? here.get(smallerId(id));
    const wanted = [...pictures(next)].map(({ photo }) => photo).filter(photo => {
      const id = photoIdentity(photo), held = shown(id);
      return isAbsent(photo) && rows.has(id) && (held ? !isAbsent(held) : latest.has(id));
    });
    if (!wanted.length) return next;
    const changes = new Map(), edge = localEdge(vault.storageId ?? journalId);
    for (const photo of wanted) {
      signal.throwIfAborted();
      progress('Downloading photos · ' + (changes.size + 1) + ' of ' + wanted.length);
      const id = photoIdentity(photo);
      let picture;
      try { picture = await fetchPicture(api, rows.get(id), { edge, encode, measure }); }
      catch (error) {
        if (!unavailable(error)) throw error;
        const held = shown(id);
        picture = held && !isAbsent(held) && !isMissing(held) ? { ...held, id: held === here.get(id) ? held.id : crypto.randomUUID() } : { id: missingId(photo.id), blob: missingPicture() };
      }
      changes.set(id, { ...picture, remote: picture.remote?.sha256 === photo.remote.sha256 ? picture.remote : photo.remote });
    }
    return installPictures(next, changes);
  }
  // "Keep both" stores a copy of each photo, so it needs the pictures.
  async function originalsFor(right, choices) {
    const originals = new Map();
    for (const { session, photo } of pictures(right)) {
      if (choices[session.id] !== 'both' || !isAbsent(photo)) continue;
      const id = photoIdentity(photo);
      try { originals.set(id, (await fetchPicture(api, rows.get(id) ?? await api.photoRow(photo.remote), { keep: true, measure })).blob); }
      catch (error) {
        if (!unavailable(error)) throw error;
        originals.set(id, null);
      }
    }
    return originals;
  }
  async function read(record, ancestor = false) {
    if (readCache.has(record.id)) return readCache.get(record.id);
    progress('Downloading encrypted journal…');
    const blob = await downloadVersion(api, record, {vault, ancestor, wanted: () => new Set(),
      onRow: row => rows.set(row.photoId, row)});
    const data = ancestor && vault.readAncestor ? await vault.readAncestor(blob) : await vault.readBackup(blob);
    signal.throwIfAborted();
    const next = record.linked ? await localize(data.journal ?? data, local(), ancestor ? [] : kept) : data.journal ?? data;
    if (next.draft) throw new JournalSyncError('INVALID_SNAPSHOT', 'This Drive version includes an unfinished draft. Restore it separately.');
    if (!ancestor) readCache.set(record.id, next);
    return next;
  }
  // Keep the content of the last common version on this device, encrypted and
  // without photos. A merge can then still tell a deletion from an addition.
  async function remember() {
    if (!vault.sealPrivate || state.base?.head === state.head || !state.head) return;
    const { head, revision } = state;
    const journal = normalized(local());
    const content = await vault.sealPrivate('sync-base', journal);
    if (vault.revision !== revision) return;
    await save({ seen: [...graph.ancestors(head)].slice(1, 1 + 3 * OLDER_LIMIT), base: { head, content }, spared: [], count: journal.sessions.length });
  }
  async function recall(other) {
    return adoptPhotos(await vault.openPrivate('sync-base', state.base.content), local(), other);
  }
  async function finishApply() {
    if (!state.applying) return;
    const next = await settledIntent(state, vault, store);
    await save({ ...next, ...(next.fingerprint ? { lastSynced: Date.now() } : {}) });
  }
  // The version both sides started from, for each check-in. One that a device
  // took over during a question starts from the version it came from.
  async function withTakeovers(a, b, base, from) {
    const wide = takeoverGraph(graph);
    const { base: later } = commonBase(wide, a.id, b.id);
    // Without a takeover both sides know that version already.
    if (!later || [a, b].every(({ id }) => graph.ancestors(id).has(shortId(later.id)))) return from;
    const settled = base ? graph.ancestors(base.id) : new Set();
    const waiting = new Set([...wide.ancestors(a.id), ...wide.ancestors(b.id)].filter(id => !settled.has(id))
      .flatMap(id => graph.present.get(id)?.took ?? []).flatMap(({ open }) => open));
    const open = id => waiting.has(id.slice(0, 8)), about = report => report.sessionIds.some(open);
    const near = await read(later, true), before = from || { sessions: [], reports: [] };
    return { ...near, sessions: [...near.sessions.filter(row => !open(row.id)), ...before.sessions.filter(row => open(row.id))],
      reports: [...near.reports.filter(report => !about(report)), ...before.reports.filter(about)] };
  }
  // own marks a change this device made by itself, such as a smaller copy.
  async function apply(next, expected, lineage, own) {
    await verify();
    if (vault.revision !== expected) throw localEdit();
    if (!protectsDraft(store.get(), next)) return false;
    if (!own) next = await fill(next);
    // The order of the lists here can differ. The fingerprint includes it.
    if (equivalent(local(), next)) next = local();
    const fingerprint = await journalFingerprint(next, journalId);
    if (vault.revision !== expected) throw localEdit();
    if (equivalent(local(), next)) {
      await save(lineage.parents ? { mergeParents: lineage.parents } :
        { ...lineage, revision: expected, fingerprint, lastSynced: Date.now() });
      return true;
    }
    await install(next, expected, lineage, own);
    return true;
  }
  // Save the intended parents first. The opaque marker is then written in
  // the same local transaction as the journal and survives later edits.
  async function install(next, expected, lineage, own) {
    const fingerprint = await journalFingerprint(next, journalId);
    const marker = crypto.randomUUID();
    await save({ applying: { marker, lineage, fingerprint }, ...(own ? {} : spare(next)) });
    await verify();
    await store.update(value => {
      signal.throwIfAborted();
      if (vault.revision !== expected || !protectsDraft(value, next)) throw localEdit();
      Object.assign(value, next, { draft: value.draft });
    }, signal, { syncMarker: marker });
    if (vault.syncMarker !== marker) {
      throw new JournalSyncError('STORAGE', 'Could not confirm the journal version in browser storage.');
    }
    onRemoteChange(own);
    // The person can delete one of these before sync finishes.
    await save({ sent: [...new Set([...(state.sent ?? []), ...photoKeys(next)])] });
    await finishApply();
  }
  await store.settled();
  await verify();
  await finishApply();
  async function inspectDrive(pin) {
    const pins = [state.head, state.equivalentHead, ...(state.mergeParents ?? []), pin];
    for (const record of state.superseded ?? []) {
      const found = await api.journalFile(record.id);
      if (found) {
        checkVersion(found, record);
        pins.push(record.id);
      }
    }
    const lineage = new Map(state.head && state.seen ? [[shortId(state.head), state.seen]] : []);
    const graph = await journalGraph(api, journalId, pins, { lineage });
    signal.throwIfAborted();
    const files = [...graph.files.values()];
    if (!state.readable && files.some(file => file.linked)) {
      // The person chose ordinary photos for this journal on another device.
      await save({ readable: true, notices: addNotice(state.notices, { kind: 'ordinary', waiting: true }) });
    }
    const bytes = files.reduce((total, file) => total + file.size + (file.replacement?.size ?? 0), 0);
    const old = replacedVersions(graph, state.head);
    onInventory({ count: graph.files.size, bytes, old: { count: old.length, bytes: old.reduce((total, file) => total + file.size, 0) } });
    return graph;
  }
  if (!rotating() && !checkRemote && store.get().draft && !state.pending && !state.trash?.length && !state.mergeParents && !state.superseded?.length &&
      (!canUpload() || state.fingerprint === await journalFingerprint(local(), journalId))) return { kind: 'draft' };
  // Someone deleted this whole journal on another device. Read that first, so
  // nothing is written there again. The copy here waits for the person.
  const [erased] = await api.listErased?.(journalId) ?? [];
  if (erased) {
    await verifySettings();
    if (!state.erased) await save({ erased: { at: erased.at } });
    // The other device can have stopped halfway, and this one can have sent
    // something at the same moment. Finish it once.
    if (!state.erased.swept) {
      const keys = [...photoKeys(store.get()), ...await knownPhotos()];
      // Someone can save the journal there again meanwhile. Look now and then.
      let checked = Date.now();
      const guard = async () => {
        await verifySettings();
        if (Date.now() - checked < 2000) return;
        checked = Date.now();
        if (!(await api.listErased(journalId)).length) throw new JournalSyncError('CHECKPOINT_CHANGED', 'This journal is in Google Drive again.');
      };
      await eraseInDrive({ api, journalId, keys, note: false, guard, report: progress,
        openIndex: async record => vault.indexRows(await api.downloadJournal(record)) });
      await save({ erased: { ...state.erased, swept: true } });
    }
    return { kind: 'erased', at: erased.at };
  }
  // After access ended, a new sign-in may no longer show the app its earlier
  // files, and so not that note either. If nothing of this journal is there,
  // ask instead of saving it all again.
  if ((state.unchecked || state.erased?.unseen) && state.head && api.fileSeen && !(await api.journalFiles(journalId)).versions.length &&
      !await api.fileSeen(state.head) && !await api.fileSeen(state.publisherId)) {
    await verifySettings();
    if (!state.erased?.unseen) await save({ erased: { at: null, swept: true, unseen: true } });
    return { kind: 'erased', at: null, unseen: true };
  }
  if (state.erased || state.unchecked) await save({ erased: null, unchecked: false });
  // Find the folder in Drive, or make it if there is none.
  if (api.checkFolder) {
    progress('Checking your Drive folder…');
    const folder = await api.checkFolder({ known: state.publisherId, journalId });
    const news = state.head && (folder.restored ? 'restored' : folder.replaced && 'folder');
    if (folder.id !== state.publisherId || news) {
      await verify();
      await save({ publisherId: folder.id, ...(news ? { notices: addNotice(state.notices, { kind: news, waiting: true }) } : {}) });
    }
  }
  progress('Checking for journal changes…');
  // A lost reply can hide a committed parent from the listing. Check the
  // reserved ID before deciding whether the pending bytes are still needed.
  let pending = state.pending;
  const known = pending && await api.journalFile(pending.record.id);
  if (known) checkVersion(known, pending.record);
  graph = await inspectDrive(known?.id);
  // Account for a successful upload before any password mismatch can
  // pause sync. Its child may already use another device's new password.
  if (pending && graph.files.has(pending.record.id)) {
    await acknowledge(graph.files.get(pending.record.id));
    pending = null;
  }
  // The other copy of the same content takes over when one of them is gone.
  if (state.head && !graph.files.has(state.head) && graph.files.has(state.equivalentHead)) {
    await save({ head: state.equivalentHead, equivalentHead: null });
  }
  const before = new Set(state.head && !graph.files.has(state.head) ? graph.ancestors(state.head) : []);
  // A manually restored backup can already be an exact Drive version.
  if (!state.head && !pending && !state.mergeParents && !state.superseded?.length && !rotating()) {
    const revision = vault.revision;
    const match = [...graph.files.values()].find(record => record.revision === revision);
    if (match && equivalent(local(), await read(match))) {
      if (vault.revision !== revision) throw localEdit();
      await save({ head: match.id, revision, fingerprint: await journalFingerprint(store.get(), journalId) });
    }
  }
  // Authenticate new heads before sending offline edits. A different device
  // may have changed the password since this writer last saw Drive.
  if (rotating() && state.head !== vault.passwordChange.parent) {
    throw new JournalSyncError('PASSWORD_CHANGE', 'The Drive parent changed. Keep this browser and check the journal before syncing.');
  }
  if (pending || state.mergeParents || state.superseded?.length || vault.revision !== state.revision || lost() || rotating()) {
    for (const head of graph.heads) {
      if (head.id === state.head || head.id === state.equivalentHead || before.has(shortId(head.id))) continue;
      try {
        await read(head);
      } catch (error) {
        if (error.code !== 'AUTH') throw error;
        // Keep an uncertain upload in the normal supersession chain. Never
        // retry its old-password bytes after the user adopts the new key.
        if (pending && (pending.dispatched === false || (state.superseded?.length ?? 0) < replacementLimit)) {
          const superseded = [...(state.superseded ?? [])];
          if (pending.dispatched !== false) superseded.push(pending.record);
          await save({pending:null, superseded});
        }
        if (!state.head) throw new JournalSyncError('PASSWORD_CHANGE',
          'No matching Drive version was found. Keep this journal and download a backup before opening the Drive copy separately.');
        if (rotating()) throw new JournalSyncError('PASSWORD_CHANGE',
          'Drive changed during the password update. Keep both passwords and a backup. Choose Use latest Drive password in Journal access, sync, then change it again.');
        throw error;
      }
    }
  }
  if (pending) {
    const { record } = pending;
    if ((state.readable && !record.linked) || !await pendingMatches() ||
        !equivalent(replacementIds(record), (state.superseded ?? []).map(item => item.id))) {
      // A pending correction can cover only the first of several
      // uncertain writes. Never retry a partial correction, even if the
      // journal content itself is unchanged.
      if (pending.dispatched === false) {
        // No write was started. Retain the original ancestry for the next edit.
        await save({ pending: null });
      } else {
        // A 404 cannot disprove a timed-out commit. Preserve the actual
        // parents and publish a replacement even if we reverted to the base.
        // Leave the last reservation intact on overflow so a later confirmed
        // reply can retire its predecessors and let the deletion proceed.
        let superseded = state.superseded ?? [];
        let mergeParents = state.mergeParents;
        if (superseded.length >= replacementLimit) {
          // A prior reservation that is now durably visible can become a
          // required parent. Keep every other uncertain ID optional. The
          // parent must be an exact upload from this journal and carry the
          // original ancestry so unrelated remote edits stay independent.
          const base = mergeParents ?? [state.head, state.equivalentHead].filter(Boolean);
          const confirmed = superseded.findLast(item => {
            const visible = graph.files.get(item.id);
            if (!visible) return false;
            checkVersion(visible, item);
            const history = graph.ancestors(item.id);
            return base.every(id => history.has(shortId(id)));
          });
          if (!confirmed) throw tooManyWrites();
          mergeParents = [confirmed.id];
          // The required parent already lists these reservations, including
          // any that might arrive later. Repeating them here could prevent
          // recovery if this replacement also loses its reply.
          const covered = new Set([confirmed.id, ...replacementIds(confirmed)]);
          superseded = superseded.filter(item => !covered.has(item.id));
        }
        await save({ pending: null, mergeParents, superseded: [...superseded, record] });
      }
    } else {
      await publishPending();
      graph = await inspectDrive();
    }
  }
  if (state.mergeParents || state.superseded?.length) {
    if (resolve) throw localEdit();
    if (!canUpload()) return { kind: 'draft' };
    const parents = state.mergeParents ?? [state.head, state.equivalentHead].filter(Boolean);
    await upload(parents, vault.revision);
    return { kind: 'again' };
  }
  let revision = vault.revision;

  if (!rotating() && revision !== state.revision) {
    if (resolve) throw localEdit();
    // Saving and then discarding a draft changes the local vault revision,
    // even when the committed journal is exactly equal to its Drive base.
    const signature = await journalFingerprint(store.get(), journalId);
    const base = graph.files.get(state.head);
    if (state.head && (state.fingerprint ? signature === state.fingerprint :
        base && equivalent(local(), await read(base, true)))) {
      if (vault.revision !== revision) throw localEdit();
      await save({ revision, fingerprint: signature });
    }
  }
  // The last version of this device was deleted in Drive. Follow a version
  // that came after it, or save the whole journal from this device again.
  const orphan = lost() && !graph.heads.some(follows);
  if (orphan && !resolve && await followDeletion(revision)) return { kind: 'again' };
  if (rotating() || revision !== state.revision || state.republish || orphan) {
    if (resolve) throw localEdit();
    if (!canUpload()) return { kind: 'draft' };
    // Save offline edits against their actual base, including deletions. Other
    // heads remain available even if automatic reconciliation stops.
    const parents = [state.head, state.equivalentHead].filter(Boolean);
    await upload(parents, revision);
    graph = await inspectDrive();
    revision = vault.revision;
  }
  if (revision !== state.revision) throw localEdit();

  let { heads } = graph;
  if (heads.length === 1) {
    if (resolve) throw localEdit();
    const [tip] = heads;
    if (tip.id === state.head && state.readable && !tip.linked) {
      await upload([tip.id], revision);
      return {kind:'again'};
    }
    if (tip.id === state.head) return synced();
    const next = await read(tip);
    const applied = await apply(next, revision, { head: tip.id, equivalentHead: null });
    if (!applied) return { kind: 'draft' };
    if (state.readable && !tip.linked) return {kind:'again'};
    if (kept.length) {
      await save({ republish: true });
      return { kind: 'again' };
    }
    links = undefined;
    return synced();
  }

  if (!canUpload()) return { kind: 'draft' };
  // The version of this device comes first. If other devices went on from it,
  // continue with one of theirs.
  const rank = head => Number(head.id === state.head) * 2 + Number(follows(head));
  heads = [...heads].sort((a, b) => rank(b) - rank(a));
  const [a, ...others] = heads;
  const held = a.id === state.head;
  const versions = heads.map(head => head.id).join(' ');
  if (resolve && (!held || resolve.versions !== versions || resolve.revision !== revision)) throw localEdit();
  // Nothing changed since the person was asked. Do not download it again.
  if (!resolve && asked?.versions === versions && asked.revision === revision) return asked;
  const left = held ? local() : await read(a);
  let question;
  for (const b of others) {
    const right = await read(b);
    const { base, remembered } = commonBase(graph, a.id, b.id, state.base?.head);
    const equal = equivalent(left, right);
    const newer = a.created - b.created || a.id.localeCompare(b.id);
    const choices = resolve?.parent === b.id ? resolve.choices : {};
    const from = !equal && (base ? await read(base, true) : remembered && await recall(right));
    const { journal: next, conflicts } = mergeJournals(!equal && await withTakeovers(a, b, base, from),
      left, right, { newer: newer > 0 ? 'left' : 'right', choices, originals: await originalsFor(right, choices) });
    if (vault.revision !== revision) throw localEdit();
    if (conflicts.length) {
      if (!held) {
        const applied = await apply(left, revision, { head: a.id, equivalentHead: null });
        return { kind: applied ? 'again' : 'draft' };
      }
      // Take over everything else now, as an ordinary change on this device.
      // Its version of the open check-ins stays until the person answers.
      // Stop when the same state comes round again and again. Two devices
      // could otherwise hand each other a deletion without end.
      const mark = journal => journalFingerprint(unordered(normalized(journal)), journalId);
      const taken = state.taken ?? [await mark(left)], now = await mark(next);
      if (!equivalent(left, next) && taken.filter(item => item === now).length <= returnLimit) {
        if (!protectsDraft(store.get(), next)) return { kind: 'draft' };
        // The next version says what came from the other one. Save that with
        // the change itself. Alone it would make new check-ins look deleted.
        const took = [...state.took ?? [], { version: shortId(b.id), open: conflicts.map(({ id }) => id.slice(0, 8)) }];
        await install(await fill(next), revision, { took, taken: [...taken, now].slice(-takenLimit) });
        return { kind: 'again' };
      }
      question ??= { kind: 'conflict', revision, versions, parent: b.id, checkIns: conflicts, at: b.created };
      continue;
    }
    const parents = [a.id, b.id];
    if (equal && heads.length === 2) {
      // Two devices may independently produce the same merge. Keep both as
      // parents of the next real edit rather than uploading another full copy.
      const [head, equivalentHead] = [...parents].sort();
      const applied = await apply(next, revision, { head, equivalentHead });
      if (!applied) return { kind: 'draft' };
      return synced();
    }
    const applied = await apply(next, revision, { parents });
    if (!applied || !canUpload()) return { kind: 'draft' };
    // An answer starts from a newer shared version, so count from here.
    if (resolve && state.taken) await save({ taken: null });
    await upload(state.mergeParents, vault.revision);
    // Another device may have published while this merge was transferring.
    return { kind: 'again' };
  }
  return question;
}
