// Renders #releases cards as Components V2 message JSON. Security and fixed
// cards are also parsed back from this exact format (see parse.ts), so keep
// the two files in sync.

import {
  type APIActionRowComponent,
  type APIButtonComponentWithURL,
  type APIComponentInContainer,
  type APIContainerComponent,
  type APIMessageTopLevelComponent,
  type APISeparatorComponent,
  type APITextDisplayComponent,
  ButtonStyle,
  ComponentType,
} from "discord.js";
import type {
  AdvisoryRef,
  Card,
  FixedCard,
  PatchCard,
  ReleaseCard,
  SecurityCard,
  Severity,
  VersionRow,
} from "./model.js";
import { SEVERITY_RANK } from "./model.js";
import {
  countBreakingChanges,
  patchHighlights,
  summarizeMinor,
} from "./notes.js";
import { compareLines, compareTags, lineOf } from "./version.js";

export const COLORS = {
  release: 0x5865f2,
  patch: 0x80848e,
  critical: 0xda373c,
  high: 0xf4900c,
  medium: 0xf0b232,
  low: 0xf0b232,
} as const;

export const DOTS: Record<Severity, string> = {
  critical: "🔴",
  high: "🟠",
  medium: "🟡",
  low: "⚪",
};

export const TITLES = {
  release: "## 🎉 Coder ",
  patch: "## 🔧 ",
  security: "## 🔒 Security update available",
  fixed: "## 🔒 Security fix already available",
} as const;

export const DEFAULT_UPGRADE_URL =
  "https://coder.com/docs/install/operate/upgrade";

export interface RenderOptions {
  repo: string;
  releasesRoleId?: string;
  patchReleasesRoleId?: string;
  upgradeUrl?: string;
}

export interface RenderedMessage {
  components: APIMessageTopLevelComponent[];
  // Roles mentioned in the message. Only pinged when the message is first
  // posted; edits never ping.
  roles: string[];
}

export function releaseUrl(repo: string, tag: string): string {
  return `https://github.com/${repo}/releases/tag/${tag}`;
}

export function severityLabel(severity: Severity): string {
  return severity.toUpperCase();
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function timestamp(ms: number, style: "t" | "D"): string {
  return `<t:${Math.floor(ms / 1000)}:${style}>`;
}

// Square brackets would break the [title](url) link and the parser.
export function linkTitle(title: string): string {
  return title.replace(/\[/g, "(").replace(/\]/g, ")").trim();
}

function text(content: string): APITextDisplayComponent {
  return { type: ComponentType.TextDisplay, content };
}

function separator(): APISeparatorComponent {
  return { type: ComponentType.Separator };
}

function buttons(
  ...links: [label: string, url: string][]
): APIActionRowComponent<APIButtonComponentWithURL> {
  return {
    type: ComponentType.ActionRow,
    components: links.map(([label, url]) => ({
      type: ComponentType.Button,
      style: ButtonStyle.Link,
      label,
      url,
    })),
  };
}

function container(
  accentColor: number,
  components: APIComponentInContainer[],
): APIContainerComponent {
  return {
    type: ComponentType.Container,
    accent_color: accentColor,
    components,
  };
}

// The role pings, alone above the card. The card itself carries the message.
// Nothing when no roles are pinged, since Discord rejects empty text.
function mentions(roles: string[]): ReturnType<typeof text>[] {
  if (roles.length === 0) return [];
  return [text(roles.map((id) => `<@&${id}>`).join(" "))];
}

function definedRoles(...ids: (string | undefined)[]): string[] {
  return ids.filter((id): id is string => Boolean(id));
}

export function sortRows(rows: VersionRow[]): VersionRow[] {
  return [...rows].sort((a, b) => compareLines(b.line, a.line));
}

// Critical first, keeping the original order within a severity.
export function sortAdvisories(advisories: AdvisoryRef[]): AdvisoryRef[] {
  return [...advisories].sort(
    (a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity],
  );
}

// One bold severity heading (no dot: emoji render too large next to small
// card text), then that severity's advisories as a bullet list,
// most severe first.
export function advisoryLines(advisories: AdvisoryRef[]): string[] {
  const lines: string[] = [];
  let current: Severity | undefined;
  for (const { severity, title, url } of sortAdvisories(advisories)) {
    if (severity !== current) {
      lines.push(`**${severityLabel(severity)}**`);
      current = severity;
    }
    lines.push(`- [${linkTitle(title)}](${url})`);
  }
  return lines;
}

export function noteLine(advisory: AdvisoryRef): string {
  const { severity, title, url } = advisory;
  return `${DOTS[severity]} Includes a ${capitalize(severity)} security fix: [${linkTitle(title)}](${url})`;
}

function rowLines(repo: string, rows: VersionRow[], suffix = ""): string {
  return sortRows(rows)
    .map(
      ({ line, tag }) =>
        `**${line}** → [${tag}](${releaseUrl(repo, tag)})${suffix}`,
    )
    .join("\n");
}

function renderRelease(
  card: ReleaseCard,
  opts: RenderOptions,
): RenderedMessage {
  const { release } = card;
  const summary = summarizeMinor(release.body);
  const roles = definedRoles(opts.releasesRoleId);

  const header = [`${TITLES.release}${release.tag}`];
  if (summary.labels.length > 0)
    header.push(`-# ${summary.labels.join(" · ")}`);

  const body: APIComponentInContainer[] = [text(header.join("\n"))];
  if (summary.highlights.length > 0) {
    body.push(
      text(
        ["**Highlights**", ...summary.highlights.map((h) => `- ${h}`)].join(
          "\n",
        ),
      ),
    );
  }
  if (summary.breakingChanges > 0) {
    const n = summary.breakingChanges;
    body.push(
      text(
        `⚠️ **${n} breaking change${n === 1 ? "" : "s"}**: read before upgrading`,
      ),
    );
  }
  body.push(
    separator(),
    buttons(
      ["Release notes", release.url],
      ["Upgrade guide", opts.upgradeUrl ?? DEFAULT_UPGRADE_URL],
    ),
  );

  return {
    roles,
    components: [...mentions(roles), container(COLORS.release, body)],
  };
}

// Highest patch per release line, newest line first.
export function patchRows(tags: string[]): VersionRow[] {
  const byLine = new Map<string, string>();
  for (const tag of tags) {
    const line = lineOf(tag);
    if (!line) continue;
    const current = byLine.get(line);
    if (!current || compareTags(tag, current) > 0) byLine.set(line, tag);
  }
  return sortRows([...byLine].map(([line, tag]) => ({ line, tag })));
}

function renderPatch(card: PatchCard, opts: RenderOptions): RenderedMessage {
  const releases = [...card.releases].sort((a, b) => compareTags(b.tag, a.tag));
  const roles = definedRoles(opts.patchReleasesRoleId);
  const newest = Math.max(...releases.map((r) => r.publishedAt));
  const single = releases.length === 1;
  const title = single
    ? `Patch release ${releases[0].tag}`
    : `${releases.length} patch releases`;

  const body: APIComponentInContainer[] = [
    text(
      `${TITLES.patch}${title}\n-# ${opts.repo} · ${timestamp(newest, "D")}`,
    ),
    separator(),
    text(
      `**Find your version, update to:**\n${rowLines(
        opts.repo,
        patchRows(releases.map((r) => r.tag)),
      )}`,
    ),
  ];

  // Name the releases: the table links only the newest patch per line, and the
  // breaking change may be in an earlier one.
  const breaking = releases.filter((r) => countBreakingChanges(r.body) > 0);
  if (breaking.length > 0) {
    const links = breaking.map((r) => `[${r.tag}](${r.url})`).join(", ");
    body.push(
      text(
        `⚠️ **Breaking changes**: read the notes for ${links} before upgrading`,
      ),
    );
  }

  const highlights = patchHighlights(releases.map((r) => r.body));
  if (highlights.items.length > 0) {
    const extra = highlights.total - highlights.items.length;
    body.push(
      text(
        [
          "**Highlights**",
          ...highlights.items.map((item) => `- ${item}`),
          ...(extra > 0 ? [`-# +${extra} more in the release notes`] : []),
        ].join("\n"),
      ),
    );
  }

  // Every tag in the batch is linked here, which is also how the bot later
  // recognizes which releases it has already announced.
  body.push(
    text(
      `-# Release notes: ${releases
        .map((r) => `[${r.tag}](${r.url})`)
        .join(" · ")}`,
    ),
    separator(),
    buttons(["How to upgrade", opts.upgradeUrl ?? DEFAULT_UPGRADE_URL]),
  );

  return {
    roles,
    components: [...mentions(roles), container(COLORS.patch, body)],
  };
}

function severityLine(card: SecurityCard | FixedCard): string {
  let line = `Severity: ${DOTS[card.severity]} **${severityLabel(card.severity)}**`;
  if (card.kind === "security" && card.raisedFrom && card.raisedAt) {
    line += ` (raised from ${capitalize(card.raisedFrom)} at ${timestamp(card.raisedAt, "t")})`;
  }
  return line;
}

function advisoryList(advisories: AdvisoryRef[], footer?: string): string {
  return [
    "**Advisories**",
    ...advisoryLines(advisories),
    ...(footer ? [footer] : []),
  ].join("\n");
}

function renderSecurity(
  card: SecurityCard,
  opts: RenderOptions,
): RenderedMessage {
  const roles = definedRoles(opts.releasesRoleId, opts.patchReleasesRoleId);
  const n = card.advisories.length;
  const title = n > 1 ? `${TITLES.security}: ${n} advisories` : TITLES.security;
  const footer =
    n > 1 && card.updatedAt
      ? `-# Updated ${timestamp(card.updatedAt, "t")}. Same versions fix all ${n}.`
      : undefined;

  return {
    roles,
    components: [
      ...mentions(roles),
      container(COLORS[card.severity], [
        text(`${title}\n${severityLine(card)}`),
        separator(),
        text(
          `**Find your version, update to:**\n${rowLines(opts.repo, card.rows)}\n-# On an older version? Upgrade to a supported release.`,
        ),
        separator(),
        text(advisoryList(card.advisories, footer)),
        buttons(["How to upgrade", opts.upgradeUrl ?? DEFAULT_UPGRADE_URL]),
      ]),
    ],
  };
}

function renderFixed(card: FixedCard, opts: RenderOptions): RenderedMessage {
  return {
    roles: [],
    components: [
      container(COLORS[card.severity], [
        text(`${TITLES.fixed}\n${severityLine(card)}`),
        separator(),
        text(
          `**You're safe if you're on:**\n${rowLines(opts.repo, card.rows, " or newer")}\n-# These fixes shipped before the advisories were published.`,
        ),
        separator(),
        text(advisoryList(card.advisories)),
        buttons(["How to upgrade", opts.upgradeUrl ?? DEFAULT_UPGRADE_URL]),
      ]),
    ],
  };
}

export function renderCard(card: Card, opts: RenderOptions): RenderedMessage {
  switch (card.kind) {
    case "release":
      return renderRelease(card, opts);
    case "patch":
      return renderPatch(card, opts);
    case "security":
      return renderSecurity(card, opts);
    case "fixed":
      return renderFixed(card, opts);
  }
}
