# Hair Stills

An OpenDoers photo journal for revisiting the same angles over time. **0.16.0 is a development version of this local-first PWA.** Keep this repository private. The static client is delivered to visitors, who each create their own journal.

See the [development and verification tracker](docs/progress.md) for planned work, independent review and remaining checks.

## Try Hair Stills

Choose **Explore with sample photos** to explore nine fictional check-ins. Add April to the comparison and check the missing crown and damp hair warning. Select a single angle or multiple angles and try the split slider. The sample uses the same application, components, styles, navigation and offline release as a personal journal. Only the fixture, persistence and access to external services differ. It stays in memory and makes no AI or Drive requests. Never fork or deploy the sample separately.

On a new device, choose **Storage → Google Drive** and **Connect Google Drive** to open or create an encrypted Drive journal. For local storage, choose **This browser only** and **Start a journal**. Builds without Google go straight to the local option. If you have a backup file, choose **Restore a local backup → Choose a backup**.

On return, unlock offline with your password or an enrolled device. **Storage** shows where this journal is saved. Choose **Reconnect Google Drive** for a linked journal or **Open a Google Drive journal** to open another one from a local journal. **Switch Google account** starts a separate account choice. **Other saved journals** lists additional copies on this browser when available.

Choose **Use password → Forgot password?** for [recovery options](docs/access.md#change-or-reset-the-journal-password). To review records from a backup of the selected journal, choose **Restore a local backup → Unlock to review backup**. You can also check for updates, read the privacy notice and prepare feedback before unlocking.

For a new journal, choose and confirm your own password. Save it somewhere private. Google and OpenDoers cannot reset your password. For automatic device verification, open **Settings → Journal access → Set up Face ID or passkey**. In **Capture → Choose angles**, select the areas you want to follow. One photo is enough. Open the date row to change the local date, record hair condition or add notes. Wait for a saved draft before closing. Open **Choose angles → Photo quality** for Compact, Balanced (default) or Detail. New images are re-encoded as JPEGs up to 1,600, 2,560 or 3,200 pixels on the long edge and 4 MiB each. Changes apply to future photos. Keep your original separately if you need it.

On phones, use the bottom bar for **Capture** and **Chat**. The gear opens **Settings**. After the first check-in, **Overview** shows recent photos at the selected angle and any tracked readings. In **Journal**, open **Search & filter** to find a date, angle, hair condition, event or visible note. **Clear filters** returns to all dates. Open **Settings → Check-in reminders** for a local reminder every 7, 14, 30 or 90 days. It appears in Overview and Journal. No notifications or emails are sent.

In the [camera](docs/capture.md), choose **Flip** to switch between front and rear cameras. Use **Guide** for placement or **Overlay** to align with an earlier photo. Tap the round shutter, then **Done** to check your set. Choose **Save check-in** to finish. Retaking a saved angle keeps the earlier version and linked reviews in **Trends**. Check the deletion message before removing evidence.

**Trends** covers [33 topics](docs/observations.md). Choose a period and an area, reorder charts, add a reading or record a haircut or routine change. Update every device to 0.2 or later before saving grid samples or landmark ratios. Keep an encrypted backup before updating. Switching back to a 0.1 shell is blocked. Recorded length uses centimeters. Five-level appearance labels describe a photo under the recorded conditions. Open a reading to check its source. A single date cannot establish a trend. In **Compare**, pin the reference date before opening AI review. A missing baseline photo leaves that angle out of the review.

## Keep your data

Hair Stills uses separate browser storage, Drive folders and encrypted backups from the earlier pilot. Start a journal at the [production address](https://hairstills.weopendoers.org/), or restore a backup made in Hair Stills. Keep any pilot records and backups you still need.

- This browser can hold a local journal and [separate account journals](docs/access.md). Choose a saved journal by number offline. Other devices, profiles and addresses have separate storage. Clearing site data or browser storage eviction can erase it. Lock after use. The app locks after two minutes without use by default, on screen or in the background. Type another number of minutes or turn on **Never lock automatically** in Settings under Journal access. A person with access to an unlocked browser can see your photos.
- To [change a forgotten password](docs/access.md#change-or-reset-the-journal-password), unlock with an enrolled passkey and choose **Settings → Journal access → Change password → Use Face ID or passkey instead**. You can also change it with your current journal password. Sync first if linked to Drive. Save a new backup and set up device unlock again afterward.
- Download an **encrypted backup** in Settings after changes and before switching devices or addresses. Restore the file and its password in a fresh profile. Check photos, notes and reports there before retiring the old copy. To recover selected missing entries into the same journal, use [Add from a backup](docs/backup-import.md).
- New Drive files go under **My Drive/OpenDoers/HairStills/**. Hair Stills creates the private OpenDoers folder on first setup. If another OpenDoers app already made one, [say so and select it](docs/drive.md#reusing-folders). Encrypted versions go in **Journals**. Optional readable JPEGs go in **Photos**. On a configured site, **Connect Google Drive** opens the Drive journal flow. Use the same account and journal password on a new device. For an existing local journal, open sync from Journal or Settings. Check the account, enable encrypted journal sync and wait for confirmation before switching devices. Drafts stay here. Finish a draft to resolve competing edits to its source. On a trusted device, check **Reconnect Drive after unlock** before signing in to [remember Drive access](docs/access.md#google-selection). Otherwise reconnect after locking or expiry. Resolve competing edits in the sync screen.
- If Google is connected but the saved journal will not unlock, choose **Choose a journal from Drive** to open a different journal with its own password. To [combine two journals](docs/access.md#merge-with-a-drive-journal), unlock the source here, open **Drive sync** and choose **Merge with Drive journal**. Preview before confirming. The merged journal uses the Drive journal password. The source stays available with its original password.
- For [readable photo sync](docs/drive.md#readable-photo-sync), open **Drive sync → Use readable photos to save space**. Check who can see your photos before enabling it. Each saved version uses an encrypted index and the matching private Drive JPEGs. Keep the JPEGs in place. Choose the size of new photos under **Choose angles** in Capture and the size kept on this device in **Settings → Storage & sync**. **Download full Drive backup** creates a standalone encrypted file from the synced journal. **Review older backups** verifies recovery before you can confirm moving older full copies to Drive Trash.
- [Separate photo exports](docs/drive.md) let you browse dated JPEGs. Connect Google, confirm the account and upload selected new photos. Browse Drive by metadata and use **Get HD** for individual images. With the default encrypted snapshot mode, **Replace full photos with previews** reduces journal size across synced devices. New backups, offline views and future analyses use the preview until you restore the saved JPEG with **Get HD**.
- For an offline export, use **Export photos** to copy a folder or extract a ZIP. To restore notes, preferences, drafts and reports use the encrypted backup.
- [AI review](docs/ai.md) is optional. Review cropped copies and costs before sending directly to OpenAI. Use your API key once, keep it until lock or choose **Save on this device** under **Settings → Provider & model** to encrypt it for this journal in this browser. Saved keys and model defaults stay out of exports, sync and backups. [Chat](docs/chat.md) starts with no context. Review each request by default. Choose **Don’t ask again** and send to skip similar reviews. Restore **Ask again** in [Settings → AI → Review before sending](docs/settings.md#review-before-sending). [Saved text and local activity](docs/private-data.md) are optional and stay in this browser. Health observations are uncertain and cannot diagnose hair loss. Answer optional questions or retake a photo, then choose whether to send a follow-up. Save reports in your encrypted journal. Changes that invalidate it can remove it.
- The host receives normal app requests. [Basic usage counts](src/privacy.html#usage-counts) of visits, check-in save outcomes and Compare pins can start on for new journals in parts of the US. Skip them at setup. Existing journals with sharing off stay off. **Return visits** requires your permission. In **Settings → Who can see your data**, turn off **Basic usage counts** to stop both for this browser.
- In [Settings](docs/settings.md), check [offline readiness](docs/updates.md), see what changed and check for updates. Finish active work and close other Hair Stills tabs before switching builds. Keep a backup before updating.

## Development boundaries

This checkout owns its client, tests, storage and release pipeline. Keep prelaunch app versions in the 0.x series. [Same-tab Google sign-in](docs/access.md#google-selection) uses a fixed callback and two Pages Functions. Journal sync supports encrypted snapshots or encrypted indexes with readable JPEGs and optional device-local renewal. See [photo repair](docs/access.md#repair-saved-photos) if reopening fails. Keep server credentials outside the repository. No migration runs at startup.

## Local verification

Use Node 24.13+ on the 24 line, npm and shasum. No dependencies or accounts are needed. From this checkout run

```sh
npm run verify
npm start
```

Open [the local app](http://127.0.0.1:47639/). The server serves only the built directory on loopback. Stop it with Ctrl+C. Verification runs synthetic tests, creates a fresh static build and checks the file hashes. Use a disposable browser profile for test journals. Only deploy a verified build from a reviewed GitHub revision. Keep hosting configuration outside Git.

Set `HAIR_STILLS_PORT` to preview another checkout at the same time. Each port has its own journal storage.

The optional browser suite has its own lockfile in `browser/`, so the app itself stays free of dependencies. It builds the app, serves it on port 27700 or `HAIR_STILLS_PORT` and runs each workflow with phone touch emulation at 390 × 844 and on desktop at 1280 × 800. It uses installed Google Chrome. To use Playwright's own Chromium instead, install it with `npx playwright install chromium` and set `HAIR_STILLS_BROWSER_CHANNEL` to an empty value.

```sh
npm ci --prefix browser --ignore-scripts
npm test --prefix browser
```

## Design references and future work

- [Product brief](docs/product.md) covers photo angles, manual comparison, self-reports and optional AI.
- [Observation catalog](docs/observations.md) covers the 33 topics, their sources and their evidence limits.
- [Development plan](docs/development.md) covers data ownership, architecture, delivery order and acceptance tests.
- [Working agreements](AGENTS.md) cover development and review.

## Architecture and release

One static browser client supports offline capture and comparison. Optional providers handle AI review and storage. A closed app cannot guarantee transfers. Test new-device recovery, conflict resolution and camera framing with fictional data before relying on a new installation. See the [integration contract](docs/integration.md) and [owner-approved GitHub release procedure](docs/release.md).
