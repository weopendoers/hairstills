# Hair Stills PWA

## Before every task

Read and follow the OpenDoers workspace `AGENTS.md` first, including the applicable guides in `docs/software-development-principles.md` and `docs/engineering.md`. Apply those practices to every Hair Stills change, including small fixes.

- Start with the user's goal and trace the entire workflow. Fix the underlying cause in the shared logic. Before adding a control or special case, check whether an existing path can be simplified or combined. Remove superseded behavior and its tests while retaining compatibility coverage.
- Make the usual next step obvious. Show optional settings and recovery actions when they become relevant. Keep consent explicit and preserve existing data. Use the public Menumoir PWA as a reference when it solves the same problem well.
- Verify the complete workflow, including failures and recovery. Check affected screens on mobile and desktop.

## Project rules

The owner authorized V0 implementation, independent review and release on a temporary host. Use English and fictional examples. The repository is public by the owner’s decision of 2026-12-26. Write every file, commit and handoff for public readers, and keep private operating records outside it. Never include personal photos, journals, screenshots, provider keys or recovery material. Only the coordinating lead publishes after review. Future releases require their own authorization.

- The owner named 1.0.0 the first full release on 2026-12-26. Number versions `major.minor.patch` from there, always higher than the last. Preserve existing internal data format identifiers for compatibility.
- Keep Hair Stills self-contained. Adapt useful Menumoir behavior in this repository. Do not share modules, assets, storage, credentials, build steps or runtime dependencies across the two products.
- Track changes in the [progress record](docs/progress.md). Require independent review and verification of each work package and any corrections before acceptance.
- Read the [brief](docs/product.md), [observation catalog](docs/observations.md) and [plan](docs/development.md) before changing scope. Separate implemented behavior from proposals.
- Preserve the manual path. Capture, review, comparison and data recovery must remain independent of AI and cloud accounts. Treat an absent angle as missing. Never silently replace it with a different angle, day or person.
- Limit any future AI request to the reviewed selection and recipient. Keep original photos out of caches, diagnostics and provider requests. Keep the demo isolated from personal storage.
- Check internal documentation links, catalog counts and source attribution. Distinguish vendor claims, clinical evidence and design hypotheses. Run the affected Node tests and the integrated verification suite before release.
- Review changes to data flow, costs, permissions and recovery before shipping. Verify the intended origin and reviewed commits before an authorized push. Menumoir release permissions do not apply here.
