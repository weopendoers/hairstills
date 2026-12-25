# Hair Stills development and verification

The owner requested a standalone application with familiar Menumoir workflows. The baseline is 9dc6f32. Keep app versions in the 0.x series until the owner declares the formal launch. Existing data identifiers, including internal format revisions, are compatibility contracts.

## How to use this record

Update a row with the reviewed revision, observed result and next action at each handoff. A change needs a separate reviewer, corrections and a recheck, then an integrated check. Track local review, provider tests, publication and live verification separately. No rollout or conversion of existing data is implied. Use fictional records. The build, tests, offline app, OAuth configuration, storage and releases belong to Hair Stills alone. Read the [development background](development.md) for design history.

## Work and acceptance

| Work | Owner | Baseline and expected result | Status and next check |
| --- | --- | --- | --- |
| S1. Pending upload | Reconcile | Interrupted before dispatch, locally deleted, retry produced encrypted snapshots with 0, 1 and 0 records. Reconcile acknowledged writes and never newly upload obsolete content. | Assigned. Test lost replies, reopen, deletes and a concurrent edit. |
| S2. Continuous editing | Reconcile | Draft blocks every exchange. Keep drafts private, continue committed work where safe, bound retries, preserve offline edits and competing deletions. | Assigned. Verify conflict scope and stale sessions. |
| P1. Readable exports | Photos | 1,599 px selected but skipped. A first 1,600 px JPEG took 20 mocked requests. Accept small saved photos, verify bytes, preserve selection and indicate quota, access and partial failures. | Assigned. Verify transfer and recovery in mocks, then on a dedicated account. |
| P2. Recovery | Photos | Missing parent stops discovery despite an independently readable snapshot. Isolate journals, recover verified copies and prevent unsafe writes. | Assigned. Test incomplete and unrelated journals together. |
| A1. Access | Access and lead | Google first, same-account resume, offline unlock, validated recovery copy, device unlock, distinct lock and sign-out, switch accounts safely. | Assigned. Test old passwords, cancellation, device denial and account separation. |
| A2. Account continuity | Lead | Evaluate same-tab authorization, trusted renewal, key rotation and interrupted migration. Keep the manual path and credentials out of exports. | Open. Verify service and user consent requirements separately. |
| D1. Photo storage | Objects | Existing full snapshots cap sync at 256 MiB. Store encrypted photos independently, verify before publishing the index, reuse on metadata edits and preserve offline backups. | Assigned. Prove restoration and fail closed on missing objects before any activation. |
| D2. Longer histories | Objects and lead | New devices need fast previews and full-resolution retrieval. Local cache eviction must preserve the durable copy. | Open. Rehearse migration, storage limits, 1/5/10 years and interruption before rollout. |
| U1. Application shell | Lead | Google-first entry, shared status, consistent navigation and settings, compact journal, latest comparison, editable layout and quick return. | Open. Check phone and desktop, keyboard, lock and stale tabs. |
| U2. Capture | Capture | At 390 × 844 in the sample the camera began at y=907 and Save at y=1617. Bring capture and save into reach, support timers, imports, reference, retake, skip and draft recovery. | Assigned. Check single shot through reopen, cancellation and permissions. |
| U3. Compare and insights | Compare | First comparison started at y=904. Lead with photos, support date shortcuts, alignment, playback, export, changes and report sources. Preserve missing angles and exact versions. | Assigned. Inspect manual and AI selections on the same pair. |
| U4. Settings and privacy | Settings | Replace long page with Journal, AI and App categories, status summaries, device controls, actual data destinations and backup verification. | Assigned. Check focus, deep links, export omissions and cancellation. |
| B1. Data ownership | Settings and lead | Provide encrypted backups, readable photo archive, JSON and CSV, comparison report, import preview, safe merging and deduplication. | Assigned in part. Check restore in an empty environment and repeat import. |
| I1. Analysis | Assistant | Centralize models, session key, usage and cost, request preview, cancellation, validation and duplicate protection. Protect original images. | Assigned. Inspect mocked payload, costs and late replies. |
| I2. Chat | Assistant | Temporary first, explicit dates, views and versions, no implicit context, no edits, review and cancellation. | Assigned. Check cross-account isolation, lock, sample and charges. |
| I3. Later choices | Assistant and lead | Opt-in encrypted chat history, export and sync, retention, additional providers, budgets and local response repair. | Open. Require review of each new data flow and paid action. |
| R1. Updates | Updates | Protect pending work, verify offline files, compatible recovery, durable update choices and standalone 0.x build. | Assigned. Exercise previously installed and fresh clients. |
| R2. Integrated verification | Lead | Run isolated tests, build and checksums. Check responsive and keyboard workflows, wrong accounts, offline restarts, restore, quota and privacy. | Open. Record mock and direct observations separately. |
| R3. Real devices and providers | Lead | Dedicated QA Google sign-in, upload, readback, second-device restore, permission expiry, physical cameras and device verification. | Unverified. No personal data or paid requests. |

## Remaining product decisions

Prioritize optional local reminders, configurable locking, a private activity log, storage management, a verified folder link, event summaries, batch date confirmation and duplicate warnings. Evaluate photo grouping, household profiles and consent for any scheduled AI separately. Keep manual capture, comparison, recovery and local summaries useful with no provider.

## Cross-feature checks

1. Log in, take one photo, close during a draft and reopen. A local success must never imply Drive confirmation.
2. Interrupt an upload before and after receipt, delete or retake, retry and restore on a clean second client. Check every copy and linked report.
3. Switch accounts or lock during transfer, AI preview or Chat. No stale grant, selection, key, response or draft may cross journals.
4. Update with work pending. Keep the selected app usable and preserve encrypted data, including earlier backups.
5. Compare a missing view, open the exact selection for AI, cancel, then export. No implicit extra images or fees.
