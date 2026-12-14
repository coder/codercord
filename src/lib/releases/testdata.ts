// Real coder/coder data from December 2026, shared by the tests and the
// preview script.

import type { Advisory, Release } from "./model.js";

export const REPO = "coder/coder";

const tagUrl = (tag: string) =>
  `https://github.com/${REPO}/releases/tag/${tag}`;
const ghsaUrl = (ghsa: string) =>
  `https://github.com/${REPO}/security/advisories/${ghsa}`;

export function release(tag: string, publishedAt: string, body = ""): Release {
  return { tag, url: tagUrl(tag), publishedAt: Date.parse(publishedAt), body };
}

export function advisory(
  ghsa: string,
  severity: Advisory["severity"],
  title: string,
  publishedAt: string,
  fixedTags: string[],
  fixedAt: string,
): Advisory {
  return {
    ghsa,
    url: ghsaUrl(ghsa),
    title,
    severity,
    publishedAt: Date.parse(publishedAt),
    fixedTags,
    fixedAt: Date.parse(fixedAt),
  };
}

export const V2_40_0_BODY = `## Changelog\r
\r
> [!NOTE]\r
> This is a mainline Coder release.\r
\r
> [!IMPORTANT]\r
> This release is also the next Extended Support Release for Coder.\r
\r
### BREAKING CHANGES\r
\r
- Agent environment variable values are redacted (#31932)\r
\r
  > API responses now redact agent environment variable values.\r
\r
- Legacy AI Gateway Prometheus metric names are removed (#32381)\r
\r
### SECURITY\r
\r
- Require a setup token to create the first user on a tunnel (#32324, 88d3494b9a)\r
\r
### Features\r
\r
#### AI Governance\r
\r
##### Organization-scoped spend and budgets\r
\r
- Add per-organization AI spend endpoint (#32202, c236edcb8d)\r
\r
#### Coder Agents\r
\r
- Add chat organization (#31583, 8d5026c57a)\r
`;

export const V2_39_6_BODY = `> ## Stable (since December 08, 2026)

## Changelog

### Bug fixes

- Bump Go version from 1.26.10 to 1.26.11 (#32091, c4efc3a910)
- Server: Strip session tokens before proxying to apps (#31633, ff33f575ac)
- Stricter session token host validation  (conflicts) (#32760, 22b2cacc33)

### Continuous integration

- Fix multi-arch image build in release workflow (#32724, de34ca7cb7)
`;

export const V2_38_12_BODY = `## Changelog

### Bug fixes

- Bump Go version from 1.26.10 to 1.26.11 (#32091, 1111111111)
- Dashboard: Encode path parameters in API requests (#32916, f285883185)
`;

// The December 8 patch batch.
export const DEC_8 = [
  release("v2.34.23", "2026-12-08T19:40:00Z"),
  release("v2.38.12", "2026-12-08T19:58:00Z", V2_38_12_BODY),
  release("v2.39.6", "2026-12-08T20:17:58Z", V2_39_6_BODY),
  release("v2.40.1", "2026-12-08T20:45:12Z"),
];

const DEC_8_TAGS = ["v2.40.1", "v2.39.6", "v2.38.12", "v2.34.23"];
const DEC_8_AT = "2026-12-08T19:40:00Z";

// December 9: one Low, then three Highs fixed by the same versions.
export const LOW_3FMR = advisory(
  "GHSA-3FMR-8RPV-59J7",
  "low",
  "Dashboard session token check accepted look-alike hosts in external apps",
  "2026-12-09T13:00:51Z",
  DEC_8_TAGS,
  DEC_8_AT,
);
export const HIGH_9JW5 = advisory(
  "GHSA-9JW5-958P-75PV",
  "high",
  "Crafted dashboard link could run an attacker's command in another user's terminal",
  "2026-12-09T15:01:11Z",
  DEC_8_TAGS,
  DEC_8_AT,
);
export const HIGH_X932 = advisory(
  "GHSA-X932-CJJG-377Q",
  "high",
  "`coder config-ssh` let deployments set SSH options that run local commands",
  "2026-12-09T15:24:58Z",
  DEC_8_TAGS,
  DEC_8_AT,
);
// 2.40 was not affected, so there is no 2.40 row.
export const HIGH_7MMM = advisory(
  "GHSA-7MMM-XX5G-CQRC",
  "high",
  "Workspace app proxy forwarded the caller's session token to the app",
  "2026-12-09T16:08:34Z",
  ["v2.39.6", "v2.38.12", "v2.34.23"],
  DEC_8_AT,
);

// Made up: a Critical fixed by the same releases, to show escalation.
export const CRITICAL_SAME = advisory(
  "GHSA-XXXX-XXXX-XXXX",
  "critical",
  "Example: a critical issue fixed in the same releases",
  "2026-12-09T17:15:00Z",
  DEC_8_TAGS,
  DEC_8_AT,
);

// Made up: a High that needs a newer 2.39 than the card says.
export const HIGH_NEWER = advisory(
  "GHSA-YYYY-YYYY-YYYY",
  "high",
  "Example: a high issue fixed in a newer 2.39 patch",
  "2026-12-09T18:00:00Z",
  ["v2.39.7"],
  "2026-12-09T17:30:00Z",
);

// December 4: a late Medium, its fix shipped September 1.
export const LATE_MEDIUM = advisory(
  "GHSA-R3VQ-3M7G-CWW5",
  "medium",
  "Workspace agent API ignores owner suspension",
  "2026-12-04T10:30:01Z",
  ["v2.25.2"],
  "2026-09-01T12:00:00Z",
);

// A late High: fix shipped long before the advisory.
export const LATE_HIGH = advisory(
  "GHSA-M3CR-AAAA-BBBB",
  "high",
  "Example: a high issue published months after its fix",
  "2026-12-04T11:00:00Z",
  ["v2.26.1", "v2.25.3"],
  "2026-09-04T12:00:00Z",
);
