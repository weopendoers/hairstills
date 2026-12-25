# Development recommendation

This document records the original plan. See the [current overview](../README.md) for implemented scope. The owner subsequently authorized development and temporary hosting with a private source repository. V0 brings dated photo exports forward. The 0.1.0 work adds optional encrypted journal sync, all 33 observation topics and instant capture. The earlier milestone and timer proposals below are historical. Automatic physical measurements and area percentages still require repeatability studies.

## What to decide first

1. Can one person reliably photograph the same area again? Prioritize the rear camera, preview orientation, timer, import and an adjustable reference overlay. Test the crown early. If four views are burdensome, prioritize Quick and let people persist a shorter template.
2. Can they still compare the same evidence after losing a browser profile? Make complete, tested recovery part of the first useful journal.
3. Will an optional analysis show something the user can check? Start with the [small visual subset](observations.md) and put evidence next to each statement. Defer percentages and automatic grading until repeatability is established.

## Proposed milestones and gates

| Milestone | Deliverable once authorized | Acceptance check |
| --- | --- | --- |
| Feasibility | Camera and import trial on a real iPhone and Android phone, desktop viewer, synthetic photo storage and recovery trial | A person can capture the crown without an assistant, recover after a denied permission, verify left/right and reopen a restored image at full detail. Record browser and device gaps. |
| P0 · Manual journal | Offline shell, one to many photos per session, templates, drafts, dates, notes, timeline, pinned baseline, aligned side-by-side view, synchronized zoom, slider, local encryption and full backup | In airplane mode after initial setup, take or import one photo, skip or retake a view, interrupt and resume, compare a chosen subset, restore on a clean device and reproduce the comparison. No AI, network account or Drive required. |
| P1 · Optional AI | Single-session, paired and focused analysis, explicit selection, review, costs, evidence and history | One date gives no trend. A missing view stays missing. Only reviewed crops reach a mock provider. Cancellation sends nothing. Failures leave records intact. |
| P2 · Longer histories | Optional encrypted Drive sync, event and symptom timeline, white-hair tracking, annotated regions, date playback, reminders, shareable comparison sheets and scoped questions | Test two offline devices, concurrent edits and deletes, partial uploads, expired access and account switches. Reopening after sync reproduces all selected records. |
| P3 · Measurement research | On-device alignment and region masks, part width and coverage experiments | Characterize same-day variability and agreement with independently reviewed reference data. Publish no quantitative claim until the measurement and minimum detectable change are justified. |

## What to carry over from Menumoir

The comparison uses [Menumoir at 42b6906](https://github.com/weopendoers/menumoir/tree/42b6906). Borrow its engineering practices. Keep separate origins, permissions, data, provider settings, keys, source and release decisions.

| Reference | Recommendation |
| --- | --- |
| [Public PWA](https://github.com/weopendoers/menumoir/blob/42b6906/README.md) | Begin with a small static client, browser modules, deterministic builds and synthetic tests. Reassess the supported Node version before implementation. One source for the offline app and a fictional in-memory sample. |
| [Request preview](https://github.com/weopendoers/menumoir/blob/42b6906/src/ai-review.mjs) and [selected context](https://github.com/weopendoers/menumoir/blob/42b6906/src/chat-context.mjs) | Share selection logic. Generate the review from the actual provider payload. Confirm the intended images, recipient and cost before sending. |
| [Structured requests](https://github.com/weopendoers/menumoir/blob/42b6906/src/structured-run.mjs) | Freeze a reviewed request, validate the response and handle duplicate, late and failed calls explicitly. |
| [Photo cache](https://github.com/weopendoers/menumoir/blob/42b6906/src/photo-cache.mjs) and [backup formats](https://github.com/weopendoers/menumoir/blob/42b6906/docs/portability.md) | Menumoir can evict meal photos after a day or at count and size limits. Its journal backup excludes images. Hairmoir needs independent durable photo objects inside the recovery plan. |

Defer invitation quotas, managed provider billing, unattended summaries, and a central backend. Favor an accessible phone workflow with keyboard support on desktop. Verify updates without losing a draft or opening an incompatible data version.

## Proposed boundaries and data model

Keep capture, manual viewing, journal persistence, optional backup/sync and optional analysis separable. A stalled service must never block saving a photograph.

| Record | Stable references and contents |
| --- | --- |
| Session | ID, local capture time, time zone and offset, source, conditions, notes, draft state, preferred photo per view. Use IDs to distinguish same-day sessions. |
| View and template | Stable view ID, anatomical side, optional parent area, label and ordered template membership. Preserve historical definitions when renamed. |
| Photo | ID and version, session and view IDs, source orientation, quality flags, encrypted master reference, dimensions and integrity metadata. |
| Region and comparison | Original coordinates, optional transform, chosen sessions, pinned baseline, view IDs, metric IDs and selected versions. Alignment must be reversible. |
| Observation and event | ID, time, source, region, optional measurement and unit, correction history. Keep manual records separate from model output. |
| Analysis | Mode, explicitly chosen photo versions, regions, questions, recipient, model and rule versions, evidence, comparability, limitations, status, cost metadata and user feedback. |

A retake creates a new version. Keep previous findings visibly tied to the older version. A deliberate deletion must support removing dependent images, crops and derived data. Flag or remove reports whose evidence was deleted. Explain the limits of deleting exported copies and provider-held data.

## Storage and recovery

- Evaluate IndexedDB for transactional metadata and encrypted binary objects, with a file store such as OPFS if measured workloads warrant it. Keep the service worker cache limited to versioned application resources. Thumbnails are rebuildable and should be protected like their originals.
- Use established authenticated encryption and a reviewed key-recovery design. Keep recovery material and provider credentials outside backups, source, logs and exports. Verify unlock and recovery with a clean profile before any real-data pilot. Explain irreversible loss if recovery material is unavailable.
- A completed local write and a completed backup are different states. Check available storage, request persistence where supported, warn before quota exhaustion and show the last verified backup. Browser storage may be reclaimed or cleared. See [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/).
- Offer user-held encrypted exports from the first release. Include a versioned manifest, sessions, master photos, custom views, measurements, events, annotations and saved reports. Verify integrity and completeness before activating a restore. Support interruption, safe repeated import, conflicts and damaged or missing objects. Separately offer a redacted human-readable export with explicit privacy review.
- Six photos per month at 1–2 MB each imply roughly 72–144 MB per year before overhead. Weekly capture at that size implies 312–624 MB. Test larger originals, long histories and memory pressure. Decode only visible frames at the needed resolution.
- Later Drive sync should transfer changed encrypted objects and small manifests. Commit manifests only after referenced objects are available. Preserve competing revisions and deletion markers through offline retries. Prevent old device snapshots from resurrecting deleted photos. Sync alone cannot replace a separately restorable backup.

## Analysis contract

1. Intersect selected sessions, exact view IDs, regions and questions. Never auto-include a nearby date or extra angle. Offer missing views as optional additions. Eliminate irrelevant images and duplicate references. If the set is empty, explain why and send nothing.
2. Check orientation, framing, wetness, exposure, styling and focus locally where possible. Keep all originals available for manual review. For an unmatched pair, give a reason and withhold a trend. Offer a retake without losing the saved record.
3. Prepare cropped, downsampled copies locally. Remove location and EXIF data. Offer face masking or cropping and show any remaining identifiable content. Omit names, filenames, history and notes unless specifically needed and selected. No external analytics or automatic upload.
4. Preview the exact copies, dates or relative intervals, selected context, model, provider, retention terms and possible cost. Reconfirm changed scope. A personal key is optional. Assess browser key exposure and provider support before deciding on direct requests. Never ship a shared secret in the client.
5. Validate per-region results. Require a visible finding, supporting photo IDs, comparison quality, uncertainty and limitations. Reject unselected evidence, diagnoses, invented counts or unsupported measurements. Keep direction separate from comparability. Allow increased, possibly increased, no clear difference, possibly decreased, decreased or cannot compare, always naming the property.
6. Keep the immutable inputs linked to user-reviewed results. Reject stale replies following edits or deletion. Deduplicate repeated taps, distinguish a failed call from an unknown billing outcome and require confirmation for any new charge. Never automatically retry a potentially paid request.

## Tests to plan before a pilot

- Repeat one image, compare identical copies, exchange date order and capture ten same-day repeats. Look for false changes. Compare results across model versions without silently joining incompatible trends.
- Vary distance, tilt, hair tension, dry versus wet, flash, glare, part, hairstyle and recent cuts. Check straight, curly and coily hair, gray hair, skin tones and low hair-to-scalp contrast with separately consented evaluation material. Use synthetic fixtures in the repository.
- Test a single view, all views, custom renames, a missing crown, two same-day sessions, an interrupted retake, a time-zone change, phone controls, desktop keys, large type and an older cached shell.
- Simulate a full disk, a broken or duplicate backup, wrong key, deleted image, concurrent clients and an interrupted upgrade. Reopen and compare actual restored records, views, photos and reports.
- Inspect outgoing requests with mocks. Reject accidental extra images, faces outside selected regions, source metadata, unrelated notes and account crossover. Exercise cancellation, malformed output, uncertainty and late replies. Exclude raw payloads from diagnostics.

## Open choices for later review

Confirm the smallest usable capture template with people trying it independently. Choose the recovery flow after measuring backup size and ease of restoration. Evaluate direct provider support and operating cost only after the manual flow works. Revisit native capture if real devices cannot reproduce the required angles. Review the provisional name, license, clinical claims and privacy terms separately before any public launch.
