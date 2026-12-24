# Hairmoir

A private OpenDoers project exploring one question. Can someone see what changed in their hair over months, from the same angles, without needing an account or AI?

**Planning only.** Hairmoir is a working name. The proposed platform is a local-first PWA following Menumoir's engineering practices. There is no application, icon, installation, public license or deployment. Naming clearance is pending.

## Start here

- [Product brief](docs/product.md) covers capture templates, manual comparison, self-reports and optional AI.
- [Observation catalog](docs/observations.md) maps all 15 Hair Snap labels to a proposed 33-item framework and its evidence limits.
- [Development plan](docs/development.md) covers data ownership, architecture, delivery order and acceptance tests.
- [Working agreements](AGENTS.md) cover development and review.

## Recommended first decision

Prioritize the ability to reproduce and revisit a view over the number of observations. A user should be able to record one photo today, then return months later and compare it to the same view after changing devices. The proposed standard set has four views. One is enough to save. AI is optional throughout.

Consider a person tracking their crown and left temple. They choose January, April and July. April has a damp temple photo and no crown photo. The viewer keeps both dates with complete data, labels the gap and shows why the damp image is hard to compare. A crown-only question needs the two selected crown photos. No other image, event or note should enter the request.

## Proposed architecture

Start with one static browser client. The same selection rules can serve a phone camera and a desktop comparison view. A pilot must establish that people can capture the crown unassisted and restore an entire journal on another device. Revisit a native capture client if mobile camera constraints prevent consistent framing. Consider a service only for a concrete requirement such as shared provider credentials. A private Git repository alone gives no access control to an eventual web deployment.
