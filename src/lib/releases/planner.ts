// Decides what to post or edit in #releases. Pure: it takes GitHub data, the
// bot's own recent posts and the clock, and returns actions. See AGENTS.md
// ("#releases notifier") for the rules in plain English.

import {
  type Advisory,
  type AdvisoryRef,
  type Card,
  type FixedCard,
  maxSeverity,
  type Release,
  SEVERITY_RANK,
  type SecurityCard,
  toRef,
  type VersionRow,
} from "./model.js";
import type { ParsedMessage } from "./parse.js";
import { compareTags, isMinorRelease, lineOf } from "./version.js";

export interface PlannerOptions {
  // Ignore releases and advisories published before this time.
  since: number;
  // Patches are posted once no new patch has appeared for this long.
  patchQuietMs: number;
  // An advisory is "late" when its fix shipped more than this long before it
  // was published. Late advisories get a no-ping card.
  lateMs: number;
  // A new High/Critical advisory edits the latest security card only if that
  // card is younger than this.
  securityEditWindowMs: number;
  // A no-ping fixed card absorbs new entries for this long.
  fixedGroupMs: number;
  // Releases older than this are never announced, as a safety net.
  maxReleaseAgeMs: number;
  // Same for advisories: the bot only remembers what is in the channel's last
  // 100 messages, so an old card that scrolled out must not be posted again.
  maxAdvisoryAgeMs: number;
}

export const DEFAULT_PLANNER_OPTIONS: Omit<PlannerOptions, "since"> = {
  patchQuietMs: 2 * 60 * 60 * 1000,
  lateMs: 30 * 24 * 60 * 60 * 1000,
  securityEditWindowMs: 30 * 24 * 60 * 60 * 1000,
  fixedGroupMs: 24 * 60 * 60 * 1000,
  maxReleaseAgeMs: 14 * 24 * 60 * 60 * 1000,
  maxAdvisoryAgeMs: 45 * 24 * 60 * 60 * 1000,
};

export interface PlanInput {
  now: number;
  releases: Release[];
  // Null when advisories were not checked on this run.
  advisories: Advisory[] | null;
  // The bot's own recent #releases posts, any order.
  history: ParsedMessage[];
  options: PlannerOptions;
}

export type Action =
  | { type: "post"; card: Card }
  | { type: "edit"; messageId: string; card: SecurityCard | FixedCard }
  | { type: "note"; messageId: string; advisories: AdvisoryRef[] };

export interface Plan {
  actions: Action[];
  // When the pending patch batch becomes postable, if one is waiting.
  patchDueAt?: number;
}

// Rows for an advisory: the fixing tag on each release line.
export function advisoryRows(advisory: Advisory): VersionRow[] {
  const byLine = new Map<string, string>();
  for (const tag of advisory.fixedTags) {
    const line = lineOf(tag);
    if (!line) continue;
    const current = byLine.get(line);
    if (!current || compareTags(tag, current) > 0) byLine.set(line, tag);
  }
  return [...byLine].map(([line, tag]) => ({ line, tag }));
}

// True when every line in `needed` is already on the card at the same or a
// newer version, so someone following the card is already covered.
export function rowsCover(card: VersionRow[], needed: VersionRow[]): boolean {
  return needed.every((row) => {
    const have = card.find((r) => r.line === row.line);
    return have !== undefined && compareTags(have.tag, row.tag) >= 0;
  });
}

// Union of rows, keeping the newest tag per line.
export function mergeRows(a: VersionRow[], b: VersionRow[]): VersionRow[] {
  const byLine = new Map(a.map((r) => [r.line, r.tag]));
  for (const { line, tag } of b) {
    const current = byLine.get(line);
    if (!current || compareTags(tag, current) > 0) byLine.set(line, tag);
  }
  return [...byLine].map(([line, tag]) => ({ line, tag }));
}

export function isLate(advisory: Advisory, lateMs: number): boolean {
  return (
    advisory.fixedAt !== undefined &&
    advisory.fixedAt < advisory.publishedAt - lateMs
  );
}

// Releases published since go-live that no card has announced yet.
function freshReleases(input: PlanInput): Release[] {
  const { now, options } = input;
  const announced = new Set(input.history.flatMap((m) => m.tags));
  return input.releases
    .filter(
      (r) =>
        r.publishedAt >= options.since &&
        now - r.publishedAt <= options.maxReleaseAgeMs &&
        !announced.has(r.tag),
    )
    .sort((a, b) => a.publishedAt - b.publishedAt);
}

function planReleases(input: PlanInput, fresh: Release[]): Plan {
  const { now, options } = input;
  const actions: Action[] = fresh
    .filter((r) => isMinorRelease(r.tag))
    .map((release) => ({ type: "post", card: { kind: "release", release } }));

  const patches = fresh.filter((r) => !isMinorRelease(r.tag));
  if (patches.length === 0) return { actions };

  const patchDueAt =
    Math.max(...patches.map((r) => r.publishedAt)) + options.patchQuietMs;
  if (now < patchDueAt) return { actions, patchDueAt };

  actions.push({ type: "post", card: { kind: "patch", releases: patches } });
  return { actions };
}

interface Draft<T> {
  card: T;
  messageId?: string;
  changed: boolean;
}

function newestOf(
  history: ParsedMessage[],
  kind: "security" | "fixed",
  minCreatedAt: number,
): ParsedMessage | undefined {
  return history
    .filter((m) => m.kind === kind && m.createdAt >= minCreatedAt && m[kind])
    .sort((a, b) => b.createdAt - a.createdAt)[0];
}

function planAdvisories(input: PlanInput, unannounced: Set<string>): Action[] {
  const { now, options, history } = input;
  if (!input.advisories) return [];

  const seen = new Set(history.flatMap((m) => m.advisoryIds));
  const fresh = input.advisories
    .filter(
      (a) =>
        a.publishedAt >= options.since &&
        now - a.publishedAt <= options.maxAdvisoryAgeMs &&
        !seen.has(a.ghsa.toUpperCase()) &&
        a.fixedTags.length > 0,
    )
    .sort((a, b) => a.publishedAt - b.publishedAt);

  const actions: Action[] = [];
  const securityDrafts: Draft<SecurityCard>[] = [];
  const fixedBucket: Advisory[] = [];
  const notes = new Map<string, AdvisoryRef[]>();

  const latestSecurity = newestOf(
    history,
    "security",
    now - options.securityEditWindowMs,
  );
  let current: Draft<SecurityCard> | undefined = latestSecurity?.security
    ? {
        card: structuredClone(latestSecurity.security),
        messageId: latestSecurity.id,
        changed: false,
      }
    : undefined;

  const announcements = history
    .filter((m) => m.kind === "release" || m.kind === "patch")
    .sort((a, b) => b.createdAt - a.createdAt);

  for (const advisory of fresh) {
    const urgent = SEVERITY_RANK[advisory.severity] >= SEVERITY_RANK.high;

    if (urgent && !isLate(advisory, options.lateMs)) {
      const rows = advisoryRows(advisory);
      if (current && rowsCover(current.card.rows, rows)) {
        // Same update as the card people were already pinged about: add it
        // quietly. Raise the severity if needed, noting when it changed.
        const card = current.card;
        const raised =
          SEVERITY_RANK[advisory.severity] > SEVERITY_RANK[card.severity];
        if (raised && current.messageId && !card.raisedFrom) {
          card.raisedFrom = card.severity;
          card.raisedAt = advisory.publishedAt;
        }
        card.severity = maxSeverity(card.severity, advisory.severity);
        card.advisories.push(toRef(advisory));
        card.updatedAt = advisory.publishedAt;
        current.changed = true;
      } else {
        // Someone needs a newer version than the last card said: new card,
        // new ping.
        current = {
          card: {
            kind: "security",
            severity: advisory.severity,
            rows,
            advisories: [toRef(advisory)],
            updatedAt: advisory.publishedAt,
          },
          changed: true,
        };
      }
      if (!securityDrafts.includes(current)) securityDrafts.push(current);
      continue;
    }

    if (urgent) {
      fixedBucket.push(advisory);
      continue;
    }

    // Low/Medium: note it on the release or patch card that shipped the fix.
    // If that card is still waiting to be posted, check again next run.
    if (advisory.fixedTags.some((tag) => unannounced.has(tag))) continue;
    const targets = announcements.filter((m) =>
      m.tags.some((tag) => advisory.fixedTags.includes(tag)),
    );
    if (targets.length === 0) {
      fixedBucket.push(advisory);
      continue;
    }
    for (const target of targets) {
      notes.set(target.id, [...(notes.get(target.id) ?? []), toRef(advisory)]);
    }
  }

  for (const draft of securityDrafts) {
    if (!draft.changed) continue;
    actions.push(
      draft.messageId
        ? { type: "edit", messageId: draft.messageId, card: draft.card }
        : { type: "post", card: draft.card },
    );
  }

  if (fixedBucket.length > 0) {
    const latestFixed = newestOf(history, "fixed", now - options.fixedGroupMs);
    const base: FixedCard = latestFixed?.fixed
      ? structuredClone(latestFixed.fixed)
      : { kind: "fixed", severity: "low", rows: [], advisories: [] };
    for (const advisory of fixedBucket) {
      base.severity = maxSeverity(base.severity, advisory.severity);
      base.rows = mergeRows(base.rows, advisoryRows(advisory));
      base.advisories.push(toRef(advisory));
    }
    actions.push(
      latestFixed
        ? { type: "edit", messageId: latestFixed.id, card: base }
        : { type: "post", card: base },
    );
  }

  for (const [messageId, advisories] of notes) {
    actions.push({ type: "note", messageId, advisories });
  }

  return actions;
}

export function plan(input: PlanInput): Plan {
  const fresh = freshReleases(input);
  const releases = planReleases(input, fresh);
  const unannounced = new Set(fresh.map((r) => r.tag));
  return {
    actions: [...releases.actions, ...planAdvisories(input, unannounced)],
    patchDueAt: releases.patchDueAt,
  };
}
