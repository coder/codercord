// Semantic versions of coder/coder release tags (vMAJOR.MINOR.PATCH).

export interface Version {
  major: number;
  minor: number;
  patch: number;
}

const TAG_RE = /^v?(\d+)\.(\d+)\.(\d+)$/;
const ANY_VERSION_RE = /(\d+)\.(\d+)\.(\d+)/;

// Parses a release tag such as "v2.39.6". Returns null for anything else,
// including release candidates and other suffixed tags.
export function parseVersion(tag: string): Version | null {
  const match = TAG_RE.exec(tag.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

// Pulls the first x.y.z out of a free-form string such as an advisory's
// patched_versions ("2.39.6", ">= 2.39.6") and returns it as a tag.
export function extractTag(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = ANY_VERSION_RE.exec(value);
  if (!match) return null;
  return `v${match[1]}.${match[2]}.${match[3]}`;
}

export function compareVersions(a: Version, b: Version): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

// Compares two tags; unparseable tags sort first.
export function compareTags(a: string, b: string): number {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) return Number(Boolean(va)) - Number(Boolean(vb));
  return compareVersions(va, vb);
}

// The release line of a tag: "v2.39.6" -> "2.39".
export function lineOf(tag: string): string | null {
  const v = parseVersion(tag);
  return v ? `${v.major}.${v.minor}` : null;
}

// Compares release lines such as "2.39" and "2.4" numerically.
export function compareLines(a: string, b: string): number {
  const [aMajor, aMinor] = a.split(".").map(Number);
  const [bMajor, bMinor] = b.split(".").map(Number);
  return aMajor - bMajor || aMinor - bMinor;
}

export function isMinorRelease(tag: string): boolean {
  const v = parseVersion(tag);
  return v !== null && v.patch === 0;
}
