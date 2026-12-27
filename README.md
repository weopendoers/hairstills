# Hair Stills

[Open Hair Stills](https://hairstills.weopendoers.org/) to compare photos of the same angles over time. This public repository contains the local-first PWA, version **1.0.0**.

## Try Hair Stills

- **Explore with sample photos** opens nine fictional check-ins in memory. Compare April with another date and look for the missing crown and damp hair warning. The sample uses the same app without AI or Drive requests.
- **Use this browser only** starts a journal without an account. Choose a password and keep it safe. Google and OpenDoers cannot reset it.
- **Continue with Google Drive** opens or creates a journal on a configured site. **Before syncing a new journal**, know that Google and anyone with access to the photo files can see the JPEGs. Notes and measurements are encrypted. Older journals can [keep photos encrypted](docs/drive.md#photos-in-drive).

Start in **Capture → Choose angles**. One photo is enough. Check it, then choose **Save check-in**. The [journal guide](docs/journal.md) covers retakes, reminders, Trends and switching devices.

## Keep your data

Photos saved in this browser are encrypted. Lock the journal after use. Clearing browser data or switching addresses can leave you without access. [Download and verify an encrypted backup](docs/settings.md#keep-a-recoverable-copy) before switching devices or updating. Keep camera originals separately.

| I want to… | Where to look |
| --- | --- |
| Recover access or missing entries | [Password recovery](docs/access.md#change-or-reset-the-journal-password) · [Photo repair](docs/access.md#repair-saved-photos) · [Add from a backup](docs/backup-import.md) |
| Understand what leaves this browser | [Drive sync and exports](docs/drive.md) · [AI review](docs/ai.md) · [Chat](docs/chat.md) · [Usage counts](src/privacy.html#usage-counts) |
| Check a change over time | [Camera](docs/capture.md) · [Compare](docs/comparison.md) · [Ten topics and 33 stored scales](docs/observations.md) |

## Development boundaries

This checkout owns its client, tests, storage and release pipeline. App versions follow `major.minor.patch`, with 1.0.0 as the first full release. [Same-tab Google sign-in](docs/access.md#google-selection) uses a fixed callback and two Pages Functions. Journal sync supports encrypted snapshots or encrypted indexes with readable JPEGs and optional device-local renewal. See [photo repair](docs/access.md#repair-saved-photos) if reopening fails. Keep server credentials outside the repository. No migration runs at startup.

## Local verification

Use Node 24.13+ on the 24 line, npm and shasum. No dependencies or accounts are needed. From this checkout run

```sh
npm run verify
npm start
```

Open [the local app](http://127.0.0.1:47639/). The server serves only the built directory on loopback. Stop it with Ctrl+C. Verification runs synthetic tests, creates a fresh static build and checks the file hashes. Use a disposable browser profile for test journals. Only deploy a verified build from a reviewed GitHub revision. Keep hosting configuration outside Git.

Set `HAIR_STILLS_PORT` to preview another checkout at the same time. Each port has its own journal storage.

For browser tests, follow the [environment limits and setup](docs/release.md#browser-checks). Keep the sample in the same build as the journal. Never fork or deploy it separately.

## Design references and future work

See the [product brief](docs/product.md), [development plan](docs/development.md) and [progress and verification record](docs/progress.md). Start new work with the [project rules](AGENTS.md) and [current handoff](HANDOFF.md).

## Architecture and release

One static browser client supports offline capture and comparison. Optional providers handle AI review and storage. A closed app cannot guarantee transfers. Test new-device recovery, conflict resolution and camera framing with fictional data before relying on a new installation. See the [integration contract](docs/integration.md) and [owner-approved GitHub release procedure](docs/release.md).
