# Hair Stills development and verification

The owner requested a standalone application with familiar Menumoir workflows. The baseline is 9dc6f32. Keep app versions in the 0.x series until the owner declares the formal launch. Existing data identifiers, including internal format revisions, are compatibility contracts.

## How to use this record

Update a row with the reviewed revision, observed result and next action at each handoff. A change needs a separate reviewer, corrections and a recheck, then an integrated check. Track local review, provider tests, publication and live verification separately. No rollout or conversion of existing data is implied. Use fictional records. The build, tests, offline app, OAuth configuration, storage and releases belong to Hair Stills alone. Read the [development background](development.md) for design history.

## Work and acceptance

| Work | Owner | Baseline and expected result | Status and next check |
| --- | --- | --- | --- |
| S1. Pending upload | Reconcile | Interrupted before dispatch, locally deleted, retry produced encrypted snapshots with 0, 1 and 0 records. Reconcile acknowledged writes and never newly upload obsolete content. | Independent recheck passed at 1dcafaf. Tested missing and late receipts for writes 13 and 14, reopen, deletion and a new device. A new edit pauses if 12 uncertain predecessors remain and no suitable receipt is available. |
| S2. Continuous editing | Reconcile | Draft blocks every exchange. Keep drafts private, continue committed work where safe, bound retries, preserve offline edits and competing deletions. | Independent review passed through 5f154ba. Tested field merge, drafts, stale settings, pause during photo scans or navigation and invalidated grants. Retry a failed pause to persist it. |
| P1. Readable exports | Photos | 1,599 px selected but skipped. A first 1,600 px JPEG took 20 mocked requests. Accept small saved photos, verify bytes, preserve selection and indicate quota, access and partial failures. | Passed simulated transfer and readback on be89ce7, including an 8 px JPEG in 15 requests, quota, interrupted HD download, deletion and account changes. Live Drive open. |
| P2. Recovery | Photos | Missing parent stops discovery despite an independently readable snapshot. Isolate journals, recover verified copies and prevent unsafe writes. | Independent restoration and file-level denial passed. Mixed histories stay local. Review through 5f154ba covered late arrivals and a fresh third device with both transports in simulation. |
| A1. Access | Access and lead | Google first, same-account resume, offline unlock, validated recovery copy, device unlock, distinct lock and sign-out, switch accounts safely. | Independent review passed on aa77699, including interrupted restore, canceled selection, lock, account isolation, device revocation and old passwords. Hardware and provider checks open. |
| A2. Account continuity | Lead | Evaluate same-tab authorization, trusted renewal, key rotation and interrupted migration. Keep the manual path and credentials out of exports. | Optional [renewal](renewal.md) cac2fbe passed simulated concurrent rotation. Disabled and unconnected. Requires service configuration, consent and live testing. No key rotation. |
| D1. Photo storage | Objects | Existing full snapshots cap sync at 256 MiB. Store encrypted photos independently, verify before publishing the index, reuse on metadata edits and preserve offline backups. | [Adapter](objects.md) isolated. Dependency checks and dual discovery passed. Keep inactive pending recovery, mixed clients, consent and migration evidence. |
| D2. Longer histories | Objects and lead | New devices need fast previews and full-resolution retrieval. Local cache eviction must preserve the durable copy. | Settings estimates snapshot and backup sizes. Synthetic 1/5/10-year checks passed. Rehearse migration, real capacity and recovery before rollout. |
| U1. Application shell | Lead | Google-first entry, shared status, consistent navigation and settings, compact journal, latest comparison, editable layout and quick return. | Local reminders passed independent account-switch and lock checks on f604aac. See browser evidence below. A configured public client ID is required for Google sign-in. |
| U2. Capture | Capture | At 390 × 844 in the sample the camera began at y=907 and Save at y=1617. Bring capture and save into reach, support timers, imports, reference, retake, skip and draft recovery. | Independent review passed on ad19c2d including cancellation, retries, decoding and duplicate labels. Hardware checks open. |
| U3. Compare and insights | Compare | First comparison started at y=904. Lead with photos, support date shortcuts, alignment, playback, export, changes and report sources. Preserve missing angles and exact versions. | Selection identity, report numbering, tie ordering and [offline report export](comparison.md) passed on ad19c2d. Missing and changed report sources passed independent recheck at 7ef6a3f. |
| U4. Settings and privacy | Settings | Replace long page with Journal, AI and App categories, status summaries, device controls, actual data destinations and backup verification. | Independent review passed on e4a9bae. Verified direction wording and backup readback. Stale status and navigation checks are covered by S2. |
| B1. Data ownership | Settings and transfer | Provide encrypted backups, readable photo archive, JSON and CSV, comparison report, import preview, safe merging and deduplication. | Independent review passed on e4a9bae. Verified [selective import](backup-import.md), evidence dates, immediate backup readback and deduplication with fictional data. |
| I1. Analysis | Assistant | Centralize models, session key, usage and cost, request preview, cancellation, validation and duplicate protection. Protect original images. | Independent review passed on ad19c2d. Mocked consent, key handling, billing, cancellation, invalid responses and stale saves. No live calls. |
| I2. Chat | Assistant | Temporary first, explicit dates, views and versions, no implicit context, no edits, review and cancellation. | Independent review passed on ad19c2d. Explicit context and stale sources, temporary sessions and cancellation verified. Sample reply verified in the browser. |
| I3. Later choices | Assistant and lead | Opt-in encrypted chat history, export and sync, retention, additional providers, budgets and local response repair. | [Local history](private-data.md) passed on f2e5d8c including consent, navigation, deletion and lock. No cloud history, additional provider, budget enforcement or automatic repair. |
| R1. Updates | Updates | Protect pending work, verify offline files, compatible recovery, durable update choices and standalone 0.x build. | Independent review passed on 86ecea5. Simulated recovery, skip, rollback, interrupted activation and private writes. Old and newly installed clients still need device checks. |
| R2. Integrated verification | Lead | Run isolated tests, build and checksums. Check responsive and keyboard workflows, wrong accounts, offline restarts, restore, quota and privacy. | At 1dcafaf both the working checkout and an isolated Git archive passed 460 tests with no skips. Build `fbd5d0574eda` without Google configuration. All 80 assets verified. See the browser sample and R3 limitations. |
| R3. Real devices and providers | Lead | Dedicated QA Google sign-in, upload, readback, second-device restore, permission expiry, physical cameras and device verification. | See the next round below. Separate browser origins exercise different storage on one machine. Physical devices remain open. |

## Provider and recovery follow-up

| Check | Owner | Evidence and next step |
| --- | --- | --- |
| Google authorization | Lead and access reviewer | The live site reached Google but failed with 400 origin_mismatch before account selection. Confirmed only the pilot origin was registered on the matching web client. With owner approval added the canonical HTTPS origin and two loopback origins on ports 47639 and 47640. Saved and read back all four. The lead then verified the designated QA account reached Drive discovery on the canonical site and both loopback origins. The Google consent screen still uses the pilot name and requested only the app-specific Drive file scope. No app was deployed. |
| Real photo export and journal restore | Lead and Drive reviewer | Passed real upload and bidirectional journal exchange with two isolated clients at 19a06b4, configured build `f7c8ceaaea00`. See direct observations below. Both clients downloaded and verified the readable copy on ea41456. |
| Local and offline recovery | Access and reconcile | a66edae passed independent review for damaged original headers. Independent review passed for offline restart and an overlapping save on 0decf69. A simulated remote held each reply and the client waited for both confirmations. |
| Batch import | Capture | Independent review passed on 1b3df96. Date confirmation, skip, duplicate warnings and draft recovery covered. |
| Export folder and size | Photos and objects | Review of 19fff4b found a stale grant after a folder check returned 401. Correction 934c667 passed independent recheck. Estimates at 2e9cb7e passed independent comparison to encrypted test backups. |
| Previously installed pilot | Lead | The old pilot origin offered an update but reported it could not finish. Reload showed the pilot. No journal was opened there. 1cfe5d6 passed a simulated first activation from the pilot. No pilot data migration. |

### Direct provider observations

The lead used only the in-app browser and the designated QA account. Both local clients ran the same 0.1.0 build on one computer with separate site storage and independent Google authorization. The operator approved temporary handling of the disposable test key. Only a project icon and fictional notes were used.

1. The first client on port 47640 created an encrypted journal, saved one Front image and showed Pending, then Synced. Drive listed two encrypted snapshots. The 512 × 512 image was separately selected for readable export. The receipt confirmed one of one JPEGs, 27 KiB. The link to the photo then synced in a third encrypted version.
2. The other client on port 47639 restored the latest version using the test key. The browser decoded the 512 × 512 image and displayed the original note. It found one matching JPEG and no pending export. Editing the note created a fourth encrypted version. The first client received a remote-change notice and showed the new note after Refresh view. No manual sync was needed. The published site separately discovered the latest version at the same timestamp. No restore or write was requested from the published site.
3. Opening the folder on the Drive website initially selected a different Google account. Switching to the QA account required phone verification. No access request was sent. The app's Drive API grant remained separate.
4. The local 47639 client upgraded from an unconfigured Hair Stills installation to the configured build. The old pilot origin is a separate unresolved upgrade case. Idle history refresh in 98a29f8 passed independent simulated checks including focus, drafts, selection and lock.

### Installed updates and independent JPEG readback

- Before the fix, updating from `f7c8ceaa` to `85e1f06d` reloaded but kept offering the same update. The in-app browser reproduced it twice. A missing replacement client ID produced the same symptom in simulation. After 7db82b3, both clients accepted the next configured build `8e0dd7cd249b` at ea41456 with one Update now each. Both reported Current 0.1.0 (8e0dd7cd), Previous 0.1.0 (f7c8ceaa), no pending update and the original journal after sign-in and unlock.
- Both clients used **Verify matching JPEGs** on the saved Front image. The app downloaded the actual media using the existing file grant, checked private ownership, size, SHA-256 and decoded dimensions. Both reported a matching 512 × 512 JPEG of 27 KiB. Neither offered another upload. The Drive website challenge did not affect this path. Independent regression checks for ea41456 also covered cancellation, expiry before media dispatch, stale results and a replaced photo.
- A further note change reached Synced on port 47639 at 19:16:12 local time. Port 47640 automatically displayed the new note on its idle home without navigation, manual sync or Refresh view. Its next observed sync time was 19:17:30. Both clients reported five encrypted versions totaling 110 KiB and one matching JPEG. The two clients used the same physical browser. This does not establish performance on a second physical device.
- Locking each journal removed the note, account and verification result from the page. The test copies remain in the dedicated account. The disposable recovery key is not retained for future use. The operator accepted loss of future access to the test journal. No real-user journal, account removal, sharing, paid service or deletion was involved.
- On the earlier configured build, reopening with the local key without connecting Google preserved the note and showed Reconnect. Settings estimated a 28 KiB backup. Selecting the same image twice flagged the second as an identical file, left Add to draft disabled and allowed cancellation without a second record. The observed widths were 500 and 1336 pixels. The smaller viewport request was clamped by the browser.

## Browser evidence

The coordinating lead tested local build `45d1f9cd77ee` at 148adbd with a synthetic Google client ID. In the in-app browser at 390 × 844, the Google action began at y=395. The Capture camera button moved from 907 to 340, Save from 1617 to 790 and the first Compare image box from 904 to 352. Saving one fictional photo raised the sample count from three to four. A new sample Chat question showed no earlier exchanges and produced its preset offline reply. No horizontal document overflow appeared in the sampled views at 320 and 1280 CSS pixels. This observation predates subsequent fixes. It covers neither provider authorization nor camera hardware.

The lead repeated onboarding in the in-app browser with an empty, isolated site and synthetic configuration at 6ba5616 (build `62b8c4a04a80`). Created an empty personal journal, confirmed the generated key, verified offline files, locked, refreshed and reopened with the same key. Settings showed Privacy center, Add from a backup and Install & updates with no document overflow at 320 pixels. The authenticator was unavailable, leaving manual unlock visible. No account, camera or paid request was used.

At 0236758 (build `1d4f549a52a1`, synthetic client ID), the lead checked all six main pages at 320 pixels with no document overflow. At 390 pixels, the report preview omitted photos by default and Escape closed the preview. Selecting only Crown for three sample dates sent two references to the Chat review screen. April 9 was listed as missing. No request was sent. Later changes concerned sync recovery and pause handling.

## Verification record

The standalone PWA is at 0.1.0. Run `npm run verify` from this repository with Node 24.13 or later. The clean run used Node 24.13.0, npm 11.6.2 and a separate offline installation of the locked deployment tools. The SHA-256 of `dist/SHA256SUMS` matched in both builds at 1dcafaf, `fd5a6d526b54a919784ad1592008a58d4af4d23b4778f354a8c68c8a8816fb60`. No publication or deployment was performed. Browser evidence applies to the stated local builds only.

## Remaining product decisions

Prioritize long-term storage management and event summaries. Evaluate photo grouping, household profiles and consent for any scheduled AI separately. Keep manual capture, comparison, recovery and local summaries useful with no provider.

## Cross-feature checks

1. Log in, take one photo, close during a draft and reopen. A local success must never imply Drive confirmation.
2. Interrupt an upload before and after receipt, delete or retake, retry and restore on a clean second client. Check every copy and linked report.
3. Switch accounts or lock during transfer, AI preview or Chat. No stale grant, selection, key, response or draft may cross journals.
4. Update with work pending. Keep the selected app usable and preserve encrypted data, including earlier backups.
5. Compare a missing view, open the exact selection for AI, cancel, then export. No implicit extra images or fees.
