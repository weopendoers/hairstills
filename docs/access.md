# Journal access integration

These are browser modules. The host owns navigation, Google account selection, update deferral and sync. Password and device verification run locally. Changing a linked journal password also checks Drive and syncs an encrypted version. Keep the sample in memory and skip all access controls there.

## Entry screens

The [entry view](../src/entry.mjs) has three screens before a journal opens.

| Screen | What it offers |
| --- | --- |
| Start | **Continue with Google Drive** and **Use this browser only**, each with one line about what it means. The sample and **More ways to open a journal** are quieter. |
| Unlock | The password, then Face ID or a passkey if set up. A linked journal that is not connected offers **Reconnect Google Drive** with the [saved-access choice](#google-selection). **Switch Google account** and **Log out** appear for linked journals. |
| More ways to open a journal | One row for each way that applies: other journals saved here, a journal from Google Drive, a backup file, a separate journal without an account and the sample. |

A journal is named by its Google email while that account is connected, otherwise by **Google Drive** or **This browser**. The email is never stored, so a locked Google journal also shows when it last synced, with the time if two share a day. After you choose another saved journal, **Back to the other journal** returns with one tap until the page closes. Never number journals. The order is not something a person can recognize.

A linked journal still opens without a connection. **Reconnect Google Drive** checks the selected journal and account on return. **Switch Google account** starts a separate choice without saved access. If the password does not match after sign-in, **Choose a journal from Drive** appears beside the message. **Back to saved journal** leaves the selection without changing the prior journal. **Log out** pauses device unlock and removes saved Drive access for this journal here.

**Explore with sample photos** opens a fictional journal in memory. **Open a backup file** and **Start a journal in this browser** use the storage for a journal without an account and appear only while it is empty, so a file never replaces a journal. **Add check-ins from a backup file** takes you to [Add from a backup](backup-import.md) after unlock. No file is opened automatically. To restore an entire backup independently, use another device or an empty browser profile. Keep the original journal until its replacement is verified.

**Install & updates** offers installation help and update checks. The [public links](../src/entry-links.mjs) include product information and a user-initiated feedback email with a fixed subject. Keep photos, journal details and credentials out of feedback.

## New journals

Mount [mountPassword](../src/access.mjs) in an empty element outside any form. Use a fresh view signal and provide a Back button. Abort on exit. The returned function also cleans up synchronously.

```js
const cleanup = mountPassword(outlet, {
  signal,
  async onReady(password) {
    const vault = await create(password, emptyJournal(), options)
    if (signal.aborted) return vault.close()
    enter(vault, vault.journal)
  },
})
```

Both local and Drive setup ask for **Password** and **Confirm password**. A new password needs 15 to 256 characters. See [password rules](#password-rules). Save it somewhere safe. Your password manager can fill the form. The app compares the two values exactly, including spaces, case and Unicode. A mismatch clears only the confirmation. For a suggested password it stays, so one wrong letter can be corrected. Submitting twice cannot launch two creates. The fields clear on success or exit. Never log or forward passwords.

For Drive, review the connected account and storage disclosure before **Create and sync journal**. If a local creation succeeds but sync setup fails, open the saved journal and reconnect from Settings. A Google sign-in alone cannot unlock your journal. Google and OpenDoers cannot reset your password.

## Password rules

These rules live in [new-password.mjs](../src/new-password.mjs). Current guidance was checked on 2026-12-25.

| Password | Rule | Where |
| --- | --- | --- |
| New | 15 to 256 characters, not easy to guess | Create a local or Drive journal, change the password, save a copy with a new password |
| Existing | 6 to 256 characters, exactly as typed | Unlock, restore, merge, open or recover from Drive, repair photos, set up or turn off device unlock, the current password and **Use latest Drive password** |

Never raise the limit for existing passwords. It would lock people out of journals and backups that nobody can reset. **Use latest Drive password** counts as existing because that password already protects the journal in Drive. The vault accepts it only through `adopt`, and [the password change](../src/password-change.mjs) opens the current Drive version with it before saving. The app cannot tell how long an existing password is and records nothing about it. Settings mentions the benefit of a longer one beside **Change password**.

**Why 15.** [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html), section 3.1.1, requires at least 15 characters when a password is the only factor. [OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html) also calls shorter passwords weak without a second factor. Those numbers are written for online services that can slow down guessing. A copied backup or Drive file has no such protection, so a lower number would be hard to justify. A shorter password with mixed character types is not accepted as an alternative. Both sources advise against composition rules and scheduled changes, so neither is used. The minimum counts Unicode characters. The maximum counts UTF-16 units, as it always has.

**Easy to guess.** A small offline check catches the most obvious long passwords, such as a common word with digits, mostly one part repeated, a sequence or a keyboard run. It cannot recognize leaked passwords or personal details. A breach list large enough to help would be a large download, and an online check would send information about the password.

**Suggested passwords.** `crypto.getRandomValues` supplies 80 bits. Five made-up words such as `lusab-babad-gutih-tugad-mudof` each encode 16 bits, with 16 consonants and 4 vowels, so every result is equally likely. Lowercase letters avoid lookalike characters. The person sees the password, saves it, then enters it once after it is hidden. A lock during a change discards it, and the unlock screen says to keep using the current password unless another tab changed it, or to try both if saving had started. After a saved change it says to use the new one. The note stays until the journal opens or the page reloads. Leaving Settings with a new password entered says the same. Leaving Settings during a save opens a message with the outcome once it is known, unless the journal locks first. No second change can start until then. If another tab changes the journal, the form closes and says to use the new password if it was changed there. **Copy** uses the device clipboard. Inputs stay masked and visible passwords are page text, because a browser may save the contents of a text input with its session. The fields use `autocomplete="new-password"` so a password manager can offer to save the value.

**Key derivation.** PBKDF2-HMAC-SHA-256 with 600,000 iterations matches the [OWASP minimum](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) for PBKDF2. OWASP prefers Argon2id, which Web Crypto does not provide. NIST asks for a cost as high as practical and raised over time. The HAIRST1 format has no iteration field, so a higher count needs a new format version that still reads this one.

## Google selection

[Connect Google Drive](../src/google.mjs) requests file-specific access. The default is one online session. Google returns to the fixed [relay](../functions/oauth-return.js) on the official origin. A 303 sends the code and state to a fragment at the journal root. The client removes it, consumes the ten-minute tab proof once and sends a same-origin JSON POST to the [session endpoint](../functions/oauth/session.js). Google verifies PKCE. The function checks the exact client, scope and Drive identity. Access tokens stay in memory during the unlock. A canceled or failed attempt leaves the journal locked. Never log the callback URL, request body, provider credentials or response.

Reconnecting from Drive sync waits for pending writes. The tab remembers the local slot for the return. A saved journal must be unlocked again. Each verified Google account can restore one separate Drive copy into its own recovery slot, even when both regular journals are occupied. A second visit offers **Open recovered copy**. Reconnect only with the same Google account. The copy retains the journal identity. It opens disconnected and can rejoin the original Drive history if the user enables sync later. A new device checks Drive before offering creation. A separate new journal has its own password and identity. See [release setup](release.md) for runtime bindings.

On a trusted device, check **Stay connected on this device** beside **Reconnect Google Drive** on the unlock screen or **Connect Google Drive** in Drive sync. The start screen does not ask, because the choice means little before there is a journal. It is never on by default. Consent applies to this journal in this browser. On later visits unlock directly with your password or device verification. Automatic reconnection requires enabled sync and Web Locks. Local use still works offline. Lock stops access until you unlock again. Pause stops automatic renewal. To forget access use **Disconnect** in Drive sync, **Forget Drive access** if disconnected, or **Log out**. Remove the connection in Google to revoke it across devices.

The optional offline exchange uses a separate sign-in proof. The service encrypts the renewal credential for the client, account and file scope. The [browser](../src/drive-access.mjs) seals the ticket again with the journal key in separate local storage. A local enrollment marker prevents reuse after disconnect. The service rechecks the Google account on each exchange. Revocation or a change of client secret can require fresh consent. No renewal ticket goes into a journal backup, export or Drive sync.

## Automatic lock

An open journal locks after 2 minutes without use, on screen or in the background. **Settings → Journal access** takes any whole number of minutes from 1 to 1440, or **Never lock automatically**. The choice belongs to this browser and applies to every journal and open tab at once. A missing or unknown stored value means 2 minutes.

**Never lock automatically** sets no timer. The journal stays open until someone locks it, logs out or closes the page. Anyone who can use the browser can read it until then, so a dialog explains this and only **Never lock** saves the choice. Turning it off needs no dialog and brings back the last number of minutes.

- Pointer, keyboard, text input and scrolling count as use.
- A Chat reply, an AI review, a save or another `ctx.beginTask()` job counts as use while it runs. The full time starts again when it ends.
- An open system file picker or its camera counts for up to 5 minutes.
- A running Drive sync or transfer finishes first. It does not count as use, because sync checks Drive every 2 minutes.
- Jobs and transfers stop counting 15 minutes after the journal would have locked. A device that slept through the deadline locks on waking, except within the 5 minutes for the picker.

A lock keeps the saved draft of a check-in. It clears an unsent chat question, a temporary chat, an unsaved AI report and photos not yet added to a draft.

## Refresh without the password

[reload.mjs](../src/reload.mjs) keeps an open journal open when the same tab is refreshed. It returns to the same main page. The names of up to 30 earlier main pages travel with the secret, so [Back](integration.md#back-and-forward) still works. Nothing says what those pages showed.

- On every unlock the vault wraps the journal key with a random 32-byte secret and keeps using a non-extractable copy. The wrapped key and the current Google connection, sealed with the journal key, go into a separate IndexedDB row. The secret stays in memory.
- `pagehide` writes the secret to `sessionStorage` for at most 30 seconds, or less if the lock timer would end sooner. Startup reads and deletes it before anything else, and accepts it only when the browser reports a reload. The row works once.
- **Lock**, **Log out** and the lock timer delete the row. A new visit, another tab, a page restored from the browser's cache and an expired secret ask for the password. A password change replaces the row, and a pass from before the change cannot open the journal.
- A page that closes looks the same as one that refreshes, so the secret can stay in that tab's storage until the browser clears it. Startup refuses it after 30 seconds. A closed tab or a crash leaves the wrapped key. Opening any journal removes such rows after a day.
- Alignments, a temporary chat, an unsaved AI report and a key used **until lock** are not carried over.

## Repair saved photos

Keep your site data. If a saved photo fails verification, sign in with the linked Google account, enter the journal password and choose **Repair from Drive**. Alternatively expand **Use a backup file** if shown, select an encrypted backup of this journal and choose **Repair from backup file**. **Back to unlock** returns to the existing password field. Use the current journal password. A Drive repair reads the confirmed sync version or, after an interrupted restore, an exact version in the verified account slot. It makes no Drive changes. Normal sync resumes after unlock if enabled.

Hair Stills verifies both manifests and every source photo. It replaces only unreadable or invalid photos with matching authenticated objects in a single transaction. The original journal revision, local edits, photo history, drafts, device unlock and sync settings stay in place. If no single version contains all the required photos, keep this browser intact. Try another encrypted backup or **Restore a separate copy from Drive** to inspect a saved version with sync off. The separate copy may lack local edits.

## Change or reset the journal password

On a device already set up for this journal, choose **Forgot password? → Verify with Face ID or passkey**. This unlocks the journal and opens the device option in Change password. A linked journal may need to reconnect first. Verify again when saving. Google sign-in alone provides no password recovery. If this device has no enrolled shortcut, try one that does.

1. Open the journal in its original browser. Keep your site data. If linked to Drive, reconnect the same Google account and finish syncing all devices first.
2. Open **Settings → Journal access → Change password**. Enter the current journal password. If you forgot it, unlock with an enrolled passkey and choose **Use Face ID or passkey instead**. This requires fresh device verification even if you just unlocked. Without either method, Google and OpenDoers cannot recover the encrypted journal.
3. Enter a new password twice, or choose **Suggest a password**, save it and enter it once. Then save the change. Wait for confirmation. If the change saved here but Drive sync is pending, use the new password here and retry sync before switching devices. Keep both passwords until you have verified the result.
4. Download a new encrypted backup. Set up device unlock again. On another linked device, open its local copy with its previous password or passkey, reconnect, then choose **Settings → Journal access → Use latest Drive password**. Verify local access and enter the new journal password. Sync retains local drafts and checks saved edits for conflicts.

Earlier backups, earlier Drive files and other browsers keep their prior protection. Changing the password cannot revoke copies already made or end other sessions. If the app cannot establish a common version, save each copy separately before resolving the differences. Never clear site data to resolve a password mismatch.

The [password change](../src/password-change.mjs) checks the account and a single current Drive version before committing a linked change. Browser-only changes work offline. The [vault](../src/vault.mjs) re-encrypts and verifies the journal and photo objects, including drafts. One transaction replaces them, retires the device shortcut and records any pending Drive parent. Journal identity and the HAIRST1 file format stay the same. A separate local chain of wrapped previous keys preserves access to older private rows and sync ancestors. It never enters sync or backups. Only the current key opens the active vault.

## Save a separate journal with a new password

Open your journal with its current password or a passkey you previously set up on this device.

1. Finish any pending changes. Use **Get full photo** for photos you need at full quality.
2. In **Settings → Journal access → Save a copy with a new password**, choose and confirm your new password. Download the encrypted copy. This creates a separate journal with a fresh identity. Your existing device, original backups and Drive journal keep their old credentials.
3. In a fresh profile choose **More ways to open a journal → Open a backup file** and enter the new password. Verify check-ins, earlier photos, drafts, notes and reports. Keep the original until you have checked every item you need.

The copy includes photos at the quality stored locally and preserves references to existing JPEG exports. It excludes device credentials, sync checkpoints, private chat history and API keys. Restoring the copy leaves sync off. It cannot be merged into the original with **Add from a backup**. Enabling sync later starts a separate history. Keep the password you used for earlier backups.

## Merge with a Drive journal

Google connects the account. The journal password opens its encrypted data. If the saved journal has a different password, **Choose a journal from Drive** lets you open a specific journal without replacing local work. Opening an existing writer preserves its pending changes and sync settings. **Restore a separate copy from Drive** remains an independent recovery option with sync off.

1. Save any draft you want to include and download an encrypted backup. Unlock the source in this browser and open **Drive sync**. On first sign-in you can also choose **Unlock browser journal to review a merge**. If the source is syncing already, finish pending work and pause sync here.
2. Check the account. With no other journal, turn on sync using the current password. With another journal, choose **Keep separate** to retain independent passwords or **Merge with Drive journal** to combine saved records.
3. Select the Drive version by date, size and revision. Enter its journal password and choose **Preview merge**. Check the account, totals, duplicate count and upload size. An independent journal can contain records deleted from the other journal. Cancel to leave both unchanged.
4. Choose **Merge and sync**. Wait for **Synced** before switching devices. Use the Drive journal password for the combined journal. On a new device with multiple Drive journals, select the merged version. Export a new encrypted backup and check the records before retiring any earlier copy.

The [planner](../src/combine-journals.mjs) compares stable IDs, metadata and photo bytes, including retakes. Same-day records remain distinct. Conflicting IDs, competing versions, ambiguous photo references and unverified destination edits block the merge. Sync the destination first if it has pending work. Custom angles and favorites combine. The Drive template, quality and baseline stay active. Drafts, passkeys, saved chats and private settings stay with their original local journals. Use **Open browser-only storage** or **Other saved journals** after locking to return to the source.

The [merge operation](../src/drive-merge.mjs) rechecks the selected Drive head and local revision, then saves against the actual Drive parent. It verifies the encrypted destination locally before enabling sync. An interrupted save may leave a paused copy here. Keep site data and retry with the same journals. The ordinary sync engine appends versions and handles competing uploads. Earlier Drive files and the source remain in place. Preserve old passwords for original journals and backups. The 256 MiB Drive limit applies to each encrypted upload.

## Existing storage and account selection

- Omit options for the original local database, including legacy journals with sync enabled. Keep existing password input exact, including spaces and Unicode. Use [unlock, restore and create](../src/vault.mjs) with the original signatures. A local encrypted backup still needs the password used at export.
- [Account routing](../src/profiles.mjs) reuses the selected journal’s existing writer. When the primary slot holds another journal, use a separate slot derived from the verified account and journal ID. Recheck its header before resuming a Google return. Remember only an opaque selector on this browser. A linked recovery copy must be reopened separately.
- For a new, explicitly selected primary account slot, use `const options = { slot: await accountSlot(connection.accountId) }` from [accounts.mjs](../src/accounts.mjs) after verifying the Drive permission ID. Call `exists(options)`, `unlock(password, options)`, `restore(file, password, options)` or `create(password, journal, options)`. An existing slot must be opened before any merge. Never select by email or fall back to the local journal on errors.
- Keep a way to select existing slots offline before enabling account slots. The host may remember an opaque slot identifier after successful activation. It is a local selector, never proof of account ownership. Stop work on the old account, abort its signal, close the vault and drop Google grants before switching. Recheck account identity before sync.
- Use `vault.storageId` for local sync checkpoints, per-photo progress, local settings and notifications, including the initial checkpoint after Google setup. It equals `vault.journalId` for default storage. Keep `vault.journalId` for remote identity, fingerprinting and remote write coordination. Do not enable account switching until the sync owner has wired and tested both namespaces. The same backup can exist in two slots.
- No implicit migration, password rotation or linking. For a deliberate copy, finish pending edits, save a separate encrypted backup and restore into an empty slot with explicit consent. Reopen with the original password and verify records and photos. Retain the source. Reconcile remote links and the original account before allowing sync. Avoid independent writers to the same Drive journal.

## Optional device unlock

Mount [mountDeviceSettings](../src/access-device.mjs) with the active vault, view signal, current-view check and sync coordinator from [the app](../src/app.mjs) outside another form in personal Settings. It returns synchronous cleanup. The open vault exposes `hasDeviceUnlock()`, `enableDeviceUnlock(password, { signal })` and `revokeDeviceUnlock(password, { signal })`. Both changes require the current password. Enrollment never replaces an existing record. Revoke first to switch credentials.

Choose **Settings → Journal access → Set up Face ID or passkey**. Enter the journal password and follow the device prompts. The [unlock screen](../src/device-prompt.mjs) tries once on a visible launch or verified Google return to an enrolled journal. Cancel to enter the password, or choose **Unlock with Face ID or passkey** to retry. Typing, switching journals or hiding the page cancels the prompt. **Lock journal** leaves the manual shortcut available without prompting immediately. **Log out** pauses it until the next password unlock.

- Availability checks a secure context and a verifying platform authenticator. Actual PRF support requires a successful ceremony. Enrollment requests a passkey, verifies that credential and requires the user presence and verification flags plus a 32-byte PRF result. The platform may allow a screen lock and may sync the passkey. No biometric guarantee is assumed.
- A separate local IndexedDB record contains the credential ID, random PRF input, version, revision, nonce and AES-GCM encrypted journal key. Authentication binds the browser database, journal ID, credential parameters and revision. The live journal key is non-extractable. A password change uses a separate transient key after fresh verification to wrap the previous key. The password, PRF output and raw journal key are never persisted by the app. The journal header, encrypted objects and HAIRST1 backup layout are unchanged.
- Revocation replaces the local record with a new revision only. A late enrollment or unlock cannot commit against a revoked revision. Password fallback stays available even after losing a passkey. Locking closes the current session and retains the optional shortcut. Revocation cannot close other open sessions, delete a passkey in a system password manager, invalidate prior copies of the record or revoke another browser. Canceled setup may leave an unused system passkey.

## Verification

Run `node --test test/access.test.mjs test/device-prompt.test.mjs test/journal-sync.test.mjs test/profiles.test.mjs test/combine-journals.test.mjs test/vault.test.mjs test/release-recovery.test.mjs test/drive-ui.test.mjs test/oauth-service.test.mjs test/google.test.mjs test/offline-onboarding.test.mjs` with Node 24.13 or later on the 24 line. The tests use simulated DOM, IndexedDB and WebAuthn with real Web Crypto. Before release, exercise both entry paths with fictional data, keyboard and narrow screens. Check password mismatch and confirmation, existing passwords, independent copies, aborted setup, offline restart, password fallback, successful platform PRF verification, prompt cancellation, local revocation, two isolated accounts and restore on a fresh profile. Never capture key material in screenshots or reports.
