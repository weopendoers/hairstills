# Hairmoir

An OpenDoers photo journal for revisiting the same angles over time. **V0 is a local-first PWA.** Hairmoir and the letter tile are provisional. Keep this repository private. The static client is delivered to visitors, who each create their own journal.

## Try V0

Choose **Try a sample** to compare three fictional check-ins. Add April to the comparison and check the missing crown and damp hair warning. Select a single angle or multiple angles and try the split slider. The sample uses the same application, components, styles, navigation and offline release as a personal journal. Only the fixture, persistence and access to external services differ. It stays in memory and makes no AI or Drive requests. Never fork or deploy the sample separately.

Choose **Start a journal** to set a password of 6–256 characters. Choose a longer unique phrase if you can and keep it separately. There is no password recovery. In **Capture**, use Quick (3), Standard (4), Full (9) or customize your angles. One photo is enough. Set the local date for imported images, record the hair condition and add optional notes. Wait for a saved draft before closing. Open **Photo quality** for Compact, Balanced (default) or Detail. New images are re-encoded as JPEGs up to 1,600, 2,560 or 3,200 pixels on the long edge and 4 MiB each. Changes apply to future photos. Keep your original separately if you need it.

## Keep your data

- This browser holds one encrypted journal for this web address. Other devices, profiles and addresses have separate storage. Clearing site data or browser storage eviction can erase it. Lock after use. The app locks after five minutes in the background. A person with access to an unlocked browser can see your photos.
- Download an **encrypted backup** in Settings after changes and before switching devices or addresses. Restore the file and its password in a fresh profile. Check photos, notes and reports there before retiring the old copy. Restore cannot merge two journals.
- [Drive sync and photo export](docs/drive.md) let you browse dated JPEGs. Choose **Drive sync** in Journal or Settings, connect Google, confirm the account and upload selected new photos. Browse Drive by metadata and use **Get HD** for individual images. To reduce local storage, choose **Save space on this device**. Your encrypted backup and offline views include whatever resolution you keep locally.
- For an offline export, use **Export photos** to copy a folder or extract a ZIP. To restore notes, preferences, drafts and reports use the encrypted backup.
- [AI review](docs/ai.md) is optional. Review cropped copies and costs before sending directly to OpenAI. The app does not store your API key. Health observations are uncertain and cannot diagnose hair loss. A report can be saved locally. Changes that invalidate it can remove it.
- The host receives normal app requests. No personal data service, tracking library or paid background task is included. After initial online setup, check offline readiness in Settings. Reopen after closing other tabs to activate an update.

## Local verification

Use Node 24.13+ on the 24 line, npm and shasum. No dependencies or accounts are needed. From this checkout run

```sh
npm run verify
npm start
```

Open [the local app](http://127.0.0.1:47639/). The server serves only the built directory on loopback. Stop it with Ctrl+C. Verification runs synthetic tests, creates a fresh static build and checks the file hashes. Use a disposable browser profile for test journals. Only deploy a verified build from a reviewed GitHub revision. Keep hosting configuration outside Git.

## Design references and future work

- [Product brief](docs/product.md) covers capture templates, manual comparison, self-reports and optional AI.
- [Observation catalog](docs/observations.md) maps all 15 Hair Snap labels to a proposed 33-item framework and its evidence limits.
- [Development plan](docs/development.md) covers data ownership, architecture, delivery order and acceptance tests.
- [Working agreements](AGENTS.md) cover development and review.

## Recommended first decision

Prioritize the ability to reproduce and revisit a view over the number of observations. A user should be able to record one photo today, then return months later and compare it to the same view after changing devices. The proposed standard set has four views. One is enough to save. AI is optional throughout.

Consider a person tracking their crown and left temple. They choose January, April and July. April has a damp temple photo and no crown photo. The viewer keeps both dates with complete data, labels the gap and shows why the damp image is hard to compare. A crown-only question needs the two selected crown photos. No other image, event or note should enter the request.

## Proposed architecture

Start with one static browser client. The same selection rules can serve a phone camera and a desktop comparison view. A pilot must establish that people can capture the crown unassisted and restore an entire journal on another device. Revisit a native capture client if mobile camera constraints prevent consistent framing. Consider a service only for a concrete requirement such as shared provider credentials. A private Git repository alone gives no access control to an eventual web deployment.
