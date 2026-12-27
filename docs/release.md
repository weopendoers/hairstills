# Hair Stills production releases

Hair Stills runs on Cloudflare Pages with two Functions for Google Drive authorization. GitHub Actions verifies pull requests and pushes to `main`. The owner approves a specific production revision by manually dispatching the workflow on `main` with its full commit SHA. The source repository is public. Keep private release records outside it.

## One-time setup

Keep the existing web client and registered callback, with only the `drive.file` scope. The app needs no Google Picker API and no browser API key.

Before rollout, test on both desktop and an installed phone app using a disposable account. Set up an account without an **OpenDoers** folder and verify that exactly one private `OpenDoers/Hair Stills` appears. Update an account from 0.21.0 and verify that **HairStills** gets the new name, with the same identifier and files. Start a first journal on two devices at the same moment and verify that both open the same one. Then follow [Deleting in Drive](drive.md#deleting-in-drive): delete one check-in, delete the whole journal from one device, answer the question on the other and start a new journal.

1. In `weopendoers/hairstills`, restrict changes to `main` and workflow files to trusted maintainers and require passing `verify` and `browser` jobs before merging. Keep the default Actions workflow permissions read-only. Create the GitHub environment `production` and restrict **Deployment branches and tags** to the single branch `main`.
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

Cloudflare Pages account permissions may cover other Pages projects in the same account. Keep the token in the environment, rotate it through Cloudflare and GitHub, and avoid adding Worker or other service permissions. The workflow uses GitHub's generated token with `contents: read` when checking the repository's current `main`.

This public repository uses an owner identity check for each release. Access depends on trust in the workflow and scripts on `main`, the maintainers who can change them, and the administrators who can change environment settings or view production credentials. Review changes to those files and settings as changes to the approval boundary. The workflow checks the owner login, numeric account ID, dispatching login and initial run attempt. A retry requires a fresh owner dispatch. The final GitHub ref check and Cloudflare upload are separate operations. Keep other production publishers inactive and avoid moving `main` during a release.

## Privacy disclosure and release note checks

CI stops a change when its disclosure or release note is out of date. The `verify` job compares a pull request with the `main` tip it merges into and a push with the previous tip. A dispatch has no such base, so its `verify` job checks the record alone and says so. The production job then compares with the live commit. A shallow checkout, a first push, a missing or unrelated base and an unknown event fail with a reason. A push that follows a failed one can pass, because it compares only with the previous tip. The production job still catches the earlier change.

**Release note.** Any change to `src/`, `functions/`, `build.mjs` or the build command needs a higher version than the base and at least one new, specific line in `RELEASE_NOTES`. Keep one quoted note per line. The privacy page must name the same version. `main` counts as published, so merge a change together with its version and note. The build still checks that `package.json` and `APP_VERSION` match.

**Privacy disclosure.** [`scripts/data-flows.json`](../scripts/data-flows.json) lists where data can go and quotes the sentence in [`src/privacy.html`](../src/privacy.html) that covers each entry:

- network hosts, and the `connect-src` and `form-action` sources in `build.mjs`
- Google permission scopes
- browser features that send, store or capture data
- names of browser storage keys, databases and separately encrypted private data, where the code states them

A new entry needs a new or changed sentence on the privacy page. A host that the app only links to can have `{"link": "reason"}` instead. Remove an entry when its code is gone. The error names the exact entry to add or remove.

A few modules build what is sent or stored. [`scripts/data-flows.mjs`](../scripts/data-flows.mjs) lists them as `senders`, and the Functions count too. When one changes and the privacy page does not, add one note for the whole release and give it the new version. CI prints it for the reviewer. When the wording of the privacy page changed too, no note is needed, and CI prints the changed modules so the reviewer can check that the page covers them.

```json
"review": { "version": "0.11.0", "note": "Requests are built in smaller steps. Their contents are the same." }
```

Edits anywhere else need no record change unless they add one of the entries above. A new web address needs an entry even in a comment. Run the check before opening a pull request. `npm run verify` does not include it.

```sh
npm run check:release -- "$(git merge-base origin/main HEAD)"
```

The check is a reminder for someone who forgets the disclosure. It compares text and cannot judge whether a sentence or note is true or complete. It does not detect:

- New information passed through a module that is not a listed sender, such as a new journal field or a page that hands more to an existing request.
- Storage names that arrive as a function argument, are imported from another file or are set as a property, and new contents under an existing name.
- Hosts, features or names that the code assembles from pieces, addresses without `https:`, content security policy sources outside `connect-src` and `form-action` that name no host, and a second use of a feature that is already listed.
- Browser features that `scripts/data-flows.mjs` does not name.
- A sender that was moved. The move itself asks for a note. Update the list in the same change.
- Changes outside the shipped code, such as Cloudflare settings, the Google consent screen and the release tools. Review changes to `scripts/` and `.github/` as changes to the approval boundary.

## Approve and verify a release

1. Review the intended revision on upstream `main`, its passing Verify run, and any changes to journal storage, privacy, costs, or permissions. Record the current production deployment and its release marker privately. Cancel obsolete queued runs.
2. As the owner, open **Actions → Verify and release Hair Stills → Run workflow**. Select `main` and paste the full 40-character lowercase Git SHA into `approved_sha`. This dispatch is the approval for that revision.
3. The dispatch first runs `npm run verify` and the browser suite without production credentials. When both jobs pass, the production job builds from the same SHA with Node 24.13.0 and the public Google client ID. It installs Wrangler with `npm ci` from the [release lockfile](../.github/deploy/package-lock.json), checks the full `dist` contents and verifies the Cloudflare project and bindings. The public client ID must match the build. The job checks the secret's binding type without reading its value. Before staging anything it reads the commit of the live Pages deployment and repeats the [release checks](#privacy-disclosure-and-release-note-checks) against it. It stops if that commit is unknown or missing from the history of `main`. In that case, find the commit in the Cloudflare deployment history, run `npm run check:release` with it locally and correct the deployment record or the job in a reviewed change. Do not remove the check to publish.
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
node --test test/release.test.mjs test/release-recovery.test.mjs test/release-checks.test.mjs test/data-flows.test.mjs
npm run verify
```

The [release tests](../test/release.test.mjs) use a synthetic temporary `dist` and simulate GitHub, Cloudflare, Wrangler and live HTTP responses. They cover approval rejection, the comparison with the live commit, stale revisions, target and domain mismatches, runtime bindings, isolated Function staging, static file integrity, ambiguous uploads and live verification failures. The [recovery rehearsal](../test/release-recovery.test.mjs) checks that a candidate can reopen fixed Hair Stills backups and export and restore edited records in fresh storage. The [disclosure](../test/data-flows.test.mjs) and [release note](../test/release-checks.test.mjs) tests use small fictional repositories. These checks use fictional records and run without credentials or production requests. See the [GitHub Actions workflow](../.github/workflows/verify.yml) for the production job and [Drive setup](drive.md) for OAuth build settings.

## Browser checks

On the owner’s Mac, use only the Codex / ChatGPT in-app browser for web checks. Do not run Playwright there. Record checks it cannot perform as blocked. Keep hands-on and physical-device results separate from CI emulation.

CI runs the [browser suite](../browser/tests) in Chromium at 390 × 844 with touch emulation and 1280 × 800. On other computers where automation is authorized, the suite uses installed Chrome by default. On a shared machine only the lead starts a run, one at a time, with at most two workers. Check available memory and swap first. The local default is three workers, so pass the limit explicitly.

```sh
npm ci --prefix browser --ignore-scripts
npm test --prefix browser -- --workers=2
```

The suite builds and serves the app on port 27700 or `HAIR_STILLS_PORT`. To use Playwright’s Chromium instead on a permitted test machine, run `npx playwright install chromium` in `browser/` and set `HAIR_STILLS_BROWSER_CHANNEL` to an empty value.
