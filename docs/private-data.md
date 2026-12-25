# Private data

The [module](../src/private-data.mjs) provides two independent, opt-in lists for one unlocked journal in one browser. Neither list belongs to the journal manifest, Drive, backup, analytics, provider payloads or automatic chat context. Clearing site data can remove both. Changing the journal identity does not migrate or erase another identity's data.

- **Local activity** records the last 50 allowed actions and UTC epoch times rounded down to a minute. Times display locally. Stop recording keeps earlier entries. Clear activity keeps the current recording choice.
- **Chat history** saves at most 5, 20 or 50 completed question and answer pairs, newest first. Off is the default and deletes existing pairs after confirmation. Lowering a limit can discard the oldest pairs. Clear history keeps the current limit. The page also supports deleting one pair. Saved text can describe images or include other private information. Never pass photo data, provider envelopes, instructions, context, credentials or drafts as text.
- **Download readable JSON** asks for confirmation before requesting an unencrypted file. It contains a format identifier (`hair-stills-chat-v1`) and `exchanges` with `at` (UTC ISO time), `question` and `answer`. A download is independent of future deletion, as are any copies already sent to providers. This is a readable export with no import path.

## Integration

Add these methods inside the object returned by `vault()` in [vault.mjs](../src/vault.mjs). They reuse its existing key, random nonce, authenticated purpose, encoder, decoder and lock guard. Use the same device storage identity for encryption and database selection. The slot includes the list name and its revision. The key stays in the vault.

```js
async sealPrivate(slot, value) {
  checkOpen()
  const blob = await seal(key, 'private', (this.storageId ?? this.journalId) + '/' + slot, encoder.encode(JSON.stringify(value)))
  checkOpen()
  return blob
},

async openPrivate(slot, blob) {
  checkOpen()
  const bytes = await unseal(key, 'private', (this.storageId ?? this.journalId) + '/' + slot, blob)
  checkOpen()
  return JSON.parse(decoder.decode(bytes))
},
```

Import both functions from `./private-data.mjs`. In the shell's `enter` function, inside the real vault branch, use the account lifetime signal. Abort that signal before closing the vault. Pass `privateData: current.privateData` to page contexts. Route a Settings link to `mountPrivateData(root, ctx)` and run the returned cleanup on navigation. Leave the demo disconnected.

```js
current.privateData = createPrivateData(vault, lifetime.signal)
void current.privateData.activity().catch(() => {})
```

Consent must already be known when an event occurs. Until the first successful read or setting change, each list skips recording. A skipped attempt can refresh the choice for future events. Never replay skipped events. If the shell prepares the session before completing unlock, it can record `unlock` at completion when the above read has already succeeded. An immediate `record('unlock')` on a new session always skips that unlock. Keep unlocking independent of storage availability.

Call `void ctx.privateData?.record(action)` at the event itself. Only `unlock`, `sync` (completed Drive sync), `backup` (encrypted backup requested), `export` (journal export requested), `ai` (AI dispatched) and `chat-export` are accepted. The private data page already records its own download request. Do not pass event details. Skip temporary chats. Recording returns a promise of a boolean and never needs to delay the main task. False covers off, cancellation, unknown action or failure. A storage failure sets a session warning on the activity panel.

In Chat, read `await ctx.privateData.history()` before offering the save checkbox in the request review. Use only its `limit` to decide whether to offer saving. Keep the checkbox off by default. Call `beginChat` only when the user opts in, at the start of that send. Bind it to that single exchange and its explicit temporary flag. Missing or non-boolean flags default to no history. Keep any storage errors separate from the provider request. For example, capture a promise without awaiting it on the send path.

```js
const pendingSave = ctx.privateData?.beginChat({ temporary }).catch(() => {
  ctx.notify('Chat history is unavailable. This exchange will not be saved.')
  return null
})
```

Only on a successful, complete reply for that same request, after the normal cancellation and stale-result checks, use the captured question and final answer. Do not retry a provider call because a local write failed.

```js
const save = await pendingSave
if (save && !ctx.signal.aborted) {
  try {
    if (!await save({ question, answer })) ctx.notify('This exchange was not saved.')
  } catch {
    ctx.notify('Could not save this exchange. Check browser storage.')
  }
}
```

Each field must be nonblank plain text up to 32,000 UTF-16 code units. The writer projects onto just the two strings plus an ID and minute timestamp. It rejects common inline image and binary encodings. Extra fields are ignored. There is no reason to read previous exchanges when creating a request. Use the private data page to browse saved text.

## Storage and verification

[Storage](../src/private-data-store.mjs) uses IndexedDB database `hair-stills-private-v1-<storageId>`, store `local`, keys `activity`, `chats`, `ai-defaults` and `ai-key`. Vaults without a storage ID fall back to the journal ID. Each entry contains a random revision and an authenticated encrypted Blob. Preferences and consent generations are encrypted with the list. Browser storage can reveal the database name, which lists exist and approximate ciphertext sizes. The database is separate from the vault. A future journal removal or key rotation flow should account for this database before discarding access to the old key.

[AI settings](ai.md) uses independent encrypted records for model defaults and an optional saved key. A session key never enters the defaults record. Clearing a saved key replaces it with an encrypted null and a new revision. The request begins during a final revision check so a previous tab cannot reuse the key after a clear commits. This check also works without BroadcastChannel. History and activity operations stay separate.

Both lists retain the newest event minutes, independent of storage delays. Chat uses the minute of the send, even if the reply arrives much later. Within a minute, the last committed entry comes first. An older entry outside the current limit is discarded before writing.

`activity()` and `history()` return fresh snapshots including `revision` and `rows`. Pass the displayed revision to `setActivity(enabled, revision)`, `clearActivity(revision)`, `setHistoryLimit(limit, revision)`, `deleteChat(id, revision)`, `clearHistory(revision)` or `exportHistory(revision, deliver)`. Downloads use a synchronous Blob receiver during the final read transaction. A stale revision fails with `CHANGED`. Explicit changes rotate the consent generation, so outstanding appends cannot undo deletion or a change of consent. Competing appends can retry within one generation. Other conflicts require reviewing the latest list. BroadcastChannel and window focus refresh open panels. Transactions enforce the checks independently of notifications.

Run `node --test test/private-data.test.mjs` with Node 24.13+. The [tests](../test/private-data.test.mjs) use synthetic storage, DOM and download receivers with Web Crypto. On the integrated build, verify that a normal send is saved only after opt-in, a temporary send is absent, and no earlier text enters a new request. Check both lists after lock and unlock, a second tab's clear during a pending reply, a canceled export, the contents of an actual download and narrow-screen keyboard navigation. Confirm that the demo and the journal backup contain neither list.
