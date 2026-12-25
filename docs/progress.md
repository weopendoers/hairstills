# Hair Stills development and verification

The owner requested a standalone application with familiar Menumoir workflows. The baseline is 9dc6f32. Keep app versions in the 0.x series until the owner declares the formal launch. Existing data identifiers, including internal format revisions, are compatibility contracts.

## How to use this record

Update a row with the reviewed revision, observed result and next action at each handoff. A change needs a separate reviewer, corrections and a recheck, then an integrated check. Track local review, provider tests, publication and live verification separately. No rollout or conversion of existing data is implied. Use fictional records. The build, tests, offline app, OAuth configuration, storage and releases belong to Hair Stills alone. Read the [development background](development.md) for design history.

## Work and acceptance

| Work | Owner | Baseline and expected result | Status and next check |
| --- | --- | --- | --- |
| S1. Pending upload | Reconcile | Interrupted before dispatch, locally deleted, retry produced encrypted snapshots with 0, 1 and 0 records. Reconcile acknowledged writes and never newly upload obsolete content. | Reopened on 63ec356. Two missing replies exposed a gap. 8ed0dc0 supports the full replacement list. Recheck the engine, partial arrival and third-device restore. |
| S2. Continuous editing | Reconcile | Draft blocks every exchange. Keep drafts private, continue committed work where safe, bound retries, preserve offline edits and competing deletions. | Field merge, committed projection and storage isolation passed. 17abd39 separates pause from photo scans and invalidates stale settings. Recheck across tabs. |
| P1. Readable exports | Photos | 1,599 px selected but skipped. A first 1,600 px JPEG took 20 mocked requests. Accept small saved photos, verify bytes, preserve selection and indicate quota, access and partial failures. | Passed simulated transfer and readback on be89ce7, including an 8 px JPEG in 15 requests, quota, interrupted HD download, deletion and account changes. Live Drive open. |
| P2. Recovery | Photos | Missing parent stops discovery despite an independently readable snapshot. Isolate journals, recover verified copies and prevent unsafe writes. | File-level denial and independent restoration passed. 6ba5616 keeps mixed histories local. Recheck late versions on fresh restore. |
| A1. Access | Access and lead | Google first, same-account resume, offline unlock, validated recovery copy, device unlock, distinct lock and sign-out, switch accounts safely. | Independent review passed on aa77699, including interrupted restore, canceled selection, lock, account isolation, device revocation and old passwords. Hardware and provider checks open. |
| A2. Account continuity | Lead | Evaluate same-tab authorization, trusted renewal, key rotation and interrupted migration. Keep the manual path and credentials out of exports. | Optional [renewal](renewal.md) cac2fbe passed simulated concurrent rotation. Disabled and unconnected. Requires service configuration, consent and live testing. No key rotation. |
| D1. Photo storage | Objects | Existing full snapshots cap sync at 256 MiB. Store encrypted photos independently, verify before publishing the index, reuse on metadata edits and preserve offline backups. | [Adapter](objects.md) isolated. Dependency checks and dual discovery passed. Keep inactive pending recovery, mixed clients, consent and migration evidence. |
| D2. Longer histories | Objects and lead | New devices need fast previews and full-resolution retrieval. Local cache eviction must preserve the durable copy. | Open. Rehearse migration, storage limits, 1/5/10 years and interruption before rollout. |
| U1. Application shell | Lead | Google-first entry, shared status, consistent navigation and settings, compact journal, latest comparison, editable layout and quick return. | 2f34be5 added an optional local reminder. Verify it across slots. See browser evidence below. |
| U2. Capture | Capture | At 390 × 844 in the sample the camera began at y=907 and Save at y=1617. Bring capture and save into reach, support timers, imports, reference, retake, skip and draft recovery. | Independent review passed on ad19c2d including cancellation, retries, decoding and duplicate labels. Hardware checks open. |
| U3. Compare and insights | Compare | First comparison started at y=904. Lead with photos, support date shortcuts, alignment, playback, export, changes and report sources. Preserve missing angles and exact versions. | Selection identity, report numbering, tie ordering and [offline report export](comparison.md) passed on ad19c2d. Recheck 7ef6a3f for removed report sources. |
| U4. Settings and privacy | Settings | Replace long page with Journal, AI and App categories, status summaries, device controls, actual data destinations and backup verification. | Independent review passed on e4a9bae. Direction wording and latest backup verification fixed. Recheck stale notices with S2. |
| B1. Data ownership | Settings and transfer | Provide encrypted backups, readable photo archive, JSON and CSV, comparison report, import preview, safe merging and deduplication. | Independent review passed on e4a9bae. Verified [selective import](backup-import.md), evidence dates, immediate backup readback and deduplication with fictional data. |
| I1. Analysis | Assistant | Centralize models, session key, usage and cost, request preview, cancellation, validation and duplicate protection. Protect original images. | Independent review passed on ad19c2d. Mocked consent, key handling, billing, cancellation, invalid responses and stale saves. No live calls. |
| I2. Chat | Assistant | Temporary first, explicit dates, views and versions, no implicit context, no edits, review and cancellation. | Independent review passed on ad19c2d. Explicit context and stale sources, temporary sessions and cancellation verified. Sample reply verified in the browser. |
| I3. Later choices | Assistant and lead | Opt-in encrypted chat history, export and sync, retention, additional providers, budgets and local response repair. | [Local history](private-data.md) passed on f2e5d8c including consent, navigation, deletion and lock. No cloud history, additional provider, budget enforcement or automatic repair. |
| R1. Updates | Updates | Protect pending work, verify offline files, compatible recovery, durable update choices and standalone 0.x build. | Independent review passed on 86ecea5. Simulated recovery, skip, rollback, interrupted activation and private writes. Old and newly installed clients still need device checks. |
| R2. Integrated verification | Lead | Run isolated tests, build and checksums. Check responsive and keyboard workflows, wrong accounts, offline restarts, restore, quota and privacy. | In progress. Isolated Git archive 6ba5616 passed 417 tests, build and full manifest check. Integrated 86ecea5 passed 434 tests. Repeat on the final build. |
| R3. Real devices and providers | Lead | Dedicated QA Google sign-in, upload, readback, second-device restore, permission expiry, physical cameras and device verification. | Unverified. No personal data or paid requests. |

## Browser evidence

The coordinating lead tested local build `45d1f9cd77ee` at 148adbd with a synthetic Google client ID. In the in-app browser at 390 × 844, the Google action began at y=395. The Capture camera button moved from 907 to 340, Save from 1617 to 790 and the first Compare image box from 904 to 352. Saving one fictional photo raised the sample count from three to four. A new sample Chat question showed no earlier exchanges and produced its preset offline reply. No horizontal document overflow appeared in the sampled views at 320 and 1280 CSS pixels. This observation predates subsequent fixes. It covers neither provider authorization nor camera hardware.

The lead repeated onboarding in the in-app browser with an empty, isolated site and synthetic configuration at 6ba5616 (build `62b8c4a04a80`). Created an empty personal journal, confirmed the generated key, verified offline files, locked, refreshed and reopened with the same key. Settings showed Privacy center, Add from a backup and Install & updates with no document overflow at 320 pixels. The authenticator was unavailable, leaving manual unlock visible. No account, camera or paid request was used.

## Remaining product decisions

Prioritize long-term storage management, a verified folder link, event summaries, batch date confirmation and duplicate warnings. Evaluate photo grouping, household profiles and consent for any scheduled AI separately. Keep manual capture, comparison, recovery and local summaries useful with no provider.

## Cross-feature checks

1. Log in, take one photo, close during a draft and reopen. A local success must never imply Drive confirmation.
2. Interrupt an upload before and after receipt, delete or retake, retry and restore on a clean second client. Check every copy and linked report.
3. Switch accounts or lock during transfer, AI preview or Chat. No stale grant, selection, key, response or draft may cross journals.
4. Update with work pending. Keep the selected app usable and preserve encrypted data, including earlier backups.
5. Compare a missing view, open the exact selection for AI, cancel, then export. No implicit extra images or fees.
