# Optional AI photo analysis

Hairmoir’s manual journal and comparison work without a provider account. To try AI, open **AI analysis** or start from a comparison. Choose one check-in for an appearance baseline or multiple check-ins for a comparison. Select angles and observations, then choose **Prepare photo preview**.

## Selection and review

Hairmoir checks the selected check-ins and exact angle IDs. For each angle, the earliest available selected photo is the reference for later selected photos of that angle. Every pair is listed. A missing slot stays missing. An angle with one photo cannot enter a multi-check-in comparison. Custom angles pair by their internal angle IDs. Choose among scalp visibility, part width, frontal outline, temple contour and crown coverage. Each standard angle has a defined set of compatible observations. A request can include up to 12 check-ins, 12 photos and 32 findings.

The preview displays the exact JPEGs prepared for sending. Open **Crop or cover an area** on each image to trim its edges or place a solid black rectangle. Check the preview for faces and other identifying details. The JPEG is re-encoded in the browser with a maximum long edge of 1,024 pixels. The crop and cover edits affect only this preview and request. There is no face detection. The underlying journal photos retain their existing versions and settings.

The same prepared context shown in **Exact text and response format** becomes the request text. The outgoing data includes the selected JPEGs, local capture dates, standard angle codes or the generic custom angle code, recorded hair conditions, and the observation checks. Images and checks have temporary labels such as `p1` and `c1`. Notes, custom angle labels, UUIDs, filenames, drafts and other check-ins stay local. A selection, model, reasoning or image edit requires fresh consent.

## Provider and cost

Hairmoir posts directly to the [OpenAI Responses API](https://api.openai.com/v1/responses) with the provided project key, `store: false`, no tools, no background work and no conversation identifier. Its current model options, reasoning levels and reference rates come from the local Menumoir public PWA reference at `42b6906`. OpenAI can change availability, rates and retention. Check [API pricing](https://openai.com/api/pricing/) and [API data policies](https://platform.openai.com/docs/guides/your-data). The review shows the selected model’s per-token rates and output charge estimate for the 4,000-token limit. Image input contributes additional tokens. A valid usage breakdown gives a post-request estimate in USD. OpenAI’s billing records are authoritative.

Use a dedicated project key. It stays in the password field and active request memory and clears on dispatch or when leaving the screen. A browser extension or compromised page can access browser-held credentials. The key, raw payload and provider response are absent from the journal, backup and logs. The provider may apply its API data retention policies even with response storage disabled.

One explicit confirmation authorizes one request. **Stop waiting** aborts the browser request and discards any late reply. OpenAI may already have processed it. Check project usage before sending again. There is no automatic retry. Navigating away or locking also aborts the browser request. The fictional demo offers a local preview and preset result without key entry, requests or report persistence.

## Results and storage

The model returns bounded observation codes with exact evidence references, comparability, uncertainty and limitations. The app verifies the complete result and writes user-facing text from fixed phrases. A different recorded hair condition forces an abstention. An identical pair cannot yield a directional claim. The app rejects medical language by accepting only predefined codes. Validation checks the form and evidence references of the reply. People still need to judge whether the observations fit their photographs.

**Save report** writes a plain-text summary and the source session and photo IDs through the encrypted journal. Saved reports appear in **Insights** and are included in encrypted backups. The preview JPEGs and API key are temporary. If the source changes before the report is saved, the save is rejected. Retaking or deleting evidence removes the corresponding report through the shared journal behavior.

## Hosting and verification

The app shell imports `src/ai.mjs` and `src/ai.css`. The CSP must allow `https://api.openai.com` in `connect-src` and `data:` in `img-src` for the review copies. No additional script origin or relay is required. The service worker serves the versioned application shell and bypasses provider POSTs. Manual journal operation is independent of OpenAI availability.

Run `node --test test/ai*.test.mjs` with Node 24.13 or later. Tests use fictional records and stubbed transport. Live CORS, model permissions, pricing and provider retention are outside the simulated checks.
