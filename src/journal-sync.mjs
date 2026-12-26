import { moveOldCopies } from './backup-cleanup.mjs';
import { downloadVersion as expandedVersion, fetchPicture, pictures, unavailable } from './linked-photos.mjs';
import { isMissing, photoIdentity, setDeletedInDrive } from './photo-copies.mjs';
import { accountJournals, eraseAccount, eraseInDrive, photoKeys } from './drive-erase.mjs';
import { createCloud, CloudError } from './cloud.mjs';
import { SyncError } from './photo-sync.mjs';
import { changeJournalPassword } from './password-change.mjs';
import { reconcileJournal, rememberedPhotos, savePictures } from './journal-sync-engine.mjs';
import { createPhotoLoader } from './photo-loader.mjs';
import { addNotice, checkpoint, initialCheckpoint, JournalSyncError, withSyncSettings } from './journal-sync-state.mjs';

const pollInterval = 60_000;
// Someone waits for a journal that another device still has to save again.
const waitingInterval = 15_000;
const editDelay = 8000;
const retryDelays = [15_000, 60_000, 180_000];
// After those, keep trying for as long as the journal is on screen.
const steadyRetry = 300_000;
const minute = 60_000;
// A change or a return to the app tries sooner, but never in quick succession.
const retrySpacing = 30_000;
// Only the person can solve these. Try again when something changes.
const needsPerson = ['AUTH', 'PASSWORD_CHANGE', 'TOO_LARGE', 'ACCOUNT'];
const maxFollowUps = 8;
const clockText = time => new Date(time).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const noOp = () => {};
const availability = () => globalThis.navigator?.onLine !== false;
const stopMessage = 'Drive transfer stopped. You can reconnect to check its progress.';

export function createJournalSync({
  vault, store, drive, signal, notify = noOp, onRemoteChange = noOp, onPictures = noOp, newSignIn = false,
  persistence = checkpoint(vault.storageId ?? vault.journalId), connect = createCloud, measure, encode,
}) {
  const storageId = vault.storageId ?? vault.journalId;
  const lifetime = new AbortController();
  const active = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
  const listeners = new Set();
  let stale = false, pauseError = false, changingPassword = false;
  let state, inventory, result = { kind: 'loading' }, job, photoJob, photoStatus = '', queued = false;
  let timer, expiry, editedAt = 0, configuring = false;
  let putting = false, question = null;
  // A picture that arrives is no edit. A question from before it stays valid.
  const revisions = new Map();
  const upToDate = item => {
    while (item && revisions.has(item.revision)) item = { ...item, revision: revisions.get(item.revision) };
    return item;
  };
  let failures = 0, retryAt = 0, notBefore = 0, followUps = 0, unanswered = false, stuck = false, moving = '';
  const channel = typeof BroadcastChannel === 'function' ?
    new BroadcastChannel('hair-stills-sync-settings-' + storageId) : null;
  let connectionController = new AbortController();
  let journalController = new AbortController();

  function pendingResult() {
    if (pauseError) return { kind: 'error', text: 'Stopped here. Pause could not be saved. Retry before leaving this browser.' };
    if (state?.erasing) return { kind: 'erasing' };
    if (!state?.enabled) return { kind: 'off' };
    if (state.erased) return { kind: 'erased', at: state.erased.at, unseen: state.erased.unseen };
    if (!availability()) return { kind: 'offline' };
    if (!drive.connection || drive.connection.accountId !== state.accountId) return unanswered ? { kind: 'unanswered', text: unanswered } : { kind: 'reconnect' };
    if (store.get().draft && !vault.committedBackup) return { kind: 'draft' };
    return { kind: 'waiting' };
  }
  const restored = () => state?.notices?.some(item => item.kind === 'restored');
  function hasLocalChanges() {
    return Boolean(state?.enabled && vault.revision !== state.revision);
  }
  function statusText() {
    if (stale) return 'Journal changed. Lock and reopen before syncing.';
    let text = journalStatus(result, !store.get().sessions.length);
    if (result.kind === 'error') {
      if (!/safe (?:on this device|here)/.test(text)) text += ' Your photos and notes are safe on this device.';
      if (result.tried) text += ' Last try: ' + clockText(result.tried) + '.';
    }
    if (state?.enabled && state.lastSynced && (result.kind === 'busy' ||
        hasLocalChanges() && ['waiting', 'error', 'reconnect', 'offline', 'unanswered'].includes(result.kind))) {
      text += ' Last backup: ' + new Date(state.lastSynced).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) + '.';
    }
    return result.kind === 'busy' && queued && hasLocalChanges() ?
      text + ' More local changes are pending.' : text;
  }

  function emit() {
    if (active.aborted) return;
    setDeletedInDrive([...(state?.gone ?? []), ...(state?.left ?? [])]);
    for (const listener of listeners) listener();
  }
  function set(next) {
    result = next;
    emit();
  }
  function subscribe(listener, pageSignal) {
    if (pageSignal?.aborted || active.aborted) return noOp;
    listeners.add(listener);
    listener();
    const remove = () => listeners.delete(listener);
    pageSignal?.addEventListener('abort', remove, { once: true });
    return remove;
  }
  function resetRetries() {
    failures = retryAt = notBefore = followUps = 0;
    stuck = false;
  }
  // soon: the person changed something or came back, so do not wait for the
  // full delay. Bursts of these events still share one attempt.
  function schedule(delay = 0, soon = false) {
    clearTimeout(timer);
    if (stale || pauseError || active.aborted) return;
    const earliest = soon ? Math.min(notBefore, retryAt || Infinity) : retryAt;
    timer = setTimeout(() => { void runNow(); }, Math.max(delay, earliest - Date.now()));
  }
  function failed(error) {
    const wait = retryDelays[failures++] ?? steadyRetry;
    const limited = error?.status === 429;
    notBefore = Date.now() + (limited ? 2 * minute : retrySpacing);
    const personal = needsPerson.includes(error?.code);
    stuck = personal || failures > 2;
    retryAt = personal ? 0 : Date.now() + Math.max(wait, limited ? 2 * minute : 0);
  }
  function startExpiry() {
    clearTimeout(expiry);
    const account = drive.connection;
    if (account) expiry = setTimeout(() => {
      if (drive.connection === account) disconnect();
    }, Math.max(0, account.expires - Date.now()));
  }
  function disconnect() {
    clearTimeout(expiry);
    clearTimeout(timer);
    connectionController.abort();
    connectionController = new AbortController();
    drive.connection = null;
    inventory = undefined;
    set(pendingResult());
  }
  // After a new sign-in Google may no longer show what the app saved before.
  // Remember that until a sync has looked, also across reloads and renewals.
  async function doubt() {
    if (!state?.head || state.unchecked) return;
    try { await remember(({ head, unchecked }) => head && !unchecked ? { unchecked: true } : null); }
    catch (error) {
      if (error?.code !== 'CHECKPOINT_CHANGED') throw error;
      return doubt(state = await persistence.read());
    }
  }
  async function connected(account, guard) {
    active.throwIfAborted();
    await ready;
    const latest = await persistence.read();
    active.throwIfAborted();
    // Renewal must not race a pause, transfer or explicit disconnection.
    if (guard && (!latest?.enabled || pauseError || configuring || changingPassword || job || photoJob ||
        account.expires <= Date.now() || !guard())) throw new DOMException('Connection changed.', 'AbortError');
    state = latest;
    if (stale) throw new JournalSyncError('CONFLICT', statusText());
    if (state?.enabled && state.accountId !== account.accountId) {
      throw new JournalSyncError('ACCOUNT', 'Choose the Google account you originally used for journal sync.');
    }
    if (!guard) await doubt();
    connectionController.abort();
    connectionController = new AbortController();
    if (drive.connection?.accountId !== account.accountId) inventory = undefined;
    drive.connection = account;
    startExpiry();
    resetRetries();
    set(pendingResult());
    photos.wake();
    if (state?.enabled) schedule();
  }

  const returned = () => ({ erased: null, unchecked: false, apart: false, returning: false, noted: null, trash: [],
    restore: [...pictures(store.get())].map(({ photo }) => photoIdentity(photo)) });
  async function configure(enabled, consent = active, readable = false) {
    active.throwIfAborted();
    consent.throwIfAborted();
    if (configuring) throw new JournalSyncError('BUSY', 'Wait for the current sync choice to finish.');
    // Turning sync on requires a live view and the original connection.
    // An explicit stop survives navigation and releases no journal content.
    const current = drive.connection;
    const pending = enabled ? AbortSignal.any([active, consent, connectionController.signal]) :
      new AbortController().signal;
    function checkChoice() {
      pending.throwIfAborted();
      if (enabled && (stale || !current?.accountId || drive.connection !== current ||
          !Number.isFinite(current.expires) || current.expires <= Date.now())) {
        throw new JournalSyncError('ACCOUNT', 'Reopen the journal and reconnect your account first.');
      }
    }
    configuring = true;
    try {
      if (!enabled) {
        clearTimeout(timer);
        journalController.abort();
        journalController = new AbortController();
      }
      await ready;
      checkChoice();
      let folder;
      if (enabled) {
        if (state && state.accountId !== current.accountId) {
          throw new JournalSyncError('ACCOUNT', 'Reconnect the Google account this journal used before.');
        }
        const api = connect(current.token, pending);
        folder = await api.checkFolder({ known: state?.publisherId, journalId: vault.journalId });
        // Someone deleted this journal in Drive and kept it here. Now they want it there again.
        if (state?.erased || state?.returning) await api.forgetErased(vault.journalId);
        checkChoice();
      }
      await withSyncSettings(storageId, pending, async () => {
        const previous = await persistence.read();
        checkChoice();
        if (enabled && previous && previous.accountId !== current.accountId) {
          throw new JournalSyncError('ACCOUNT', 'Reconnect the Google account this journal used before.');
        }
        if (previous || enabled) {
          const next = previous ? { ...previous, enabled, taken: null } : initialCheckpoint(current.accountId);
          if (enabled && (previous?.erased || previous?.returning)) Object.assign(next, returned());
          if (enabled) {
            next.publisherId = folder.id;
            const news = previous?.head && (folder.restored ? 'restored' : folder.replaced && 'folder');
            if (news) next.notices = addNotice(next.notices, { kind: news, waiting: true });
          }
          if (enabled && readable) {
            next.readable = true;
          }
          state = await persistence.write(previous, next, pending, checkChoice);
        }
      });
      pauseError = false;
      if (active.aborted) return;
      channel?.postMessage('configuration changed');
      resetRetries();
      set(pendingResult());
    } catch (error) {
      if (!enabled) {
        pauseError = true;
        set(pendingResult());
        if (!active.aborted) notify(pendingResult().text);
      }
      throw error;
    } finally {
      configuring = false;
      if (state?.enabled && !pauseError) changedSoon();
    }
  }
  function changed() {
    if (!state?.enabled) return;
    editedAt = Date.now();
    if (job) queued = true;
    // A backup that has stopped keeps saying so until it works again.
    if (failures || result.kind === 'conflict') emit();
    else set(pendingResult());
    if (drive.connection && !job && !photoJob) schedule(editDelay, true);
  }
  function resume() {
    if (!globalThis.document?.hidden) changedSoon();
  }
  function changedSoon() {
    if (state?.enabled && drive.connection && !photoJob) schedule(Math.max(0, editedAt + editDelay - Date.now()), true);
  }
  function online() {
    if (!failures) set(pendingResult());
    changedSoon();
  }
  async function reloadConsent() {
    journalController.abort();
    try {
      await job;
      const updated = await persistence.read();
      if (active.aborted) return;
      state = updated;
      journalController = new AbortController();
      resetRetries();
      set(pendingResult());
      changedSoon();
    } catch {
      set({ kind: 'error', text: 'Could not read journal sync settings. Open Drive sync to retry.' });
    }
  }
  if (channel) channel.onmessage = () => { void reloadConsent(); };
  async function runNow(resolution) {
    if (stale) return;
    await ready;
    if (active.aborted || configuring || changingPassword || stale || pauseError) return;
    clearTimeout(timer);
    if (job) {
      // An answer must not get lost behind a check that is already running.
      if (resolution) return job.then(() => runNow(resolution));
      queued = true;
      return job;
    }

    const account = drive.connection;
    retryAt = 0;
    const operation = AbortSignal.any([active, connectionController.signal, journalController.signal]);
    async function work() {
      try {
        state = await persistence.read();
        operation.throwIfAborted();
        if (state?.erasing) return set({ kind: 'erasing' });
        if (!state?.enabled) return set({ kind: 'off' });
        if (!account || account.expires <= Date.now() || state.accountId !== account.accountId) {
          return set({ kind: 'reconnect' });
        }
        if (!availability()) return set({ kind: 'offline' });
        if (photoJob && !resolution) return set({ kind: 'waiting' });
        set({ kind: 'busy', text: 'Checking for journal changes…' });
        if (state.returning) {
          await connect(account.token, operation).forgetErased(vault.journalId);
          state = await persistence.write(state, { ...state, ...returned() }, operation);
        }
        const step = await reconcileJournal({

          vault, store, measure, encode, reservePhoto: reserveFor(account, operation), api: connect(account.token, operation), persistence, state, signal: operation,
          progress: text => set({ kind: 'busy', text }), onRemoteChange, resolve: upToDate(resolution), asked: upToDate(question), checkRemote: true,
          onInventory: summary => { inventory = summary; emit(); },
        });
        operation.throwIfAborted();
        state = await persistence.read();
        operation.throwIfAborted();
        if (step.kind === 'again' || (step.kind === 'synced' && hasLocalChanges())) {
          queued = true;
          set(pendingResult());
        } else {
          resetRetries();
          // Photos that were in Trash with their folder can be read again.
          if (restored()) photos.tryAgain();
          question = step.kind === 'conflict' ? step : null;
          set(step);
        }
      } catch (error) {
        if (operation.aborted) return;
        if (error?.reconnect) {
          if (drive.connection === account) disconnect();
        } else if (error?.code === 'LOCAL_EDIT') {
          queued = true;
          set(pendingResult());
        } else if (error?.code === 'CHECKPOINT_CHANGED') {
          state = await persistence.read();
          operation.throwIfAborted();
          set(pendingResult());
          queued = Boolean(state?.enabled);
        } else {
          queued = false;
          failed(error);
          const message = error.code === 'AUTH' ?
            'Drive needs a different journal password. In Settings → Journal access, choose Use latest Drive password.' :
            driveError(error, 'Could not sync the journal. Check your connection.');
          set({ kind: 'error', tried: Date.now(), text: retryAt ? message + ' Hair Stills keeps trying by itself.' : message });
        }
      }
    }

    const locks = globalThis.navigator?.locks;
    if (state?.enabled && result.kind === 'synced') set(pendingResult());
    job = Promise.resolve().then(async () => {
      try {
        if (locks) await locks.request('hair-stills-journal-' + vault.journalId, { signal: operation }, work);
        else await work();
      } catch (error) {
        if (!operation.aborted) {
          failed(error);
          set({ kind: 'error', tried: Date.now(), text: driveError(error, 'Sync could not start. Hair Stills keeps trying by itself.') });
        }
      } finally {
        job = null;
        const again = queued;
        queued = false;
        if (!operation.aborted && state?.enabled && drive.connection) {
          if (again && ++followUps > maxFollowUps) {
            followUps = 0;
            failed();
            set({ kind: 'error', tried: Date.now(), text: 'Your journal keeps changing on several devices. Hair Stills tries again in a moment.' });
            if (!globalThis.document?.hidden) schedule();
          } else if (!photoJob && !globalThis.document?.hidden) {
            if (retryAt) schedule();
            else if (again) schedule(Math.max(150, editedAt + editDelay - Date.now()));
            else if (['synced', 'conflict', 'erased'].includes(result.kind)) {
              const waits = !store.get().sessions.length && state.notices?.some(item => item.kind === 'empty');
              schedule(waits ? waitingInterval : pollInterval);
            }
          }
        }
        emit();
        photos.refresh();
      }
    });
    emit();
    return job;
  }

  const photos = createPhotoLoader({
    store, storageId, signal: active,
    account: () => drive.connection && drive.connection.accountId === state?.accountId && drive.connection.expires > Date.now() ? drive.connection : null,
    connect: account => connect(account.token, AbortSignal.any([active, connectionController.signal])),
    disconnect: account => { if (drive.connection === account) disconnect(); },
    check: changedSoon, automatic: () => Boolean(state?.enabled),
    // Never beside a sync. Both describe this journal in the same checkpoint.
    async commit(changes, allowed) {
      while (job) await job;
      const idle = () => allowed() && !stale && !photoJob && !configuring && !changingPassword && !active.aborted;
      if (!idle()) return false;
      const operation = AbortSignal.any([active, connectionController.signal]);
      const work = () => savePictures({ vault, store, persistence, changes, signal: active, allowed,
        onSaved: (before, now) => revisions.set(before, now) });
      const locks = globalThis.navigator?.locks;
      let done = false;
      job = (async () => {
        try {
          done = await (locks ? locks.request('hair-stills-journal-' + vault.journalId, { signal: operation }, work) : work());
          if (done) onPictures();
        } catch { /* The pictures stay on screen. The next try keeps them. */ }
        finally {
          state = await persistence.read().catch(() => state);
          job = null;
          const again = queued;
          queued = false;
          if (again) changedSoon();
          emit();
        }
      })();
      await job;
      return done;
    },
  });

  function run(resolution) {
    if (!job) resetRetries();
    return runNow(resolution);
  }

  async function remember(change) {
    const latest = await persistence.read();
    const next = latest && change(latest);
    if (!next) return;
    state = await persistence.write(latest, { ...latest, ...next });
    emit();
    if (job) queued = true;
  }
  const dismissNotices = () => remember(latest => latest.notices?.length ? { notices: [] } : null);

  // One question for a journal that still syncs encrypted photos.
  async function useOrdinaryPhotos() {
    if (!drive.connection || configuring) return;
    // Look first whether Drive still shows this journal.
    if (state?.unchecked) await run();
    if (state?.unchecked || state?.erased) return;
    await configure(true, active, true);
    return run();
  }
  async function keepEncryptedPhotos() {
    await remember(() => ({ keepsEncrypted: true }));
    notify('Your photos stay encrypted in Google Drive. You can change this on the Drive sync page.');
  }

  // A photo was deleted in Drive. Without a yes it stays deleted there.
  async function leaveDeleted() {
    await remember(({ gone = [], left = [] }) => ({ gone: [], left: [...left, ...gone], republish: true }));
    notify('Left deleted. Your other devices will not ask again. Drive Trash can keep the photo for up to 30 days.');
    changedSoon();
  }
  async function restoreDeleted() {
    const account = drive.connection, gone = state?.gone ?? [];
    if (!account || job || putting || !gone.length) return;
    putting = true;
    emit();
    try {
      const api = connect(account.token, AbortSignal.any([active, connectionController.signal]));
      for (const { photo } of pictures(store.get())) {
        if (!gone.includes(photoIdentity(photo)) || !photo.remote?.fileId) continue;
        // The original is best. If it is not in Trash, this device sends its copy.
        try { await api.putBack(photo.remote.fileId); }
        catch (error) { if (error.code !== 'RESTORE_REFUSED') throw error; }
      }
      await remember(latest => ({ gone: [], restore: [...(latest.restore ?? []), ...gone] }));
      notify('Saving to Google Drive again…');
    } catch (error) {
      if (active.aborted) return;
      if (error?.reconnect && drive.connection === account) return disconnect();
      notify(driveError(error, 'Could not save the photo again. Try again.'));
      return;
    } finally {
      putting = false;
      emit();
    }
    return run();
  }

  async function changePassword(options) {
    await ready;
    if (job || photoJob || configuring || changingPassword) {
      throw new JournalSyncError('PASSWORD_CHANGE', 'Wait for sync or the current transfer to finish and try again.');
    }
    const expected = state;
    changingPassword = true;
    const operation = AbortSignal.any([active, options.signal, connectionController.signal, journalController.signal]);
    let outcome;
    try {
      const check = () => {
        operation.throwIfAborted();
        if (stale || pauseError || configuring || job || photoJob) {
          throw new JournalSyncError('PASSWORD_CHANGE', 'Reopen this journal and check sync before changing the password.');
        }
      };
      await store.settled();
      check();
      const rotate = () => changeJournalPassword({vault, persistence, drive, connect, signal:operation, options, check, expected});
      const locks = globalThis.navigator?.locks;
      if (state?.enabled && !locks) throw new JournalSyncError('PASSWORD_CHANGE', 'Use a browser that supports coordinated Drive sync.');
      outcome = locks ? await locks.request('hair-stills-journal-' + vault.journalId, {signal:operation}, rotate) : await rotate();
    } finally {
      changingPassword = false;
      if (!active.aborted && state?.enabled) schedule(pollInterval);
    }
    if (!active.aborted) channel?.postMessage('configuration changed');
    if (!state?.enabled) return {...outcome, pending:false, synced:false};
    // The local commit is durable. A network error from here on must never
    // suggest that the old password is still active in this browser.
    try {
      await run();
    } catch { /* The normal sync controls can retry from the saved parent. */ }
    const synced = !active.aborted && result.kind === 'synced' && !hasLocalChanges();
    return {...outcome, pending:!synced, synced};
  }

  function reserveFor(account, pending) {
    // used names a reservation whose file was deleted. It needs a new one.
    return async function reservePhoto(photoId, generate, used) {
      const saved = checkpoint('photo:' + storageId + ':' + account.accountId + ':' + photoId);
      const entry = await saved.read();
      pending.throwIfAborted();
      if (entry && entry.id !== used) return entry.id;
      const id = await generate();
      try {
        const next = await saved.write(entry, { id }, pending);
        return next.id;
      } catch (error) {
        if (error?.code !== 'CHECKPOINT_CHANGED') throw error;
        return (await saved.read()).id;
      }
    };
  }

  // A deleted check-in takes its pictures in Drive with it. keep leaves these there.
  async function keepPictures(ids, keep) {
    for (let tries = 3; ; tries--) {
      try {
        return await remember(({ spared = [] }) => {
          const next = keep ? [...new Set([...spared, ...ids])] : spared.filter(id => !ids.includes(id));
          return next.length === spared.length ? null : { spared: next };
        });
      } catch (error) {
        // Sync saved its own progress at the same moment.
        if (error?.code !== 'CHECKPOINT_CHANGED' || !tries) throw error;
      }
    }
  }

  // Runs alone, without any sync beside it, in every tab.
  async function exclusively(action) {
    await ready;
    if (configuring || changingPassword || photoJob || stale) throw new JournalSyncError('BUSY', 'Wait for the current transfer to finish. Then try again.');
    configuring = true;
    clearTimeout(timer);
    emit();
    try {
      journalController.abort();
      journalController = new AbortController();
      while (job) await job;
      const operation = AbortSignal.any([active, connectionController.signal]);
      const work = async () => {
        await store.settled();
        await vault.assertCurrent();
        state = await persistence.read();
        return action(operation);
      };
      const locks = globalThis.navigator?.locks;
      return await (locks ? locks.request('hair-stills-journal-' + vault.journalId, { signal: operation }, work) : work());
    } finally {
      configuring = false;
      if (!active.aborted) {
        set(pendingResult());
        changedSoon();
      }
    }
  }
  function signedIn() {
    const account = drive.connection;
    if (!account || account.expires <= Date.now()) throw new JournalSyncError('CONNECT', 'Connect Google Drive first.');
    if (state && state.accountId !== account.accountId) throw new JournalSyncError('ACCOUNT', 'Connect the Google account this journal uses.');
    return account;
  }
  const allPhotos = async () => [...new Set([...photoKeys(store.get()), ...await rememberedPhotos(vault, state),
    ...(state?.trash ?? []).map(({ key }) => key)])];

  // Moves this journal in Drive to Trash. The note for other devices comes
  // first, and it says so here before anything starts, so it can go on later.
  // confirmed: the other journals in this account that go as well.
  async function eraseDrive(report = noOp, confirmed = null) {
    await ready;
    const account = signedIn();
    try {
      return await exclusively(async operation => {
        const saved = state ?? { ...initialCheckpoint(account.accountId), enabled: false };
        state = await persistence.write(state, { ...saved, erasing: { at: Date.now(), ...(confirmed && { account: true }) } }, operation);
        channel?.postMessage('configuration changed');
        const api = connect(account.token, operation);
        const erase = confirmed ? eraseAccount : eraseInDrive;
        return erase({ api, journalId: vault.journalId, keys: await allPhotos(), report, confirmed,
          guard: async () => {
            operation.throwIfAborted();
            // Another tab can choose to keep the journal at any moment.
            if (!(await persistence.read())?.erasing) throw new JournalSyncError('STOPPED', 'You chose to keep this journal.');
          },
          openIndex: async record => vault.indexRows(await api.downloadJournal(record)) });
      });
    } catch (error) {
      if (error?.reconnect && drive.connection === account) disconnect();
      if (drive.connection !== account && !active.aborted) throw new JournalSyncError('CONNECT', 'Google Drive access ended. Connect it again to go on.');
      throw error;
    }
  }
  // The person keeps the journal after all. The next sync takes the note back
  // before anything reads it, and puts the photos and the journal in place.
  async function stopErasing() {
    await remember(({ erasing }) => erasing ? { erasing: null, erased: null, returning: true } : null);
    channel?.postMessage('configuration changed');
    set(pendingResult());
    changedSoon();
  }

  // Deleted in Drive, kept in this browser. Its full photos are still in Trash,
  // but not for long, so they come here first. Returns how many did not.
  async function keepHere(report = noOp, without = false) {
    await ready;
    const wanted = () => [...pictures(store.get()), ...store.get().draft ? pictures({ sessions: [store.get().draft] }) : []]
      .map(({ photo }) => photo).filter(photo => photo.remote?.preview && !isMissing(photo));
    const list = without ? [] : [...new Map(wanted().map(photo => [photoIdentity(photo), photo])).values()];
    const account = list.length ? signedIn() : null;
    try {
      return await exclusively(async operation => {
        if (!state?.erased) throw new JournalSyncError('BUSY', 'Sync changed. Try again.');
        let left = 0, count = 0;
        if (list.length) {
          const api = connect(account.token, operation);
          // An upload that never finished must not hold back the photos.
          state = await persistence.write(state, { ...state, pending: null, mergeParents: null, superseded: [], took: null }, operation);
          for (const photo of list) {
            report('Getting your full photos · ' + ++count + ' of ' + list.length);
            let found;
            try { found = await fetchPicture(api, await api.photoRow({ ...photo.remote, fromTrash: true }), { keep: true, measure }); }
            catch (error) {
              if (!unavailable(error)) throw error;
              left++;
              continue;
            }
            await savePictures({ vault, store, persistence, changes: new Map([[photoIdentity(photo), found]]), signal: operation });
          }
          onPictures();
        }
        const latest = await persistence.read();
        state = await persistence.write(latest, { ...latest, enabled: false, apart: true, notices: [], gone: [] }, operation);
        channel?.postMessage('configuration changed');
        return { left };
      });
    } catch (error) {
      if (error?.reconnect && drive.connection === account) disconnect();
      throw error;
    }
  }

  async function otherJournals() {
    const account = signedIn();
    const api = connect(account.token, AbortSignal.any([active, connectionController.signal]));
    return accountJournals(api, vault.journalId);
  }

  const keepOldCopies = () => remember(() => ({ keepsOld: true }));
  // Also reachable from the notice, so it says by itself how it went.
  async function moveOld(pending = active) {
    const report = text => { moving = text; emit(); };
    const account = drive.connection;
    if (!account || job || photoJob || changingPassword || configuring || !state?.readable ||
        result.kind !== 'synced' || !navigator.locks || stale || pauseError)
      throw new JournalSyncError('BUSY', 'Finish syncing and save or discard drafts first. Then move the older copies.');
    const expected = state;
    const operation = AbortSignal.any([pending, active, connectionController.signal, journalController.signal]);
    clearTimeout(timer);
    configuring = true;
    emit();
    try {
      return await navigator.locks.request('hair-stills-journal-' + vault.journalId, {signal:operation}, async () => {
        const api = connect(account.token, operation);
        async function verify() {
          await store.settled();
          await vault.assertCurrent();
          if (drive.connection !== account || (await persistence.read())?.stamp !== expected.stamp)
            throw new JournalSyncError('CLEANUP', 'Sync changed. Try again.');
          operation.throwIfAborted();
        }
        return moveOldCopies({vault, api, state:expected, signal:operation, verify, report, account});
      }).then(({ moved }) => {
        const text = moved ? 'Moved ' + moved + (moved === 1 ? ' older copy' : ' older copies') + ' to Google Drive Trash.' : 'No older copies left to move.';
        notify(text);
        return text;
      });
    } catch (error) {
      if (!active.aborted) notify(driveError(error, 'Could not move the older copies. Try again.'));
      throw error;
    } finally {
      configuring = false;
      moving = '';
      emit();
      if (state?.enabled) schedule(0);
    }
  }

  function photoTransfer(label, transfer) {
    if (active.aborted || photoJob || configuring) return;
    if (state?.erased || state?.erasing) return notify('This journal was deleted from Google Drive. Turn on Drive sync to save it there again.');
    const account = drive.connection;
    if (!account || account.expires <= Date.now()) return disconnect();
    const stop = new AbortController();
    const pending = AbortSignal.any([active, connectionController.signal, stop.signal]);
    photoJob = stop;
    function report(text) {
      photoStatus = text;
      emit();
    }
    async function verify() {
      pending.throwIfAborted();
      await store.settled();
      await vault.assertCurrent();
      pending.throwIfAborted();
    }
    const context = {
      get: store.get,
      assertCurrent: verify,
      readable: state?.readable,
      reservePhoto: reserveFor(account, pending),
      async update(mutator) {
        await store.update(mutator, pending);
        changed();
        onRemoteChange(true);
      },
    };
    report(label);
    return (async () => {
      try {
        const message = await transfer(context, pending, report, account);
        report(message);
      } catch (error) {
        if (active.aborted) return;
        if (error?.reconnect && drive.connection === account) disconnect();
        report(pending.aborted ? stopMessage : driveError(error, 'Could not finish the photo transfer. Refresh the photo list and retry.'));
      } finally {
        photoJob = null;
        if (!active.aborted) {
          emit();
          notify(photoStatus);
          changedSoon();
        }
      }
    })();
  }
  function close() {
    lifetime.abort();
    connectionController.abort();
    journalController.abort();
    channel?.close();
    clearTimeout(timer);
    clearTimeout(expiry);
    drive.connection = null;
    listeners.clear();
  }

  active.addEventListener('abort', close, { once: true });
  globalThis.addEventListener?.('online', online, { signal: active });
  globalThis.addEventListener?.('offline', () => set(pendingResult()), { signal: active });
  globalThis.addEventListener?.('focus', resume, { signal: active });
  globalThis.addEventListener?.('pageshow', resume, { signal: active });
  globalThis.document?.addEventListener?.('visibilitychange', resume, { signal: active });

  const ready = persistence.read().then(async saved => {
    if (active.aborted) return;
    state = saved;
    if (newSignIn && drive.connection) await doubt();
    startExpiry();
    set(pendingResult());
    photos.refresh();
    if (saved?.enabled && drive.connection) schedule();
  }, () => set({ kind: 'error', text: 'Could not read journal sync progress. Check browser storage.' }));

  function mountStatus(root, pageSignal) {
    const status = document.createElement('p');
    status.className = 'hint hm-journal-sync-status';
    status.setAttribute('role', 'status');
    root.append(status);
    const remove = subscribe(() => {
      const connected = state?.enabled && drive.connection?.accountId === state.accountId ? drive.connection.email : '';
      const text = [state?.enabled ? statusText() : '', connected, photoJob ? photoStatus : ''].filter(Boolean).join(' · ');
      status.hidden = !text;
      if (status.textContent !== text) status.textContent = text;
    }, pageSignal);
    return () => { remove(); status.remove(); };
  }

  return {
    // Google did not answer when saved access was renewed. That is no reason
    // to ask the person to sign in again.
    unanswered(value) {
      if (unanswered === value) return;
      unanswered = value;
      if (state?.enabled && !drive.connection) set(pendingResult());
    },
    invalidate() {
      if (stale) return;
      stale = true;
      disconnect();
    },
    photos, otherJournals, eraseDrive, stopErasing, keepHere, keepPictures, driveFiles: async () => ({ accountId: state?.accountId, photos: await allPhotos() }), changePassword, moveOld, keepOldCopies, useOrdinaryPhotos, keepEncryptedPhotos, leaveDeleted, restoreDeleted, changed, close, mountStatus, connected, disconnect, configure, run, subscribe, photoTransfer, dismissNotices,
    busy: () => Boolean(job || photoJob || configuring || changingPassword),
    stopPhoto: () => photoJob?.abort(),
    read: () => ({ stale, empty: !store.get().sessions.length, unsaved: hasLocalChanges(), stuck, result, question: state?.enabled ? question : null, inventory, putting, notices: state?.notices?.filter(item => !item.waiting) ?? [], readable:Boolean(state?.readable), configuring, moving,
      gone: state?.enabled && !state.erased && state.gone || [], saved: Boolean(state?.head), returning: Boolean(state?.returning), unsynced: Boolean(state && vault.revision !== state.revision), erased: state?.erased ?? null, erasing: Boolean(state?.erasing), erasingAccount: Boolean(state?.erasing?.account), apart: Boolean(state?.apart && state.erased), keepsOld: Boolean(state?.keepsOld),
      asksPhotos: Boolean(state?.enabled && state.head && !state.readable && !state.keepsEncrypted && drive.connection), enabled: Boolean(state?.enabled), accountId: state?.accountId, paused: pauseError || Boolean(state && !state.enabled), photoStatus, statusText: statusText(), photoBusy: Boolean(photoJob), syncing: Boolean(job) }),
    async downloadVersion(file, pending) {
      const account = drive.connection;
      if (!account || account.accountId !== state?.accountId) throw new JournalSyncError('ACCOUNT', 'Reconnect the journal’s Google account.');
      const combined = AbortSignal.any([active, connectionController.signal, pending]);
      const api = connect(account.token, combined);
      if (!file) {
        if (result.kind !== 'synced' || !state.head || hasLocalChanges()) throw new JournalSyncError('BUSY', 'Finish syncing before downloading.');
        file = await api.journalFile(state.head);
        if (!file?.linked || file.journalId !== vault.journalId) throw new JournalSyncError('CLEANUP', 'Check Drive sync and retry.');
      }
      const missing = [];
      const blob = await expandedVersion(api, file, {vault, missing});
      await vault.readBackup(blob);
      combined.throwIfAborted();
      return { blob, missing: missing.length };
    },
  };
}

export function driveError(error, fallback) {
  return error instanceof CloudError || error instanceof SyncError || error instanceof JournalSyncError ||
    ['AUTH', 'PASSWORD', 'MERGE_CONFLICT', 'DRIVE_TARGET', 'INVALID_BACKUP', 'DIFFERENT_JOURNAL', 'CORRUPT', 'EXISTS', 'CONFLICT'].includes(error?.code) ?
    error.message : fallback;
}

export function journalStatus(result, empty) {
  switch (result.kind) {
    case 'busy':
    case 'error': return result.text;
    case 'loading': return 'Reading sync settings…';
    case 'waiting': return 'Journal sync is pending.';
    case 'reconnect': return 'Connect Google Drive again to back up this journal. Your photos are safe here.';
    case 'offline': return 'No internet. Your check-ins are safe here and will be sent later.';
    case 'unanswered': return typeof result.text === 'string' ? result.text : 'Google Drive is not answering. Your photos are safe here. Hair Stills keeps trying by itself.';
    case 'draft': return 'Draft saved on this device. Sync resumes after you save or discard it.';
    case 'conflict': return (result.checkIns.length === 1 ? 'One check-in was' : result.checkIns.length + ' check-ins were') +
      ' changed on two devices. Choose what to keep. Everything else is synced.';
    case 'erased': return result.unseen ? 'Google Drive no longer shows this journal. This copy is still on this device.' : 'This journal was deleted from Google Drive. This copy is still on this device.';
    case 'erasing': return 'Deleting this journal is not finished.';
    case 'synced':
      if (empty) return 'Connected to Google Drive. No check-ins yet.';
      if (result.draft) return 'Saved changes synced. Your draft stays on this device.';
      return result.at ? 'Journal synced · ' + new Date(result.at).toLocaleString() : 'Journal is up to date.';
    default: return '';
  }
}
