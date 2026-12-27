# Google Drive and photo exports

## Sync your encrypted journal

Before syncing a new journal, [check which photos will be readable in Drive](#photos-in-drive). On a new device, choose **Continue with Google Drive**. For a linked journal, choose **Reconnect Google Drive**. From a local journal, choose **More ways to open a journal → Open a journal from Google Drive**. Check the Google account. Enter your password to open a saved journal. [Older photos](#photos-in-drive) load when you open them. For a new journal, choose and confirm a password. Keep it somewhere safe. **Restore and sync journal** and **Create and sync journal** turn on sync for that account. **Use this browser only** and restoring a downloaded backup work without a Google account. To link an existing local journal, open **Drive sync**, connect your account and choose **Turn on journal sync**.

Hair Stills saves changes in this browser first. Sync covers committed check-ins, saved photos, previous photo versions, preferences, notes and reports. Drafts and draft-only images stay local. Independent saved changes can sync while you edit. Finish or discard the draft before resolving a change to its source. Local encrypted backups still include drafts. Google sees the size, upload time and opaque journal and version identifiers for each encrypted file. Your password opens the data. Passwords, OAuth access tokens and AI provider keys stay out of synced files.

Encrypted uploads need a browser with Web Locks to coordinate tabs. If unavailable, keep an encrypted backup and use a supported, updated browser. Pausing journal sync stops future journal requests. A request already sent can still reach Drive. Separate readable photo transfers have their own Stop control.

Watch the sync status in Journal or Drive sync. A saved edit shows as pending until Drive confirms it. Hair Stills batches edits and checks for versions while unlocked and connected. For automatic reconnection, choose [Stay connected on this device](access.md#google-selection) when reconnecting on a trusted device. Otherwise reconnect after locking, reopening or letting access expire. If Drive does not answer, Hair Stills tries again by itself after 15 seconds, 1 minute, 3 minutes and then every 5 minutes while the app is on screen, and sooner after a change or a return to the app. It waits longer when Google asks for less traffic. The status names the last try and the last backup. **Sync now** checks at once. **Pause journal sync** saves your choice for this browser. If saving the pause fails, uploads stop for this session only. Retry the pause before leaving. **Disconnect** clears the connection and saved access for this journal in this browser. Drive keeps files it has already accepted.

An outage never asks you to sign in again. A wrong password, a full Drive or a folder you shared needs you, so the status says what to do and offers **Save a backup file**.

### Changes on two devices

Hair Stills combines everything that does not conflict, including new check-ins, notes and deletions. If the same part of a check-in changed twice, Drive sync shows what differs and asks only about that check-in. **Keep both** is selected at first. It joins both notes and photos in one check-in, or saves the second version as a check-in of its own if they cannot be joined. No answer removes another check-in.

### Files that disappear from Drive

- **Older versions.** Sync does not need them. If the last version of this device is gone and the journal is here, Hair Stills saves a complete version again.
- **The folder in Trash.** The next sync puts it back and says so, because it can hold full photos that no device has. If Google refuses, the app makes a new folder and saves this device's journal there. To keep the files in Trash, pause sync first.
- **The folder deleted for good.** If you signed in to Google again since then, the device asks first. Otherwise Hair Stills makes a new private folder and saves this device's journal there. Other linked devices find it and combine their check-ins.
- **One photo.** Notes, other photos and new devices keep working. The app [asks](#photos-in-drive) before it saves the photo again. If only a smaller one is left, it is marked **Only a smaller photo left**.
- **Delete data in Hair Stills.** This is deliberate. A small text file, `Hair Stills journal deleted.txt` in My Drive, tells your other devices, so none of them brings the check-ins or the journal back. It holds no journal content. See [Deleting in Drive](#deleting-in-drive).
- **A newer copy on a new device.** Each upload notes the newest version's identifier and time on the Journals folder. If that version is missing, the restore page says so, looks in Drive Trash and offers **Put it back**. If Drive holds no journal, it says that yours may be in another Google account or on another device.

Hair Stills never deletes your files to repair sync.

## Deleting in Drive

Hair Stills moves files to Drive Trash and never deletes them for good. Google keeps them there for up to 30 days.

**A check-in or an earlier photo.** The question before deleting has a tick, **Also delete its photos from Google Drive**, on by default. The pictures go to Trash after the new version without them is confirmed. A picture that a remaining check-in uses stays, also after a retake or **Keep both**. Deleting a photo while editing a saved check-in, in Capture, has no tick. Its picture goes too. Journals with encrypted photos have no separate pictures, so there is no tick. Without the tick, this device leaves the pictures alone. Another device never moves pictures because of a deletion it only received. If Google refuses a picture, a notice names the number and the folder. If sync is paused or offline, the pictures wait on this device's list. If the check-in comes back, for example with **Keep both**, the device that moved its pictures takes them out of Trash again.

**The whole journal.** Open **Settings → Delete data → Delete this journal**.

1. A note goes to My Drive first: `Hair Stills journal deleted.txt` with the property `whole`. Every device reads it before it writes. It counts in Trash too.
2. Then the pictures go, then the versions from oldest to newest. The app looks again until nothing is left, so an upload that crossed the deletion goes too.
3. Only when Drive has confirmed all of it does the copy on this device go.

- **What goes.** Files this app created and marked. Versions carry the journal identifier. Pictures are matched by photo and check-in against this journal and its readable versions.
- **What stays.** Folders, because the [file permission](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) hides other people's files in them and the app cannot know that they are empty. Also your own files, exports, other journals, and pictures that no longer match a readable version. The result gives their number.
- **Two journals that were once merged** can share pictures. Deleting a check-in or a journal can then move a picture the other one also uses. The other journal keeps its copy on the device and asks before it saves the picture again. After 30 days in Trash the full size can be gone.
- **Another device** keeps its copy and says that the journal was deleted from Google Drive. It uploads nothing. The person deletes the copy or chooses **Keep it in this browser only**. Full photos are fetched from Trash first. If some are gone, the number is shown. Turning on sync later saves the journal in Drive again and withdraws the note.
- **A folder deleted by hand** has no note, so it still comes back as described above.
- **Interrupted.** The device remembers that it was deleting and stops syncing. A notice leads to **Finish deleting**, **Keep my journal** or **Delete here now, finish in Drive later**. Keeping it withdraws the note, and the next sync takes the photos out of Trash and saves the journal again. The last one leaves a short list in this browser. After the next sign-in with the same Google account, the app offers to finish.
- **A new journal** with the same account starts at once.
**The account and all data.** Hair Stills has no account of its own. **Delete account and all data** covers every Hair Stills journal of the connected Google account and the app's access to it. The Google account stays. The question lists the other journals with the date of their last version. It needs a connection.

1. The app lists the journals in Drive and the linked ones in this browser. Nothing can be confirmed before that. A journal that appears later stops the deletion and leads back to the question.
2. Each other journal gets its note, also one that is only in this browser, and its versions go. Then this journal goes, and with it all pictures the app marked in this account, because a picture does not name its journal.
3. The app looks at Drive once more. If Google refused a file, nothing is deleted here and access stays until the person tries again or finishes without these files.
4. This browser deletes this journal and the other linked ones. A journal that changed since the question stays, and the start screen says so. A copy kept in this browser only and journals of other accounts are not touched.
5. The [sign-in service](../functions/oauth/session.js) passes the access token to Google's [revocation address](https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke), which accepts no requests from other sites. Google then ends the renewal credential too, on every device. Before step 4 the browser sets `hair-stills-access-left` and removes it only when Google confirms. Until then the start screen links to Google Account connections.

- **Another device** loses access. After a new sign-in it reads the note first and asks. If Google then no longer shows any earlier file of the journal, the note included, the device asks as well and uploads nothing. The device remembers that it still has to look (`unchecked` in its sync settings) until a sync has done so. Renewed access and a page refresh do not raise this question, so there a missing folder is still replaced as before.
- **Damaged files** that name no journal stay. The question and the result give their number.
- **Interrupted.** **Finish deleting** returns to the question. **Keep my journal** brings this journal back. Other journals already in Trash stay there.
- **Without Google Drive** the same choice deletes the open journal from this browser.

**An older version on another device.** Version 0.21.1 and earlier read the note as an emptied journal. They remove check-ins that did not change since the last sync and do not upload them again. They can leave an empty version in Drive, which newer versions ignore. Check-ins edited there before they saw the note stay and can be uploaded.

On a new device, **Incomplete Drive history** means Hair Stills could not verify every version needed for sync. Other journals with complete histories remain available. Check Drive Trash, the file owner and sharing, then choose **Check again**. If a private encrypted snapshot remains, choose **Recover a local copy**, check the date and version, enter your password and choose **Verify and save locally**. The snapshot may lack later edits or include data you deleted afterward. Hair Stills verifies the selected version and its encrypted contents before saving. This recovery leaves sync off and makes no Drive writes. Use a fresh browser profile if this one already has sync settings for the journal. Download an encrypted backup before making more changes.

## Photos in Drive

**Before the first upload**, check who has access to your files. Google and anyone with access to an ordinary JPEG can open it without your journal password. Its folder and file name show the date and angle.

| Copy | What it contains | Recovery |
| --- | --- | --- |
| This browser | Encrypted photos, sometimes smaller previews. Drafts stay here. | Unlock locally. Clearing site data can erase this copy. |
| New journal with sync | Ordinary JPEGs in **Photos**. The encrypted `.hair-index` in **Journals** holds notes, measurements and photo references. | Keep both folders. Open the journal with the same Google account and password. |
| Older journal with encrypted photos | Each `.hair-stills` version includes the photos in the encrypted snapshot. **Keep encrypted** continues this mode. | Keep the password. Separate [JPEG exports](#export-readable-jpegs) remain readable. |
| After **Use ordinary pictures** | The change applies across devices. New versions use the index and JPEGs above. | Earlier encrypted copies remain until you choose to move them to Trash. |
| **Download encrypted backup** in Settings | An encrypted file with drafts and photos at local quality. Check any missing-photo warning. | [Verify and restore](settings.md#keep-a-recoverable-copy) with the password used for the backup. |
| **Download full Drive backup** with ordinary pictures | One encrypted file assembled from the last synced index and full photos. No local drafts. | Restore the file independently with its password. |

New versions go in [My Drive/OpenDoers/Hair Stills/Journals](#the-drive-folder). Hair Stills checks ownership and privacy before uploading. Earlier versions in **Hair Stills Journals** or elsewhere remain discoverable by their original identifiers. Keep them in place until verified. Restore older files in a separate browser profile or device. The Drive sync limit is 256 MiB per journal version.

### Sync and storage details

- **Journals** holds encrypted `.hair-index` files with the journal data and authenticated references to the JPEGs, but no photos. A note edit writes another small index. The app verifies every JPEG in Drive before it publishes an index that refers to it. It matches existing exports by photo, check-in, view, creation time, file details and checksum, so a picture is not uploaded twice. Keep the referenced JPEGs in place. A shared or changed file stops sync and names the photo.
- **Journals with encrypted photos.** Journals from 0.15.1 and earlier can hold all photos inside each `.hair-stills` version. They go on that way. Once synced, the app asks once: **Use ordinary pictures** or **Keep encrypted**. The choice stays available on the Drive sync page. The change uploads and verifies all photos first.
- **Other devices** of the journal follow the choice by themselves and say so. Version 0.15.1 stops there without changing anything, until it is updated.
- **Older encrypted copies.** After the change, the app offers to move the complete earlier copies to Drive Trash and shows their size. It checks first that the current version opens, that Drive holds each of its photos with the right checksum, and that no other device added a version. Deleted check-ins may exist only in those copies. The app never empties Trash. **Keep** hides the offer, and the Drive sync page still has it.
- **A photo deleted in Drive** may be deleted on purpose. The app asks once: **Save again** takes it out of Trash, or uploads what this device has. **Leave deleted** keeps it on the devices that have it. The answer is saved with the journal, so other devices do not ask. Versions up to 0.18.0 ignore it and may ask once themselves. If several photos were saved and all are gone, the folder was lost and the app restores them without a question.
- In **Capture → Choose angles → Photo quality**, choose 1,600, 2,560 (default) or 3,200 pixels for new photos. Under **Settings → Drive sync & storage → Photos on this device**, the size kept on this device offers 768, 1,024 (default), 1,600 pixels or full size. All sizes refer to the long edge. Smaller sources stay at their saved resolution.
- After sync, the app downloads and checks eligible originals before replacing the encrypted browser copies with smaller previews. This includes existing photos at least 1,600 pixels long that exceed the chosen size. The app keeps a full copy until verification succeeds. An open draft defers replacement. Existing previews stay as saved. **Get full photo** keeps a selected photo at full size here. The local preview setting has no effect on other devices.
- **Photos that are not here yet.** With readable photos, a device you add downloads every date, note and measurement and the photos of the latest 5 check-ins. An older photo shows a placeholder and loads when it comes into view or a page needs it. It then stays on this device. Offline, the page says that it waits for the internet. The placeholder never goes to Drive and never counts as a lost or deleted photo. Devices keep the photos they already have.
- **Keep all photos on this device** in **Settings → Drive sync & storage** is off by default. It downloads the remaining photos now and new ones after each sync, and shows the space they need. Turning it off removes nothing.
- Backups, ZIP and folder exports, Compare, AI requests, **Combine journals** and the password copy get the photos they need first. If some cannot be downloaded, they stop and say so. Only an encrypted backup offers to go on without them, and it says how many are missing.
- **Download full Drive backup** restores the last synced index and JPEGs to one standalone encrypted backup, excluding drafts. **Download encrypted backup** in Settings includes drafts at local quality. Photos kept only in Drive need a connection. Keep an independent copy before retiring a device.

## Export readable JPEGs

**Export photos** lets you choose dates and preview the images before export. **Copy to a folder** uses the directory picker where supported. Choose a locally synced folder to use Drive for desktop. **Prepare ZIP** works offline for up to 128 MB of JPEGs. Extract the ZIP to browse by date.

Use **Choose photos for Google Drive** to review the selected dates in Drive sync. New exports go to `My Drive/OpenDoers/Hair Stills/Photos/`. Check which Google account is connected and confirm **Upload**. Selected new photos upload at the saved resolution, including small JPEGs. Check the total size beside the upload button. Google receives JPEG bytes, dates, times, angles, sizes and photo identifiers. These files can be opened as ordinary JPEGs and have no journal encryption.

After exporting, choose **Open photo folder in Drive** under **Separate photo files in Google Drive**. Hair Stills verifies each folder and its owner before linking to **Photos**. Before the first export to this path, the link can still open the folder **Hair Stills** directly in My Drive that versions before 0.13 used for photos. Older exports remain available in the photo list, including when the link opens the new directory. If the link is missing, check the account, folder location and sharing, then choose **Refresh photo list**. If Drive asks for access, switch to the Google account shown in Hair Stills. Keep the folder private and skip the access request.

To check a copy inside Hair Stills, expand **Check saved photos** and choose **Check photo** beside a photo. Hair Stills downloads that one private JPEG, compares its byte count and SHA-256 checksum with your saved photo, then decodes it to check the saved resolution. The result shows the width and height in pixels. This check does not save, replace or upload anything.

Transfers continue as you move around the unlocked journal. The last export receipt shows the account, confirmed count, size and time. The selection and receipt stay in memory for that account while the journal is unlocked. Choose **Stop photo transfer** to stop an ongoing transfer. Confirmed copies stay in Drive and their links are recorded individually. After an interruption, reconnect the same account if needed and use **Refresh photo list** before trying again. Hair Stills checks the saved JPEG size and checksum against Drive, even if a previous upload confirmation was lost. Unavailable or conflicting copies stay out of the selection. If storage is full, free up space in Drive or keep a local export. For a request limit, wait and retry.

- **Get photo** downloads a smaller photo at its saved dimensions. **Get full photo** downloads a saved JPEG with a long edge of at least 1,600 px. If it creates a new check-in, the check-in starts with an unknown hair condition and blank notes.
- Outside ordinary picture sync, **Keep smaller versions here** is available only for matching Drive photos at least 1,600 px on the long edge. Smaller photos stay at their saved resolution. Review the change for that photo, then confirm it. The app checks that the full copy is private, owned by the connected account and matches the saved file. If the preview saves space, it replaces the full photo in the journal. Linked devices receive the preview when they sync, including devices linked later. New backups and exports use the saved preview. Keep the full JPEG in Drive and use **Get full photo** before making a full-resolution backup.

With full encrypted snapshots, manual readable exports remain separate from sync. Removing or editing a check-in leaves its exported copies behind. Manage those copies directly in Drive. Keep export folders private. A new photo in Drive looks like this

```text
My Drive/OpenDoers/Hair Stills/Photos/2026-10-14/Crown.jpg
```

A second photo of the same angle and day becomes `Crown 2.jpg`, whether it comes from another check-in or a retake. A smaller version becomes `Crown (smaller).jpg`. Your own angles become `Custom angle.jpg`, because their names stay private. The numbers only show the order of the uploads. Hair Stills finds each photo by the details saved with its file, never by the name, so you can rename files. Photos saved by version 0.20.1 or earlier keep their place and name, such as `session-8000000000000001/crown-8000000000000002.jpg`.

ZIP downloads and direct local folder copies keep the portable `Hair Stills/YYYY/YYYY-MM/YYYY-MM-DD/session-…/` layout. If you change the date of a check-in, its photos in Drive stay in the folder of the old date. An upload that such a change interrupts can leave an empty folder. The app leaves it alone, because it cannot see files that you added there. A Drive photo added to an existing check-in uses that check-in's current date. Files uploaded manually may be outside the app's file-specific permission.

### The Drive folder

Everything is in `My Drive/OpenDoers/Hair Stills/`, with **Journals** and **Photos** inside. The app finds or creates these folders by itself and never asks for one. This is the owner's decision of 2026-12-26 and replaces the workspace rule about offering a folder selection.

- **Finding it.** The app knows its folders by a private mark and their identifier, not by name or place. You can rename or move them. Google's file permission hides folders that you or another app created. A private OpenDoers folder that the app can see is always reused, whichever app made it, and only what is missing inside is created. If the app sees none, it creates one, so Drive can show two folders with that name. Menumoir uses another Google project, so its folders are hidden from this app.
- **Several folders.** Every device picks the same one: first the folder that holds this journal, then the oldest. It reads journals and photos from all of them.
- **The earlier name.** Up to 0.21.0 the folder was named **HairStills**. The app renames it once, if it is private, its own and has no **Hair Stills** beside it. No file moves. If the rename fails, the old name stays in use and the next sync tries again. A device that still runs 0.21.0 or 0.20.1 stops syncing with a message about the name until it is updated. It keeps its changes and sends them then. If a second folder named HairStills appears, the new version reads both.
- **Photos before 0.13** are in a folder **Hair Stills** directly in My Drive. It has a different mark, so the app never takes it for the app folder. Those photos stay there and keep working.
- **Two devices that start together.** After creating a folder, each device looks again and uses the oldest. An empty second folder can stay behind, because the app never deletes folders. Before the first journal, a device leaves a mark on the folder. A device that finds the mark of another one waits up to a minute for its journal and then opens that. If none appears, it starts its own.
- **A shared folder** stops uploads until you stop sharing it. The message names it.

## Quality

| Setting | Long edge ceiling | Initial JPEG quality |
| --- | --- | --- |
| Compact | 1,600 px | 0.86 |
| Balanced | 2,560 px | 0.90 |
| Detail | 3,200 px | 0.92 |
| Local preview | 1,024 px | 0.84 |

Camera and imported photos are re-encoded. Small images keep their original dimensions. Capture lowers JPEG quality before reducing the long edge toward 1,600 px to fit 4 MiB. Smaller photos remain usable locally, in encrypted sync and in all JPEG exports. HD means the JPEG resolution saved by Hair Stills. Keep camera originals separately if needed.

## Maintainer setup

Enable the Drive API in the Google Cloud project. Configure the OAuth audience, user support, public home and privacy links for Hair Stills. Authorize `https://hairstills.weopendoers.org` as a JavaScript origin on the web OAuth client and use the [drive.file scope](https://developers.google.com/workspace/drive/api/guides/api-specific-auth). Register the [same-tab callback](access.md#google-selection) at `https://hairstills.weopendoers.org/oauth-return`. Reconnecting from Drive sync requires unlocking again. Access tokens and email addresses live in memory. Optional renewal tickets stay encrypted on this device. IndexedDB keeps an opaque account identifier and sync checkpoints, including an encrypted file while a journal upload is pending. Revocation and remote file deletion are Google account actions.

Supply the public web client ID as `GOOGLE_CLIENT_ID`. The build can also run without Google configuration for local journals and manual exports. Keep client secrets, tokens and personal test data out of builds. The sample stays in memory and has no Google connection.

The encrypted format uses immutable Drive files with up to two required parent IDs. Drive-generated file IDs are saved locally before upload so retries can check the same file after a lost reply. A replacement can identify up to 12 uncertain earlier writes. If another change exceeds that limit, the engine can use a verified earlier upload as a parent and retire the reservations it already covers. Without a suitable receipt it keeps the pending work and stops. A checksum validates downloaded bytes before the vault authenticates and opens them. Equal concurrent merges reuse both versions as parents of the next real edit. Full snapshots resend the photos after a committed change. Linked indexes use a distinct authenticated purpose and digest field. Old readers stop at the unsupported descriptor. Versions up to 0.15.1 could replace an old full version by a compact index with the original logical ID, digest, creation time and ancestry. The app no longer writes these but still reads them. A larger journal may reach browser memory or storage limits before the Drive sync ceiling.

Use the synthetic Node tests to exercise cross-device restore, concurrent edits and deletions, account changes and interrupted transfers. A configured site still needs end-to-end OAuth and Drive verification with a dedicated test account.

## Verify a domain change or a new client

1. Compare the built public client ID with the intended web client. Check the exact scheme, host and port under **Authorized JavaScript origins**. A working site and a valid build can still fail with `400 origin_mismatch` before account selection. Check the actual consent screen name and app-specific file scope. Never change an unrelated client.
2. Use isolated site storage and the designated QA account. Create a fictional journal, keep its password secure, import a small test image and wait for **Synced**. Note the encrypted version count. Confirm that the photo opens as an ordinary picture in **Photos** and exists once.
3. Select one JPEG for export. Check the destination, receipt and **Check saved photos** result. A successful listing alone does not prove that the media download matches.
4. Restore in a fresh client from Drive with the same account and password. Confirm the photo and a unique note. Use **Check saved photos** on the restored client, then edit the note on that client. Check the idle first client without clicking Sync now. Keep the old note while a control is open and show a refresh option. Check that the JPEG is still matched and cannot be inadvertently exported again.
5. Lock and reopen. Confirm that the account and receipt disappear on lock. Record the build, client type and observed results separately for each origin. A pair of local origins tests separate storage but cannot cover two physical devices. Keep the password, email, OAuth request URL, file identifier and account screenshots out of evidence and logs.
