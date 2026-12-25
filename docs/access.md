# Journal access integration

These are browser modules. The host owns navigation, Google account selection, update deferral and sync. Access code makes no network requests. Keep the sample in memory and skip all access controls there.

## New journals

Mount [mountRecovery](../src/access.mjs) in an empty element outside any form. Use a fresh view signal and provide a Back button. Abort on exit. The returned function also cleans up synchronously.

```js
const cleanup = mountRecovery(outlet, {
  signal,
  async onReady(secret) {
    const vault = await create(secret, emptyJournal(), options)
    if (signal.aborted) return vault.close()
    enter(vault, vault.journal)
  },
})
```

Use the same verification for local and Google creation. Show sync and storage choices before this step. Keep the view stable while copying, verifying and writing. Block duplicate navigation while saving. Resolve the callback only on success. On failure reject it and show any safe, specific recovery action separately. If local creation succeeded before a subsequent error, offer to unlock the existing journal. Never retry creation automatically.

The browser generates eight groups of four characters from 32 equally likely symbols. The displayed string is the exact password, including case and hyphens. The user confirms a separate offline copy, hides the original and enters the entire key. The module clears the displayed text before accepting input and clears the field before handing off the string. JavaScript cannot guarantee erasure of immutable strings. Avoid logging, caching or forwarding the secret. Keep it out of URLs, app state, exports and diagnostics. Use a wrapping, selectable monospace style for `.recovery-key`.

## Existing storage and account selection

- Omit options for the original local database, including legacy journals with sync enabled. Keep existing password input exact, including spaces and Unicode. Use [unlock, restore and create](../src/vault.mjs) with the original signatures. A local encrypted backup still needs the key or password used at export.
- For a new, explicitly selected account slot, use `const options = { slot: await accountSlot(connection.accountId) }` from [accounts.mjs](../src/accounts.mjs) after verifying the Drive permission ID. Call `exists(options)`, `unlock(secret, options)`, `restore(file, secret, options)` or `create(secret, journal, options)`. An existing slot must be opened before any merge. Never select by email or fall back to the local journal on errors.
- Keep a way to select existing slots offline before enabling account slots. The host may remember an opaque slot identifier after successful activation. It is a local selector, never proof of account ownership. Stop work on the old account, abort its signal, close the vault and drop Google grants before switching. Recheck account identity before sync.
- Use `vault.storageId` for local sync checkpoints, per-photo progress, local settings and notifications, including the initial checkpoint after Google setup. It equals `vault.journalId` for default storage. Keep `vault.journalId` for remote identity, fingerprinting and remote write coordination. Do not enable account switching until the sync owner has wired and tested both namespaces. The same backup can exist in two slots.
- No implicit migration, password rotation or linking. For a deliberate copy, finish pending edits, save a separate encrypted backup and restore into an empty slot with explicit consent. Reopen with the original secret and verify records and photos. Retain the source. Reconcile remote links and the original account before allowing sync. Avoid independent writers to the same Drive journal. A password change would require a separate, reviewed migration for all encrypted objects and clients.

## Optional device unlock

Mount [mountDeviceSettings](../src/access-device.mjs) with `mountDeviceSettings(outlet, { vault, signal })` outside another form in personal Settings. It returns synchronous cleanup. The open vault exposes `hasDeviceUnlock()`, `enableDeviceUnlock(secret, { signal })` and `revokeDeviceUnlock(secret, { signal })`. Both changes require the current recovery key or password. Enrollment never replaces an existing record. Revoke first to switch credentials.

On the locked screen, check `await hasDeviceUnlock(options)` from [vault.mjs](../src/vault.mjs) and `await deviceAvailable()` from [passkey.mjs](../src/passkey.mjs). Offer an explicit button. From its click handler call `await unlockWithDevice({ ...options, signal })` and enter the returned vault only if the view is still current. Close late results. Keep manual unlock visible through any failure. Show a generic retry for DEVICE or DEVICE_CANCELED, refresh on CONFLICT and suppress messages after leaving. Avoid automatic prompts and enrollment.

- Availability checks a secure context and a verifying platform authenticator. Actual PRF support requires a successful ceremony. Enrollment requests a passkey, verifies that credential and requires the user presence and verification flags plus a 32-byte PRF result. The platform may allow a screen lock and may sync the passkey. No biometric guarantee is assumed.
- A separate local IndexedDB record contains the credential ID, random PRF input, version, revision, nonce and AES-GCM encrypted journal key. Authentication binds the browser database, journal ID, credential parameters and revision. The passkey operation imports an unwrapped, non-extractable key and verifies the manifest and photos. The password, PRF output and raw journal key are never persisted by the app. The journal header, encrypted objects and HAIRST1 backup layout are unchanged.
- Revocation replaces the local record with a new revision only. A late enrollment or unlock cannot commit against a revoked revision. Password fallback stays available even after losing a passkey. Locking closes the current session and retains the optional shortcut. Revocation cannot close other open sessions, delete a passkey in a system password manager, invalidate prior copies of the record or revoke another browser. Canceled setup may leave an unused system passkey.

## Verification

Run `node --test test/access.test.mjs test/vault.test.mjs test/release-recovery.test.mjs` with Node 24.13 or later on the 24 line. The tests use simulated DOM, IndexedDB and WebAuthn with real Web Crypto. Before release, exercise both entry paths with fictional data, keyboard and narrow screens. Check private key display, aborted setup, offline restart, password fallback, successful platform PRF verification, prompt cancellation, local revocation, two isolated accounts and restore on a fresh profile. Never capture key material in screenshots or reports.
