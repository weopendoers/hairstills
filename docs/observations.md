# Observation catalog and research notes

The six groups contain 28 single-session topics and five longitudinal questions. Hair Stills 0.1.0 defines the 33 topics and their response labels in the [metric catalog](../src/metrics.mjs). Topics can overlap. Each describes a specific appearance, personal observation or measurement.

**Start with five comparison topics.** Prioritize scalp visibility, part width, frontal outline, temple contours and crown coverage. The two temples share one observation definition with separate evidence. In a first session, describe visible features only. Reserve words like "receding" for a comparison with usable prior evidence. Present the photo alongside every observation.

## Six groups

The suggested views are the minimum useful context to try, subject to adequate quality. Allow a user to tag custom shots with the relevant area. Never pair two custom views by similar labels alone.

| ID | Coverage and density (6) | Suggested evidence and limits |
| --- | --- | --- |
| 01 | Apparent density | Top and crown. Use qualitative fullness, avoiding hairs per unit area. |
| 02 | Scalp visibility | Same dry view and fixed area. Note glare, clumping and contrast. |
| 03 | Coverage | Top, crown or back. Describe distribution. Avoid counting the same evidence twice with 02. |
| 04 | Part width | Repeat the same deliberate part. Absolute width requires scale. |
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
