# Hair Stills production releases

Hair Stills runs on Cloudflare Pages with two Functions for Google Drive authorization. GitHub Actions verifies pull requests and pushes to `main`. The owner, `jaaack-wang` (GitHub account ID `74220936`), approves a specific production revision by manually dispatching the workflow on `main` with its full commit SHA. The source repository and release records stay private.

## One-time setup

Enable the Google Picker API in the same Cloud project as the Drive client. Keep the existing web client and registered callback. Folder selection uses the [Google Picker redirect flow](https://developers.google.com/workspace/drive/picker/guides/desktop-mobile-picker) with only `drive.file` in a separate tab. The initiating tab must stay open in the same browser profile. The callback passes the one-time code and selected ID over a short-lived BroadcastChannel. The app verifies the account, then checks the folder with the original Drive session. No additional browser API key is bundled.

Before rollout, test on both desktop and an installed phone app using a disposable account. Start without a visible publisher folder, cancel once and retry. Select the same private OpenDoers folder used by another app and verify both children have the same parent ID after restart. Check the wrong account, expired selection and blocked tabs. Confirm that the selected ID arrives with the code and that the original Drive grant sees it. Keep the current release if the provider or browser cannot complete the handoff. Older installed builds can still create folders until updated.

1. In `weopendoers/hairstills`, restrict changes to `main` and workflow files to trusted maintainers and require a passing `verify` job before merging. Keep the default Actions workflow permissions read-only. Create the GitHub environment `production` and restrict **Deployment branches and tags** to the single branch `main`.
2. Attach `hairstills.weopendoers.org` to the existing production Cloudflare Pages project. Use direct upload for the `main` production branch and keep automatic deployments disconnected. Confirm the custom domain is active and record the current canonical production deployment for release history.
3. Register `https://hairstills.weopendoers.org/oauth-return` as the exact redirect URI on the production Google web client. Remove any retired redirect URI for this app. The relay sends the browser back to `https://hairstills.weopendoers.org/`. Only that app origin can submit a code to `/oauth/session`.
4. In the Pages project's **production** environment, set `GOOGLE_CLIENT_ID` as a plain text variable and `GOOGLE_CLIENT_SECRET` as an encrypted secret for the same Google client. Leave both unset in preview. The optional renewal ticket uses a domain-separated key derived from the client secret. Rotating that secret requires remembered devices to reconnect once. No new binding or Google scope is needed. Keep the secret exclusively in Pages, outside the repository, build, GitHub Actions and logs.
5. Set the following values in the GitHub `production` environment.

| Kind | Name | Required value |
| --- | --- | --- |
| Variable | `GOOGLE_CLIENT_ID` | Public Google web OAuth client ID for the production origin |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | The 32-character Cloudflare account ID hosting the existing Pages project |
| Variable | `CLOUDFLARE_PROJECT_NAME` | Internal project ID of the approved production Pages project |
| Secret | `CLOUDFLARE_API_TOKEN` | Cloudflare API token with Cloudflare Pages Edit on only the hosting account |

Cloudflare Pages account permissions may cover other Pages projects in the same account. Keep the token in the environment, rotate it through Cloudflare and GitHub, and avoid adding Worker or other service permissions. The workflow uses GitHub's generated token with `contents: read` when checking the private repository's current `main`.

This private repository uses an owner identity check because native environment reviewers are unavailable. Access depends on trust in the workflow and scripts on `main`, the maintainers who can change them, and the administrators who can change environment settings or view production credentials. Review changes to those files and settings as changes to the approval boundary. The workflow checks the owner login, numeric account ID, dispatching login and initial run attempt. A retry requires a fresh owner dispatch. The final GitHub ref check and Cloudflare upload are separate operations. Keep other production publishers inactive and avoid moving `main` during a release.

## Approve and verify a release

1. Review the intended revision on upstream `main`, its passing Verify run, and any changes to journal storage, privacy, costs, or permissions. Record the current production deployment and its release marker privately. Cancel obsolete queued runs.
2. As the owner, open **Actions → Verify and release Hair Stills → Run workflow**. Select `main` and paste the full 40-character lowercase Git SHA into `approved_sha`. This dispatch is the approval for that revision.
3. The dispatch first runs `npm run verify` without production credentials. On success, the production job builds from the same SHA with Node 24.13.0 and the public Google client ID. It installs Wrangler with `npm ci` from the [release lockfile](../.github/deploy/package-lock.json), checks the full `dist` contents and verifies the Cloudflare project and bindings. The public client ID must match the build. The job checks the secret's binding type without reading its value.
4. The job rejects retired branding in the public build. It stages only verified static bytes and generates `_routes.json` and `_redirects` in a temporary copy. Pages consumes both files as hosting configuration. The generated rules request a permanent redirect from the hosting alias to the same path on `https://hairstills.weopendoers.org`. The only Function routes are `/oauth-return` and `/oauth/session`. Wrangler bundles [the relay](../functions/oauth-return.js) and [the session endpoint](../functions/oauth/session.js) directly from the approved commit in an isolated directory. The job checks the current GitHub `main` tip just before upload and identifies the prior Pages deployment in the deployment message. Only one production job runs at a time.
5. Check the production job for the verified Git SHA, manifest digest and prior and current deployment IDs. The job checks the active deployment and every served file on `https://hairstills.weopendoers.org` against the build, including the checksum manifest and each module's JavaScript MIME type. It uses Pages' canonical HTML routes. The job checks `_headers` locally because Pages consumes it as configuration. Release tests check the staged redirect rules. Live checks use only the official domain and make no claim about the alias.
6. The job issues a synthetic cancellation to `https://hairstills.weopendoers.org/oauth-return` with a fresh 64-character lowercase hexadecimal state and `error=access_denied`. It requires HTTP 303 with the exact destination `https://hairstills.weopendoers.org/#hsreturn=STATE&code=` carrying that state. It never follows the redirect. A GET to `https://hairstills.weopendoers.org/oauth/session` must return HTTP 405 with `Allow: POST`. Both responses must prevent caching, referrer disclosure and MIME sniffing. These probes do not sign in, exchange credentials with Google or access journals. They cannot verify that the Google client secret is valid.
7. Check the live app in the in-app browser on desktop and mobile where supported. Use fictional data to verify the home screen, sample isolation, a manual check-in, backup and the offline shell. Record the run link, commit, manifest digest, deployment IDs, browser checks and any gaps in private release evidence.

## Recover from a failed release

Recover forward with a revision that can reopen Hair Stills journals and backups. Use a disposable profile to test recovery before publishing a corrective build. The prior Pages deployment ID records release history.

1. Check Cloudflare's production deployment and history. A timeout or failed live check can leave the uploaded version active. Keep browser site data and journal storage intact.
2. Run `node --test test/release-recovery.test.mjs` and `npm run verify` on the corrective candidate. Confirm it reopens an edited Hair Stills journal with its favorite, note and photo intact and can export and restore those records. Exercise the update and offline startup with a disposable profile that has saved changes under the affected Hair Stills release.
3. Land the corrective revision on `main` and use a fresh owner approval of its full SHA in the [same release workflow](../.github/workflows/verify.yml). Use the workflow's production checks and confirm that the deployed build can reopen the disposable post-upgrade journal. Record the correction and its verification in the private release evidence.

## Local checks

From the repository root, use Node 24.13.0 or later on the Node 24 line.

```sh
node --test test/release.test.mjs test/release-recovery.test.mjs
npm run verify
```

The [release tests](../test/release.test.mjs) use a synthetic temporary `dist` and simulate GitHub, Cloudflare, Wrangler and live HTTP responses. They cover approval rejection, stale revisions, target and domain mismatches, runtime bindings, isolated Function staging, static file integrity, ambiguous uploads and live verification failures. The [recovery rehearsal](../test/release-recovery.test.mjs) checks that a candidate can reopen fixed Hair Stills backups and export and restore edited records in fresh storage. These checks use fictional records and run without credentials or production requests. See the [GitHub Actions workflow](../.github/workflows/verify.yml) for the production job and [Drive setup](drive.md) for OAuth build settings.
