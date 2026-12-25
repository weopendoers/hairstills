# Hairmoir production releases

Hairmoir is a static Pages app. GitHub Actions verifies pull requests and pushes to `main`. The owner, `jaaack-wang` (GitHub account ID `74220936`), approves a specific production revision by manually dispatching the workflow on `main` with its full commit SHA. The source repository and release records stay private.

## One-time setup

1. In `weopendoers/hairmoir`, restrict changes to `main` and workflow files to trusted maintainers and require a passing `verify` job before merging. Keep the default Actions workflow permissions read-only. Create the GitHub environment `production` and restrict **Deployment branches and tags** to the single branch `main`.
2. Confirm the existing `hairmoir-v0` Cloudflare Pages project uses direct upload and names `main` as its production branch. Its public origin is `https://hairmoir-v0.pages.dev`. Keep automatic deployments disconnected and record the current canonical production deployment for release history.
3. Set the following values in the GitHub `production` environment. Confirm the public Google web client allows the production origin. The static app has no server-side OAuth credentials.

| Kind | Name | Required value |
| --- | --- | --- |
| Variable | `GOOGLE_CLIENT_ID` | Public Google web OAuth client ID for the production origin |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | The 32-character Cloudflare account ID hosting the existing Pages project |
| Variable | `CLOUDFLARE_PROJECT_NAME` | `hairmoir-v0` |
| Secret | `CLOUDFLARE_API_TOKEN` | Cloudflare API token with Cloudflare Pages Edit on only the hosting account |

Cloudflare Pages account permissions may cover other Pages projects in the same account. Keep the token in the environment, rotate it through Cloudflare and GitHub, and avoid adding Worker or other service permissions. The workflow uses GitHub's generated token with `contents: read` when checking the private repository's current `main`.

This private repository uses an owner identity check because native environment reviewers are unavailable. Access depends on trust in the workflow and scripts on `main`, the maintainers who can change them, and the administrators who can change environment settings or view production credentials. Review changes to those files and settings as changes to the approval boundary. The workflow checks the owner login, numeric account ID, dispatching login and initial run attempt. A retry requires a fresh owner dispatch. The final GitHub ref check and Cloudflare upload are separate operations. Keep other production publishers inactive and avoid moving `main` during a release.

## Approve and verify a release

1. Review the intended revision on upstream `main`, its passing Verify run, and any changes to journal storage, privacy, costs, or permissions. Record the current production deployment and its release marker privately. Cancel obsolete queued runs.
2. As the owner, open **Actions → Verify and release Hairmoir → Run workflow**. Select `main` and paste the full 40-character lowercase Git SHA into `approved_sha`. This dispatch is the approval for that revision.
3. The dispatch first runs `npm run verify` without production credentials. On success, the production job builds from the same SHA with Node 24.13.0 and the public Google client ID. It installs Wrangler with `npm ci` from the [release lockfile](../.github/deploy/package-lock.json), checks the full `dist` contents and verifies the current GitHub `main` tip and Cloudflare project. Only one production job runs at a time. Wrangler uploads the checked static files to Pages. The release runs no Workers, provider requests, real sign-in, data migration, or journal uploads.
4. Check the production job for the verified Git SHA and manifest digest. The job checks the Git SHA of the active production deployment and verifies the live checksum manifest and every served file listed in it against the build, including each module's JavaScript MIME type. It uses Pages' canonical HTML routes. The job checks `_headers` in the local artifact because Pages consumes it as configuration. Check the live app in the in-app browser on desktop and mobile where supported. Use fictional data to verify the home screen, sample isolation, a manual check-in, backup and the offline shell. Record the run link, commit, manifest digest, deployment IDs, browser checks and any gaps in private release evidence.

## Recover from a failed release

**Recover forward during the V0 to 0.1.0 transition.** Never restore a V0 Pages deployment after 0.1.0 may have reached any browser. Saving an Insights favorite can make a journal unreadable by the V0 vault. The prior Pages deployment ID is release history and cannot establish vault compatibility.

1. Check Cloudflare's production deployment and history. A timeout or failed live check can leave the uploaded version active. Keep browser site data and journal storage intact.
2. Prepare a corrective commit that retains the 0.1.0 vault implementation or a newer implementation that can reopen data written by 0.1.0. Run `node --test test/release-recovery.test.mjs` and `npm run verify` on that candidate. Confirm it reopens an edited journal with its favorite, note and photo intact and can export and restore those records. Exercise the update and offline startup with a disposable profile that has saved changes under 0.1.0.
3. Land the corrective revision on `main` and use a fresh owner approval of its full SHA in the [same release workflow](../.github/workflows/verify.yml). Use the workflow's production checks and confirm that the deployed build can reopen the disposable post-upgrade journal. Record the correction and its verification in the private release evidence.

## Local checks

From the repository root, use Node 24.13.0 or later on the Node 24 line.

```sh
node --test test/release.test.mjs test/release-recovery.test.mjs
npm run verify
```

The [release tests](../test/release.test.mjs) use a synthetic temporary `dist` and simulated GitHub, Cloudflare, Wrangler and live HTTP responses. They cover approval rejection, stale revisions, target mismatches, static file integrity, ambiguous uploads and live verification failures, including missing shell modules. The [recovery rehearsal](../test/release-recovery.test.mjs) runs the vault against isolated in-memory storage. It saves a favorite and note after restoring a synthetic V0 backup, reopens the journal, then exports and reopens it in fresh storage. A fixed backup from the 0.1.0 review revision also verifies that a recovery candidate can open data written by that release. These checks use fictional records and run without credentials or production requests. See the [GitHub Actions workflow](../.github/workflows/verify.yml) for the production job and [Drive setup](drive.md) for OAuth build settings.
