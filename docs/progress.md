# Hair Stills development and verification

The owner requested a standalone application with familiar Menumoir workflows. The baseline is 9dc6f32. The owner named 1.0.0 the first full release on 2026-12-26, which ended the 0.x series. Existing data identifiers, including internal format revisions, are compatibility contracts.

## Drive tests and temporary chats · 2026-12-27

The Drive tests now share setup for simulated devices. The [Chat guide](chat.md#temporary-and-saved-chats) explains which preferences, photo trims and usage records can remain after a temporary chat clears. All 75 affected Drive tests and 113 Chat and private data tests passed locally. App behavior and storage are unchanged.

## Documentation follow-up · 2026-12-26

The [journal guide](journal.md) covers everyday use. The [storage table](drive.md#photos-in-drive) distinguishes readable photos, earlier encrypted journals and independent backups. [Resume here](../HANDOFF.md#resume-here) separates new assignments from historical work. The [release guide](release.md#browser-checks) distinguishes browser environments.

## Photo check, two starting angles and versions from 1.0.0 · 2026-12-26

- **Check after the shutter.** [capture-review.mjs](../src/capture-review.mjs) holds the stored JPEG over the camera with **Retake** and **Use photo**. The photo is in the draft first, so no way of leaving can lose it. A replaced draft photo waits among the earlier photos until **Use photo** or **Undo**. The buttons open after a third of a second, so a double tap on the shutter answers nothing. The camera turns off after 30 seconds.
- **Removed.** The camera’s “Review Front” and “Retake Front” buttons and deleting an angle other than the selected one. The check replaces them.
- **Starting angles.** New journals follow Front and Top. Existing journals keep theirs, also those that never changed the old four. A journal has no field that could tell every device about a one-time change, so a second device could undo a later choice.
- **Versions.** Pages up to 0.21.1 would have ignored an update to 1.0.0. The worker now [answers them](updates.md#build-and-verification) with a version they accept.

## Photos in Chat · 2026-12-26

The owner asked for photos by date and by angle, sent photos in the conversation, and Temporary chat as an icon. [Chat](chat.md) describes the result. No stored format changed, and nothing new is stored or sent.

- **Picker.** A grid by month or by one angle. Arrow keys move between photos, so Tab passes 300 of them in one step.
- **Sent photos.** A message shows the exact copies that were sent, held in memory until the chat closes or the journal locks. Saved chats keep only the caption as before and look the photo up in the journal. A photo replaced under the same date and angle therefore cannot be recognized as different.
- **Follow-ups** still send the photos. One line in the box says so and turns it off. A reopened chat sends none until asked, as before.
- **Failure.** The question and photos return to the box. Nothing is sent again by itself.
- **Temporary chat** is one button with two shapes. The first explanation, questions before a chat is lost and storage problems stay on the page.
- **Printing** now shows the whole conversation without the controls.
- **Removed.** The list of dates, the switch with its permanent text, the photos kept in the box after sending and the separate button to attach earlier photos.
- **To check on real devices.** A phone keyboard, a screen reader, photos from Google Drive and a live reply.

## Saved chats in one place, fewer repeats · 2026-12-26

The owner asked that chat history leaves Settings and that clear repeats go. No stored format changed.

- **Saved chats** are only in **History** in Chat. The list comes first. Keeping 5, 20 or 50, turning saving off, and downloading or deleting all are under **Options**. An old address of the Settings page opens the Settings list.
- **Removed repeats.** The link from Settings into one chat, **Customize** on Overview (Trends has it), the state of a running sync shown twice in Drive sync & storage and once more in Who can see your data, the sentence that repeated the lock time above its own field, and a second sentence about OpenAI charges in AI key & model. The sentence about a journal that never locks stays.
- **One name.** The page title of photo exports is **Export photos**, like its heading. The privacy text on the first screen names **AI key & model** instead of a page that no longer exists.

## Deleting reaches Google Drive · 2026-12-26

The owner asked that deleting data can also delete it in Google Drive. The [rules](drive.md#deleting-in-drive) cover single check-ins, the whole journal, other devices and interruptions.

- **Default.** The tick for pictures is on, because people expect deleted to mean deleted. For a whole journal, nothing is selected in advance.
- **One format change.** The existing deletion note can carry `whole`. Journals, backups and versions are unchanged. The sync settings of a device also remember which pictures wait for Trash.
- **Other devices never delete by themselves.** They stop uploading and ask.
- **Checked.** [Unit tests](../test/drive-delete.test.mjs), [random runs](../test/tools/random-sync.mjs) with deletions, and [browser tests](../browser/tests/delete.spec.mjs) with two devices, lost connections, refused files, both devices deleting at once and a device on 0.21.1.
- **Removed.** The manual steps for Drive in Delete data and on the privacy page.
- **Account.** The owner also asked for deleting the account. It takes all journals of the connected Google account, then ends the app's access. The server functions keep nothing about a person.
- **To check with a real account.** Whether the app still sees its earlier files after access ended and was given again, how soon the end of access takes effect, listing files in Trash without a `trashed` term, moving files to Trash under the file-only permission, and how soon a second device sees the note.

## The Drive folder sets itself up · 2026-12-26

The owner decided that nobody has to choose a Drive folder. The path is now `My Drive/OpenDoers/Hair Stills/`. The [rules](drive.md#the-drive-folder) cover finding, several folders, the earlier name, two devices that start together and Trash.

- **One place in the code.** `checkFolder` in [cloud.mjs](../src/cloud.mjs) finds or creates the folder for sync, setup, restore, merge and photo upload. It goes by private marks and identifiers, not by name or place.
- **Rename.** The app folder keeps its identifier, so no file moves. The checks were a lost reply, two devices at once, both names in Drive, no internet, and a device that still runs the previous build beside an updated one.
- **Stored in Drive.** While a first journal starts, the app folder also carries a random identifier and the time. The privacy page says so. No journal format changed.
- **Removed.** The folder picker with its dialog, return page and second Google grant, the checkbox about an existing folder, the question about a folder in Trash, and the Google Picker API from the setup guide.
- **To check with a real account.** Renaming under the file-only permission, how soon a new folder and a mark show on a second device, and taking a folder out of Trash.

## Ratings in Journal, clearer charts and one rule for photos · 2026-12-26

Changes after the seventh blind test. No stored format changed, and nothing new is stored.

- **One rule for photos.** The angles of a scale in [metrics.mjs](../src/metrics.mjs) count for your own rating and for an AI review. Hairline takes Front and both temples, Thinning also takes Back, and Part line also takes Top. A Front photo alone can now be rated. In a request, Front is asked with scale 08 instead of 07 and Back with 02 instead of 03, so results count under the topic people see. Findings from 0.19.0 to 0.20.1 on 03 and 07 keep the names of those scales. The kinds of data that are sent did not change.
- **AI review** says in one sentence what it looks at before anyone pays, and lists what it does not cover with the reason.
- **Charts** open on the newest reading, count the dates out of sight and say why a date is empty.
- **Capture** asks before it discards without moving the page, and opens on an angle the person uses. Hair length starts on the area measured most often.
- **Labels.** The five answers for Frizz and Flakes got everyday words with the same meaning and order.
- **Menu.** Capture has a filled frame around its icon and Compare an outlined one, on every screen. The mint field alone marks the open screen. Contrast is at least 7:1. The widths no longer change with the selection.
- **Examples.** Each angle uses [one pair of photos](capture.md#example-photos) in Capture, the camera and a new journal, a woman on the left and a man on the right. Front, Top, Crown and Back are cut from the two older sheets. The other seven were made with image generation, with [long hair](../src/guide-long.jpg) and the former short hair sheet as references. The owner approved that source. All people are fictional, and no personal photo was used. The right side and temple mirror the left ones. The 14 new files add 0.5 MB to the offline copy.
- **Not built.** A rating needs a photo from that day, because a saved check-in must have one. Shedding and itching have no scale, and a new scale or event type would change the format. They fit as an event with a note, and the form says so.
- **Removed.** The drawings for each angle, the four-in-one sheet of short hair, the sheet positions in CSS, the note for photos without a rating, the function that chose a second scale per angle, the warning about older app versions in the measurement form, an unused icon and unused exports.

## A change always says more or less of what · 2026-12-26

After the ten topics, Trends showed “Thinning · Possibly less” for a finding of less visible coverage, the opposite of what it meant. The topic name had replaced the scale name, and “Possibly less” belonged to the scale. [One function](../src/metrics.mjs) now writes every change with what it counts, for Trends, charts, Overview, AI reports, their first line and saved reviews. A chart whose high levels contradict its topic keeps the name of its scale, so an AI-only chart of coverage is called Coverage. Stored values, saved report text, requests and exports are unchanged. A [test](../test/directions.test.mjs) checks all 33 scales in both directions against a table written by hand.

## Two choices on the first screen · 2026-12-26

The first screen offers **Continue with Google Drive** and **Use this browser only** without a storage menu. The locked screen asks for the password first, then Face ID or a passkey. **More ways to open a journal** replaces the folds for backup files and other saved journals and appears as [one screen with a row for each way](access.md#entry-screens). Numbered journals are gone. No data format changed and nothing new is stored. The account email is still kept in memory only, so a locked Google journal shows **Google Drive** and its last sync. The choice to stay connected moved from the first screen to the locked screen. [Browser tests](../browser/tests/entry.spec.mjs) cover several journals in one browser, a damaged photo, a simulated passkey and the keyboard, at three sizes and with double text size. A real passkey and a real screen reader were not checked.

## Sync asks instead of staying busy · 2026-12-26

When one check-in was changed on three devices, sync could go on without end. While the question about it is open, each device takes over everything else but stays on its own version. The [merge](../src/journal-sync-merge.mjs) then listed check-ins in an order that depends on the shared version it started from. Devices took the other order for a change, uploaded again and never asked. A note stayed unseen on the other device. No format changed: comparing two versions now ignores the order of check-ins, reviews, angles and earlier photos, which nothing on screen depends on. **Keep both** adds only note lines that are not there yet. Blank lines between them stay. It could also do nothing and ask again when the current photo on one device was an earlier photo on the other. The joined check-in now lists that photo once. A [unit test](../test/drive-conflicts.test.mjs) and a [browser test](../browser/tests/drive-bench.spec.mjs) with three devices fail on 0.20.0. [Random runs](../test/tools/random-sync.mjs) compare any two versions with two or three devices. A deleted check-in could also come and go without end between devices with an open question. A device now stops after it returned to the same state twice, so undoing a change still arrives. Its sync checkpoint keeps salted fingerprints of those states, never their content, and forgets them after an answer or when sync is turned off or on. A device that stays on 0.20.0 or older keeps uploading while a question is open. It stops once the question is answered on any device.

A device now also records what it took over while a question waits. A version file in Drive can carry the end of the ID of the other version and the first eight characters of each waiting check-in ID. For all other check-ins, both sides then start from that version. Deleting a check-in or undoing a change during a question therefore stays done. The takeover and its record are saved in one step. App versions up to 0.20.1 ignore the record and work as before.

New photos in Drive have [readable names](drive.md#photos-in-drive). The settings page is called **Drive sync & storage**, and small photos are called smaller versions everywhere.

The owner decided that app versions older than this one no longer need to work beside it. Removed: the repair for an answer given on 0.15.1 with **Use this version**, the writing of smaller copies of complete versions, and the check for exported photos without app details. Kept, because existing files and journals need it: all earlier journal and backup formats, encrypted versions with photos in Drive and the question about ordinary pictures, reading smaller copies of complete versions, the order of versions with missing parents, and photo repair.

## Everyday words and shorter pages · 2026-12-26

Screens use [one everyday word for each idea](observations.md#words-people-see), and a [test](../test/words.test.mjs) keeps the old words out. New AI results go by their topic and name the exact scale once opened. Stored fields, IDs, scales and saved reports are unchanged. The words sent to OpenAI are unchanged too. In Chat at 390 × 844 with two photos attached, the answer area went from 339 to 469 px. In a review, models and prices moved into **Model and prices**. The most a request can cost and what is sent stay in view.

## Ten topics in everyday words · 2026-12-26

Trends, Capture and AI review offer [ten topics](observations.md#ten-topics) instead of 33. The list was approved by the coordinating lead, and the owner has not confirmed it yet. It lives in [one table](../src/topics.mjs). No data format changed: all 33 scales still open, show, sync and export, and exports keep the original names. An AI report repeats the length change the person measured. Nothing new is sent.

## Compare starts with the photos · 2026-12-26

Compare puts the photos under the title, the older one always on the left, and the tools below them. Align takes [a finger, two fingers or the mouse](../src/compare-adjust.mjs) on the photo itself, and the split view has one divider, its handle. A [conclusion](comparison.md#write-down-what-you-see) about two dates is a line in the note of the newer check-in, so no data format changed and nothing new is stored or sent. Alignment is still forgotten on a refresh. Pinch and drag were checked with simulated touch, not on a real phone.

## Photo swaps no longer interrupt a page · 2026-12-26

After an upload this device swaps a photo for its smaller version under a new ID. Compare, Trends and AI review now [find the photo by its source](../src/compare-selection.mjs), as Chat already did, so an open page keeps working and asks for nothing. A change from another device still asks for a refresh. A [browser test](../browser/tests/drive-bench.spec.mjs) covers all four pages and a second device on the simulated Drive.

## Clearer choices before a paid review · 2026-12-26

AI review now warns before weak comparisons and offers a better choice, Compare names dates with the same photo, and the review setup is shorter. With two check-ins and one angle at 390 px the setup page went from 2,605 to 910 px. Data formats, request content, consent and cost texts are unchanged. Two crops of one picture are not recognized as the same photo. [Browser tests](../browser/tests/review-setup.spec.mjs) cover both sizes with fictional photos and a mock provider.

## Refresh with the offline copy · 2026-12-26

A lock test failed now and then because the page stayed at “Opening Hair Stills…”. The app was at fault, not the lock. The [service worker](../src/sw.js) checked a clone of each cached file and sent the original. In Chrome 159 about one refresh in five then lost its scripts, also on the start page. The worker now reads the bytes once, checks them and sends those bytes. The journal stayed locked throughout, and another refresh opened it. A device gets this fix after it accepts the update, because the old worker serves the page until then.

## Unsaved reports stay after a lock · 2026-12-26

An unsaved paid report returns after a lock or refresh until it is saved or discarded. The private record `unsaved-reports` holds it without photos. The browser asks before a refresh only when a report could not be stored, and phones can skip that question.

## Ordinary photos in Drive · 2026-12-26

The owner decided that photos go to Drive as [ordinary pictures](drive.md#photos-in-drive), once each, while the journal file and the photos on the device stay encrypted. New journals start that way. Journals with encrypted photos ask once. Other devices follow the choice. The cleanup that rewrote each old version as a compact index is gone, because sync no longer needs the old versions. A plain move to Drive Trash replaces it. Compact indexes written earlier still open. New are checkpoint fields for the answers. No file format changed.

Blind round 6 added a page for [bad moments](settings.md#if-something-goes-wrong), the last backup time while syncing and plainer words. It also confirmed a false request to refresh. After each save the device swaps the uploaded photo for a smaller one, and pages took that for news from another device. Overview, Journal, Settings and Drive sync now take the swap in. Compare, Trends, Chat and AI review still asked in 0.17.0.

## Typed and paid work stays · 2026-12-26

Released with 0.17.0, prepared from `40ccce1` after the sixth blind round. Forms in Trends no longer lose or move a typed reading, a model chosen in a review stays in that review, Settings returns to the prepared photos, an unsaved report asks before a lock, and saved chats keep an unfinished question. The new private record `chat-draft` follows the existing choice to save chats. Journal, backup and sync formats are unchanged.

The automatic lock removed an unsaved report in 0.17.0. [Browser tests](../browser/tests/kept.spec.mjs) cover each path with the mock provider in Chrome.

## Drive sync that survives real life · 2026-12-26

Released with 0.16.0, prepared from `5160c67` after blind tests on a simulated Drive. Sync now continues without old versions, single photos or the whole folder, [combines devices](drive.md#changes-on-two-devices) without dropping check-ins, warns when a newer copy is missing, retries by itself and tolerates a wrong clock. Existing identifiers stay. New are the checkpoint fields for notices, a folder property that names the newest version and a deletion note in My Drive. Earlier versions ignore all three.

The whole-version choice **Use this version** and the stop after three failed tries are gone. Unit tests cover each failure on a simulated Drive, and the testers' situations were replayed on the [bench](../browser/drive-bench/bench.mjs) with two devices and a new one. Real Google behavior after restoring a trashed folder, removing access and permanent deletion still needs a check with the test account.

## Back and Forward · 2026-12-25

Released with 0.16.0, from `5160c67`. A blind tester lost the open journal with every browser Back. [Back](integration.md#back-and-forward) now closes the top layer, then returns to the page before. The first page asks for a second Back before it leaves.

A prompt from the browser (`beforeunload`) was rejected for the first page: phones often skip it and it cannot say that the journal locks. Adding a new entry after every Back was rejected too, because it traps people and browsers skip such entries. Installed apps now keep the outer 24 pixels free of the Chat History swipe, since the phone uses them to go back.

Unit tests cover the order of closing and the history entries. Browser tests cover each kind of layer, page order, drafts, lock, refresh, quick Backs and the first page at 390 × 844 and 1280 × 800 in Chrome. Real edge swipes, the Android Back button, Safari and the return from live Google sign-in remain unverified.

## Automatic lock with Never · 2026-12-25

Released with 0.15.1, prepared from `9d2ef9b`. The owner asked for a 2-minute default, minutes people type themselves and a Never choice behind a privacy warning. [One lock](access.md#automatic-lock) now covers the screen and the background, so the separate background timer is gone. Saved choices of 1, 5 and 15 minutes stay. An unknown value means 2 minutes.

The shorter default would have cut off slow replies in the background, AI reviews, long Drive transfers and an open photo picker. These now hold the lock within limits. The unit tests simulate hours of idle, hidden and sleeping time. Browser tests with a fake clock cover the default, typed and invalid minutes, confirming and canceling Never, a refresh, switching back, a second tab, the picker and a slow Chat reply. Another test covers Drive access that expires while the page stays open or hidden. Checked at 375 × 812 and 1280 × 800. Physical phones, system pickers and live Google Drive remain unverified.

## Basic usage counts and return visits · 0.15.0

Starting from `6efbaf0`, separate the browser’s [usage counts](settings.md#privacy-and-deletion) choice from permission for return visits. Only first-time creation on an eligible device offers a regional default. Earlier journals without a grant stay off because the previous app removed the setting on withdrawal. Restoring a backup does not start counts. The same-origin policy check receives no journal fields. Basic counts keep no local activity markers. Return measurement requires permission. The refusal survives reload and takes priority over pending requests and older grants. Journal storage and Drive access are unchanged.

Synthetic checks cover browser-only and Drive setup, delayed policy checks, failed withdrawal, pausing, revocation across tabs and reopening. Review the [disclosure](../src/privacy.html#usage-counts), the separate Worker deployment and browser checks before rollout. Use the latest client for withdrawal since the earlier app only knows the original control.

## Optional usage counts · 0.14.0

Starting from `4c58d92`, added a browser-wide choice in **Settings → Who can see your data**. Sharing starts off. Only an unlocked personal journal at the official address can send generic labels to the same-origin collector. A confirmed check-in save, a failed local write and a baseline pinned in Compare produce separate labels. Drafts and camera actions stay outside the counts. See the [privacy policy](../src/privacy.html#usage-counts) for retention and withdrawal.

Synthetic checks cover consent, paused sharing, blocked storage, clearing local records on withdrawal, confirmed deletion, failed save and retry, and successful or conflicting pins. The release check compares the payload builder and both browser storage keys with the disclosure. The collector uses a separate Worker route. Verify its configuration, independent review, browser behavior and live totals in the release record before accepting rollout.

## Making every feature real · from 0.10.0

The [handoff](../HANDOFF.md) holds the findings, plan and status. At this checkpoint the work was on the local branch `fix/real-features` and had not yet been published.

**Baseline.** Two new testers without code access used the 0.10.0 build in the in-app browser, one at 390 × 844 and one at 1280 × 800. Neither would keep using it yet. Both understood the example and trusted the privacy wording. Both found that dragging the split line and photos does nothing, that the Trends arrow moves one day and that the yearly headline shows a shorter change. Both could not add a photo, because their tool set files without opening the picker. The browser suite confirms the normal button works, and direct input now works too. Neither downloaded a backup, used a camera or received a real AI reply.

**Wave one.** Five packages ran in separate branches and are merged in `fix/real-features`. The lead read each diff before merging. Later fixes from tester reports, made during integration:

- An open journal locks after the chosen time without use, on screen or in the background. Two testers in a row expected this.
- Journal shows hair length, finds areas by plain words such as “hairline”, keeps other dates visible after an earlier check-in is saved and offers only comparisons with a shared angle.
- AI review on Overview selects both photos shown beside it.
- Part width can be rated on a Top photo. Its optional ratio and AI reviews still need Center part, because older versions reject other angles there. No stored format changed.
- The sample’s hair length now fits its photos, and its summary matches the gray hair finding.

**Combined round.** Two new testers reached all six goals on the combined build without a blocker, and both would keep using it for photos and comparison. Their majors: a routine change could not have its own date, the export dropped zoom and alignment, a second photo on the same day split the comparison, and AI review asked for a paid key too late. The last is fixed. The others are in progress and listed in the handoff.

**0.11.0** releases this wave. Chat is hidden until its rebuild passes, as the handoff requires. Saved chats stay in Settings.

The combined build passes 822 unit tests and 88 browser tests at both sizes.

**0.12.0** adds saved comparison pictures, stronger new passwords, events on their own dates, missed angles joining the same day and moving a photo to another angle. The lead reviewed every branch and fixed a duplicate event that only the combination had. Two new testers reached all goals without a blocker. Their real majors, missing example pictures and an older rating shown as the current result, are fixed and covered by browser tests. No new tester has seen those fixes. Chat stays hidden until its own release. Physical phones, cameras, Safari, live Google Drive, live OpenAI and a real CI run remain unverified.

## Optional reviews for manual AI requests · 2026-12-25

Prepared for 0.10.0 from the independently reviewed local change. Replaced “Always on” and the extra analysis agreement with an explicit send action, optional **Don’t ask again** and [per-action reset](settings.md#review-before-sending). The three choices apply separately to text chat, chat with photos and analysis including follow-ups. A one-time key still requires entry. Existing journals default to review. No migration, key storage change or new network destination.

Independent review caught a possible change of selected photo before direct analysis. Check the displayed selection before preparing the request and again at dispatch. Direct sends also recheck the browser preference after pending checks. Independent verification passed 148 focused tests and simulated changed photos, rate limits, follow-up image reuse and reset from a second tab. The integrated suite passed 765 tests, build and checksums. In-app browser checks used an isolated fixture with synthetic photos and simulated OpenAI replies at widths of 320, 360, 390, 779, 781 and 1084 CSS pixels. Checked keyboard reset, draft recovery, optional preview and direct sending. No physical phone or live provider was used in these checks.

## Readable photo sync in 0.9.0

Integrated with the entry redesign from `7d0f5a5`. Keep cross-version activation exclusive while other clients are open. Older clients cannot interpret linked indexes.

Local development from `9efb075`. Opt-in readable sync reuses saved JPEGs, writes encrypted indexes and replaces verified local originals with one encrypted preview per eligible photo. Independent review caught offline checkpoints, preview identity differences and stale dimensions. Regression coverage includes those transitions, older versions, drafts, reports, partial moves and damaged downloads. Existing standalone snapshots, exports, password changes and full-resolution recovery remain supported.

The in-app browser used isolated synthetic data and simulated Drive. A 2,560 px JPEG produced one upload for two versions, a 994-byte second index and a 1,024 px local preview after reopening. Restoring into an empty vault reproduced the original bytes and the edited note. Settings and cleanup controls were checked at mobile and desktop widths, including 320 px and 1,200 px. No real Drive data was used. Live OAuth, ETag access, conditional Trash updates, multi-device timing and installed-client upgrades require release verification.

## Journal entry redesign on 0.8.0

Based on `9efb075`. Unified setup, unlock and Drive entry in a single card with a new illustration. Retired the split welcome layout, combined options list, inline password instructions and duplicate footer text. Kept photo angle examples in the empty journal, the original local database, encrypted file readers, photo repair and disconnected Drive recovery. Google sign-in still requests file-specific access. Online password recovery would require a separate enrollment and recovery service with new privacy and account-loss tradeoffs. Device verification remains the recovery path.

Independent reviews covered the Settings shortcuts, feedback and update dialogs, logout timing, saved access without a checkpoint and photo selection after a Drive return. Added regression checks for these cases and both ways back to Sync. Local browser checks used fictional data on desktop and narrow screens. Live Google authorization and physical passkey verification remain separate checks.

## 0.8.0 release candidate

The interface changes below are the only feature changes since 0.7.0. Removed the unused welcome eyebrow style and consolidated duplicate thumbnail and draft layout rules. The offline upgrade tests cover compatible background windows from 0.2.0 through 0.7.0, incompatible storage, rollbacks, active windows and an unreviewed future version. Existing journal and backup readers are unchanged.

## Photo-first interface on 0.7.0

Local development based on `290b1eb`. Adapted the public Menumoir PWA’s grouped settings, phone detail navigation, desktop panes, centered chat illustration and bottom composer. Hair Stills retains its own local state, explicit request review, journal access and privacy controls. The six destinations share the new typography and navigation. A single import stays visible for review. Camera sequences and reviewed batches can continue automatically. Journal now opens photos directly, groups date actions under one menu and keeps search and layout separate from Settings. Retired duplicate storage and photo actions, settings search, the header chat shortcut, repeated unlocked footers and the generated line drawings in the sample journal. No journal format, recovery, account or AI payload changes.

- Built-in image generation used fictional subjects and original artwork. Prompt themes for [long hair](../src/guide-long.jpg) and [short hair](../src/angle-photos/front-man.jpg) were everyday adult hair in soft window light, matched front, overhead, crown and back views with a neutral background. The [history sheet](../src/sample-history.jpg) adds dry and damp views and close-ups of the center part for one fictional subject. Some earlier dates reuse dry examples. The [chat illustration](../src/chat-camera.png) combines a camera, instant prints, a comb and foliage. No personal photos are bundled. The build includes only the two named JPEG sheets and the angle photos described above.
- Independent checks covered the shell, capture, settings, chat and corrections. Review and walkthroughs caught a lost edit route after closing Settings, an outdated reminder shortcut, a sample load failure message and the confusing angle change on single import. Tests exercise draft retries, selection isolation, settings summaries, offline assets and release file types.
- In-app browser checks used isolated fictional journals at widths from 320 to 1600 CSS pixels. Checked the settings transition around 780 pixels, navigation around 1120 pixels, sample camera, library import, saving, filtering, photo viewing, comparisons, trends, chat review and cancellation, offline sample reply, reminders, editing and locking. Rechecked the final single-photo preview, gallery, chat, settings and overview on a fresh origin.
- Node 24.13.0 `npm run verify` passed all 728 tests, the offline build and checksum validation. Local work only. No physical camera, live Drive transfer, passkey enrollment or paid provider call was tested.

## 0.7.0 release candidate

The interface review below is the only product change since 0.6.0. Removed permanently hidden header labels while keeping accessible button names. Retired superseded heading, thumbnail and narrow-screen rules. Existing journal and backup formats are unchanged. The offline matrix covers reviewed upgrades from 0.2.0 through 0.6.0, conflicting windows, rollback and an unreviewed future build.

## Interface review on 0.6.0

Based on \`bf6cb97\`. The local UI revision prioritizes photos and readings, groups optional controls and keeps consent, transfer limits, drafts and recovery actions visible when relevant. It consolidates two identical first-check-in buttons, removes redundant single-date export titles and moves chart instructions into chart help. No storage, backup, sync, camera processing, provider or release format changes.

- Independent review caught the capture action placement in personal journals, long angle names, stale setup wording and scroll reset timing. Regression checks cover the live template and quality summary, the sample exit action and the local storage badge.
- In-app browser checks used fictional data and isolated local origins. Tested phone widths of 320 and 390 CSS pixels and desktop layouts at 1200 and 1280 pixels, with additional width checks through 1440. Verified sample camera to saved check-in, empty and filtered journals, four comparison modes, trends, sample analysis and chat, photo export previews and all six settings sections. Also checked local password retry, keyboard navigation, offline verification and reopening the privacy dialog after scrolling to the end.
- Development previews included a synthetic Google client ID for disconnected states. The default build omits it. No physical phones, live Drive transfers, passkeys or paid AI requests were used. Local work only.

## 0.6.0 release candidate

Both rounds below build on 0.5.0. The [update rules](updates.md) cover forward upgrades from 0.2.0 through 0.5.0 with the same journal and backup formats. The offline tests exercise idle, visible and focused windows, changed formats, rollback and an unreviewed future release.

## Second prelaunch review on 0.5.0

Started at `fa0da19`. The first round was carried into `6b624a8` with the same source, tests and shell `99e6064e302f` as the earlier temporary combination. The second round ended at application revision `a805503`. No sign-in, journal format, backup format or provider changes.

| Area | Local commits | Reproduction and verification |
| --- | --- | --- |
| [Photo review](comparison.md) | `098cdc6`, `ebc7b99` | Returning from Chat used to replace an April and January Top pair with five angles from July and January. The in-app browser confirmed the original pair, the April filter and keyboard focus on return. Overview also kept its angle. An independent review found that manually refreshing after a sync could revive an unchecked date. A simulated pull now requires a new selection before review or export. Saved review sources remain restricted. |
| [Capture](capture.md) | `a1ac8fe`, `a3f6a9b`, `d6fa23a`, `ebc7b99` | Confirmed that restoring a removed photo after navigation preserves other edits. An invalid measurement blocked ordinary navigation but allowed locking. Reopening preserved the last valid draft. The reviewer reproduced a stale tab dropping notes. Two local tabs then confirmed the corrected behavior. Unsaved text remained available to copy and the other tab retained the committed baseline. |
| [Private data](private-data.md) | `8d9325a`, `d6fa23a` | Switching away after applying the chat limit retained the confirmed choice. Returned it to Off with no exchanges. Simulated a database close, focus checks, competing revisions, a pending clear, lock and an interrupted download. Removed the unconditional focus redraw and the outdated integration example. |
| [Updates](updates.md) | `38c2fed`, `a805503` | Saving a draft left a stale update warning. Verified the banner cleared without reloading and the explicit switch retained the fictional photo, edited notes and baseline. The reviewer also found a pending sync message that outlived the operation. Simulated sync and backup completion, failure and overlap cleared task warnings without retrying activation. |

Local in-app browser checks covered 320, 390, 1400 and 1600 CSS pixels across the review. Local 0.5.0 shells advanced from `4114a074` to `16135d99`, `d0d322cd` and `fdb77a86`. The final browser verified its offline files and repeated the April comparison. The unconfigured build passed all 724 tests without skips on Node 24.13.0. SHA256SUMS digest `7c6db30b776e0e47b31e10ddfc1f658ff469e7e3e82b280555d498d068724026`.

No publication or deployment. Physical camera and installed phone updates, live Google Drive operations, cross-device recovery and paid provider calls remain unverified.

## Journal entry simplification in 0.5.0

Based on `3f9d3c1`. Entry revision `749e5d9` retains the journal and backup formats used by the reviewed 0.2.0 through 0.4.0 clients. The [entry view](../src/entry.mjs) separates first use, setup, file restore and return visits. Saved journals open with one unlock form. Drive options and password help expand on demand. A failed photo check leads to a separate repair step with the same consent choice. The original unlock field remains available on return. No storage format, recovery permission or sync change.

- Independent review reproduced loss of the storage choice on Back, stale repair messages and a late device prompt opening the wrong journal. Corrections passed focused tests and independent simulations. Repair progress remains accessible during work.
- The in-app browser exercised local setup, return, reload, journal switching, keyboard navigation, wrong passwords and a damaged fictional journal with simulated Google and Drive. Repair retained a draft, and unlocking after lock resumed sync. Removed a conflicting input width rule after the repair checkbox crowded out its label. Rechecked the label at 375 CSS pixels. Layout checks also covered 320, 799, 801 and 1600 pixels.
- Local verification only. Physical phone Chrome, live Google and deployment remain outside this check.

## How to use this record

Update a row with the reviewed revision, observed result and next action at each handoff. A change needs a separate reviewer, corrections and a recheck, then an integrated check. Track local review, provider tests, publication and live verification separately. No rollout or conversion of existing data is implied. Use fictional records. The build, tests, offline app, OAuth configuration, storage and releases belong to Hair Stills alone. Read the [development background](development.md) for design history.

## Drive reconnection and local photo repair in 0.4.0

Started from 0.3.0 at `3178f49`. Existing HAIRST1 backups, checkpoints and clients remain readable. No journal migration runs. No new Drive scope or service binding. See [access and recovery](access.md) and the [release procedure](release.md).

- Reproduced the same unlock error from an unreadable photo and altered bytes. Restores now materialize independent encrypted objects and verify the persisted copy. Repair replaces only fully matched failed objects. Tests cover interruption, quota, stale writers, account mismatches, deletion, retained drafts, private records and earlier versions. An independent check reopened repaired data in 0.3.0, saved edits and restored a new export across versions.
- Opt-in renewal follows unlock and enabled sync. Independent review caught repeated failures resetting the retry budget, a late JPEG response clearing a newer connection and a paused account being superseded. Corrected and rechecked. A first full run exposed three JPEG status regressions and an incomplete storage fixture. Restricted the refresh and added real readback semantics to the fixture.
- In the in-app browser at 375 and 1600 CSS pixels, fictional Google and Drive services exercised a 0.3.0 journal with an altered photo and unsynced draft. Repair restored the photo, the draft note survived, a local unlock reconnected after reload, and disconnect stopped automatic access. The phone-specific storage fault and live Google grant remain unverified. Keep rollout evidence separately in the private release record.

## Prelaunch journal review on 0.4.0

Local integration began at `3f9d3c1`. The reviewed application revision is `857b7a8`. No changes to sign-in, Drive grants, storage formats or hosted environments were part of this review. The separate entry flow work remains outside this build.

| Scope | Integrated commits | Result and remaining check |
| --- | --- | --- |
| Journal and Overview | `d82edaa`, `c268c40`, `e8a352a`, `7bedcea`, `857b7a8` | Replaced the single-image prompt and inconsistent date ordering. Verified keyboard navigation, event privacy, retained filters and same-day numbering. Physical swipe gestures remain a device check. |
| Capture | `9302424`, `c268c40`, `7bedcea` | Verified sample capture, retake, navigation, notes, draft recovery and saving an older visit. Simulated interrupted video, canceled decoding, denied permission and storage failure. Repeat with a physical camera. |
| Compare | `3e0546c`, `857b7a8` | Checked split view, missing angles, pan reset and text-only export defaults. Two visits on one day remained distinct. Broken images and stale downloads have automated coverage. |
| Trends | `e3a29b3` | Added a missing reading, edited it, canceled removal and verified the corrected value on Overview. Tests distinguish model sources, measurement units and conflicting drafts. |
| AI and Chat | `18544af`, `c268c40` | Checked offline single-photo review and two explicitly selected chat images. Leaving preserved the question and removed attachments. Provider retries, timeouts and duplicate taps were simulated. No paid requests. |
| Local backup | `c1d6af7`, `e8a352a` | Encrypted import and export links passed automated checks. A browser fixture simulated a failed write followed by successful retry. Seven source photos were readable in order on expansion. Keep a real device restore rehearsal open. |

The first integration test exposed a change to backup ordering on identical timestamps. File operations retain their original ordering. Independent review found additional ties, a selection race during provider setup, an alternate-angle return from Capture and ambiguous calendar searches. Corrections were independently rechecked. Older journal readers, HAIRST1, existing photo history, earlier reports and update compatibility remain covered.

Node 24.13.0 and npm 11.6.2 passed 695 tests with no skips using `npm run verify`. The unconfigured shell is `300b636093b2`. Its SHA256SUMS digest is `86322758f64943c7e7d25bf1c70afff973071e1fc058ca6be8a6a05c13cec004`. In-app browser checks used fictional data at 320, 390 and 1600 CSS pixels. Intermediate checks also covered the Overview layout boundaries at 360, 520, 600, 850 and 1120 pixels. No live account, installed phone upgrade, publication or deployment was verified.

A separate temporary build paired this work with the new entry screen from `749e5d9`. Both shared source files combined cleanly. All 698 tests passed and the build verified shell `20ac1da7f4c1`. In the in-app browser, opening the sample, moving from Crown to Back, comparing against the baseline and leaving the sample worked without console errors. At 320 CSS pixels, Journal, the gallery, Compare and the entry screen had no horizontal overflow. Neither branch was merged.

The entry branch then advanced to 0.5.0 at `fa0da19`. A fresh temporary combination including the updated service worker passed all 698 tests without skips. Shell `99e6064e302f` passed checksum verification. The in-app browser showed the new version and release notes, opened the sample Journal and displayed the correct January and July dates in the baseline comparison without console errors.

## Installed update to 0.3.0

The [0.3.0 release](https://github.com/weopendoers/hairstills/actions/runs/51746346950) at `44c39fe` passed production checks. A cached 0.2.0 browser reported other windows even after all exposed tabs had closed. The [update](updates.md) now accepts the reviewed same-format 0.2.0 → 0.3.0 transition when the other clients stay hidden and unfocused through reload. Other version pairs, format changes and rollback retain the single-window requirement. Verify the offered build in the original browser without clearing its storage. Keep production results in the private release record.

## Device unlock and journal password changes

Local work from `d0c5355` on December 24, 2026. See [password recovery](access.md#change-or-reset-the-journal-password).

| Work | Acceptance criteria | Verification |
| --- | --- | --- |
| Device unlock | Prompt once for enrolled journals on launch or Google return, retain manual access and respect lock and logout. | In-app browser checks with simulated WebAuthn covered enrollment, reopen, lock, cancellation and password fallback in a 375 px frame and on desktop. Tests rejected late results and incorrect accounts. |
| Password change | Require fresh proof, keep identity and photos, retire the shortcut and preserve old backups. | A simulated passkey reset rejected the old password and accepted the new one. Tests verified photo bytes, drafts, local private records, repeated changes, aborts, storage failures and stale tabs. |
| Drive recovery | Append a verified encrypted version and stop stale uploads. | Independent review and recheck covered late receipts, interrupted changes, concurrent edits, paused sync and exact old backup recognition before checking a newer password. Node 24.13.0 passed 582 tests and 90 checksums for `daf3cde4ac92` without Google configuration. |

Before release, check platform PRF availability, automatic prompts, screen lock fallback and fresh verification on a physical device. Repeat interrupted sync on two devices with the QA account. No real biometric, personal journal, live Google, publication or deployment was involved.

## Google sign-in and journal merging

Local work from `dc5c05a` on December 24, 2026. See [journal access](access.md#merge-with-a-drive-journal) for password selection, consent and recovery.

| Work | Acceptance criteria | Verification |
| --- | --- | --- |
| Sign-in | Offer the Drive picker after local unlock failure. Keep unlinked originals, recovery copies, offline selection and the existing writer’s checkpoint. | Independent review and recheck covered account isolation, stale selections and recovery routing. The original saved-journal-only prompt and duplicate version discovery were replaced. |
| Merge | Preserve both originals, photo bytes, retakes, notes, custom angles and review links. Block conflicting IDs, stale versions and draft collisions. | Two plus two records produced four check-ins and two reports. A fresh HAIRST1 restore matched the saved content. Repeating the merge added nothing. Pausing the destination before verification fixed a reproduced interrupted-activation failure. Quota and retry tests passed. |
| Integration | Verify the picker, cancel, retry, sync and reopen. | Node 24.13.0 passed 553 tests and 87 build checksums for `a3bd310c817b` without Google configuration. The in-app browser with fictional Google and Drive services exercised a 375 px frame and desktop, including the original password mismatch, return to the source, merge, lock and reopening the combined journal. |

No live Google access, personal data, physical phone, publication or deployment in this round. Before release, verify the real account chooser, folder binding, device restart and cross-device sync with fictional data.

## Camera retakes and single-photo deletion

Local follow-up to `a284769`. The [camera guide](capture.md) covers opt-in overlays and deleting one angle from the viewfinder or review. Removed the automatic 35% reference and duplicate Undo action for a new single shot when Delete does the same thing. Existing draft and saved check-in formats are unchanged.

- Independent review reproduced a missing selection after restoring the sixteenth photo. The corrected selection and preview passed an independent recheck and all 82 capture tests.
- Node 24.13.0 passed all 544 tests and 86 checksum checks for build `33233522939c`.
- The in-app browser used synthetic video at 320 × 568, 390 × 844, 844 × 390 and 1280 × 800. Checked long labels, keyboard deletion, Undo, explicit overlay use, a clear retake, and saving just the remaining angle. Physical cameras and installed PWAs remain untested. No publication or deployment.

## Mobile improvements · round 1

Base `28764aa` on December 24, 2026. Track implementation, independent review, phone-size browser checks and physical device checks separately. Publication is outside this round.

| Work | Acceptance criteria | Status |
| --- | --- | --- |
| Camera | Switch lenses, remember direction, mirror only the selfie preview and its reference, recover on failure and release tracks on exit. | Implemented in `28ac084` and `99fece4`. Independent recheck passed for pinned references and playback recovery. |
| Capture and review | Keep the viewfinder open between angles, retain guidance and timer, review before saving, avoid empty drafts from template changes. | Implemented in `99fece4`. 78 capture tests and independent review passed. Existing drafts remain readable. |
| AI preferences | Support one-time, session and optional encrypted device-only credentials. Remember model defaults. Exclude keys from backups and sync. | Implemented in `8faad29` with dispatch guards in `c3ce6c3`. Independent cross-review and synthetic storage tests passed. |
| AI recovery | Preserve unsent work through short interruptions. Give specific recovery actions without retrying paid requests. | Implemented in `c3ce6c3`. Independent review and mocked request tests passed, including interruption, access, quota and connection errors. |

### Verification and follow-up

- **Local integration** at `99fece4` on Node 24.13.0 passed all 531 tests with no skips. Build `a84e98b25456` without Google configuration passed all 85 checksum checks. The old inline camera, one-shot readiness listener, template-only draft writes and unconditional cancellation of unsent Chat reviews were removed.
- **In-app browser** used a disposable loopback site, same-origin test frames and synthetic video. On `456a939934b9`, denied permission, single-camera recovery and a mirrored preview with an unmirrored saved frame passed. On `5ee1f1e6ded2`, checked 320 × 568, 375 × 667, 390 × 844, 430 × 932, 844 × 390, 749 and 750 × 900 and 1280 × 900. The viewfinder fit without the global navigation or save bar. Tested switching, reopening, skipping, timer, grid, overlay, retake, two-photo save and reload. Changing just the template left no draft.
- **AI settings** on `5ee1f1e6ded2` used an inert marker. After reload and unlock, Chat preview reused the device key and changed defaults. A one-time override required new input. After clearing and reopening, the key was absent and the defaults remained. No paid request or real credential was used.
- **Final review layout** on `a84e98b25456` showed full photos, thumbnail selection and save controls at 390 × 844 and 320 × 568. The built-in sample saved two angles together. No remote publication, deployment or live verification in this round.
- **Open device checks** for the release owner include iPhone and Android browsers and installed PWAs. Check physical switching, permission prompts, anatomical left and right, rotation, app backgrounding, file picker recovery and reopening encrypted preferences after terminating the app. Live provider behavior remains unverified.

## Mobile improvements · round 2

Local UI work from `a284769`. The five main destinations keep Capture in the middle. Chat is in the header. Overview shows recent photos from the selected angle and skips empty metrics. Journal keeps active search results and Clear filters visible when the fields close. [Compare](comparison.md#compare) includes a full-width view. Settings summarizes key status, model and recent usage, with pricing details available on demand. The final request preview still shows costs.

- Independent review and recheck covered long custom names, the Settings heading and a cleared single-date filter that could return after a sync refresh. Removed the always-open filter form, six-column navigation, empty reading rows, duplicate condition labels and redundant panel styles. No saved formats changed.
- At 390 × 844, the first sample Journal photo moved from y=479 to y=274. The first side-by-side Compare frame moved from y=331 to y=276. The in-app browser checked the combined test copy with capture and Drive changes, synthetic configuration and fictional data. Verified sample save, empty search recovery, Chat entry, AI key input errors, pricing disclosure, keyboard return and lock. Phone frames ranged from 320 × 568 to 430 × 932, with landscape, 800, 850 and 1120 px layout boundaries and 1280 px desktop checks.
- The UI branch passed 544 tests and 86 checksum checks on Node 24.13.0 (build `418f5baace1f`). A temporary copy with the camera and Drive changes passed 570 tests and 88 checksum checks (build `3da724c6173d`). Its browser run used synthetic configuration (`e1e2e801e172`). Physical phones, installed-client updates and live services remain unverified. No publication or deployment.

## 0.2.0 production candidate

After `f963203`, consolidated Google entry and reconnect on the official [same-tab return](access.md#google-selection). The fixed [production release](release.md) checks route ownership, privacy headers, the Google runtime bindings, unpublished credentials and the public asset inventory. Independent review covered the browser return, upload isolation, password-only interface and Drive recovery. Keep production verification in dated private evidence.

Removed the generated credential flow, sign-in window, provider script, inactive token storage, alternate photo transport, obsolete update command and duplicate chart and settings behavior. Existing encrypted records remain protected by their original passwords. Preserve the mixed-history read guard. Recovery to empty local storage is an explicit choice with no Drive writes.

## Production follow-up

Live 001203a first upgrade, Google login and encrypted upload passed. When both existing journals were occupied, the recovery action disappeared. Reserve one independent recovery slot per verified account and preserve both originals. Reopen that copy instead of overwriting it. Verify downloads, password, photo dimensions, note and sync state independently. A retained background window was observed in the in-app browser. Match its ID and hidden state through the reload only for a same-version, same-format forward fix.


The official 8cb54e3 deployment passed file and callback probes. A cached 0.1 client still reported other tabs. Its original updater returns immediately when a worker is waiting. Provide an online [first-install repair](updates.md#upgrading-from-01-to-02) with a fresh check and explicit activation. Never change a saved selection or reload a background journal.


The first 0.2.0 upload passed official file checks. A secondary hostname probe failed before OAuth checks. Keep verification on the official origin and validate redirect rules in the isolated upload. On a pre-selection offline client the update banner reported another window despite one visible tab. Count the explicit initial upgrade sender once, ignore independent documents and keep other journal windows blocking. Keep all later switch and recovery proofs unchanged. Track the live outcome in private release evidence.

## 0.2.0 local review

Based on `1e2682e`. Compared the [hosted journal](https://hairstills.weopendoers.org/) and the [hosted Menumoir sample](https://menumoir.weopendoers.org/demo#trends) in the in-app browser. The hosted Hair Stills client could still have an older offline shell. Reference behavior came from the running products. No shared code or storage.

| Area | Observed workflow and local adaptation | Verification and limits |
| --- | --- | --- |
| Entry and storage | The old account handoff asked for another click. Start Google immediately in the isolated window, with a compact retry. A configured same-tab callback can replace that window at entry. Choose and confirm a journal password. Keep earlier secrets valid. | Tested password mismatch, creation, lock and unlock with a disposable journal. Simulated Google cancellation, callback, old snapshots and new [Drive paths](drive.md). A separately encrypted copy leaves the original password intact. |
| Overview and Journal | Adapt the date selector, tracked values, recent items and log filters to photos. Keep the selected view even if the baseline lacks it. | Reviewed stale selections, missing angles and labels. Verified that hiding notes removes note matches. |
| Capture and Compare | Keep an explicit review step for optional AI, with manual saving, a dated photo comparison and a split slider. | Tested a fictional capture to selected review and slider input. No provider request or physical camera test. |
| Trends | Adapt date presets, chart ordering and point selection. Distinguish [33 measurements and ratings](https://github.com/weopendoers/hairstills/blob/0f55464adbf19abd352393c6c873d76dcc468909/docs/observations.md#trends-in-020) by method, view, evidence and unit. Keep saved reviews and changes beside their sources. | Verified the grid change from 5/25 to 4/25, three-month filtering, haircut rate guard, source navigation and chart drag. Long charts now snap to whole columns. |
| Chat and Settings | Start with an empty conversation and optional prompts. Group settings in a searchable list with a detail pane on wider screens. | Checked sample prompts and settings search. No paid requests, real Google grants or hardware passkey enrollment. |

Independent cross-reviews covered access, cancellation, Drive, shell upgrades, evidence selection, note visibility and chart grouping. Corrections were rechecked with targeted tests. Integrated verification passed 524 tests and the build manifest. Browser checks used fictional data, 320 × 675 and 390 × 845 phone viewports, 1600 × 900 desktop and the navigation breakpoint at 1119–1121 px. These are simulated phone viewports. A physical phone and the configured Google callback still need verification. Before a future release, verify the target build, review [upgrade instructions](updates.md#upgrading-from-01-to-02) and test provider flows with an isolated QA account. No publication or migration has been performed for this revision.

## Earlier work and acceptance

| Work | Owner | Baseline and expected result | Status and next check |
| --- | --- | --- | --- |
| S1. Pending upload | Reconcile | Interrupted before dispatch, locally deleted, retry produced encrypted snapshots with 0, 1 and 0 records. Reconcile acknowledged writes and never newly upload obsolete content. | Independent recheck passed at 1dcafaf. Tested missing and late receipts for writes 13 and 14, reopen, deletion and a new device. A new edit pauses if 12 uncertain predecessors remain and no suitable receipt is available. |
| S2. Continuous editing | Reconcile | Draft blocks every exchange. Keep drafts private, continue committed work where safe, bound retries, preserve offline edits and competing deletions. | Independent review passed through 5f154ba. Tested field merge, drafts, stale settings, pause during photo scans or navigation and invalidated grants. Retry a failed pause to persist it. |
| P1. Readable exports | Photos | 1,599 px selected but skipped. A first 1,600 px JPEG took 20 mocked requests. Accept small saved photos, verify bytes, preserve selection and indicate quota, access and partial failures. | Passed simulated transfer and readback on be89ce7, including an 8 px JPEG in 15 requests, quota, interrupted HD download, deletion and account changes. Live 512 px JPEG upload and readback passed on two isolated clients. See below. |
| P2. Recovery | Photos | Missing parent stops discovery despite an independently readable snapshot. Isolate journals, recover verified copies and prevent unsafe writes. | Independent restoration and file-level denial passed. Mixed histories stay local. Review through 5f154ba covered late arrivals and a fresh third device with both transports in simulation. |
| A1. Access | Access and lead | Google first, same-account resume, offline unlock, validated recovery copy, device unlock, distinct lock and sign-out, switch accounts safely. | Independent review passed on aa77699, including interrupted restore, canceled selection, lock, account isolation, device revocation and old passwords. Google sign-in and same-account reconnect passed. Physical passkeys and live permission expiry remain open. |
| A2. Account continuity | Lead | Evaluate same-tab authorization, trusted renewal, key rotation and interrupted migration. Keep the manual path and credentials out of exports. | Optional renewal experiment cac2fbe passed simulated concurrent rotation. Disabled and unconnected. Requires service configuration, consent and live testing. No key rotation. |
| D1. Photo storage | Objects | Existing full snapshots cap sync at 256 MiB. Store encrypted photos independently, verify before publishing the index, reuse on metadata edits and preserve offline backups. | Experimental adapter isolated. Dependency checks and dual discovery passed. Keep inactive pending recovery, mixed clients, consent and migration evidence. |
| D2. Longer histories | Objects and lead | New devices need fast previews and full-resolution retrieval. Local cache eviction must preserve the durable copy. | Settings estimates snapshot and backup sizes. Synthetic 1/5/10-year checks passed. Rehearse migration, real capacity and recovery before rollout. |
| U1. Application shell | Lead | Google-first entry, shared status, consistent navigation and settings, compact journal, latest comparison, editable layout and quick return. | Local reminders passed independent account-switch and lock checks on f604aac. See browser evidence below. A configured public client ID is required for Google sign-in. |
| U2. Capture | Capture | At 390 × 844 in the sample the camera began at y=907 and Save at y=1617. Bring capture and save into reach, support timers, imports, reference, retake, skip and draft recovery. | Independent review passed on ad19c2d including cancellation, retries, decoding and duplicate labels. Hardware checks open. |
| U3. Compare and insights | Compare | First comparison started at y=904. Lead with photos, support date shortcuts, alignment, playback, export, changes and report sources. Preserve missing angles and exact versions. | Selection identity, report numbering, tie ordering and [offline report export](comparison.md) passed on ad19c2d. Missing and changed report sources passed independent recheck at 7ef6a3f. |
| U4. Settings and privacy | Settings | Replace long page with Journal, AI and App categories, status summaries, device controls, actual data destinations and backup verification. | Independent review passed on e4a9bae. Verified direction wording and backup readback. Stale status and navigation checks are covered by S2. |
| B1. Data ownership | Settings and transfer | Provide encrypted backups, readable photo archive, JSON and CSV, comparison report, import preview, safe merging and deduplication. | Independent review passed on e4a9bae. Verified [selective import](backup-import.md), evidence dates, immediate backup readback and deduplication with fictional data. |
| I1. Analysis | Assistant | Centralize models, session key, usage and cost, request preview, cancellation, validation and duplicate protection. Protect original images. | Independent review passed on ad19c2d. Mocked consent, key handling, billing, cancellation, invalid responses and stale saves. No live calls. |
| I2. Chat | Assistant | Temporary first, explicit dates, views and versions, no implicit context, no edits, review and cancellation. | Independent review passed on ad19c2d. Explicit context and stale sources, temporary sessions and cancellation verified. Sample reply verified in the browser. |
| I3. Later choices | Assistant and lead | Opt-in encrypted chat history, export and sync, retention, additional providers, budgets and local response repair. | [Local history](private-data.md) passed on f2e5d8c including consent, navigation, deletion and lock. No cloud history, additional provider, budget enforcement or automatic repair. |
| R1. Updates | Updates | Protect pending work, verify offline files, compatible recovery, durable update choices and standalone 0.x build. | Independent review passed on 86ecea5. Simulated recovery, skip, rollback, interrupted activation and private writes. Both local installs updated to 8e0dd7cd. Separate hardware and the live pilot upgrade remain open. |
| R2. Integrated verification | Lead | Run isolated tests, build and checksums. Check responsive and keyboard workflows, wrong accounts, offline restarts, restore, quota and privacy. | At 1dcafaf both the working checkout and an isolated Git archive passed 460 tests with no skips. Build `fbd5d0574eda` without Google configuration. All 80 assets verified. See the browser sample and R3 limitations. |
| R3. Real devices and providers | Lead | Dedicated QA Google sign-in, upload, readback, second-device restore, permission expiry, physical cameras and device verification. | See the next round below. Separate browser origins exercise different storage on one machine. Physical devices, camera, hardware passkeys and live permission expiry remain open. |

## Provider and recovery follow-up

| Check | Owner | Evidence and next step |
| --- | --- | --- |
| Google authorization | Lead and access reviewer | The live site reached Google but failed with 400 origin_mismatch before account selection. Confirmed only the pilot origin was registered on the matching web client. With owner approval added the canonical HTTPS origin and two loopback origins on ports 47639 and 47640. Saved and read back all four. The lead then verified the designated QA account reached Drive discovery on the canonical site and both loopback origins. At this stage the consent screen used the pilot name and requested only the app-specific Drive file scope. See the subsequent cutover below. |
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
- Locking each journal removed the note, account and verification result from the page. The test copies remain in the dedicated account. After locking both clients the lead discarded the temporary copy of the disposable recovery key and stopped both local servers. The operator accepted loss of future access to the test journal. No real-user journal, account removal, sharing, paid service or deletion was involved.
- On the earlier configured build, reopening with the local key without connecting Google preserved the note and showed Reconnect. Settings estimated a 28 KiB backup. Selecting the same image twice flagged the second as an identical file, left Add to draft disabled and allowed cancellation without a second record. The observed widths were 500 and 1336 pixels. The smaller viewport request was clamped by the browser.

## Browser evidence

The coordinating lead tested local build `45d1f9cd77ee` at 148adbd with a synthetic Google client ID. In the in-app browser at 390 × 844, the Google action began at y=395. The Capture camera button moved from 907 to 340, Save from 1617 to 790 and the first Compare image box from 904 to 352. Saving one fictional photo raised the sample count from three to four. A new sample Chat question showed no earlier exchanges and produced its preset offline reply. No horizontal document overflow appeared in the sampled views at 320 and 1280 CSS pixels. This observation predates subsequent fixes. It covers neither provider authorization nor camera hardware.

The lead repeated onboarding in the in-app browser with an empty, isolated site and synthetic configuration at 6ba5616 (build `62b8c4a04a80`). Created an empty personal journal, confirmed the generated key, verified offline files, locked, refreshed and reopened with the same key. Settings showed Privacy center, Add from a backup and Install & updates with no document overflow at 320 pixels. The authenticator was unavailable, leaving manual unlock visible. No account, camera or paid request was used.

At 0236758 (build `1d4f549a52a1`, synthetic client ID), the lead checked all six main pages at 320 pixels with no document overflow. At 390 pixels, the report preview omitted photos by default and Escape closed the preview. Selecting only Crown for three sample dates sent two references to the Chat review screen. April 9 was listed as missing. No request was sent. Later changes concerned sync recovery and pause handling.

## Verification record

The standalone PWA is at 0.1.0. Run `npm run verify` from this repository with Node 24.13 or later. The clean run used Node 24.13.0, npm 11.6.2 and a separate offline installation of the locked deployment tools. The SHA-256 of `dist/SHA256SUMS` matched in both builds at 1dcafaf, `fd5a6d526b54a919784ad1592008a58d4af4d23b4778f354a8c68c8a8816fb60`. No publication or deployment was performed. Browser evidence applies to the stated local builds only.

At 14b333b the working checkout and clean Git archive each passed 495 tests, zero skipped. The unconfigured build `b5d21a9282ca` verified all 81 assets. Both checksum lists hashed to `889bd3a289ebe4da2cde81d86cd4b9e45d2adcde40d52f862d21fc0ab28e0451`. After the configured browser run at ea41456, the only app code change was offline recovery in 134f9c0. The damaged offline selection case passed in simulation, including a missing replacement client ID, a second window and a replay. That recovery flow needs a real browser check on a disposable installation. A browser that cannot identify the error page cannot offer the one-use recovery action. The new app code is local. The approved Google origin changes are active.

## Google brand and publisher links

The Google Auth Platform brand now uses Hair Stills, the canonical home page and its privacy policy. Google verified and published the new name. The lead observed Hair Stills in the Google account chooser, then verified that the QA account could discover the existing encrypted journal. The same web client is now labeled Hair Stills PWA. Its authorized origins were read back after retiring the pilot sign-in origin. Only the canonical HTTPS host and the two approved loopback ports remain. The existing hosting project still serves the canonical site. No credentials, file permissions or journal contents were replaced.

The header credit opens the [OpenDoers homepage](https://weopendoers.org/) separately. The Hair Stills control retains journal navigation. The footer, sign-in helper and privacy page offer the same external credit. All four credits omit underlines and retain keyboard focus outlines. The first deployment at 3cfe0c2 passed the file checks and sample save. The earlier installed client reported other windows during activation. Track cached upgrades separately from fresh visits in private release evidence.

## Private Drive folder selection

Historical behavior. See [automatic folder setup](drive.md#the-drive-folder) for the current rule.

On baseline `28764aa`, replaced automatic creation of the outer **OpenDoers** folder with [explicit selection](https://github.com/weopendoers/hairstills/blob/76fc101c2280a4d336c507e0a0d98940e2db8c3e/docs/drive.md#reusing-folders) when the connected app lacks access. Encrypted journals and readable photos use the same folder checks. Background jobs pause for manual retry. Older journal versions and JPEGs remain readable in place. Since 0.13.2 a first setup creates the outer folder again, unless the person says that one exists. A recorded folder or a visible app folder still requires explicit selection.

The five focused Node suites passed 127 tests with simulated Drive data. Checks included cancellation, reconnect, a fresh local setup, concurrent exports and competing folder IDs. Review exposed a folder substitution risk. New HairStills folders and journal setup now retain the original parent ID. A competing app folder or changed destination blocks the upload. Independent review confirmed both substitution checks after the fix. All 514 tests passed and 85 build files matched their checksums. A local simulation covered folder selection, cancellation and retry in the in-app browser at desktop and mobile sizes. The [live Google handoff checks](release.md) remain open, including installed phone apps.

## Photos on demand

Built on 0.18.0 (`eebc6e3`). With readable photos, a device that opens a journal downloads the photos of the latest 5 check-ins. The others keep a local stand-in with its own identifier, which only this device knows. The journal format is unchanged. An uploaded version lists the real photo file, so versions from 0.15.1 on open it. `src/photo-loader.mjs` downloads a photo when a page needs it and stores it without creating an edit. An optional field `left` in the encrypted photo list carries the answer **Leave deleted** to other devices, and `wanted` asks them to bring back photos of a lost folder. Older versions ignore both.

## Remaining product decisions

Prioritize long-term storage management and event summaries. Evaluate photo grouping, household profiles and consent for any scheduled AI separately. Keep manual capture, comparison, recovery and local summaries useful with no provider.

## Cross-feature checks

1. Log in, take one photo, close during a draft and reopen. A local success must never imply Drive confirmation.
2. Interrupt an upload before and after receipt, delete or retake, retry and restore on a clean second client. Check every copy and linked report.
3. Switch accounts or lock during transfer, AI preview or Chat. No stale grant, selection, key, response or draft may cross journals.
4. Update with work pending. Keep the selected app usable and preserve encrypted data, including earlier backups.
5. Compare a missing view, open the exact selection for AI, cancel, then export. No implicit extra images or fees.
