# Settings and data controls

Settings has four groups. Each task has one home, and sections do not link to each other.

| Group | Sections |
| --- | --- |
| Data & backup | Drive sync & storage, Backups & export, Set up a new phone, If something goes wrong, Delete data |
| Access & privacy | Journal access, Who can see your data, Activity log |
| AI | AI key & model, Review before sending, Usage & cost |
| App | Check-in reminders, About & updates |

On a phone, choose a section and use **Back to Settings** or Escape to return to the list. On wider screens, the list stays beside the details. Use Tab, arrow keys, Home or End in the list and Enter or Space to open a section. Escape closes Settings on desktop and from the phone list. Use the close button to return directly from any panel. The browser’s Back does the same as Escape.

**Check-in reminders** sets the interval for this browser and shows the next date, counted from the latest check-in. The app cannot alert you while it is closed. **Add to calendar** saves an `.ics` file with a repeating event at 9:00 local time and an alert. The event is called “Photo check-in” and names neither hair nor the app. It repeats on fixed dates, so later check-ins do not move it. Change or delete it in the calendar. **About & updates** holds the version, release notes, update checks and installation help. **AI key & model**, **Usage & cost** and **Review before sending** explain how to [use AI](ai.md) and check possible charges.

Saved chats are not here. They have one home, **History** in [Chat](chat.md#temporary-and-saved-chats).

The sample lists only Export photos and About & updates, plus **Exit sample**. Everything else needs a personal journal. Drive details, the photo size kept on this device and the sync limit appear only when Drive is available or sync is on. The size of new photos has one home, in **Capture → Choose angles → Photo quality**.

## If something goes wrong

**If something goes wrong** covers a deleted Drive folder, a lost phone and a forgotten password. It follows the open journal: with or without Drive sync, and with encrypted or ordinary photos. Drive sync links to it.

## Set up a new phone

**Set up a new phone** lists the steps with Google Drive and with a backup file. It also says what stays behind: saved chats always, and a draft unless a backup file carries it. Drive steps appear when this build can use Drive.

## Review before sending

**Settings → AI → Review before sending** has one switch each for text chat, chat with photos, and AI review with its follow-ups. All start on, so Hair Stills asks every time. Turning one off sends that kind of request straight to OpenAI when you tap Send, after stating that it may cost money. Changing a switch never sends anything.

**Don’t ask again** in a review changes the same stored choice when you send. Canceling the review leaves it unchanged. Direct sending requires a session or saved key. With a one-time key you still see the review. Choose **Preview** in Chat or **Prepare photo preview** in analysis to check or change one request.

The browser stores a random preference ID per action and journal. It stays out of backups, sync and exports. Clearing browser data resets the choices.

## Keep a recoverable copy

1. Open **Drive sync & storage**. Check for pending edits or a paused connection. The browser estimate covers site storage, including app files. The photo size counts each saved image once even if the draft reuses it. Persistent storage, when granted, still allows you to clear site data. See [Drive sync and photos](drive.md).
2. Open **Backups & export**. If some photos are only in Google Drive, the app downloads them first and says so when it cannot. If you need full photos and have smaller copies here, get the full copies first. Choose **Download encrypted backup**. Keep the file and original password separately. A download request cannot confirm that a file reached your disk.
3. Under **Verify a downloaded backup**, choose the saved file. Hair Stills uses the unlocked journal to check the encrypted manifest and photo objects locally. The check works on earlier files from the same journal with the same password. Verification leaves the active journal untouched. It cannot establish that the chosen file contains your latest edits or full-resolution copies.
4. Before retiring a device, restore a copy in a separate, fresh browser profile. Use the original password and compare dates, photos, notes, drafts and reviews. Keep the original profile until the restored copy is usable.

## Check journal growth

**Settings → Drive sync & storage → Drive sync limit** estimates one complete encrypted version from the journal open here. It includes earlier photos, saved reviews, preferences and encryption overhead. Each synced version counts toward Drive storage. The meter shows the app’s 256 MiB limit per version, written as MB on screen. It cannot tell how much space is free in your Google account.

The warning appears at 80% or sooner if another average check-in would exceed the limit. That average includes saved check-ins and their photo history. Your next set may differ. Exactly 256 MiB fits. Above that, the current version cannot sync. Open **Backups & export** to download and verify a copy before adding photos. The warning never deletes, moves or resizes anything.

**This browser** shows the estimated encrypted backup size, including any draft. A draft can make the backup larger than the version sent to Drive. The separate site estimate includes app files and other local storage. Browser limits and available memory can prevent a save or transfer earlier. Journal estimates work offline even when the browser cannot report its quota.

For a synthetic example, six 640 KiB photos every month add 45 MiB of photo data per year. Including metadata and encryption, the [size estimator](../src/storage-estimate.mjs) gives these results for one full version.

| History | Photos | Estimated size | Sync limit |
| --- | ---: | ---: | --- |
| 1 year | 72 | 45–46 MiB | Below warning |
| 5 years | 360 | 225–226 MiB | Near limit |
| 10 years | 720 | 450–451 MiB | Over limit |

Run `node --test test/storage-estimate.test.mjs` to reproduce the [growth and boundary checks](../test/storage-estimate.test.mjs). The projections use size-only fixtures. A small real vault fixture compares both estimates with encrypted file sizes.

## Readable files

**Export readable data** offers UTF-8 JSON and CSV. Anyone with the file can read it. Saved dates, observations, measurements, events, photo references and review findings can be sensitive even with the text option off. Enable the checkbox to include notes, event descriptions, custom angle names and review text. These files omit drafts, image bytes, settings, credentials and Drive file references. Use **Export photos** for separate JPEGs. Only the encrypted backup supports full journal recovery.

JSON uses the format identifier `hair-stills-records-v1` with an `includesText` flag and a `records` array. CSV has one header row and the same record types. Read identifiers as strings to preserve leading zeros. CSV arrays use `|` between items. Fields are quoted and embedded quotes are doubled. A leading apostrophe protects formula-like text in spreadsheets. Use JSON for the original text and native types. Empty CSV values can indicate an absent field, an empty string or a null finding.

| Record type | How to read it |
| --- | --- |
| session | One saved check-in per `sessionId`. The local `date` is YYYY-MM-DD. `createdMs` is the creation instant in milliseconds since the Unix epoch. The original time zone is unavailable. Same-day check-ins have separate IDs. |
| photo, earlierPhoto | Join on `sessionId`. Each `photoId` identifies a saved version. Earlier photos retain their original date and condition. A true `preview` flags a reduced local copy. `view` is the stable angle ID. Missing views have no row. |
| observation | A manual entry. Join on `sessionId`. An empty `view` means the whole check-in. Measured length uses centimeters. Other values are zero-based label indices. Category indices have no rank. |
| event | Join on `sessionId`. The event code describes a cut, color change, routine change or other event. `date` is the day it happened, which can differ from its check-in. |
| report | `reportId` identifies the saved review. Follow `sessionIds` and `photoIds` to the selected evidence. Older reports may omit model or finding data. |
| finding | Join on `reportId`. Follow `photoIds` in order to the exact current or earlier photos. For paired photos, read the change label together with `direction`, the property compared in the later photo relative to the earlier one. For hairline symmetry, “More” means a larger difference between the two sides. A null assessment has the label “Could not assess”. Zero remains a valid value. Check comparability, uncertainty and issues before using the result. |

For a length change, filter observations to metric `32` and the same view. Join sessions by ID and order by date, then creation instant. Subtract the earlier centimeter value from the later one. Leave missing measurements unknown. See [observation meanings](observations.md).

## Privacy and deletion

**Journal access** sets how long the journal can go unused before it [locks](access.md#automatic-lock): any whole number of minutes from 1 to 1440, or never. The default is 2 minutes. A typed number is saved when you leave the field or press Enter. Other input shows a message and keeps the saved time. **Never lock automatically** asks for confirmation first. Changes take effect at once.

**Who can see your data** explains what this device, Google Drive, exported files, OpenAI and OpenDoers can hold. The optional [Activity log](private-data.md) stays private. Backups and Delete data also show the result of their latest action until you lock. Those results omit filenames, accounts and record content. A new verification replaces the previous result, including when the new file fails verification. Counts describe the checked file. They can differ from your open journal.

**Usage counts** covers all journals in this browser. **Basic usage counts** can start on for a first journal in parts of the US. Select **Skip basic usage counts** during setup to decline. Older journals with sharing off stay off. The unlocked app shares visit, referral, check-in save outcome and Compare baseline counts with OpenDoers through Cloudflare. Daily totals include broad device and browser types. **Return visits** requires permission and saves local activity markers for up to 180 days to count sessions, first use, installs and returns. Turn off that choice to clear the markers. Turn off Basic usage counts, choose **Keep counts off** while paused, or choose **Delete all entries** to stop both. This browser remembers the refusal. OpenDoers retains daily totals for 90 days. See the [privacy policy](../src/privacy.html#usage-counts).

Delete individual check-ins in Journal. To remove all saved reviews or all entries, open **Delete data**, review the scope and confirm or cancel. Deleting all entries also clears the draft, earlier photos, events, observations and starting photo. Access, custom angles and other preferences remain. A newer journal revision requires another review. Deletions sync, and a tick decides whether the pictures in Drive go too. Earlier encrypted Drive versions, exported files, backups and provider-held copies stay.

**Delete this journal** removes the whole journal, either **Only on this device** or **On this device and in Google Drive**. It shows the numbers and the Google account, offers a backup and asks for the word `delete`. Nothing is selected in advance. Without a connection, delete here now and finish in Drive later. The rules for Drive and for other devices are in [Drive](drive.md#deleting-in-drive). In this browser, [erase-local.mjs](../src/erase-local.mjs) removes the journal with its key first. What an interruption leaves behind can no longer be read, and the next start removes it. Other journals in the browser stay. **Delete account and all data** goes further: [every journal of the Google account and the app's access](drive.md#deleting-in-drive). A passkey can stay in the password manager, and the result says so.

## Shell integration

The shell imports `mountSettings(root, ctx)` from [settings.mjs](../src/settings.mjs) and links [settings.css](../src/settings.css) after the base styles. Call the returned synchronous cleanup on navigation. The normal [view context](integration.md) supplies journal access and navigation. Pass `closeSettings()`, `vault`, `settled()`, `lock()`, `checkUpdate()`, `updateNow()`, `whatsNew()`, `getUpdates()` and `refreshUpdates()`. Include `settingsBusy(account?.vault)` in the update guard alongside pending saves. The shell retains ownership of update status and the update banner.

Set `ctx.options.section` to `storage`, `backups`, `device`, `delete`, `access`, `privacy`, `activity`, `ai`, `review`, `usage`, `reminders` or `updates` for direct entry. `about` still opens `updates`. Personal sections require `openAccess(root)` and `openAISettings(root)`. The shell can also provide `openBackupImport(root)`. Each receives its own empty element and can return synchronous cleanup. Settings mounts the [private lists and usage](private-data.md) from `ctx.privateData`. It invokes cleanup when switching sections as well as when leaving. The required `logOut()` and optional `switchAccount()` handle their own navigation guards like `lock()`. The sample accepts only `backups` and `updates`. Any other section opens the list on a phone or the first section on desktop. It skips all personal callbacks and storage operations.

After a successful import, call `ctx.go('settings', { section: 'backups' })` to remount the section with the committed counts and a fresh download snapshot. Later changes still invalidate that snapshot.

For integration checks, open each link on a phone and desktop. Verify focus return, resizing, text scaling, narrow controls, update status, unavailable Drive and offline use. Check that switching panels during preparation cancels download delivery. With synthetic data, compare a fresh restore to the verified file and confirm that only the reviewed deletion scope changes.
