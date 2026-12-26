# Observation catalog and research notes

People see ten topics. They were chosen for what people understand, can record reliably and can act on. The [topic list](../src/topics.mjs) is one small table, so a topic can change without touching stored data. The [metric catalog](../src/metrics.mjs) still defines all 33 scales a journal can hold. Scale IDs, labels and values never change.

## Ten topics

| Shown as | New entries use | Other scales in this topic | AI review uses |
| --- | --- | --- | --- |
| Hair length | 32 | None | None. The report repeats your own measurements. |
| Hairline | 08 | 07, 09, 30 | 08 |
| Part line | 04 | None | 04 |
| Crown | 10 | None | 10 |
| Thinning | 02 | 01, 03, 05, 11, 29 | 02 |
| Gray hair | 16 | 31 | 16 |
| Split ends and breakage | 19 | 20, 22 | 19 |
| Dry or frizzy hair | 21 | 14, 17, 18 | None. This is how hair feels to you. |
| Flakes | 23 | 27 | 27 |
| Red scalp | 24 | None | 24 |

These are no longer offered: 06 Volume, 12 Curl pattern, 13 Apparent strand thickness, 15 Visible color, 25 Scalp oiliness, 26 Scalp dryness, 28 Other visible changes and 33 Visible change around a routine.

- An entry on an earlier scale keeps its name, scale and value. It has its own chart. No line joins two scales and no change is calculated between them.
- **More topics** lists earlier scales with readings beside the topic they belong to now. The topic itself links to them under **Also recorded**.
- **Earlier topics** appears only when the journal holds readings for a topic that is no longer offered. A topic someone follows on Trends keeps its card and its **+ Add** button.
- **Haircuts and other events** opens the before-and-after view when a routine change is recorded.
- Flakes and Red scalp describe what is seen or noticed. They name no cause and give no treatment advice.
- One table of photos per scale, `views` in [metrics.mjs](../src/metrics.mjs), counts for your own ratings and an AI review. Hairline takes Front and both temples, Thinning also takes Back and Part line also takes Top.
- Reviews from 0.19.0 and 0.20.x could use 07 for Front and 03 for Back. Those findings keep the names of their scales.

In a first session, describe visible features only. Reserve words like "receding" for a comparison with usable prior evidence. Present the photo alongside every observation.

## More or less of what

A topic can point the other way than one of its scales: more visible coverage is less thinning. Never write “more” or “less” next to a topic name alone. `changeText` in [metrics.mjs](../src/metrics.mjs) adds what is counted, and a new scale or topic needs a row in [directions.test.mjs](../test/directions.test.mjs).

## Words people see

The app uses one everyday word for each idea. The stored field names in parentheses stay the same.

| Shown | Instead of |
| --- | --- |
| Was your hair dry or wet? | Hair condition (`condition`). A check-in that does not say shows nothing. |
| Starting photo | Baseline, pinned baseline (`prefs.baseline`) |
| Reading | Observation, manual observation (`observations`) |
| Thinking time: Short, Medium, Long | Reasoning effort (`low`, `medium`, `high`) |
| Lowest, low, medium and highest price | A multiple of the lowest cost |

## The 33 stored scales

The suggested views are the minimum useful context to try, subject to adequate quality. Allow a user to tag custom shots with the relevant area. Never pair two custom views by similar labels alone.

| ID | Coverage and density (6) | Suggested evidence and limits |
| --- | --- | --- |
| 01 | Apparent density | Top and crown. Use qualitative fullness, avoiding hairs per unit area. |
| 02 | Scalp visibility | Same dry view and fixed area. Note glare, clumping and contrast. |
| 03 | Coverage | Top, crown or back. Describe distribution. Avoid counting the same evidence twice with 02. |
| 04 | Part width | Repeat the same deliberate part. Rate it on a Center part or Top photo. The optional ratio needs Center part. Absolute width requires scale. |
| 05 | Localized thinning appearance | Overview plus a repeatable region. Outline visible extent only. |
| 06 | Volume | Front, side or back with similar hair length and styling. |

| ID | Hairline and loss pattern (5) | Suggested evidence and limits |
| --- | --- | --- |
| 07 | Frontal hairline | Front with the edge visible. Compare identical framing and head tilt. |
| 08 | Temple contour and possible recession | Left and right temple independently. Keep hair tension similar. |
| 09 | Symmetry | Straight front or a matched pair of temples. Check anatomical sides. |
| 10 | Crown coverage | Crown. Separate a natural whorl from a change in visible scalp. |
| 11 | Distribution and pattern | Map visible areas on a single visit. Describe direction only across dates. No diagnosis. |

| ID | Hair attributes (5) | Suggested evidence and limits |
| --- | --- | --- |
| 12 | Curl pattern | User-defined, supported by a natural side or back view. |
| 13 | Apparent strand thickness | Close-up if individual strands resolve. Physical diameter needs calibrated equipment. |
| 14 | Texture | Natural hair and user description. Describe surface appearance separately from thickness. |
| 15 | Color | Similar light and white balance. Record dye changes. |
| 16 | Visible gray hair | Repeat the same side, temple or part. Avoid a whole-head percentage. |

| ID | Hair quality (6) | Suggested evidence and limits |
| --- | --- | --- |
| 17 | Shine | Same light direction and product use. A reflection alone says little about health. |
| 18 | Frizz | Side or back. Consider humidity and styling. |
| 19 | Split ends | Sharp macro of tips. Abstain when tips are unresolved. |
| 20 | Breakage | Close-up and user history. Short hairs alone cannot establish breakage. |
| 21 | Dryness of hair | Self-report first. Record appearance separately from moisture content. |
| 22 | Visible damage cues | Close-up and context. Avoid inferring tensile strength or cause. |

| ID | Scalp condition (6) | Suggested evidence and limits |
| --- | --- | --- |
| 23 | Dandruff concern | User report, with optional close-up. Record visible flakes under 27. |
| 24 | Redness | Close-up with similar light. Check color cast and visibility across skin tones. |
| 25 | Oiliness | Self-report and time since washing. Flash alone is insufficient. |
| 26 | Scalp dryness | User report. Keep separate from dry hair. |
| 27 | Visible scaling or flakes | Close-up. Avoid diagnosing the cause or counting 23 again. |
| 28 | Other visible changes | User-marked region, overview and close-up. Examples include bumps and crusts. |

| ID | Change over time (5) | Suggested evidence and limits |
| --- | --- | --- |
| 29 | Change in coverage | Compare 01–06 by matching view and area. Avoid inferring hair counts. |
| 30 | Change in hairline | Compare 07–09, preserving separate left and right results. |
| 31 | Change in graying | Repeat 16 under similar conditions and record dye or cut changes. |
| 32 | Growth observations | Use repeated manual lengths and cut history if available. Short strands alone cannot establish regrowth. |
| 33 | Changes around a routine | Compare selected views before and after an explicitly selected event. Report association only. |

## Trends

**Trends** follows five topics by default: hair length, thinning, part line, crown and hairline. Length is a plain measurement that needs no judgment. The other four cover the places where people usually notice change, and their ordered levels let a chart show a direction. The other five sit under **More topics**. Any topic with readings there is listed first with its count.

A topic gets a card once it has a reading. The card leads with the latest value and the change since the first reading in the period. Without a saved choice, up to five topics with readings have cards. Topics without readings appear as one short list. **Customize** sets the topics and their order for Trends and Overview. Hiding a topic keeps its readings.

The first view covers the latest year, or all dates when the last check-in is older. Choose a preset or tap the dates to set your own. The arrows move by the whole selected period. Choosing another length keeps the newest period if it holds every date you are viewing. Otherwise the new period ends where the viewed one ended. Adjacent periods never overlap, and an arrow turns off when no check-in or event lies in that direction. Dates are inclusive local check-in and event dates. **Month by month** has its own calendar month.

**Add a reading** covers the ten topics and any other topic you follow. A typed value and a chosen check-in stay when you change the topic, area or check-in. If the check-in already has a value, the form shows it and says that saving replaces it. If the chosen check-in has no photo for a new angle, the form asks you to choose again. The **+ Add** button on a card starts with that topic. Hair length and personal ratings start with today, or with no choice if today already has that reading. Every saved check-in needs a photo, so a reading for a day without one waits in the check-in draft. Trends shows it as **Noted today** until you add a photo and save. Length entries above 300 cm are refused as likely slips. If a draft from another day is open, finish it first. Photo ratings need a check-in with a matching angle. The picker shows the hair condition beside each date and starts with the newest photo, or with no choice if that photo is already rated. Ratings under different hair conditions are never compared. The chart shows the others as lighter bars, and a card points to a newer reading in another condition. Use **+ Add** inside a chart to fill a gap on that exact check-in. A grid or ratio gap requires the corresponding measurement. Missing photos, different conditions and gaps in AI estimates stay separate. After a save, Trends moves to the period and topic that show the reading.

**Dry or frizzy hair** asks what you want to note: how dry your hair feels (21) or the frizz a photo shows (18). Each keeps its own scale and chart. Journal shows the ratings of a check-in under its photos, and search finds them by topic.

**Add event** records a haircut, color, routine or other change on the day it happened. Today is the default, any past date works and that day needs no photo. Use **Other event** with a note for wash day, shedding or an itchy scalp. The journal needs at least one saved check-in. Charts, routine comparisons, cut intervals, monthly review, Journal, search and readable exports use the event's date. A dot marks a check-in day with an event. Each event day between check-ins has its own dashed line, placed by date in the gap between their bars. The nearest check-in stores the event. When the dates differ, the event's date is kept at the start of its note behind an invisible character, so the saved format is unchanged. Older versions show it as `2026-02-01 · New shampoo` and use the check-in's date in charts. Existing events are never rewritten. Deleting a check-in moves events from other days to the nearest remaining check-in. Its own day's events are deleted, and the confirmation names both. A note on such an event holds up to 186 characters.

**View readings** lists the observations, sources, measurements and available photo comparisons below the chart. Select a column or reading to inspect it, then **Edit reading** to correct a manual value. Cancel a removal to return to the unfinished edit. If Capture has conflicting changes, finish that draft first. Choose a category to inspect the dates that contribute to its count. A long chart opens on its newest reading. Above it, **‹ 10 dates earlier** says how many dates are out of sight and brings them in. An empty date says **No photo**, **Unclear** or **+ Add**. Each slot represents a check-in or a comparison. Equal spacing does not imply equal time intervals.

**Sources.** For the same topic, angle and exact photos, the newest review from each model supplies its own reading. Older reports without a model name share one source. All saved reviews remain available. When a topic has several sources or hair conditions, the menu names only what differs. Charts favor series with more usable readings. Among equally populated comparisons, the most recent usable end date takes priority, followed by the most recent routine date.

### What the numbers mean

| IDs | Quantitative output | Interpretation |
| --- | --- | --- |
| 01, 06, 09, 13, 17–20, 22, 27 | 1–5, with a change in levels | The five written anchors for the selected topic describe an appearance. A change of one level means the next label on that scale. |
| 02, 03, 05, 10, 16, 24 | 1–5 and an optional sample percentage | Mark visible scalp, covering hair, a sparse-looking region, crown hair, gray or white hair, or visible redness at the specified dots. Each topic has its own sample. |
| 04 | 1–5 and an optional width ratio | Part width at the center of the frame divided by head width along the same line, multiplied by 100. |
| 07 | Shape counts and shares, plus an optional distance ratio | Distance from the brow midpoint to the center hairline divided by pupil-center spacing, multiplied by 100. The reference may be shorter than the measured distance. |
| 08 | 1–5 and an optional distance ratio per side | Outer brow tip to the temple edge directly above, divided by visible eye width on the same side, multiplied by 100. Keep the eyes and head angle consistent. |
| 11, 12, 14, 15, 28 | Count and share of recorded entries per category | Each label has a name and frequency. The saved category index has no numerical order. Curl pattern is self-reported. |
| 21, 23, 25, 26 | 1–5 self-reported, with a change in levels | Use the written anchors for hair dryness, dandruff concern, scalp oiliness and scalp dryness. |
| 29, 30, 31 | Difference in levels or percentage points for an individual feature, or a paired AI direction code | 29 draws on 01–06 and 10, 30 on 07–09, and 31 on 16. Check the exact property before interpreting a direction. More visible scalp and more covering hair have different meanings. |
| 32 | Centimeters, difference in centimeters and optional net change in cm/month | Use the same measuring method and area. For a gap of at least 28 days without a recorded haircut, multiply the latest difference by 30.4375 and divide by elapsed days. A cut on either boundary suppresses the rate. The rate appears under **View readings**. The result describes length change, with no claim about biological growth. |
| 33 | Difference in levels or percentage points around a routine, or a paired AI direction code | Manual results use the nearest eligible dates strictly before and after a routine event. Saved comparisons must span that event. The event identifies timing only. |

**Grid sampling.** After choosing the description, enable **Measure with a 25-point grid**. The enlarged center covers half the width and half the height of the original frame. Mark only the dots directly on the named feature. Five marked dots mean 5/25 or 20% of sampled points. Zero means the user checked all dots and found no matches. Turn the grid off if the sample cannot be read. Changes use percentage points. This coarse manual estimate describes the sampled frame alone. Glare, clumping, distance and camera angle can change the result.

**Landmark ratios.** Use the same ruler or pixel scale for both distances in the same image. Match framing, expression, head tilt, side, hair tension and landmark placement. Skip the ratio if either landmark is hidden. A ratio gives no absolute distance in millimeters. The grid, ratios and 1–5 scales are personal tracking tools without clinical validation.

**Comparability.** Charts separate angles, photo conditions, sources, AI models and units. Manual changes require distinct, unambiguous dates. Photos with an unknown hair condition may display individual readings without an inferred change. When it is missing, the rating form and **Add hair condition** on the card offer to record whether hair was dry, damp or wet. The card covers all affected ratings at once. A check-in used by a saved review stays unchanged. A dash represents a gap or inadequate evidence. Only matched AI comparisons with adequate evidence are scored. The direction codes are −2 less, −1 possibly less, 0 no clear difference, +1 possibly more and +2 more. They express direction and uncertainty, with no physical magnitude. New single-photo AI estimates preserve their descriptive labels. Their 1–5 display values are derived from these labels alone.

**Compatibility.** The stored level and category indices from older journals keep their definitions. Manual grid or landmark data adds an optional measurement to the original photo observation. Earlier clients may reject journals with those fields. Update all devices before saving measurements and keep an encrypted backup. Readable exports preserve the original label indices and include the measurement method and percentage. Grid positions are numbered 0–24 in row-major order. Distances remain in the chosen ruler units. The app sends no measurement requests to an AI provider.

## Reading saved values

- The photo topics describe visible features in the stated view. Five-level labels name the visible anchors for ordinal topics. Category indices identify a label with no rank.
- Curl pattern, hair dryness, dandruff concern, scalp oiliness and scalp dryness are personal observations. A whole-session entry uses an empty view. Hair length is a manual measurement in centimeters. Use the same area and method for repeat measurements and record cuts alongside them.
- A paired finding uses five ordered labels from less through no clear difference to more, applied to the specific feature named in the comparison. A finding can have a null value when the evidence is insufficient. Zero is a valid label index or measurement.
- Saved findings identify the exact photo IDs in chronological order. On a retake, the older photo keeps its original date and condition. Removing a photo also removes reports that cite it. Manual observations and AI findings are recorded separately.
- The longitudinal topics draw from dated observations or comparisons. Routine events mark timing so that changes can be reviewed in context.

See [optional symptoms, shedding and context](product.md#context-without-a-daily-questionnaire).

## Hair Snap crosswalk

These are the 15 visible headings from three owner-provided screenshots. The obscured values, scoring thresholds and implementation are unknown. The original images are excluded. Several labels map to more than one topic and some are deliberately excluded.

| Visible label | Proposed handling |
| --- | --- |
| Density | 01–05, visible coverage rather than a follicle count |
| Type | 12 |
| Texture | 13–14 |
| Porosity | Exclude from photo inference. Allow separate test notes. |
| Volume | 06 |
| Shine | 17 |
| Scalp Health | 23–28 and user symptoms, without a composite grade |
| Split Ends | 19 |
| Breakage | 20 |
| Frizz | 18 |
| Dandruff | 23 and 27 |
| Hairloss Stage | Optional educational reference or clinician entry only |
| Risk of Recession | 07–09 and 30 describe observations. No future probability. |
| Hair Loss | 05, 10–11, 29–30 and optional shedding history |
| Scalp Hair Counts | Keep instrument measurements separate. Avoid counts from casual photos. |

## Research basis and gaps

- **Competitive evidence.** The [SHINE SHINE APPS listing](https://apps.apple.com/us/app/hair-snap-health-style-scan/id6736712385) describes a subscription for analysis and extra scan purchases, ratings and routines. Its [developer disclosure](https://www.2shineapps.com/PrivacyPolicy.html) describes Firebase and OpenAI processing. The [similarly named Kamil Tuncer listing](https://apps.apple.com/us/app/hairsnap-hair-health-care/id6741423026) is a separate product. Neither the visible labels nor marketing establish accuracy. The paid experience and underlying models have not been independently tested.
- **Interaction references.** [Follicle](https://www.follicle-app.com/) describes baseline overlays, comparison and event notes. [HairFall](https://apps.apple.com/us/app/hair-loss-tracker-hairfall/id6812984519) describes date shortcuts, sliders, shedding logs and routine periods. Use an original interface.
- **Photography.** [IMI Hair Loss Photography](https://www.imi.org.uk/wp-content/uploads/2024/06/NG_HairLoss_1_0_S.pdf), a [clinical standardization guide](https://pubmed.ncbi.nlm.nih.gov/39152787/) and [Sinclair Dermatology home instructions](https://www.sinclairdermatology.com.au/wp-content/uploads/2025/08/How-To-Take-Hair-Photos-at-Home-for-Telehealth-Appointments-.pdf) inform repeatable views. Our 3/4/9 templates are design proposals.
- **Coverage and assessment.** [Scalp coverage research](https://pubmed.ncbi.nlm.nih.gov/12535287/) and [trichoscopy-derived Sinclair scores](https://pubmed.ncbi.nlm.nih.gov/30565210/) motivate coverage and part observations. They do not validate this phone workflow. Hamilton–Norwood, Ludwig, Sinclair and BASP can inform optional educational references for patterns. SALT relates to alopecia areata. Defer automated staging, mandatory sex-based assignment and copying reference images.
- **Measurement boundaries.** [Hair evaluation methods](https://pubmed.ncbi.nlm.nih.gov/20927232/), [imaging techniques](https://pubmed.ncbi.nlm.nih.gov/37611291/), [porosity measurement](https://pubmed.ncbi.nlm.nih.gov/18818850/) and an [AI review](https://pubmed.ncbi.nlm.nih.gov/41758324/) inform abstention. Preserve clinical values with units, method, site and date if the user enters them. Examples include hairs/cm², diameter and its distribution, terminal-to-vellus ratio, follicular units/cm², miniaturization, growth-cycle ratios and measured growth rate.
- **Self-report.** [AAD signs and symptoms](https://www.aad.org/public/diseases/hair-loss/insider/begin), the [60-second count study](https://pubmed.ncbi.nlm.nih.gov/18559765/) and a [visual shedding scale](https://pubmed.ncbi.nlm.nih.gov/28220468/) inform optional entries. Avoid a universal daily alarm threshold.

## Later measurement experiment

For a user-confirmed, aligned region, investigate visible scalp pixels divided by valid region pixels. Display the mask, preserve the region and record the method version. Exclude invalid or hidden areas and abstain when there is too little usable area. Check whether repeated captures of the same head produce similar results across lighting, texture, skin tone and hair color. Keep percentages hidden until error is characterized. A change in photographed area cannot establish the same percentage change in hair count.
