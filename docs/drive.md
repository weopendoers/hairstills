# Photo export

Open **Export photos** from the journal or Settings. The preview starts with one date and includes the saved version of every angle on that date, across all check-ins. Select additional dates as needed. Drafts, journal notes, reports, recovery material, provider keys and original camera files are excluded. Each export uses the same sanitized JPEGs shown in the preview.

## Browse by date

- **Copy to a folder** works in browsers that offer a writable folder picker. With Google Drive for desktop, select a locally available synced folder, such as My Drive. Verify sync in Drive for desktop before relying on the cloud copy. If the picker cannot access the synced folder, copy to another folder and move the result yourself.
- **Prepare ZIP** works offline without a Google account or Drive setup. Download and unzip it using the system file manager. To browse the images in Google Drive, upload the extracted Hairmoir folder. Depending on your device, the easiest way to upload a folder may be from a desktop. The uncompressed ZIP holds up to 128 MB of JPEGs per download. For larger sets, choose fewer dates.
- **Upload directly to Google Drive** loads Google Identity Services after you enable sign-in. Choose and verify your Google account, then select **Upload photos**. After a successful export, the app links to the Hairmoir folder. The demo only offers ZIP downloads.

For example, the crown photo from a fictional check-in could be saved as:

```text
Hairmoir/2026/2026-10/2026-10-14/session-8000000000000001/crown-8000000000000002.jpg
```

Folders use the dates recorded in the journal, with no time-zone conversion. Session and photo suffixes come from their stable IDs. Custom angle filenames use a stable angle identifier in place of the label, keeping custom labels out of the exported paths. Repeating a folder copy or direct upload skips matching copies. Retakes get new filenames, so previous exports remain available. Unzipping or moving an archive is managed by your file manager. If prompted to replace a copy, keep the existing copy.

## Privacy and recovery

Exported JPEGs are unencrypted and follow the access rules of the destination. Google receives the selected images and can see their dates, angle identifiers and sizes. Direct uploads reuse a private folder created by the app in the selected account's My Drive. Google may display another Hairmoir folder separately if you already copied one there manually. The app checks the folders it can see and does not grant sharing permissions.

Exports are one-time copies. The app checks the saved journal revision before writing photos or downloading a ZIP. Leaving the export view after enabling Google sign-in locks and reloads the journal to unload third-party code. Removing a photo from the journal or disconnecting from Google leaves exported copies in place. Remove them at their destination, including any shared or synced copies you can control. Use the encrypted journal backup for restoration.

Retry an interrupted copy or upload with the same selection and destination. The app checks existing photo contents before skipping and stops if it finds different content under a matching name. For an interrupted folder copy that left an empty file, inspect it in your file manager and remove it yourself before retrying, or choose a different destination. Remote cancellation may leave already accepted copies. Wait for Drive to show those copies before retrying an upload whose outcome is uncertain. Separate browsers or devices running direct uploads at the same time may still create duplicate Drive items, and Drive for desktop handles its own filesystem conflicts.

## Direct upload setup

The build may supply a public Google OAuth web client ID through the named `GOOGLE_CLIENT_ID` export in `src/config.mjs`. Leave it empty when no client is provisioned for the host. An advanced setting accepts a user-supplied **web client ID** for the current page only. Enable the Google Drive API and configure the exact application origin as an authorized JavaScript origin. Depending on the OAuth app's publishing status and policy, add the intended account as a test user. The app requests only `https://www.googleapis.com/auth/drive.file`. It reads the connected account's email for confirmation. The access token and confirmation stay in page memory, and the app does not ask for a client secret or use refresh tokens. Disconnect clears the app's session. Google account settings control previously granted Google access.

Keep the following host settings in sync with the build. Allow `https://accounts.google.com/gsi/client` in `script-src`, Google sign-in resources from `https://accounts.google.com/gsi/` in `connect-src` and `frame-src`, styles from `https://accounts.google.com/gsi/style` in `style-src`, and Drive requests to `https://www.googleapis.com` in `connect-src`. Preview thumbnails need `blob:` in `img-src`. Use `Cross-Origin-Opener-Policy: same-origin-allow-popups` for the authorization popup. Keep Google scripts and requests outside the offline cache. Loading the Google script runs third-party code within the app page until that document closes.

Folder and Google behavior in automated tests use fictional files, a fake filesystem and mocked responses. A real Drive account, OAuth client registered for the intended origin, and device folder picker are needed for live integration checks.
