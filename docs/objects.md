# Incremental encrypted Drive transport

This is an optional adapter for the [journal sync engine](../src/journal-sync-engine.mjs). The application still uses [full encrypted snapshots](drive.md). There is no migration, background activation, cleanup or change to manual backups.

## Integration after review

1. Keep the existing Google account, access scope, abort signals, local-first saves, draft guard and account-bound checkpoint. Before enabling writes, sync each device, finish pending transfers, export and verify a complete backup, and update all clients. Explain the separate folder, retained versions, storage use, visible metadata and old-client limitations. Require explicit agreement on this account and journal. Leave manual use independent.
2. Use the dual reader for Google discovery and restore, including the initial journal graph. Feed the returned Blob through the existing vault restore or authenticated read before installing it. Supply the unlocked vault only to the writer after consent. The reader rejects publication without it.

```js
import { createObjectCloud } from './object-cloud.mjs';

const readVersions = (token, signal) => createObjectCloud(token, signal);
mountGoogleStart(root, { ...startOptions, connect: readVersions });

// Only in the approved account and journal, after unlock and opt-in.
const sync = createJournalSync({
  ...syncOptions, vault,
  connect: (token, signal) => createObjectCloud(token, signal, { vault }),
});
```

3. Before connecting these calls, adapt the start screen and activation flow. Today Google restore also enables sync. Gate that write consent separately or keep the restored journal local and paused. Persist the choice per account and journal, check it on every reconnect and invalidate outstanding operations when it changes. Keep the dual reader for recovery even if writes are paused. Inspect all returned records for the journal, including ancestors. If any has `objectVersion === 1`, keep the legacy writer off even when the selected head is an older snapshot. The existing JPEG export flow can continue using its own connection.
4. Update storage wording and counts. The engine sums logical backup sizes across versions. Physical storage includes the unique objects, version manifests, possible duplicates, staged bytes and earlier full copies. Report logical totals as such. A transfer percentage measures bytes processed, including verified reuse. Only a successful checkpoint confirms sync.

The factory in [object-cloud.mjs](../src/object-cloud.mjs) accepts `(token, signal, { vault, request = fetch } = {})`. It preserves the existing API, including `discoverJournals()`, `listJournals(journalId?)`, `journalFile(id)`, `reserveJournalId()`, `publishJournal(record, blob, verify, progress?)` and `downloadJournal(record)`. A record keeps the full backup's size and SHA-256. Use the engine's existing asynchronous `verify` guard and reserved version ID saved with the pending Blob. No additional persistent cache is required.

When `verify.supportsDispatch === true`, each POST runs through `verify(start, sendsBytes)`. Calling `start()` begins the request synchronously within the engine's guard. Folder creation and ciphertext staging pass `false`. Only the version manifest passes `true`, since it can commit the version. A declined guard leaves any staged bytes unpublished. Older clients still use the preflight callback.

Deploy only with an engine that understands all replacement IDs. The optional `supersedes` field holds the first reserved Drive ID of an uncertain upload. The optional `supersededIds` array holds up to 11 more. These IDs must be unique and distinct from the version ID and required parents. When there is more than one ID, Drive properties include `replacementCount` and numbered entries starting with `supersedes2`. Properties and the version manifest must agree on read-back and retry. An absent optional file does not block recovery. If it appears later, the engine places it in the ancestry of the replacement.

Use `discoverJournals()` for onboarding. It returns `{ files, incomplete }` across both formats. Group files by journal and check each graph with `journalGraph` and the adapter's `journalFile` for missing parents. A journal ID in the `incomplete` set permits local recovery only. A null entry indicates an unidentified damaged file. Do not treat an empty file list with incomplete entries as a new account. Expired authorization, rate limits and unknown request failures interrupt discovery. Keep `listJournals(journalId)` strict for sync.

## Format and recovery

- The transport version is independent of the app version. In one private, owned **Hair Stills Encrypted Objects** folder directly under My Drive, the adapter creates binary files identified by private Drive properties. Folder, object and version markers are `journal-object-folder-v1`, `journal-object-v1` and `journal-manifest-v1`. Discovery also reads unchanged `journal-snapshot-v1` files.
- [The splitter](../src/object-format.mjs) checks the complete, authenticated HAIRST1 backup with the unlocked vault. The 64-byte public header and encrypted vault manifest form the first part, split when necessary. Each saved or historical photo follows in vault order as its original ciphertext, including the 12-byte nonce and 16-byte tag. No new photo encryption, plaintext hash, JPEG, photo ID, session ID, angle, capture date, report or note is sent in metadata.
- The small JSON version manifest contains `version: 1`, the reserved Drive ID, opaque journal salt in hex, revision, up to two parent Drive IDs, up to 12 optional superseded Drive IDs, complete byte count, complete SHA-256 and ordered `parts` pairs of ciphertext SHA-256 and byte count. Drive can observe these references, reuse, approximate photo counts, file sizes and transfer times. Graph metadata is visible to Drive. The vault authenticates content. Checksums detect transfer damage and do not authenticate graph history against a dishonest provider.
- [Drive writes](../src/object-drive.mjs) check ownership, privacy, location and the checkpoint before sending. Each newly created binary file gets an ID lookup and full read-back with type, byte count and digest checks. Reuse of parent objects requires current Drive sizes and SHA-256 checksums. Staged objects outside the parents get a fresh media check. After staging, the adapter rechecks ancestry, parent identities and the objects required by both parents and the new version before posting the manifest last. Unusable objects in other journals cannot satisfy a reference or block an unrelated read. Discovery checks head references even when the engine already has that head locally.
- An interrupted transfer can leave private unreferenced objects. A lost binary upload reply gets one lookup by reserved ID. After a restart, the pending version keeps its ID and identical objects can be found by digest. Concurrent or delayed listings may produce duplicate identical objects. No file is overwritten or removed. A missing or changed dependency pauses the affected read. Keep local data, check sharing and Drive Trash, then retry. Folder and file checks cannot make independent Drive operations atomic.
- Each object transport request has a 45-second deadline. Transient failures use the existing journal controller's bounded delays of 15, 60 and 180 seconds. Expired access requires reconnecting. No new automatic write loop is added.
- Downloads verify remote availability even when matching local ciphertext is reusable. A fresh device retrieves all parts, reconstructs the exact backup and checks its header and digest. The caller must still authenticate it with the vault. Retain independent downloaded backups. A standalone object or transport manifest cannot restore a journal.
- An older client sees only its full snapshots. It can create a competing legacy head from an older base. Updated readers preserve both branches. An old client with a pinned object head may pause. For rollback stop writers, keep updated installations intact and restore a verified complete backup in a separate, offline profile. Older versions and abandoned objects can retain removed photos.

## Limits and proof

The existing 256 MiB logical sync ceiling remains. Individual parts and the transport manifest are bounded at 4 MiB plus 28 bytes. The first incremental upload sends the current encrypted data once even if a full legacy snapshot exists. The vault and checkpoint still process complete backups locally. A photo re-encrypted during another device's merge has different ciphertext and may transfer once more. Large histories require metadata listings and can encounter memory, quota or latency limits.

Run `node --test test/object-cloud.test.mjs` on Node 24.13+ for [the synthetic proof](../test/object-cloud.test.mjs). It exercises the real vault and journal engine with isolated storage and a paginated Drive simulator. It checks note-only transfers in both directions, retained retakes, deletion, empty-profile restore and reopen, duplicate restore refusal, old and competing versions, corruption, cancellation, lost responses and interruption before publication. Live Drive permissions, checksum availability, eventual consistency, device capacity and integrated desktop and mobile UX still require separate verification before activation.
