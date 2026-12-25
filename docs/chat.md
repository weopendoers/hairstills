# Temporary chat

Open **Chat** to ask how to repeat a photo, match two angles or prepare questions for a visit. Chat uses a limited set of photography and visit tips. For example, ask “How can I repeat a crown photo?” With photos, it also checks each crop for limitations such as glare or soft focus. Use [photo analysis](ai.md) for structured appearance observations. Neither feature diagnoses conditions or recommends treatments.

## Choose what to share

1. Type your question. The default request contains only this question and the app’s fixed instructions, model settings and answer format.
2. Optionally open **Add context**. Select up to eight saved photos by check-in, date, angle and version. Earlier versions use their original date. **Local preview** means the device has a smaller copy. Chat never retrieves a larger one from Drive. You may also choose up to three earlier exchanges. They include only the exact questions and reply text shown at review. That text can mention earlier photos.
3. Choose **Review before sending**. Check the displayed question, earlier text and each JPEG. **Adjust crop** trims the edges locally. The initial crop trims the lower quarter. At least one edge must be trimmed. Check for faces and other identifying details yourself. There is no automatic face masking.
4. Check the model, key, rates and possible charges. **Send to OpenAI** authorizes one direct request. **Cancel**, Escape or hiding the page before dispatch returns to the draft with its selection and crops. No request goes out on cancellation. **Stop waiting** after dispatch discards the reply. Check OpenAI billing before sending again. Hair Stills never retries automatically.

**Ask in chat** in Compare or Insights brings the current saved versions from the selected check-ins and angles into Chat. Review the list of dates, angles and missing photos before preparing the crops. An earlier version must be selected separately. If a selected slot changes or the selection exceeds eight photos, use **Choose new context** to start over. Your question stays available.

Every successful reply clears the selection. Use **Remove context** to reset it yourself while keeping the draft. Leaving Chat discards the selection and aborts any pending request. Completed turns, source captions and the draft remain in memory for this unlocked journal. **Clear chat** asks before removing them. Lock, reload or switching accounts ends the session. To keep a particular reply, first enable [local history](private-data.md) in the Privacy center. Then choose to save that question and answer on its review screen. This choice starts off every time. Manage saved text and readable JSON downloads separately in Privacy center. Clearing the temporary conversation leaves those copies in place. Chat never syncs or writes to the journal or its backups. The fictional sample uses a preset offline reply without key entry or provider calls.

## Request and recovery

Chat shares [AI settings and key controls](ai.md#provider-and-cost) with analysis. The OpenAI Responses request uses one user message, no provider conversation ID or tools, a 2,000-token output limit and `store: false`. Provider policies can still allow retention. Each selected photo has a temporary reference, date and standard angle or temporary custom angle code. Copies use the local JPEG encoder with a maximum long edge of 1,024 pixels. Original files, filenames, private custom labels, notes, conditions, IDs and previous images stay out of the request. Review anything you type into the question. Hair Stills clears the question if it recognizes a pasted project key, but other sensitive text can still be shared.

**Exact request text and format** shows the serialized fields with image bytes represented by the JPEGs above. Chat accepts only predefined tips and one allowed quality code per selected reference. Missing or additional fields, duplicate JSON keys and unsupported results fail closed. An interrupted or rejected request may still incur charges. The draft remains available for a fresh review. Usage in AI settings contains no conversation text or photos.

## Integration checks

Load `ai.css` and `chat.css`. Mount `mountChat(root, ctx)` in Chat and `mountAISettings(root, ctx)` inside Settings. Both append to the supplied container and return cleanup functions. Supply the same fresh `ctx.aiSession` object to these views and analysis for each unlocked journal. Abort the view signal on navigation. Call `clearAISession(session)` from `ai-settings.mjs` on lock or journal replacement and discard the object. Include Chat in the shell’s remote revision check inside `ctx.assertCurrent()`.

Run `node --test test/chat.test.mjs test/ai.test.mjs` with Node 24.13 or later. The tests use local simulated transport and synthetic photos. Check focus, narrow screens, real canvas encoding and navigation in the integrated app before release. No live provider behavior or billing is verified by these tests.
