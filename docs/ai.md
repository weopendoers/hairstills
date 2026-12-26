# Optional AI review

Hair Stills’s manual journal and comparison work without a provider account. To try AI, open **AI review** or start from a comparison. Choose one check-in for an appearance baseline or multiple check-ins for a comparison. Select angles and observations, then choose **Prepare photo preview**.

## Selection and review

Hair Stills checks the selected check-ins and exact angle IDs. When starting from **Compare**, AI uses the same baseline. You can also select a baseline in AI. If the baseline has no photo for a selected angle, that angle stays out of the request until you change the selection or add the photo. The **First available photo for each angle** option uses the earliest available selected photo of that angle. Each pair is shown in chronological order, even when the chosen baseline is the later photo. Custom angles pair by their exact internal IDs. A review opened from Compare or Trends checks the saved photo versions, dates, same-day check-in numbers, conditions and missing slots again before preparing images. If the selection changed, return to the source and select it again.

**Check-ins**, **Angles** and **Topics** each show what is chosen and stay closed when another page chose the photos. Topics that need another angle share one line.

Before a comparison, the page [warns](../src/ai-better.mjs) when dates show the same photo, when an angle has a photo on one date only, or when hair conditions differ or are missing. Where the journal has one, the main button applies a better choice: leave out that angle, use another date or leave out a date. You can still continue. A direct send waits for this check.

Eight of the [ten topics](observations.md#ten-topics) can be judged from photos at compatible angles. Each topic uses one scale per angle. Results go by the topic, such as Hairline for a Front photo, and name the exact scale (Frontal hairline) once opened and in the saved text. The stored scale IDs stay the same. An older report with two scales of one topic for the same angle keeps the names of its scales. Single check-ins use five qualitative levels for ordinal observations or the named choices for categorical observations. Pairs describe direction from the earlier photo to the later photo on a defined visual dimension. Each request supports up to 12 selected check-ins, 12 prepared photos and 64 findings. AI starts with the eligible topics in your saved Trends chart list. With no match there, it starts with all compatible topics when they fit. For larger reviews, narrow the dates, angles or topics before trying again.

**What these photos can show** lists which of the ten topics the selected check-ins cover and which need more input. Open **Trends** to add your own entries or measurements. They stay in your journal.

The preview displays the exact JPEGs prepared for sending. Open **Crop or cover an area** on each image to trim its edges or place a solid black rectangle. Check the preview for faces and other identifying details. The JPEG is re-encoded in the browser with a maximum long edge of 1,024 pixels. The crop and cover edits affect only this preview and request. There is no face detection. The underlying journal photos retain their existing versions and settings. If a copy fails, use **Check photo** near the send button to find it. **Prepare again** retries only that JPEG on this device and keeps your framing edits.

The same prepared context shown in **Exact text and response format** becomes the request text. The outgoing data includes the selected JPEGs, local capture dates, standard angle codes or the generic custom angle code, recorded hair conditions, and the observation checks. A follow-up also includes the answers shown in that preview. Images and checks have temporary labels such as `p1` and `c1`. Notes, custom angle labels, UUIDs, filenames, drafts and other check-ins stay local. The review shows the photo count and possible charges. Once all copies are ready, **Send for analysis** confirms this request. Editing an image pauses sending until the new JPEG is ready.

Choose **Don’t ask again** and send to enable direct analysis and follow-ups for this journal in this browser. With a session or saved key, **Send for analysis** then appears beside **Prepare photo preview**. New photos use the full frame unless you preview and edit them. Follow-ups reuse the prepared copies and include the selected answers. You can always preview first, or change the same choice in [Settings](settings.md#review-before-sending).

## Provider and cost

Hair Stills posts directly to the [OpenAI Responses API](https://api.openai.com/v1/responses) with the provided project key, `store: false`, no tools, no background work and no conversation identifier. Hair Stills ships its own model list, reasoning levels and reference rates. OpenAI can change availability, rates and retention. Check [API pricing](https://openai.com/api/pricing/) and [API data policies](https://platform.openai.com/docs/guides/your-data). The review shows the selected model’s per-token rates and an output charge estimate for the request’s token limit. The limit starts at 4,000 tokens and rises for larger finding sets. Image input contributes additional tokens. A valid usage breakdown gives a post-request estimate in USD. OpenAI’s billing records are authoritative.

**Settings → Provider & model** sets the OpenAI model and reasoning defaults for Chat and AI review for this journal in this browser. Changes save automatically in encrypted local storage. A model chosen inside one AI review applies to that review and its follow-ups. **Make this my default** saves it for later reviews and Chat. Opening Settings from the prepared photos or the report returns there, with crops and the chosen model kept in memory. **Usage & cost** keeps encrypted totals for this month, earlier months and all time in this browser, plus the latest 50 requests with their model, token counts and estimated cost. Locking keeps them. **Clear usage history** removes them. Valid usage is recorded even if the answer fails validation. Unknown usage can include charges.

Use a dedicated, revocable project key. Adding a key makes no request. A compromised page or browser extension can access credentials while the journal is unlocked.

- **Once** is the default. Enter a key during review. The field clears on dispatch or leaving the screen. **Use another key once** overrides a session or saved key for just this request.
- **Use until lock** keeps the key in memory for Chat and AI review. Locking, reloading or switching accounts ends the session and removes its temporary key.
- **Save on this device** encrypts the key with the journal’s key in this browser. It becomes available for AI use after unlocking the same journal. Anyone able to unlock the journal here can use it. Clearing site data can erase it. Key and default settings use separate revisions in [private storage](private-data.md), outside the journal manifest, backups, exports and sync.
- **Clear key** removes the current session key or clears the encrypted copy here. Other tabs verify a saved key’s revision before sending. Clearing a key cannot cancel an earlier request or revoke the credential at OpenAI. Revoke it with OpenAI if needed. Other devices, browsers and separately entered temporary keys stay independent.

The raw payload and provider response stay out of the journal, backups and logs. OpenAI may apply its API data retention policies even with response storage disabled.

One explicit confirmation authorizes one request. **Stop waiting** aborts the browser request and discards any late reply. OpenAI may already have processed it. Check project usage before sending again. There is no automatic retry. Navigating away or locking also aborts the browser request. When you return to analysis during the same unlock after interrupting a sent request, a reminder tells you to check usage. A failed check before dispatch sends nothing. The fictional demo offers a local preview and preset result without key entry, requests or report persistence.

## Results and storage

The model returns bounded observation codes with exact evidence references, comparability, uncertainty and limitations. The app verifies the complete result and writes user-facing text from fixed phrases. Different or unresolved hair conditions keep a pair unassessed. When every selected pair already has a comparison limit, **See comparison limits** opens a local result with no API request. Identical prepared images can only yield a similar or inconclusive comparison.

Use **Answer optional questions** on a finding to clarify unrecorded moisture, lighting, framing, styling, or color, as applicable. Choose an answer or skip a question. An answer that confirms unsuitable evidence keeps that finding unassessed. Answers about focus and visibility still need support from the images.

**Prepare follow-up preview** shows the affected observation, its source photos with their existing crop or cover, and the answers selected for this request. Review the prepared JPEGs and answers. Enter your API key again unless you chose a session or saved key, then confirm before sending. You can go back to the earlier findings, then save either result separately. A saved follow-up records the answers alongside the finding. When explicit answers establish the same wetness for both photos, that condition can support the saved comparison in Trends. The original photo and check-in conditions stay as recorded.

A report lists **Questions before a retake** and **Answer optional questions** once, after the findings. Choose the finding when several have questions. Each follow-up still covers one finding.

A guided retake opens the affected view. For a check-in dated today, it opens that check-in. A new check-in can supply a photo for a future comparison when the original date has passed. Saving in Capture returns to the affected observations and angles. Each new request requires a separate send action.

When both dates of a comparison have a hair length for the same area, the report shows the change with its dates and any haircut in between, as **Hair length you measured**. It is read from the journal on this device and saved in the report text. It is never part of the request.

When two topics reach the same sentence about the same photos, the report says it once and names both. A saved review is worded from its stored findings in the same way, and **Report text as saved** keeps the original text. Reviews without stored findings show only that text.

An unsaved report stays available while you use other pages. **Overview** and **AI review** link to it. It is also [kept encrypted on this device](../src/ai-kept.mjs) without photos, so it returns after a lock, a refresh or a closed page until you choose **Save report** or **Discard report**. The report then shows the full journal photos on this device. If the browser cannot store it, locking, logging out and refreshing ask first. **Save report** writes the summary, model, source session and photo IDs, and structured findings through the encrypted journal. A finding records the metric and angle, a zero-based value or an unavailable result, and one or two exact photo version IDs in chronological order. Reports appear in **Trends** and are included in encrypted backups. Compare can open saved source versions with their recorded dates and hair conditions. A retake archives the old photo. Removing evidence or correcting the date or hair condition can remove affected reports. If the selected source changes while a review is open, prepare a fresh review before sending or saving.

## Hosting and verification

The app shell includes `src/ai.mjs`, its observation helpers and the shared metric catalog. The CSP must allow `https://api.openai.com` in `connect-src` and `data:` in `img-src` for the review copies. No additional script origin or relay is required. The service worker serves the versioned application shell and bypasses provider POSTs. Manual journal operation is independent of OpenAI availability.

Run `node --test test/ai*.test.mjs test/compare*.test.mjs` with Node 24.13 or later. Tests use fictional records and stubbed transport. Live CORS, model permissions, pricing and provider retention are outside the simulated checks.
