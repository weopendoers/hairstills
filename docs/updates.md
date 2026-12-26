# Hair Stills offline builds and updates

## What survives an update

A verified offline copy lets the manual journal open without a network connection. The first visit and download require a connection. Sign-in, Drive transfers, AI requests and the separate privacy page still need network access. Keep an independent encrypted backup. Clearing site data can erase the journal along with app files.

The browser installs service workers on its own schedule. After the first installation with version choices, closing the last window lets a new worker activate while the selected app files stay in use. A worker from before this mechanism can upgrade once when its windows close. Its cache lacks a manifest for verified rollback.

Open **Settings → About & updates → Offline files and versions** to verify files, inspect versions or manage available builds.

- Close other Hair Stills windows before switching. A hidden, unfocused window can stay in the background through a confirmed reload if the storage format stays the same and the update is within one version. New or reactivated windows block the switch. Rollback and format changes still require a single window. Finish active work first. The app checks again before reloading. A controller change by itself never requests a reload.
- **Later** hides the banner for a day. **Skip this build** hides it until a different build arrives. A manual check brings back the choice. These preferences use only a build ID, skip flag and expiry under a scope-specific local storage key. If storage is unavailable, the choice lasts for the window.
- **Verify offline files** checks the chosen copy, previous build and any offered update. Damaged choices stay hidden until verification succeeds. A repair contacts the app host for missing or altered files and accepts only matching bytes. A withdrawn build may be impossible to repair.
- A local rollback changes app files only. It leaves journal data, encrypted photos, backups, Drive and server deployments alone. Follow the [release procedure](release.md) for a corrective deployment.

## File names in a build

Cloudflare tells browsers to reuse stylesheets and pictures for four hours, even though `_headers` asks for `no-cache`. New scripts could then run with old styles. The [build](../build.mjs) therefore puts a digest of the content in each `.css`, `.jpg`, `.png` and `.svg` name, such as `style.0d570acc93a0.css`, and rewrites the links in pages, scripts, stylesheets and the web manifest. A changed file gets a new address at once. An unchanged file keeps its address.

Write each link in `src/` in full, such as `'./guide-long.jpg'`. The build cannot follow a name put together at run time. It stops when a link has no file. Pages, scripts, the web manifest and `sw.js` keep their names. Cloudflare leaves `no-cache` on the first three, and the browser checks `sw.js` without its cache because the app registers it with `updateViaCache: 'none'`. A build from before this change lists its own file names, so it still updates, opens offline and can be restored.

## Upgrading to 0.9

Finish sync and update all devices before enabling readable backups. Close other Hair Stills windows when switching to 0.9. Older versions cannot read some offline photo choices or resume linked uploads. The app keeps serving your selected build until you confirm the upgrade. After switching, rollback and offline recovery require another format 3 build.

## Upgrading from 0.1 to 0.2

Before recording measurements, sync your devices, finish drafts and export a verified encrypted backup. Update every device that opens this journal. Version 0.2 can read 0.1 data. Older clients may reject newer measurements. A previous backup still needs its original password.

The 0.2 worker can serve the verified format 1 shell until you choose **Update now**. Closing the last window, checking for updates or canceling a reload leaves your selection intact. Once you switch to format 2, **Use previous build** and automatic recovery can only return to another format 2 build. If the change is interrupted before the format marker advances, open the old selection and retry. If the marker changed but the selection did not finish saving, follow **Verify and open the downloaded build** in a single window. Keep the site data intact.

If the earliest 0.1 installation keeps offering a stuck update, save your work, close all journal windows and open [Update Hair Stills](https://hairstills.weopendoers.org/update) online. It refreshes the browser’s pending download even if the old app stopped checking. The action is available only before the first saved build selection. A visible journal blocks it. If the browser retains hidden windows, reopen them before editing. This page never opens a journal or reloads another tab.

## Shell integration

The [update module](../src/update.mjs) preserves the existing constructor and methods. Set up one controller for the page. Settings and the banner should read the same published state.

| Call or state | Shell responsibility |
| --- | --- |
| `updateBlock({ ...existingFlags, chatDraft, chatBusy, activeTask })` | Supply current booleans for unsaved chat text or attachments, a live chat request and any other work that must survive a reload. Include offscreen work. The chat page also blocks switching. |
| `updates.check({ manual: true })`, `updates.verify()` | Check the host for a release or check the offline files. Show `status` in a live region and disable actions during `checking` or `applying`. |
| `updates.updateNow()`, `updates.later()`, `updates.skip()` | Keep the banner conditional on `visible`. Settings can show an update whenever `ready` is true. Hide the skip action when `skipped` is true. |
| `updates.refreshBlock()` | Recheck the task warning after navigation or a completed write. A cleared warning never starts the switch. |
| `updates.rollback()` | Offer the previous build when `previous` exists. Explain that only the app changes. The worker verifies the files again before switching. |
| `current`, `pending`, `previous` | Optional objects with `version` and `id`. Show a short ID when distinguishing builds with the same version. Use `offlineReady` for verified readiness. |

The worker holds a switch request in memory for up to 30 seconds. Only the final reload carries the matching one-use ID in the `hs-switch` query parameter. Startup removes this parameter. A timeout, deferral or late task cancels the request. An ordinary reopen keeps the selected build even if the cancellation message never arrives. A worker restart during the switch may require a fresh attempt.

A failed launch tries to restore matching files, then a complete compatible predecessor if no other window is using the app. When neither works, close other app windows and choose **Try again**. Where the browser can identify the error page and the format is compatible, **Verify and open the downloaded build** can rebuild a damaged selection record from verified files. The action is bound to that window and valid for a single attempt within one minute. Retry to get a new button if the original expires or the worker restarts. Installing a corrective worker leaves the damaged record intact until that explicit action. The worker checks a separate format marker and refuses a known incompatible format even during recovery. Keep site storage intact. Browser eviction, an unreadable format marker or an unavailable download can still prevent recovery.

## Build and verification

The [builder](../build.mjs) requires the same numeric version, such as `1.0.0`, in the package and `APP_VERSION`. Pages up to 0.21.1 only accept versions that start with 0, so the worker answers them with a stand-in, such as `0.100.0` for 1.0.0. Newer pages ask with `anyVersion` and get the real one. Keep this for as long as a device may still open 0.21.1, also after a rollback. Build IDs are SHA-256 digests of the offline manifest, including worker and header identity. The release marker remains a single digest followed by a newline. The checksum file covers the whole static deployment except itself. File hashes detect incomplete or mixed downloads. They cannot authenticate a compromised host or worker.

The compatibility number is independent of the public version and storage identifiers. Increase it before a change that could make earlier clients misread or discard data. The reviewed 1 → 2 upgrade is the only cross-format exception. Other incompatible workers refuse installation over an existing selection. That boundary requires a separately tested migration. Review compatibility in both directions with the integrated journal and backup formats before shipping.

Run with Node 24.13 or later on the Node 24 line.

```sh
node --test test/independence.test.mjs test/offline.test.mjs test/update.test.mjs test/release-recovery.test.mjs
npm run verify
```

Use a disposable profile and fictional data for browser checks. Try first install and an existing installation, a second tab, a new build with the same public version, skip and restart, a late chat draft, offline startup and a return to the previous build. Check both desktop and narrow layouts. Confirm that the same journal and photos reopen before accepting either direction.
