# Drive photo sync and export

## Using the hosted application

Choose **Drive sync** in Journal or Settings. Choose **Connect Google Drive** to load Google sign-in, then **Choose Google account**. Check the account shown before selecting any photos. No Google Cloud setup is needed for visitors to the configured site. The sample uses the same application with an in-memory journal and no account connection.

1. **Upload** sends only the new photos you select. Open **Export photos** first if you want to start from selected dates. Keep the transfer screen open. Refresh after interruption. A fresh listing detects existing photos before writing. If access expires, reconnect. An ambiguous result needs review before retrying.
2. **Refresh list** gets file metadata without downloading photo bytes. To use another device, start a journal there, connect the same account and choose **Get HD** on each desired date and angle. Custom labels and hair conditions stay local. Imported photos use neutral labels and unknown hair conditions.
3. **Save space on this device** offers individual photo previews. Choose **Keep preview** only when you can retain the Drive copy. The app verifies local bytes against the Drive checksum and rechecks remote privacy and metadata before replacing the local image with a smaller preview. A full photo is kept if the preview is no smaller. Select **Get HD** to store the saved resolution locally again.

The browser saves edits locally first. Drive transfers are user initiated. They do not copy notes, passwords, AI reports, API keys or drafts. This is a photo library, not a full journal restore. Use the separate encrypted backup to carry the rest of your journal. Backups, local exports and offline views use the local resolution. Retrieve HD before creating a full-resolution backup. Older V0 backups can be restored into this version. Use the current version for new backups.

## Quality

| Setting | Long edge ceiling | Initial JPEG quality |
| --- | --- | --- |
| Compact | 1,600 px | 0.86 |
| Balanced | 2,560 px | 0.90 |
| Detail | 3,200 px | 0.92 |
| Local preview | 1,024 px | 0.84 |

Camera and imported photos are re-encoded. Small images are never enlarged. Capture tries JPEG quality down to 0.82 before reducing the long edge toward 1,600 px to fit 4 MiB. Photos below the 1,600 px threshold remain usable locally and in manual exports. HD refers to the saved JPEG. Keep camera originals separately if needed.

## Browse and recover

The visible Drive tree follows the local date and stable session and photo identifiers. A fictional path could be

```text
Hairmoir/2026/2026-10/2026-10-14/session-8000000000000001/crown-8000000000000002.jpg
```

Readable JPEGs have no application encryption on Drive. Year, month, day, time, angle codes, dimensions and opaque identifiers are shared. The browser uses Drive's private file properties to locate linked files. Keep folders private. Uploaded copies and older retakes stay in Drive even after deleting a local record. Changes to local notes and dates do not rename previously exported folders. No remote deletes or automatic overwrites. If two devices create conflicting copies, check Drive before retrying. Preserve all copies until verified.

On another device, the first downloaded angle establishes the local check-in date. Later angles with the same check-in ID and creation time can fill empty slots. When their Drive dates differ, the app shows the local date it will keep.

**Copy to a folder** uses the browser's directory picker on supported devices. Choose a locally synced folder for Drive for desktop. **Prepare ZIP** works offline and supports up to 128 MB of JPEGs. Extract it first to browse by date. Folders uploaded manually do not necessarily appear in the app under the file-specific permission.

## Maintainer setup

Use a dedicated Google Cloud project and enable the Drive API. Configure the OAuth audience, user support, public home and privacy links and only the [drive.file scope](https://developers.google.com/workspace/drive/api/guides/api-specific-auth). Register the exact HTTPS origin on a Web OAuth client. The popup token flow uses no client secret or refresh token. An independent sign-in window uses no opener and a one-time channel. It closes after connection. Tokens and account identity live only in memory. Disconnect or lock to clear them. Revocation and remote file deletion are separate actions in Google.

Supply the public web client ID in the build environment as GOOGLE_CLIENT_ID. A build without this variable still supports the complete local journal and manual exports. Never place a client secret, user token or personal test data in the build. Serve the generated headers, script types and clean HTML routes. The worker caches only the application shell. The privacy page and sign-in window use normal network requests. Check release.txt against the clean build version after deployment.

Use npm run verify for synthetic tests. Exercise account switching, stale tabs, refusal of shared files, duplicate retries, read-only list refresh, per-photo retrieval and recovery before relying on a new site.
