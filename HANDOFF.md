# Hair Stills handoff

## Resume here

Start with [project rules](AGENTS.md) and [progress and verification](docs/progress.md). Compare `git status -sb` and `git rev-parse HEAD` with the current assignment. Confirm the coordinating lead, active writers, pending checks and scope before resuming. Stop if the base or authority is unclear.

The [1.0.0 release run](https://github.com/weopendoers/hairstills/actions/runs/52013644666) succeeded for `56eb35c`. Check the current release and any outstanding receipts before repeating an operation. Only the coordinating lead may publish reviewed work with [release approval](docs/release.md). Keep assignments and private receipts outside this public repository.

## Historical plan and results

The following record began on 2026-12-25 at `cb658c2` (0.10.0). Its assignments, permissions, test environments and release instructions applied to those waves only. See [current Drive behavior](docs/drive.md) and [browser rules](docs/release.md#browser-checks) before using old examples.

## What the owner asked for

The owner finds that Hair Stills has controls that do nothing useful, duplicated features and UI that was never properly finished, and that it falls well short of Menumoir's engineering standard. The two products may differ. The engineering practice should carry over.

They reviewed the findings and approved this work:

1. Fix all of the problems below, step by step. Run independent steps in parallel.
2. Test after **every** step, with both unit tests and a simulated user test.
3. The simulated user must be an agent with fresh context that never sees the code and only uses the running app.
4. One new session leads the work. You are that session.

**Not authorized by this request:** pushing, opening or merging PRs, deploying, deleting branches or worktrees, paid AI requests, or changing Google permissions. Ask first. Local commits on branches are fine.

## Before you start

- Follow the [project guide](AGENTS.md) and the applicable workspace instructions it identifies.
- Never open `projects/health/menumoir/apps/ios/`. The Menumoir reference is `projects/health/menumoir/apps/pwa-public`. It is read-only here. Adapt ideas and never share modules between the products.
- Recheck Git state and line numbers. Both may have moved.
- Baseline on Node 24.13.0: `npm test` passes 765 of 765.

## Findings

**Observed** means it was reproduced in the running app at 390 × 844 with the sample or a new local journal. **Code** means it was read in the source and not exercised.

### A. Features that are not what they claim

| # | Finding | Evidence |
| --- | --- | --- |
| A1 | **Chat cannot answer questions.** It invites any question, then makes the paid model pick 1 to 4 of 17 prewritten sentences, plus one of 5 fixed quality labels per photo. | Code. `guidance` and `quality` in [chat-request.mjs](src/chat-request.mjs), `prepareChat`, `readChat` |
| A2 | Chat forgets everything. Each reply clears the photos and prior exchanges, and the next question includes no earlier turn unless reselected (at most 3). Replies do not stream. | Code. `finish` and `resetContext` in [chat.mjs](src/chat.mjs) |
| A3 | **Temporary chat** looks like a toggle but opens an explanation. Every chat is temporary. | Code. [chat.mjs:292](https://github.com/weopendoers/hairstills/blob/cb658c2d0b5900001c30ca4082fe53fb75f1bccd/src/chat.mjs#L292) |
| A4 | **Chat history** lists only questions in the current temporary conversation. Saving is off by default, set in Privacy center and then chosen again for each reply. | Panel observed. Saving from code: [private-data.mjs](src/private-data.mjs) |
| A5 | **AI Guided Capture** has no AI. It is 26 checkboxes mapped to angles. | Observed. [capture.mjs:484](https://github.com/weopendoers/hairstills/blob/cb658c2d0b5900001c30ca4082fe53fb75f1bccd/src/capture.mjs#L484) to 517 |
| A6 | Trends **‹ ›** move the window by one day, while check-ins are weeks or months apart. Five presses: the first dropped the latest check-in, the next four changed no reading. | Observed. [trends-ui.mjs:87](https://github.com/weopendoers/hairstills/blob/cb658c2d0b5900001c30ca4082fe53fb75f1bccd/src/trends-ui.mjs#L87), `shift` in [insights.mjs](src/insights.mjs) |
| A7 | **Settings → Review before sending** has no control by default. It can only undo a choice made elsewhere. | Observed. [settings.mjs:666](https://github.com/weopendoers/hairstills/blob/cb658c2d0b5900001c30ca4082fe53fb75f1bccd/src/settings.mjs#L666) |
| A8 | **Usage & cost** covers only requests since unlock, at most 20. Locking clears it. No totals or budget. | Code. [ai-settings.mjs](src/ai-settings.mjs) |
| A9 | In the sample, 7 of 10 Settings rows show the same "unavailable" paragraph. **Set a reminder** on Overview leads to one of them. | Observed. [settings.mjs:707](https://github.com/weopendoers/hairstills/blob/cb658c2d0b5900001c30ca4082fe53fb75f1bccd/src/settings.mjs#L707), [overview.mjs:102](https://github.com/weopendoers/hairstills/blob/cb658c2d0b5900001c30ca4082fe53fb75f1bccd/src/overview.mjs#L102) |

### B. The core task is unfinished

| # | Finding | Evidence |
| --- | --- | --- |
| B1 | Dragging the split divider on the photo does nothing. Only a separate slider above the photo works. | Observed with a mouse drag. [compare.mjs:466](https://github.com/weopendoers/hairstills/blob/cb658c2d0b5900001c30ca4082fe53fb75f1bccd/src/compare.mjs#L466), 638 |
| B2 | No pinch, double-tap or drag-to-pan in Compare or the gallery. Compare zoom needs three sliders in a panel. The gallery cannot zoom at all. | Code. [compare-adjust.mjs](src/compare-adjust.mjs), [journal-gallery.mjs](src/journal-gallery.mjs) |
| B3 | Trends offers 33 topics, most needing manual ratings, 25-point grids or landmark ratios. The sample page has 104 buttons and is about 4,700 px tall. An empty journal still shows about 2,000 px of empty chart cards. | Observed. [metrics.mjs](src/metrics.mjs), `chartIds` in [trends.mjs](src/trends.mjs) |
| B4 | Labels expose internals, such as "Top · Manual change (pp) · Dry · Scalp visibility · Routine 2026-04-09 · 2 · 2026-07-08". | Observed on Overview |

### C. Duplication

| # | Finding |
| --- | --- |
| C1 | Three permanent Chat controls open the same Context sheet: filter icon, photo icon and footer link. A selection summary adds a fourth. |
| C2 | With no check-ins, Overview and Journal are the same screen. |
| C3 | Storage, backup, privacy, Drive sync and photo export are spread over several pages that link to each other. Privacy center repeats links to four other sections. About and Updates both offer What's new. |
| C4 | There are two activity records: Settings activity for this session and the optional activity log. |
| C5 | Tapping a photo enlarges it in Journal but opens Compare from Overview. |
| C6 | Fourteen source files define their own button or element helper. `capture.mjs` is 2,041 lines, and `app.mjs`, `insights.mjs` and `ai.mjs` each exceed 1,100. |

### D. Process and security

| # | Finding |
| --- | --- |
| D1 | UI tests use hand-written fake DOM nodes. No test runs a real browser, so B1 and similar failures pass. Menumoir lacks one too. |
| D2 | 164 commits and ten minor versions landed in two days. Scope grew faster than anyone used the app. |
| D3 | Menumoir's CI blocks a release when privacy disclosures or release notes are out of date (`scripts/privacy-diff.mjs`, `scripts/check-release-notes.mjs`). Hair Stills has no equivalent. |
| D4 | New journals accept 6-character passwords, while encrypted copies can be stored in Drive and attacked offline. PBKDF2 uses 600,000 iterations. |
| D5 | There are 33 extra worktrees and about 50 local branches. `git cherry main` finds patches absent from `main` on only seven: `feat/optional-ai-review`, `feat/readable-drive-backups`, `fix/shared-drive-parent`, `hs/assistant`, `hs/retention`, `polish/lead` and `release/readable-photos-0.9`. Those may still have landed in another form. |

### E. Found by the baseline testers

| # | Finding | Package |
| --- | --- | --- |
| E1 | Files set on the photo field without first opening the picker were ignored without a message. A person using the button was not affected. Fixed in `6e2ea0b`. | 0 |
| E2 | A note or hair length cannot be saved without a photo, and the page does not say so. Hair length is hard to find. | 1B, 1C |
| E3 | The Trends headline shows the change since the previous check-in beside a one-year range. | 1C |
| E4 | Opening Zoom in Compare pushes the photos off the screen. | 1A |
| E5 | Check-in reminders do not remind anyone. | 1D |
| E6 | The welcome, Chat and Settings pages use technical terms. Chat asks for a key only after the question is written. | 1D, 2A |
| E7 | The search icon in Journal does not place the cursor in the search box. "Forgot password?" tells a locked-out person to unlock. Example angles ignore the chosen template. | Lead |

### Not checked

Physical cameras and touch, installed PWAs, live Google Drive, passkeys, and real AI replies. The local build has no Google client ID, so Drive screens were not seen. Desktop got only a brief look at Overview. Add new findings to this file.

## Target behavior

Defaults for the lead. Raise a question only if evidence contradicts one.

- **Every visible control has an effect the user can see.** Otherwise remove it or rename it to what it does.
- **Compare and Capture come first.** Everything else supports taking a repeatable photo and seeing what changed.
- **Removing UI never removes data.** Old journals, backups, readings for all 33 topics and saved reports must still open, sync and export.
- **Consent stays explicit.** Sending more context, such as earlier turns, must appear in the review and in the documentation.

## Work plan

### Step 0. Foundations (lead, before anything else)

1. Create an integration branch from `main`, such as `fix/real-features`. Give each parallel package its own branch and worktree from it.
2. Let the preview server take a port, for example `HAIR_STILLS_PORT`, with 47639 as the default. It is hard-coded in [server.mjs](server.mjs). Each origin has its own storage, so parallel testers need separate ports.
3. Add a small real-browser suite, kept separate from the dependency-free app, the way `.github/deploy` keeps its own lockfile. Playwright is a reasonable choice. Review its license and pin it. Use touch emulation. Start with: open sample, visit each page, save a check-in from a synthetic image, lock and unlock.
4. Run a baseline user test (below) on the unchanged build. Its report is the "before" evidence.

### Wave 1. Independent packages (parallel)

| Package | Fixes | Owns these files | Done when |
| --- | --- | --- | --- |
| **1A Compare and gallery** | B1, B2 | `compare*.mjs`, `compare.css`, `journal-gallery.mjs` | The divider follows a finger or mouse. Pinch, double-tap and pan work in Compare and the gallery, and paired photos move together. Page scrolling still works. The slider remains for keyboards. |
| **1B Capture** | A5 | `capture*.mjs`, `capture.css` | The false AI claim is gone. Choosing angles is one short, plainly named step, or templates alone if the list adds nothing. |
| **1C Trends** | A6, B3, B4 | `insights*`, `trends*`, `metrics.mjs` | Three to five default topics, the rest under one "More" entry. No chart cards without data. Arrows move by the selected period. Labels are readable. |
| **1D Settings and sample** | A7, A8, A9, C3, C4 | `settings*`, `ai-settings.mjs`, `privacy-center.mjs`, `private-data*.mjs` | Four groups: Data & backup, Access & privacy, AI, App. Each task has one home. Review has a real switch per request type. Usage survives locking, or the page says plainly what it covers. The sample shows only working settings. |
| **1E Release checks** | D3 | `.github/`, `scripts/` | CI fails on an undisclosed data-flow change or a missing release note. Prove it with a failing fixture. |

`app.mjs`, `overview.mjs`, `journal-home.mjs`, `shared.mjs` and `style.css` belong to the lead. Packages send the lead the change they need. The lead also takes the Overview half of A9 and B4, plus C2 and C5.

### Wave 2. After Wave 1 is integrated

| Package | Fixes | Notes |
| --- | --- | --- |
| **2A Chat** | A1 to A4, C1 | Needs 1D's settings and storage. Let the model write its own answer. Include recent turns by default (Menumoir uses 5) and show them in the review. Stream the reply and support Stop. Keep one Context entry and one photo entry. Make Temporary a real toggle and History a real list of saved conversations. Decide the history default from the privacy principles and state it on the panel. |
| **2B Passwords** | D4 | Raise the minimum for **new and changed** passwords, suggest 12 or more, and offer a generated one. `requirePassword` in [vault.mjs](src/vault.mjs) is shared with unlocking, and `minLength = 6` also appears on unlock and merge fields. Existing 6-character journals and backups must still open. |

For 2A, fixed phrases were a guard against medical claims and prompt injection. Replacing them needs an equal safeguard: no diagnosis, treatment or cause, a clear pointer to a clinician, untrusted text in photos ignored, and replies rendered as inert text or restricted Markdown. Menumoir's `src/chat-answer.mjs`, `src/chat-stream.mjs` and `CHAT.md` are good references. Use mocked replies. A live check needs the owner's approval because it costs money.

If a release is approved before 2A is done, hide the Chat tab and every "Ask in chat" entry in it.

### Wave 3. Cleanup (serial, last)

- **3A Code structure (C6).** One shared UI helper module. Split `capture.mjs` by responsibility: camera, import, draft, form. No behavior change, so tests should need only import updates. Do not mix this into feature work.
- **3B Leftovers.** Remove styles, helpers, tests and documentation for retired behavior. Bring `README.md` and `docs/` in line with the app.
- **3C Branches and worktrees (D5).** Confirm where each unmatched patch went, then give the owner a deletion list. Delete only after a clear yes.

## Test gate for every step

A step is a package or a lead change. Do not start work that depends on it until all four pass.

1. **Unit tests.** Reproduce the problem in a failing test where practical, then fix it. Run `npm run verify`.
2. **Real browser.** Add the affected workflow to the browser suite. Run at 390 × 844 and 1280 × 800.
3. **Simulated user.** A new agent, as described below.
4. **Lead review.** Read the diff, reproduce the tester's main observations and record the result.

After each wave, integrate, rerun everything and send another new tester through all the tasks. Passing in a package branch does not count for the combined build.

### Simulated user rules

- Start a **new agent with no inherited context** each time. Never use a fork, and never reuse a tester, even to confirm a fix.
- It gets only the URL, a persona, tasks and the report format. Do not mention code, this file, the change being tested, known problems or the expected result.
- It may look, click, type, scroll and drag. It may not read project files, page source, scripts, network traffic or developer tools.
- Give each tester its own port and a clean browser profile or origin. Use synthetic photos and a throwaway password. Never real accounts or keys.
- If the tester's tools cannot do something, such as pinch, it reports "could not test". Cover that with touch emulation or the iOS Simulator, and list physical devices as still open.
- Testers never press a control that saves, downloads or exports a file. It opens a save dialog on the owner's computer. The browser suite covers downloads in a temporary folder.
- Sort findings into blocker, major and minor. Fix blockers and majors, then run a new tester. Record why any minor item is left.
- Keep the pass criteria on your side. If the tester succeeds only by luck or after confusion, the step has not passed.

### Tester prompt

Replace the bracketed parts. Send nothing else.

```text
You are testing a hair photo journal as an ordinary user. You have never seen it before.

App: [URL]
You are: [for example, a 34-year-old who is worried about a wider part, uses a phone every day and has no technical background]
Screen: [390 × 844 phone or 1280 × 800 desktop]
Test photos: [paths to synthetic images, if needed]

Use only the app itself: look, click, tap, type, scroll and drag. Do not read any project files, page source, scripts, network traffic or developer tools. Do not run JavaScript in the page. Make up any password you need. Do not enter real personal information, accounts or keys. Do not press anything that saves, downloads or exports a file: find it, describe it and stop there.

Try to do these things in your own way:
[3 to 6 goals in plain words, with no names of buttons or screens]

Then spend a few minutes exploring. Try the controls you notice and check whether each one does what you expected. Pay attention to details: extra steps, waiting without feedback, unclear words, jumps in the page, controls that are hard to hit, gestures you expected but that did nothing, and anything that looks unfinished.

Report:
1. For each goal: done, done with difficulty, or not done. Say what you did and what you saw.
2. Every control that did nothing, did something unexpected or seemed to repeat another one.
3. Anything confusing, slow, ugly, cut off or untrustworthy. Quote the words on screen.
4. For each problem: blocker, major or minor, steps to repeat it and a screenshot if you can.
5. What you could not test and why.
6. Would you keep using this app? Why or why not?

Describe only what you saw. Do not guess about the cause.
```

### Goals to draw from

| Step | Goals to give the tester |
| --- | --- |
| Every full round | Look around the example. Start your own journal, add a photo and find it again. Close the journal and get back in. |
| 1A | See how the front hairline changed between January and July. Look closely at one spot in both photos. |
| 1B | Set the app up to track your crown and hairline, then add photos of both. |
| 1C | Find out whether your hair got longer this year. Look at an earlier period. Note today's length. |
| 1D | Make a copy of your journal in case you lose your phone. Find out who can see your photos. Get a reminder for next month. |
| 2A | Ask why your part looks wider, then ask a follow-up that relies on the first answer. Find that conversation later. Have one that is not kept. Use a mocked reply service that returns varied, relevant text. |
| 2B | Start a journal with a password you would normally choose. Change it, then get back in. |

## Historical release checkpoints

Updated 2026-12-25. Keep this section current so that anyone can continue after an interruption. The owner's usage allowance can run out without warning, so commit and record after every step.

**Owner decisions.** Release tested work first, then release the rest when it is tested. Pushing, merging and deploying that work is authorized. Still ask before deleting branches or worktrees, sending paid AI requests or changing Google permissions.

**Release 0.11.0** is live since 2026-12-25 from `main` at `90ba0e1`. It contains wave one. The [release run](https://github.com/weopendoers/hairstills/actions/runs/51859666766) passed and checked every live file. The lead then checked the live sample at phone and desktop sizes. The in-app browser pane cannot register any service worker, on this or other sites, so offline start was checked in Chrome on the same commit served locally. Chat is hidden through `CHAT` in `src/app.mjs`, passed on as `ctx.chat`. When 2A merges, undo that: restore Chat in `navNames`, the six-column phone navigation in `src/style.css`, the Settings review rows and text, the shell and smoke tests, and the skipped Chat test in `browser/tests/settings.spec.mjs`.

**Unfinished work.** Each branch is a worktree of the same name under `.work/`. Reports come from its session. Read `git log` and `git status` there first.

| Branch | Work | State when this was written | Next |
| --- | --- | --- | --- |
| `fix/compare-touch` | Save or share a picture with the current zoom and alignment. Keep alignment across a lock | Merged for 0.12.0 at `c6636b6`, reviewed by the lead | None |
| `fix/capture-angles` | Visible date, labeled examples, add a missed angle to the same day, move a photo to another angle | Merged for 0.12.0 at `c462a8b`, reviewed by the lead | Last phone tester. Merge again if the branch gains commits |
| `fix/trends-focus` | Events with their own date, stored in the note behind U+2060 because released versions reject new event fields | Merged for 0.12.0 at `2af9408`, reviewed by the lead | None |
| `fix/chat-conversations` | 2A. Lead read the request, storage, review and rendering code. No problem found | Built, `a489784`, uncommitted edits | User testers, merge, live check only with owner approval |
| `fix/password-strength` | 2B. New passwords need 15 characters. Old ones still open | Merged for 0.12.0 at `46daba4`, reviewed by the lead | None |

`fix/real-features` holds 0.11.0 plus all merged branches as 0.12.0. The lead fixed one fault that only the combination had: moving a check-in to another day could copy its dated events twice. That build passes 856 unit and 128 browser tests. New phone and desktop testers are running on `a88eb94`, served from a copy on ports 47795 and 47796. If they find no blocker or major, release it as 0.12.0 with Chat still hidden. 2A then follows as its own release, where Chat is restored.

Each session keeps its state in `.work/briefs/STATUS-*.md`, next to the full briefs for 2A and 2B. That folder is outside Git.

**Then, in order:**

1. Merge `main` into `fix/real-features`. Merge the three follow-ups, then 2A and 2B. Run both suites and `npm run check:release` after each group.
2. Send one new phone and one new desktop tester through every goal. Fix blockers and majors, then retest with new people. Synthetic photos are in `.work/testkit/`.
3. Release that as the next 0.x version by the same steps as 0.11.0 in [release.md](docs/release.md).
4. Wave 3: code structure, leftovers and the deletion list for the owner.

**0.13.1** is live since 2026-12-25 from `main` at `47e299e`. It splits the check-in page into smaller modules without a visible change.

**0.13.2** is live since 2026-12-25 from `main` at `a45262f` ([release run](https://github.com/weopendoers/hairstills/actions/runs/51888483875)). All six sample pages open at phone and desktop sizes without overflow. A first setup in the live test Drive showed no folder prompt and ended on Synced. It creates the private OpenDoers folder on first setup, as the owner asked. Google hides folders made by other apps, so a checkbox lets the person pick an existing one instead. The folder picker does not work in the in-app browser pane, which is why this blocked the live test. The owner created the test journal and saved the AI key on 2026-12-25. The journal lives unlocked in one tab, so testers run one after another as fresh subagents that share this session's pane. A reload or 15 idle minutes locks it and needs the owner. Web photos and their licenses are in `.work/testkit/web/`. Testers never type credentials, download files or delete data, and send only a few requests to the cheapest model. First tester (phone, new user): all eight goals reached, two with difficulty, no blocker, about $0.0016 of AI cost. Fixed on `fix/real-features` for 0.13.3: Chat left out lengths noted for an area in Trends and never sent events, Chat cropped the hair ends off back photos, no instructions for a new phone with Drive, area lengths missing in Journal, no pointer to events without a photo, no note that a model choice is kept. **0.13.3** is live since 2026-12-25 from `main` at `a3320bc` and contains the fixes below. All six sample pages and the sample report were checked live at phone and desktop sizes. New users have not tested these fixes yet. Second tester (desktop, returning user): all nine goals reached, no blocker, about $0.0017 of AI cost. Also fixed for 0.13.3: saved reviews name the dates they compare, reports open with a summary and use dates instead of P1 and P2, one total cost with the model name beside both send buttons, Chat says when recorded lengths and events stay out.

**0.13.4** is live since 2026-12-26 UTC from `main` at `59ef15d`. Fixed in it: alignment lost after photos became smaller copies (the photo ID changed), Drive counts in plain words, a way back from a report photo to its finding, the zoom bar as a full row, the stray line beside Discard draft, clearer coverage labels, a note on chart spacing, and how to turn AI off. Next: new blind testers on the real account. A round without findings is repeated once with the same tasks. The owner must unlock the test journal first. The owner chose GPT 6.2 Sol and readable Drive photos for the test journal on purpose. Neither is a fault.

**Third blind tester on the real account (0.13.4):** reached all ten goals, two with difficulty. Fixed for 0.13.5: Chat could not send after a background sync and hid the reason, AI review could lose a paid report the same way, a photo swapped for a smaller copy left Chat, a length from Capture did not join its area's chart, no date near tall compared photos, “0 of 33 topics” under limited findings, report photos could not be enlarged, later events appeared inside an earlier check-in. Left, cosmetic: several names for smaller copies, thumbnails on phones, saved reviews made before 0.13.3 still say P1 → P2.

**0.13.5** is live since 2026-12-26 UTC from `main` at `8c0d4e3` ([release run](https://github.com/weopendoers/hairstills/actions/runs/51899727599), 895 unit and 162 browser tests). The live sample opens on all six pages at phone and desktop sizes without overflow. It also keeps the journal open across a page refresh (`src/reload.mjs`, [access.md](docs/access.md)). Only a refresh skips the password. A new visit, a closed tab, Lock, log out and the idle limit still need it. The test pane already runs 0.13.5 and waits for the owner to unlock once. Then set the default model back to GPT 6.2 Sol (a tester changed it), and run a new blind round that includes refresh. A round without findings is repeated once with the same tasks.

**Next wave, owner direction of 2026-12-25:** UI and UX, and how good the hair quality measures are. The aim is a product that ordinary people can use and want to use. Review which of the 33 topics people understand, can record reliably and act on, and cut or merge the rest. Experience problems from blind tests belong here too. Start after 0.13.5 and its blind tests.

**How work is split (owner, 2026-12-25).** Independent sessions build and test. The lead writes briefs, reviews, merges, releases and keeps this file current.

**0.13.6** is live since 2026-12-26 UTC ([release run](https://github.com/weopendoers/hairstills/actions/runs/51906756410)). Every stylesheet now loads under its new name in the test pane after one refresh. The pane is locked and waits for the owner before the fifth blind round. It contains two session branches, reviewed and merged by the lead: `claude/chat-history-swipe-done-21f4a4` (History opens and closes with a swipe) and `claude/round4-fixes-3342c5` (all nine findings of the fourth blind test). 904 unit tests pass. The full browser run passed except one check that expected an old file name, fixed in `bf0a068` and rerun. Not testable without a phone: how the swipe feels in iPhone Safari, the keyboard, notches and the Android back button. Installed 0.13.5 copies updated, opened offline and rolled back in three trials. Open: after a scripted rollback right after an offline refresh, the page can stay on “Opening Hair Stills…”. It happens without this change too and the cause is unknown. The Chat review shows a length noted as Overall without its area. The connected Drive sync page was checked by unit tests only. Small leftover: the two explanations at the top of History push the list down on a phone (`src/private-data.mjs`).

**Fourth blind tester on the real account (0.13.5):** reached all eleven goals, no blocker, would keep using it. Refresh needed no password and kept the section. Main finding, confirmed by the lead: after an update, new scripts can run with old styles for up to 4 hours, because Cloudflare replaces our `no-cache` on `.css` and `sw.js` with `max-age=14400`. Fix it in the build with URLs that follow the content. The other findings and the full brief are in `.work/briefs/round4-fixes.md` (outside Git): dates while scrolling in Compare, lengths without an area, Chat avoiding a basic growth question, repeated AI sentences, older saved reviews, Drive wording, steps for a new phone, position after saving. Status: fixed in 0.13.6. Next: a new blind round.

**Input for the UX wave from that tester:** too many topics (33). Hard words: Localized thinning appearance, Distribution and pattern, Coverage against Apparent density against Scalp visibility, Temple contour, Change in hairline indentation, Visible breakage cues, Moderate lift, hair tension, Baseline, Preview, Smaller copy, tokens, Reasoning, “20× the lowest cost”. Liked: length with its change, events on the timeline, one-line explanations, honest cost and privacy. AI review never mentions length, the change people see first. Little room to read in Chat on a phone with photos attached.

**Running since 2026-12-25, results feed the next wave (owner request).** Reports go to `.work/reports/`, outside Git.

- `blind-round5-0.13.6.md`: **finished.** Live app, real account, 11 of 11 goals, no blocker. One major finding: AI review does not warn before a paid request when both photos are the same picture. Weakest screens: Drive sync, AI review setup, Chat with photos attached on a phone. The owner wants the findings handled in the next wave, after the other two reports.
- `blind-ui-0.13.6.md`: **finished.** Top findings: the browser's Back action leaves the app and locks the journal, 33 topics should become about ten in everyday words, Compare should show photos first and let a finger align them, "Hair condition" and "Baseline" mislead, and there is no place to record a conclusion. It has a grade per page and a table of topics to keep, merge or drop.
- **Urgent, owner request of 2026-12-25:** auto-lock with a field for the minutes, 2 by default, and a Never choice that opens a privacy warning first, live as 0.15.1 since 2026-12-26 UTC ([release run](https://github.com/weopendoers/hairstills/actions/runs/51914625883), commit `2e6a259`). The owner unlocked the test journal and turned on Never lock there, so blind tests can run without them as long as that pane tab stays open. Another OpenDoers session pushed 0.14.0 and 0.15.0 (usage counts) to `main` meanwhile, so 0.14.1 was never released. Fetch `main` before every release. Its session ran the full checks: 909 unit tests, 200 browser tests, 8 skipped. Session `local_51aa23c2-98d4-46cf-a84b-7968065c6895`, branch named after `auto-lock-never`. The lead reviews, merges and releases it, so blind tests no longer need the owner to unlock. The owner authorized the lead to click in the live test journal now and then until the release, so it stays open, and to set its auto-lock to Never after the release, including the warning dialog. This covers the test journal only.
- `real-life-0.13.6.md`: **finished**, own runs plus six neutral testers. The bench is merged locally, in `browser/drive-bench`. Blockers: sync stops for good once a file it knows is permanently deleted in Drive (folder, old journal file or one photo). Choosing a version after a conflict can drop another device's new check-in on every device. A new phone can restore an older or empty journal without a warning.

**Proposed order for the next wave.** Each step is one independent session. Steps 1 and 2 run since 2026-12-25 in the sessions named `drive-safety` and `back-navigation`, on branches named after them.

1. Data safety in Drive: the three blockers above, plus the owner's recovery rules (sync back if this device has data, else an empty folder).
2. The browser's Back action must close the photo, sheet or page instead of leaving and locking.
3. AI review: warn before paying when photos are the same or cannot be compared, repair the baseline, shorten the page.
4. Compare: photos first, align with a finger, older photo on the left, a place to record the conclusion.
5. Hair topics: 33 down to about ten in everyday words. Old readings stay readable.
6. Plain words and shorter pages: Drive sync, Chat on phones, "Hair condition", "Baseline", names for smaller photos.

**Owner decision of 2026-12-26, photos in Drive.** Photos are uploaded as ordinary image files on purpose, so people can view them without Hair Stills. Do not store encrypted photos in Drive and never store the same photo twice. The photo cache on the device must stay encrypted. The journal file in Drive stays encrypted and holds no photos. This makes fetching only the latest 5 check-ins possible. Journals that sync encrypted photos today ask once before they change over.

**After the restart of 2026-12-26:** the computer restarted and emptied the temporary folder and the browser pane. No commits were lost. Release scripts now live in `.work/release-tools/` next to this worktree. The pane no longer holds the test journal, so the owner must connect the test Google account and enter the password again, and set auto-lock to Never. The sync-fix session was told to resume its checks on `6bce514`, to be released as 0.20.1.

**Real Google check of 2026-12-26, 0.20.0, test account:** passed. On an emptied browser all 8 check-ins and photos came back from Drive. Sync and "Get full photo" work. The folders opened in Drive (Dec 19, 20 and 25) hold one ordinary JPG per check-in, no duplicates. Found: an empty date folder stays after a date change, folder and file names are technical, "preview-only" in Settings. All three went to the drive-safety session. In the app's browser pane the service worker cannot register, while ordinary Chrome works, so offline use and updates cannot be tested there. Not tested with real Google: deletion and "Put it back". Photos on demand may be released after it contains the sync fix. The new test journal copy has no AI key, and its automatic lock is back at 2 minutes.

**Wrap-up, owner decisions of 2026-12-26.** Fix all known problems, then release a version the owner tests personally. No "Journal 1" or "Journal 2" anywhere. The start screen offers Google or this browser directly, without the "Open a backup file" and "Other saved journals" folds. Older app versions no longer need support, and unused code goes. Existing data still must open. Assignments: `entry-page` start and unlock screens; `back-navigation` the Thinning direction, then the rest of round 7 and cleanup of its files; `drive-safety` photos on demand (`2221b90eaf181bf74aeafc6b0f4e38ff18b4b75f`, checks running), then the undo fault, readable names in Drive and cleanup. Then a final merge, full tests, one more blind round and the release. Also requested: highlight Capture and Compare in the navigation, and one style for all angle examples, a woman and a man side by side for each. Four of the eleven angles have such photos (made by image generation, fictional people), seven still have drawings. `back-navigation` builds both. The owner approved image generation through their Codex account. The seven photo pairs are ready in `.work/angle-photos/final`, made from the two existing sheets with `.work/angle-photos/gen.sh`, all people fictional. Later, not in the wrap-up: AI close-ups.

**Blind round 7 (0.20.0):** 11 of 11 goals, no blocker, report in `.work/reports/blind-round7-0.20.0.md`. **Urgent:** Trends shows AI results on the old Coverage scale as "Thinning · Possibly less" when the review says "less visible coverage", which is the opposite. It came with the topic names in 0.19.0 or 0.20.0. The back-navigation session fixes it first, on its own commit, then the other findings.

**Before that: 0.21.0** = `76fc101c2280a4d336c507e0a0d98940e2db8c3e`, PR 20, deploy run 51983537207, the version the owner tests personally. Checked live: 30 refreshes, six screens at two sizes, no errors. Not checked with real Google or a real phone. Merged in `c3a0ac9`: `b1f7aa2` (round 7 fixes, Thinning direction, highlighted Capture and Compare, eleven photo pairs), `73af3c8` (start and unlock screens), `71059cd` (photos on demand, undo during a question, readable Drive names, cleanup). **Releasing: 1.0.0**, owner requests of 2026-12-26 after 0.21.1. The owner named the final version 1.0.0, which ends the 0.x rule. (1) A photo taken with the camera is shown for a check before the next angle. (2) Default angles are Front and Top. (3) Chat picks photos by date or by angle. (4) Sent photos appear in the conversation and leave the composer. (5) Temporary chat is only an icon. `hs-1b-capture` does 1, 2 and the version checks for 1.x on `claude/capture-preview`. `back-navigation` does 3 to 5 on `claude/chat-photos`. (6) Deleting data can delete it in Google Drive too, and it stays deleted on other devices. `drive-safety` does 6 on `claude/delete-in-drive`. (7) Account deletion: one flow that deletes everything and also removes the Google access. Hair Stills has no account server of its own. `drive-safety` does 7 with 6. (8) Chat history leaves Settings, and other clear duplicates in Settings go. A new session does 8 on `claude/settings-cleanup`. **State:** 1 to 8 are merged (`f89cd8b`, `39ac957`, `b21ea7e`, `5e19aa1`). 1134 unit and 391 browser tests pass. The full run found that the Chat photo picker forgot its place after closing, fixed in `bb781c7`. If this still says "Releasing", check `origin/main` and the live version. Deletion in Drive and account deletion were tried only on a simulated Google: a test account should go first (delete with a second device open, sign in there again, start a new journal, two journals in one account, a file of the person's own in the folder). Then merge, full tests, release and live check. Authorized by the owner.

**Article:** the owner asked for an introduction of Hair Stills on the OpenDoers website, premium, in the OpenDoers style, informed by Meet Menumoir but different, with a preview before anything is published. The session `hairstills-article` drafts it in its own worktree of `website/source`, cut from `origin/main` (local base branch `hairstills-article-base`). The website's own `main` checkout holds unrelated uncommitted work and has diverged. Publishing needs the owner's approval of the preview. Before the owner looks, a second independent session that has not seen the draft's reasoning reviews the finished page, the writer fixes the findings, and this repeats until a round finds nothing that matters. Not started yet: the app waits for the owner to press Trust repository for `website/source`.

**Live: 0.21.1** = `c39a790688aa82fc00d5b5c2e79be202297c1185`, PR 21, deploy run 51990632962. Checked live: 30 refreshes, six screens at two sizes, no errors. The first PR check ran out of its 20 minutes because the Chromium download took almost ten, the rerun passed. Change `c660bfd`: the app finds or creates `My Drive/OpenDoers/Hair Stills/` by itself, renames `HairStills` once in place, and puts a trashed folder back with a short message. Limits: Hair Stills and Menumoir use different Google projects, so an OpenDoers folder made by hand or by another app stays invisible and a second one can appear. A device on 0.21.0 stops syncing after the rename until it is updated. To check with a real account: the rename, the return from Trash, a second new device. The owner tests 0.21.1 personally now. No session has open work. The owner decided that no further blind test is needed.

**Before that: 0.20.1** = `712dd4da46d12ffd70d3993ea358bbad58b3b896`, PR 19, deploy run 51973690503, the sync fix `5ea9b5f`. Checked live: 30 refreshes, six screens at two sizes, no errors. A first run of the check right after the deploy hung on the phone size and was stopped, the second run was clean.

**Before that: 0.20.0** at `55bad20d85e6c61a922c1444071434a65e07c4f7` (PR 18, deploy run 51954442324). The live sample passed at 390 × 844 and 1280 × 800, with 30 of 30 refreshes opening. Part C (`1f22f201d7264ed126601ea2567b9f183e512b0a` on `claude/ux-wave`): one everyday word for each idea, more room in Chat on phones, shorter AI pages, topic names in AI results.

**Ready, not released:** photos on demand, `8721999d2b81b8d30f48222346b4bc6ca90bafef` on `claude/photos-on-demand` (latest 5 check-ins' photos, the others when opened, optional "Keep all photos on this device"). The session is merging the UX wave and then looks for a rare fault: about 1 in 100 random runs with three devices never settles, also with 0.18.0 alone, and one lost a note. **Update:** the UX wave is merged at `680f1e5b7a80d3f5a95e3999782741dfbd86b507`. Cause of the fault: while a question about one check-in is open, devices keep sending the same journal with check-ins in a different order. The traced notes were still on the other device. The fix is `6bce514` on `claude/sync-order-fix`, from `55bad20`. It is released first, as soon as the session reports the long checks. **Known older fault, also live:** a deletion or an undo made on one device while another has an open question can come back after the answer. No new content is lost. The session writes a design first, because a complete fix needs an addition to the version details in Drive. The lead holds the photos release until ordinary photos are checked with the real test account.

**Earlier: 0.19.0** at `0c9d060271b45ba6cfa45dea847decdf6843a626` (PR 17, deploy run 51951754070). Live sample passed at both sizes. Compare with photos first, finger alignment and a written conclusion, and ten everyday topics (`9a89fed92051f4478f46058c38d59eab09532dc8` on `claude/ux-wave`). 1014 unit and 286 browser tests on the merge.

**Earlier: 0.18.1** at `883dd9fade1c60de704685ede46992ffcb034a64` (PR 16, deploy run 51948209415, 2026-12-26). The live sample passed at 390 × 844 and 1280 × 800, with 40 of 40 refreshes opening. 0.18.0 (`eebc6e3`, PR 15) is on `main` but was never deployed: deploy run 51944583322 stopped on a browser test. The cause was in the app. After opening "Add length or notes", Capture scrolled 350 ms later even if the person had moved on, so a tap on "Discard draft" could land on "Save & review with AI". The scroll is now canceled by a tap or a scroll. 0.18.1 is 0.18.0 plus this fix.

Released commit: `883dd9fade1c60de704685ede46992ffcb034a64`, 1007 unit and 275 browser tests. **Testing note:** do not run `npm run verify` or `npm run build` in a checkout while its browser suite runs. The build replaces the files being served, and a test can stop at "Opening Hair Stills…" (3 of 120 while building, 0 of 120 without). To save time, run two `--shard`s on different ports after the build has finished, or build in another worktree.

**In 0.18.0, not deployed on its own.** Part 2 of the round 6 fixes (`c6416c9` on `claude/blind-round6-entry`): a warning with a better choice before a paid review of the same or incomparable photos, a shorter AI setup, unsaved paid reports kept encrypted across a lock or refresh, no false refresh prompts after a photo swap, and the cause of "Opening Hair Stills…" (Chrome aborted a cloned stream in `src/sw.js`). 1007 unit and 273 browser tests. Open from the drive-safety session: "Leave deleted" applies to one device, "Keep both" can upload a photo twice, "Get full photo" needs a second tap, 0.15.1 and 0.16.0 can show "Sync stopped" until updated.

**In progress since 2026-12-26, each on a new branch from `eebc6e3`:** the back-navigation session does next-wave items 4 to 6 (Compare, topics, plain words). The drive-safety session does loading only the latest 5 check-ins' photos, with an optional setting to keep all. Item 3 is done. Compare (item 4) and the topics (item 5) are in 0.19.0. The lead chose the ten topics for item 5 on 2026-12-26 (length, hairline, part line, crown, thinning, gray hair, split ends and breakage, dry or frizzy hair, flakes, red scalp). The owner was told and can still change the list. Old readings of all 33 topics stay with their own names and scales. Waiting for the owner: unlock the test journal in the browser pane, then check 0.17.0's photo files with real Google and run blind round 7.

**Before that: 0.17.0** at `2cc01578015eeef81bf2e306e60ee9c2004a65d1` (PR 14, 2026-12-26). Stage 2 of `drive-safety` (`fdc1dcd`: photos once each as ordinary pictures in Drive, encrypted on the device, one question for journals with encrypted photos, help page) and part 1 of the round 6 fixes (`7c99f3c` on `claude/blind-round6-entry`: typed readings, chat questions, unsaved paid reports, model per review). Together: 1003 unit and 257 browser tests. Sync was replayed beside 0.15.1 and 0.16.0 on the simulated Drive. Part 2 (warning before a paid review of the same photo, shorter AI setup, paid report kept across the automatic lock, unstable reload test) continues on `claude/blind-round6-entry`. The live sample passed at 390 × 844 and 1280 × 800. **Not yet done:** the check with the real test account. The browser pane was closed, so the test journal is locked until the owner unlocks it in the pane. Then check sync, the photo files and the help page, and run blind round 7 with a fresh tester.

**Earlier: 0.16.0** at `40ccce1a7381a9ae585c4c106309190ac034fc40` (PR 13, deploy run 51930262445, 2026-12-26). Contains `drive-safety` stage 1 (`478aa39`) and `back-navigation` (`952e138`). Checks: 988 unit, 243 browser, 27 replays of a stuck 0.15.1 phone on the simulated Drive, the live sample at 390 × 844 and 1280 × 800, and the live test journal, which stayed open across the update and synced with real Google. Not checked with real Google: recovery after deleting files, Put it back, removed access. Not checked on real phones: Back. Next: confirm the owner's phone recovers, a new blind round, then stage 2 (readable photos, in progress on `claude/drive-safety-9b73ed`).

**Blind round 6 (0.16.0, live):** 10 of 11 goals, no blocker, two major findings. Report: `.work/reports/blind-round6-0.16.0.md` (outside Git). Assigned: findings 2, 5, 8 and 13 to the drive-safety session together with stage 2. Finding 1, 3, 4, 6, 7, 12, the incorrect texts and the cosmetic ones to the back-navigation session on a new branch from `origin/main`, followed by next-wave item 3 (AI review). Then a new blind round.

Push commands: in zsh write `"${SHA}:refs/heads/…"`. `$SHA:refs` is cut by a zsh modifier and fails.

**Urgent.** The owner deleted the app's files in their own Drive, and 0.15.1 cannot sync since ("A version needed for sync is missing in Drive"). Session `drive-safety` fixes this first (stage 1, its own release), then the photo decision (stage 2). Google behaviors marked as assumed in the report need one check with the real test account.

**Next wave, Drive recovery and on-demand photos (owner request of 2026-12-25).** Nothing is built yet.

- If the app's Drive folder was deleted by accident and this device still has local data, sync that data back to Drive. If there is no local data, create a new empty folder.
- Do not download everything from Drive to a device. Fetch the latest 5 check-ins, and fetch any other date when the person opens it.
- Offer a setting that always keeps everything in sync both ways. It is off by default.
- Today: a missing file only gives an error that points to Drive Trash (`src/cloud.mjs`, `src/sync.mjs`). There is no recovery.
- Lead's notes for the design: a device may hold only smaller copies (1024 px by default), so uploading them cannot bring back full photos. Look in Drive Trash first and offer to restore from there. Say plainly which photos return only as smaller copies. Never bring back what the person deleted on purpose through Delete data or on another device. Lists, Trends and Compare must work with dates whose photos are not here yet, also offline.

**Next wave, image tools for AI (owner idea of 2026-12-25, only if not too complex).** Let the model zoom in and crop to improve the analysis.

- Today: each photo goes out once, at most 1024 px on its long side, JPEG quality 0.78 (`src/ai-photos.mjs`). Lead's view: try the simple step first. Send one extra close-up per photo, cut from the full photo at higher resolution, and compare results on the same photos with and without it.
- Build a real tool loop only if that test shows a clear gain. It needs several paid rounds per review, a cost limit across rounds, and full photos from Drive when this device has smaller copies.
- Privacy rule for both: a close-up may show only what is inside the crop the person approved, and the review screen must show it before sending.

**Fixed by the lead after the testers started on `a88eb94`:** the timeline repeats until paused, Delete data names what is stored separately, recent check-ins show how many photos they have, and a new journal shows its example pictures again. An older reading added later no longer leads as the current result in Trends.

**0.12.0 phone tester:** reached every goal, no blocker, would keep using it. Both majors are fixed above. The backup file itself could not be checked. Minors left: no quick add under an older date for Part width, the lock and log out text is hard to read, the Capture tab does nothing while editing, “More topics” counts derived ratings, and Capture shows example heads instead of the last own photo.

**0.12.0 desktop tester:** reached all seven goals, no blocker, would keep using it. The empty example pictures are fixed above. The offline setup message comes from the test pane, which cannot register service workers. Minors left: “Routine change” does not mention products, dated events appear inside an earlier check-in in Journal, a newer baseline reverses before and after, “due now” for an old last photo, no inches, and no warning before the automatic lock.

**Release 0.12.0** is live since 2026-12-25 from `main` at `75e95e6`. The [release run](https://github.com/weopendoers/hairstills/actions/runs/51863189352) passed. The lead checked all five pages of the live sample at phone and desktop sizes.

**3B leftovers** are done on `fix/real-features` for 0.13.0: drop-down arrows, readable dates on AI pages, “Cancel” beside a choice, “Routine or product change”, one name for “AI review”, a clearer lock and log out text, a calmer overdue reminder, and an early notice for check-ins without a hair condition. Left for later, no fault: inches, a warning before the automatic lock, a quick add under older dates, the last own photo as the Capture guide. Drive wording without Drive only appears in local builds.

**3A code structure** runs in its own session on `refactor/capture-split`, branched from `fix/real-features`. It must not touch Chat files. Merge it only after 0.13.0 is live.

**0.13.0 candidate** is on `fix/real-features` and contains the finished Chat branch (`7b5e0ff`), reviewed by the lead. 877 unit tests, 154 browser tests and the release check pass.

- **First testers:** no blocker. Fixed: AI review could not continue without a hair condition and now asks for it on the page, Settings lost the AI selection, no way to straighten a photo, no date for the first calendar alert.
- **Second testers, blind in new sessions:** the desktop tester reached all seven goals, the phone tester six goals, one with difficulty. No blocker, both would keep using it. Fixed: a saved review showed tomorrow's date in the evening, Compare opened on empty boxes after a check-in with a new angle, the overdue reminder and the calendar alert seemed to disagree, AI comparisons looked missing in a topic, a repeat-request checkbox appeared during the first request.
- **Third testers, on `f8b6af7`:** the desktop tester reached all goals, no blocker. Fixed: an unsaved AI report was lost when leaving the page, a cheaper model chosen while sending was forgotten. The phone tester reached all six goals, no blocker, and lost a report the same way. Also fixed: a wrong hair condition can be corrected in AI review, and the first page says when nothing can be sent.
- **Next blind test, owner request of 2026-12-25:** use a real Google account that the owner names in chat, a real OpenAI key and openly licensed photos from the web. The owner signs in and enters the key. Drive only works on the production origin, so this round runs on the live site after 0.13.0. Its fixes go into the next release. Keep the account address and key out of this repository. Testers use the cheapest model and few requests, and never press a control that saves a file.
- **Left, needs a new saved format:** a hair length without any photo stays in the draft. The button now says “Keep in draft”. Released versions reject a check-in without photos, so this needs its own plan.
- **Left, minor:** no overall sentence in the AI report, all matching angles and topics start selected, technical words such as “tokens”, no reminder to make a first backup, model name cut off in closed menus.

**Release 0.13.0** is live since 2026-12-25 from `main` at `6f8b67f`. The [release run](https://github.com/weopendoers/hairstills/actions/runs/51886044904) passed. The lead checked the six pages of the live sample at phone and desktop sizes.

**0.13.1** is the 3A code structure on `refactor/capture-split` at `47e299e`, [pull request 6](https://github.com/weopendoers/hairstills/pull/6). 877 unit and 154 browser tests pass. Release it when its checks pass.

**Now:** the owner signs in to Google on the live site, the lead creates a test journal, the owner adds the key, then blind testers run one after another because they share one browser. Leave any journal already in that Drive alone.

**Next version, first item:** the AI report needs one plain overall sentence and fewer near-identical cards.

**Owner decision:** new journals start on GPT 6.2 Sol, about 20 times the price of the cheapest model. Chat and AI review share this default.

**3C. Branches the owner can delete.** Checked 2026-12-25 against `origin/main` with `git cherry`. Nothing has been deleted. All worktrees below are clean.

- Every patch is in `main`: `design/photo-first-ui`, all `hs/*` except `hs/assistant` and `hs/retention`, all `polish/*` except `polish/lead`, all `qa/*`, all `quality/*`, `refactor/journal-entry`, every `release/*` except `release/readable-photos-0.9`, every `feat/*` except the two below, and every `fix/*` except `fix/real-features`, `fix/chat-conversations` and `fix/shared-drive-parent`.
- Landed in another form under the same commit subject: `hs/assistant`, `hs/retention` and the code commit of `polish/lead`. Its other two commits only change progress notes.
- Landed in another form, checked line by line: `feat/optional-ai-review` (112 of 131 added source lines are in `main`), `feat/readable-drive-backups` (406 of 425, see `ca4dc8d`) and `fix/shared-drive-parent` (160 of 166, see `a284769`). `main` has later versions of the rest. `release/readable-photos-0.9` and `feat/optional-ai-review` also hold one progress note, `fd7ab7d`, that is not in `main`.

**Known small items.** Drop-down arrows touch the right edge. AI pages show ISO dates. Delete dialogs say “Close” where “Cancel” is clearer. Drive wording appears when Drive is unavailable. Lengths are in centimeters only. Deleting the last check-in also deletes its dated events. A resumed draft forgets the choice to keep a check-in separate. Photos linked to Drive cannot move to another angle.

## Working record

Update this after each step. Put evidence in [docs/progress.md](docs/progress.md) and keep this table short.

| Step | Status | Branch and commit | Unit and browser tests | User test | Open items |
| --- | --- | --- | --- | --- | --- |
| 0 Foundations | Done | `fix/real-features` `6e2ea0b` | 766 unit, 6 browser (Chrome, 2 sizes) pass | Two baseline reports on 0.10.0, see [progress](docs/progress.md) | Backup files not opened by testers |
| 1A Compare and gallery | Done | `fix/compare-touch` `39889e7`, merged | 774 unit, 35 browser on branch | 9 testers, no blocker, majors fixed | Real touch and Safari trackpad not tested |
| 1B Capture | Done | `fix/capture-angles` `0b9957a`, merged | 769 unit, 18 browser on branch | 11 testers, no blocker or Capture major left | Custom angles cannot be deleted. Centimeters only |
| 1C Trends | Done | `fix/trends-focus` `2f55ccd`, merged | 822 unit, 82 browser on branch | 12 testers in 6 rounds. Part width on Top photos fixed by lead | Past lengths need a photo |
| 1D Settings and sample | Done | `fix/settings-groups` `31164cd`, merged | 801 unit, 28 browser on branch | 7 testers, no blocker left | Last three wording changes in combined round |
| 1E Release checks | Done | `fix/release-checks` `ac3446e`, merged | 791 unit, 4 browser on branch | Not user-facing. 4 reviewers | No real CI run yet. `main` must require the `browser` job |
| 1 Lead items and integration | Done, live in 0.11.0 | `fix/real-features` `d3ea8de` | 822 unit, 88 browser pass | Phone and desktop testers reached all goals, no blocker, would keep using it | Four majors remain in the follow-ups above |
| 2A Chat | Done, merged for 0.13.0 | `fix/chat-conversations` `7b5e0ff` | 875 unit, 152 browser after merge | Four testers in two rounds, no blocker | Live OpenAI check needs owner approval |
| 2B Passwords | Done, live in 0.12.0 | `fix/password-strength` `46daba4` | See 0.12.0 | See 0.12.0 | None |
| 2 Integration | Done | `fix/real-features` | 877 unit, 154 browser | See 0.13.0 candidate | None |
| 3A Code structure | Done, waits for 0.13.1 | `refactor/capture-split` `1a359ed` | 875 unit, 152 browser | Not user-facing | Merge after 0.13.0 |
| 3B Leftovers | Done | `fix/real-features` `9a4b55b` | See 0.13.0 candidate | See 0.13.0 candidate | None |
| 3C Branches and worktrees | List ready | | | | Owner decides |

## Finished when

- Every finding A1 to D5 is fixed, or the owner has agreed to leave it.
- A new tester completes all the goals on phone and desktop with no blocker or major problem, and reports no control that does nothing.
- An older journal and backup, including readings from topics now under "More", open and export correctly.
- `npm run verify` and the browser suite pass on the integrated commit.
- The owner has a summary of what changed, what was removed and what still needs a physical device or live service. Then ask about release.
