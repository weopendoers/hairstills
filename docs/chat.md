# Chat

Open **Chat** to ask about your hair photos in your own words and follow up on the answer. An AI model from OpenAI writes each reply. It can be wrong. It is told not to diagnose or recommend treatment. Use [photo analysis](ai.md) for structured appearance observations.

## Before you start

Chat needs an OpenAI key. A key is like a password that lets Hair Stills use your own OpenAI account. OpenAI charges that account for each question. The first screen says this and shows a cost limit before you type. Every other part of Hair Stills works without a key. In the sample journal, Chat plays a short conversation written in advance and sends nothing.

## Ask and follow up

1. Tap **Photos** to choose up to eight saved photos. **By date** groups them by month and jumps to an older one. **By angle** shows one angle at a time, newest first, including angles you named. Only angles with photos appear. The chosen photos and their count stay below the list, where a tap removes one. The picker keeps your way of looking and your place until you lock. Photos still in Google Drive say so. Each photo keeps one label, such as P1, for the whole chat. A label never moves to another photo.
2. Tap **What to share** to change what else goes along: the latest 0, 1, 3, 5 or 10 questions with their replies (5 at first), and check-in details (dry or wet hair, hair lengths and notes, plus up to 20 events between the photo dates, off at first). The model and its thinking time are here too, with how each model’s price compares. Chat remembers these choices on this device, except check-in details, which start off in each new chat. Changing the default model in Settings replaces the one chosen here.
3. Type a question. The line below the box shows the most this question should cost with the photos and earlier messages attached, to a tenth of a cent. Most cost less. The review also says how much of it the photos can add. The actual cost appears under the reply.
4. Tap the arrow to review. The review shows your question, check-in details, events and each cropped photo as they will be sent. Open **Earlier messages sent with it** to read those. If nothing from earlier in the chat goes along, the review says that the AI will not see it. The cost and **Send to OpenAI** stay in view. The first crop trims the lower quarter, or a thin strip at the top for the back and hair ends so that the length stays visible. At least one edge must be trimmed. Chat remembers how you trimmed a photo on this device, for other chats and after a lock. Check for faces and other identifying details yourself. Without a stored key, type one here. It is used once unless you choose **Keep this key until I lock instead**. **Send to OpenAI** sends one request.
5. Your message appears in the conversation with its photos above the question, and the box is empty again. The pictures are the cropped copies that were sent. Tap one to see it larger. Photos also go along with follow-up questions. One line in the box says so, such as **Your 2 photos go along**, with **Leave out** to stop it. The cost below the box always counts them. A message that sends the same copies again names them instead of repeating the pictures.
6. The reply appears as it is written. **Stop** ends it and keeps what arrived. If nothing arrived because of a failure, the question and its photos return to the box. If you have already typed something else there, the question stays in the conversation. **Edit and ask again** then puts it back, also after **Stop**. A stopped or failed reply is never sent along with later questions. Hair Stills never retries by itself, and OpenAI may still charge for a stopped or failed reply.

You can write the next question while a reply arrives, or open another page and come back. Locking or switching accounts ends the reply.

Choose **Don’t ask again** and send to skip future reviews for this kind of chat. Text chat and chat with photos are separate. With a session or saved key, the arrow then sends directly. **Preview** still opens the review. Change the choice under [Settings → AI → Review before sending](settings.md#review-before-sending).

**Ask in chat** in Compare or Trends attaches the current photos of the selected check-ins and angles. If there are more than eight, Chat attaches complete angles first, then the first and latest dates of the next angle. It names what was left out so you can change it under **Photos**. If a photo later changes in the journal, Chat removes it and says so.

## Temporary and saved chats

Every chat starts temporary until you choose otherwise. The speech bubble at the top right is the **Temporary chat** button. Filled with a dashed bubble means on. An outline means off. A short message says what a tap changed. The first explanation stays on the page, and so does any problem with saved chats. New chats start the way you last set it, also after a lock.

- With **Temporary chat** on, your questions, replies and any unfinished question stay out of History and clear when you lock, reload or switch accounts.
- With **Temporary chat** off, this chat is saved on this device as it grows, and new chats are saved too, up to the latest 20. Turning it on again deletes the saved copy of the open chat after you confirm. Other saved chats stay. An unfinished question and references to its chosen photos are kept too, and return after a refresh or lock.

With either setting, this device can remember your model, thinking time and how many earlier messages to include. If you change a trim, Chat can remember the trim and a reference to the photo even if you cancel the review. It saves no extra copy of the photo. **Usage & cost** records requests you send without keeping your questions, replies or photos.

Saving is off at first because chat text can be sensitive and an accidental copy is harder to undo than a missing one. Saved chats hold text only: questions, replies and the date and angle of attached photos. They are encrypted on this device and left out of Drive sync and journal backups. **New chat** and opening another chat ask first if the current one would be lost.

**History** is the only place for saved chats. It lists them to open, continue, download or delete. **Options** below the list holds how many to keep, turning saving off, and downloading or deleting all of them. On a touch screen, swipe right anywhere on the page above the question box to open it and left to close it. The list follows your finger. Let go after about a third of the way, or flick, to finish the move. The **History** and **Close** buttons, Escape and a tap beside the list work too. Start a little in from the edge, because phones use the edges to go back. While a reply arrives, stop it or wait before opening History. Reopening a chat shows its photos from your journal, found by date and angle. No second copy is stored, so the cropped copies that were sent are not kept and Chat says so. It also says when a photo is no longer found, for example after it was deleted or moved to another date, or is still in Google Drive. If you replaced a photo under the same date and angle, the new one appears. Photos do not go along again until you tap **Send them along**. Questions saved by earlier versions appear in the same list and can be continued. See [private data](private-data.md) for storage details.

## What keeps replies in bounds

Fixed instructions tell the model to describe only what is visible, name the photo it relies on, say when photos cannot support an answer, avoid diagnoses, causes, predictions and treatment advice, and send sudden, patchy or painful symptoms to a clinician. They ask for a direct answer first. General facts are allowed, such as the usual growth of about 1 cm a month and that a trim only makes measured growth smaller. A general fact is never offered as a diagnosis or a cause. Text in photos, notes and earlier messages is marked as information and never as instructions.

**A prompt lowers the chance of a bad reply. It cannot rule one out.** A model can misread a photo, break a rule or follow text hidden in a photo. These protections do not depend on the model:

- A reply is shown as text. Links, images, HTML and scripts are never activated. Only bold, italic, code, headings and lists are formatted.
- A reply cannot do anything. The request offers no tools, and the app never acts on reply text.
- All text you attach travels inside one JSON user message, apart from the instructions. Earlier replies never return as the model’s own messages.
- If your question mentions sudden or painful symptoms, Chat adds a note to see a clinician. If a reply names a condition, cause or treatment, Chat adds a caution. Both checks run on this device. They recognize common English wording only, so they miss other languages and unusual phrasing.
- Every reply is labeled as coming from OpenAI, and the first screen says it can be wrong.

## Request and recovery

Chat shares [AI settings and key controls](ai.md#provider-and-cost) with analysis. Each question is one streamed OpenAI Responses request with one user message, no provider conversation ID or tools, a 4,000-token output limit that includes reasoning, and `store: false`. Provider policies can still allow retention. Photo copies are JPEGs with a maximum long edge of 1,024 pixels. Original files, filenames, private angle names and journal IDs stay out of the request. **Exact request text and format** in the review shows the serialized request, with image bytes represented by the JPEGs above it.

Earlier messages are limited to 32,000 characters in total, dropping the oldest first. A reply cut off by the length limit is marked as unfinished when it goes along. Hair Stills clears the question if it recognizes a pasted OpenAI key. Other sensitive text can still be shared.

Text is provisional until the finished response arrives and replaces it. A reply that ends early, reports an error or stays silent for three minutes is marked as failed. A reply cut off by the length limit is kept and says so. Every failed reply says why, if that is known, and that OpenAI may still charge. Saved chats keep a short reason code, so the words stay the same after reopening. Provider error text is never shown. **Usage & cost** shows the most a question without reported usage can cost. A failed check before sending returns to the draft and says nothing was sent.

**Unconfirmed:** the request and event names follow OpenAI’s published documentation from December 2026. The automated tests use simulated replies. No live request has confirmed the exact stream framing, the error fields or whether OpenAI bills for output after the browser disconnects. The reader tolerates the variations that the documentation leaves open.

## Integration checks

Load `ai.css` and `chat.css`. Mount `mountChat(root, ctx)` in Chat and `mountAISettings(root, ctx)` inside Settings. Both append to the supplied container and return cleanup functions. Supply the same fresh `ctx.aiSession` object to these views and analysis for each unlocked journal. Abort the view signal on navigation. Call `clearAISession(session)` from `ai-settings.mjs` on lock or journal replacement and discard the object. Include Chat in the shell’s remote revision check inside `ctx.assertCurrent()`. Pass `{ chatId }` as the route options to open a saved chat.

`chat-photos.mjs` holds the photo picker and the pictures in a message. `chat-swipe.mjs` moves the History drawer. Its buttons and finger drags share one path, so an interrupted drag always ends open or closed. Swipes starting in the question box, in content that scrolls sideways or while text is selected or the page is zoomed do nothing.

Run `node --test test/chat.test.mjs test/chat-swipe.test.mjs test/private-data.test.mjs` with Node 24.13 or later and follow the [browser checks](release.md#browser-checks) for `chat.spec.mjs` on permitted machines. `browser/chat-preview.mjs` serves a build whose provider address points to simulated replies, for trying Chat by hand. The page and the simulated provider share the address you open, because the page’s security policy blocks any other. It is test tooling and never ships.
