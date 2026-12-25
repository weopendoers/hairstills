# Hair Stills development and verification

The owner requested a standalone application with familiar Menumoir workflows. The baseline is 9dc6f32. Keep app versions in the 0.x series until the owner declares the formal launch. Existing data identifiers, including internal format revisions, are compatibility contracts.

## How to use this record

Update a row with the reviewed revision, observed result and next action at each handoff. A change needs a separate reviewer, corrections and a recheck, then an integrated check. Track local review, provider tests, publication and live verification separately. No rollout or conversion of existing data is implied. Use fictional records. The build, tests, offline app, OAuth configuration, storage and releases belong to Hair Stills alone. Read the [development background](development.md) for design history.

## Work and acceptance

| Work | Owner | Baseline and expected result | Status and next check |
| --- | --- | --- | --- |
| S1. Pending upload | Reconcile | Interrupted before dispatch, locally deleted, retry produced encrypted snapshots with 0, 1 and 0 records. Reconcile acknowledged writes and never newly upload obsolete content. | Reopened. a92354b distinguishes preparation from media. Second review reproduced late resurrection after a competing resolution, pause races and failed folder setup. Await new engine and adversarial retest. |
| S2. Continuous editing | Reconcile | Draft blocks every exchange. Keep drafts private, continue committed work where safe, bound retries, preserve offline edits and competing deletions. | Field merge, draft projection and storage isolation reviewed on 148adbd. Bounded retry f61b912 and draft dispatch 2c28cca under integration review. |
| P1. Readable exports | Photos | 1,599 px selected but skipped. A first 1,600 px JPEG took 20 mocked requests. Accept small saved photos, verify bytes, preserve selection and indicate quota, access and partial failures. | Initial transfer 3f3ea45. baa1120 fixes delete-during-download. Recheck mocked readback, then a dedicated account. |
| P2. Recovery | Photos | Missing parent stops discovery despite an independently readable snapshot. Isolate journals, recover verified copies and prevent unsafe writes. | 1d22754 isolates access denied on a parent. Recheck startup and restore. |
| A1. Access | Access and lead | Google first, same-account resume, offline unlock, validated recovery copy, device unlock, distinct lock and sign-out, switch accounts safely. | Integrated through b4835f9. Five review findings verified fixed. A returned browser must also rediscover an interrupted restore. Retest and verify platform PRF. |
| A2. Account continuity | Lead | Evaluate same-tab authorization, trusted renewal, key rotation and interrupted migration. Keep the manual path and credentials out of exports. | Optional [renewal](renewal.md) cac2fbe is unconnected. Retest two-tab renewal. Activation needs service configuration, consent and live testing. No key rotation. |
| D1. Photo storage | Objects | Existing full snapshots cap sync at 256 MiB. Store encrypted photos independently, verify before publishing the index, reuse on metadata edits and preserve offline backups. | Inactive [adapter](objects.md) 983324d. Recheck ancestry, isolation and delayed uploads. No migration. |
| D2. Longer histories | Objects and lead | New devices need fast previews and full-resolution retrieval. Local cache eviction must preserve the durable copy. | Open. Rehearse migration, storage limits, 1/5/10 years and interruption before rollout. |
| U1. Application shell | Lead | Google-first entry, shared status, consistent navigation and settings, compact journal, latest comparison, editable layout and quick return. | Integrated through b4835f9. Simulated stale, paused and draft states, deep link verified. First responsive run below. |
| U2. Capture | Capture | At 390 × 844 in the sample the camera began at y=907 and Save at y=1617. Bring capture and save into reach, support timers, imports, reference, retake, skip and draft recovery. | aaad4dd addresses photo races and duplicate angle labels. First sample passed. Recheck completion ordering and cancellation. |
| U3. Compare and insights | Compare | First comparison started at y=904. Lead with photos, support date shortcuts, alignment, playback, export, changes and report sources. Preserve missing angles and exact versions. | b070b07 and 43cc0ae address evidence numbers and handoff. Recheck repeated dates and missing views. |
| U4. Settings and privacy | Settings | Replace long page with Journal, AI and App categories, status summaries, device controls, actual data destinations and backup verification. | 72cfe6c addresses stale backup success and ambiguous direction. Recheck coordinated settings. |
| B1. Data ownership | Settings and transfer | Provide encrypted backups, readable photo archive, JSON and CSV, comparison report, import preview, safe merging and deduplication. | c24a4c3 resolves evidence dates and refresh after [import](backup-import.md). Recheck download after import. |
| I1. Analysis | Assistant | Centralize models, session key, usage and cost, request preview, cancellation, validation and duplicate protection. Protect original images. | e4a9bae fixes stale save, consent and contradictory provider results. Retest with mock requests. |
| I2. Chat | Assistant | Temporary first, explicit dates, views and versions, no implicit context, no edits, review and cancellation. | e4a9bae blocks key-shaped drafts. First fictional question and response passed in the browser. Recheck account and context boundaries. |
| I3. Later choices | Assistant and lead | Opt-in encrypted chat history, export and sync, retention, additional providers, budgets and local response repair. | [Local history](private-data.md) b3bd085 needs independent recheck. Cloud history, other providers, budget enforcement and repair remain open. |
| R1. Updates | Updates | Protect pending work, verify offline files, compatible recovery, durable update choices and standalone 0.x build. | aa77699 addresses canceled switches, corruption and rollback. Recheck installed client and interrupted selection. |
| R2. Integrated verification | Lead | Run isolated tests, build and checksums. Check responsive and keyboard workflows, wrong accounts, offline restarts, restore, quota and privacy. | In progress. Integrated aa77699 passed 407 Node tests, build and checksums. Repeat after remaining changes. |
| R3. Real devices and providers | Lead | Dedicated QA Google sign-in, upload, readback, second-device restore, permission expiry, physical cameras and device verification. | Unverified. No personal data or paid requests. |

## Browser evidence

The coordinating lead tested local build `45d1f9cd77ee` at 148adbd with a synthetic Google client ID. In the in-app browser at 390 × 844, the Google action began at y=395. The Capture camera button moved from 907 to 340, Save from 1617 to 790 and the first Compare image box from 904 to 352. Saving one fictional photo raised the sample count from three to four. A new sample Chat question showed no earlier exchanges and produced its preset offline reply. No horizontal document overflow appeared in the sampled views at 320 and 1280 CSS pixels. This observation predates subsequent fixes. It covers neither provider authorization nor camera hardware.

## Remaining product decisions

Prioritize optional local reminders, storage management, a verified folder link, event summaries, batch date confirmation and duplicate warnings. Evaluate photo grouping, household profiles and consent for any scheduled AI separately. Keep manual capture, comparison, recovery and local summaries useful with no provider.

## Cross-feature checks

1. Log in, take one photo, close during a draft and reopen. A local success must never imply Drive confirmation.
2. Interrupt an upload before and after receipt, delete or retake, retry and restore on a clean second client. Check every copy and linked report.
3. Switch accounts or lock during transfer, AI preview or Chat. No stale grant, selection, key, response or draft may cross journals.
4. Update with work pending. Keep the selected app usable and preserve encrypted data, including earlier backups.
5. Compare a missing view, open the exact selection for AI, cancel, then export. No implicit extra images or fees.
