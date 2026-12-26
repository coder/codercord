// Pulls the few facts a #releases card needs out of coder/coder release
// notes. The notes are free-form Markdown, so everything here is best-effort:
// a card without highlights is still a correct card.

export interface MinorSummary {
  // "Mainline", "Stable", "Extended Support Release".
  labels: string[];
  breakingChanges: number;
  // Feature areas, from the #### headings under "### Features".
  highlights: string[];
}

export interface PatchHighlights {
  items: string[];
  // Distinct highlight candidates before truncation.
  total: number;
}

// Sections of patch notes worth surfacing. Docs, CI and chores are skipped.
const PATCH_SECTIONS = [
  "security",
  "features",
  "bug fixes",
  "performance improvements",
];

function lines(body: string): string[] {
  return body.replace(/\r\n?/g, "\n").split("\n");
}

// Returns the lines of every "### <name>" section whose name matches.
function sectionLines(
  body: string,
  matches: (name: string) => boolean,
): string[] {
  const out: string[] = [];
  let inside = false;
  for (const line of lines(body)) {
    const heading = /^(#{1,3})\s+(.+?)\s*$/.exec(line);
    if (heading) {
      inside = heading[1] === "###" && matches(heading[2].toLowerCase());
      continue;
    }
    if (inside) out.push(line);
  }
  return out;
}

// Trailing groups added by the release tooling, in any order and number:
// "(#123, abc1234)", "(#123, #124)", "(@author)", "(2.40)", "(backport 2.40)".
const SUFFIX_RE =
  /(?:\s*\((?:#\d+(?:,\s*(?:#\d+|[0-9a-f]{7,40}))*|@[\w-]+(?:,\s*@[\w-]+)*|(?:backport\s+)?v?2\.\d+)\))+\s*$/i;

// Strips PR, commit, author and release line suffixes, so the same backport
// reads the same on every release line.
export function cleanEntry(entry: string): string {
  return entry
    .replace(/\s*\(conflicts\)/gi, "")
    .replace(SUFFIX_RE, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

// How many entries the notes list under "### BREAKING CHANGES".
export function countBreakingChanges(body: string): number {
  return sectionLines(body, (name) => name === "breaking changes").filter(
    (line) => /^- /.test(line),
  ).length;
}

export function summarizeMinor(body: string): MinorSummary {
  const labels: string[] = [];
  if (/mainline coder release/i.test(body)) labels.push("Mainline");
  if (/^>?\s*#*\s*stable\b/im.test(body) || /stable coder release/i.test(body))
    labels.push("Stable");
  if (/extended support release/i.test(body))
    labels.push("Extended Support Release");

  const highlights = sectionLines(body, (name) => name === "features")
    .map((line) => /^####\s+(.+?)\s*$/.exec(line)?.[1])
    .filter((heading): heading is string => Boolean(heading))
    .slice(0, 4);

  return {
    labels,
    breakingChanges: countBreakingChanges(body),
    highlights,
  };
}

// Distinct user-facing entries across a batch of patch releases. Backports
// land on several release lines with the same title, so dedupe by text.
export function patchHighlights(bodies: string[], max = 4): PatchHighlights {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const body of bodies) {
    const entries = sectionLines(body, (name) => PATCH_SECTIONS.includes(name))
      .map((line) => /^- (.+)$/.exec(line)?.[1])
      .filter((entry): entry is string => Boolean(entry))
      .map(cleanEntry);
    for (const entry of entries) {
      const key = entry.toLowerCase();
      if (!entry || seen.has(key)) continue;
      seen.add(key);
      items.push(entry);
    }
  }
  return { items: items.slice(0, max), total: items.length };
}
