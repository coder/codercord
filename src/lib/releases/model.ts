// Shared types for the #releases notifier. Everything here is plain data so
// the planner and renderer stay pure and testable.

export type Severity = "low" | "medium" | "high" | "critical";

export const SEVERITY_RANK: Record<Severity, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

export function isSeverity(value: unknown): value is Severity {
  return typeof value === "string" && value in SEVERITY_RANK;
}

export function maxSeverity(a: Severity, b: Severity): Severity {
  return SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b;
}

// A published, non-prerelease GitHub release with a vX.Y.Z tag.
export interface Release {
  tag: string;
  url: string;
  publishedAt: number;
  body: string;
}

// A published GitHub security advisory, with its patched versions resolved to
// release tags that actually exist.
export interface Advisory {
  ghsa: string;
  url: string;
  title: string;
  severity: Severity;
  publishedAt: number;
  // Release tags that fix it, one per affected release line.
  fixedTags: string[];
  // When the earliest of fixedTags was published.
  fixedAt?: number;
}

export interface AdvisoryRef {
  ghsa: string;
  url: string;
  title: string;
  severity: Severity;
}

// One "find your version, update to" row: release line -> tag.
export interface VersionRow {
  line: string;
  tag: string;
}

// Blue card: a new vX.Y.0 release. Pings @Releases.
export interface ReleaseCard {
  kind: "release";
  release: Release;
}

// Gray card: one or more patch releases batched together. Pings
// @Patch Releases.
export interface PatchCard {
  kind: "patch";
  releases: Release[];
}

// Orange (High) or red (Critical) card: a security update is available. Pings
// both roles when first posted; later advisories fixed by the same versions
// are edited in quietly.
export interface SecurityCard {
  kind: "security";
  severity: Severity;
  // Set when an edit raised the severity after the card was posted.
  raisedFrom?: Severity;
  raisedAt?: number;
  rows: VersionRow[];
  advisories: AdvisoryRef[];
  // When the newest advisory on the card was published.
  updatedAt?: number;
}

// No-ping card for advisories whose fix shipped long ago (late High/Critical)
// or Low/Medium advisories whose patch post can't be found.
export interface FixedCard {
  kind: "fixed";
  severity: Severity;
  rows: VersionRow[];
  advisories: AdvisoryRef[];
}

export type Card = ReleaseCard | PatchCard | SecurityCard | FixedCard;

export function toRef(advisory: Advisory): AdvisoryRef {
  const { ghsa, url, title, severity } = advisory;
  return { ghsa, url, title, severity };
}
