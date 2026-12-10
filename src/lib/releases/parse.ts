// Reads the bot's own #releases posts back into card state. The bot keeps no
// database: what it has announced, and what each security card says, lives
// in the messages themselves. The formats parsed here come from render.ts.

import {
  type APIComponentInContainer,
  type APIContainerComponent,
  type APIMessageTopLevelComponent,
  type APITextDisplayComponent,
  ComponentType,
} from "discord.js";
import {
  type AdvisoryRef,
  type Card,
  type FixedCard,
  isSeverity,
  type SecurityCard,
  type Severity,
  type VersionRow,
} from "./model.js";
import { noteLine, TITLES } from "./render.js";

export interface HistoryMessage {
  id: string;
  createdAt: number;
  components: APIMessageTopLevelComponent[];
}

export interface ParsedMessage extends HistoryMessage {
  kind: Card["kind"] | null;
  // Release tags announced by a release or patch card.
  tags: string[];
  // Every advisory linked anywhere in the message.
  advisoryIds: string[];
  security?: SecurityCard;
  fixed?: FixedCard;
}

const TAG_URL_RE = /\/releases\/tag\/(v\d+\.\d+\.\d+)\b/g;
const GHSA_RE = /\/security\/advisories\/(GHSA(?:-[0-9a-z]{4}){3})/gi;
const ROW_RE = /^\*\*(\d+\.\d+)\*\* → \[(v\d+\.\d+\.\d+)\]\(/;
const ADVISORY_RE =
  /^\S+ \*\*(CRITICAL|HIGH|MEDIUM|LOW)\*\* \[(.+)\]\((https:\/\/\S+\/(GHSA(?:-[0-9a-z]{4}){3}))\)$/i;
// Grouped list: a severity heading, then one bullet per advisory.
const SEVERITY_HEADING_RE = /^(?:\S+ )?\*\*(CRITICAL|HIGH|MEDIUM|LOW)\*\*$/i;
const ADVISORY_ITEM_RE =
  /^- \[(.+)\]\((https:\/\/\S+\/(GHSA(?:-[0-9a-z]{4}){3}))\)$/i;
const NOTE_RE =
  /^\S+ Includes an? (Critical|High|Medium|Low) security fix: \[(.+)\]\((https:\/\/\S+\/(GHSA(?:-[0-9a-z]{4}){3}))\)$/i;
const SEVERITY_RE =
  /^Severity: \S+ \*\*(CRITICAL|HIGH|MEDIUM|LOW)\*\*(?: \(raised from (\w+) at <t:(\d+):t>\))?/im;
const UPDATED_RE = /Updated <t:(\d+):t>/;

function severityOf(value: string | undefined): Severity | undefined {
  const lower = value?.toLowerCase();
  return isSeverity(lower) ? lower : undefined;
}

// Every text display and link-button URL in the message, in order.
export function collectStrings(components: APIMessageTopLevelComponent[]): {
  texts: string[];
  urls: string[];
} {
  const texts: string[] = [];
  const urls: string[] = [];
  const walk = (component: unknown) => {
    if (!component || typeof component !== "object") return;
    const c = component as Record<string, unknown>;
    if (c.type === ComponentType.TextDisplay && typeof c.content === "string")
      texts.push(c.content);
    if (c.type === ComponentType.Button && typeof c.url === "string")
      urls.push(c.url);
    if (Array.isArray(c.components)) c.components.forEach(walk);
    if (c.accessory) walk(c.accessory);
  };
  components.forEach(walk);
  return { texts, urls };
}

function detectKind(texts: string[]): Card["kind"] | null {
  for (const t of texts) {
    if (t.startsWith(TITLES.release)) return "release";
    if (t.startsWith(TITLES.patch)) return "patch";
    if (t.startsWith(TITLES.security)) return "security";
    if (t.startsWith(TITLES.fixed)) return "fixed";
  }
  return null;
}

function allLines(texts: string[]): string[] {
  return texts.flatMap((t) => t.split("\n"));
}

function parseRows(lines: string[]): VersionRow[] {
  return lines
    .map((line) => ROW_RE.exec(line))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ line: m[1], tag: m[2] }));
}

function parseAdvisoryLines(lines: string[], re: RegExp): AdvisoryRef[] {
  const out: AdvisoryRef[] = [];
  for (const line of lines) {
    const m = re.exec(line);
    const severity = severityOf(m?.[1]);
    if (!m || !severity) continue;
    out.push({ severity, title: m[2], url: m[3], ghsa: m[4].toUpperCase() });
  }
  return out;
}

// Reads the grouped advisory list. Also accepts the older one-line form
// ("dot **HIGH** [title](url)") so cards posted before the change still parse.
function parseAdvisoryList(lines: string[]): AdvisoryRef[] {
  const out: AdvisoryRef[] = [];
  let current: Severity | undefined;
  for (const line of lines) {
    const heading = SEVERITY_HEADING_RE.exec(line);
    if (heading) {
      current = severityOf(heading[1]);
      continue;
    }
    const item = ADVISORY_ITEM_RE.exec(line);
    if (item && current) {
      out.push({
        severity: current,
        title: item[1],
        url: item[2],
        ghsa: item[3].toUpperCase(),
      });
      continue;
    }
    out.push(...parseAdvisoryLines([line], ADVISORY_RE));
  }
  return out;
}

export function parseMessage(message: HistoryMessage): ParsedMessage {
  const { texts, urls } = collectStrings(message.components);
  const kind = detectKind(texts);
  const joined = [...texts, ...urls].join("\n");
  const advisoryIds = [
    ...new Set([...joined.matchAll(GHSA_RE)].map((m) => m[1].toUpperCase())),
  ];
  const parsed: ParsedMessage = { ...message, kind, tags: [], advisoryIds };

  if (kind === "release" || kind === "patch") {
    parsed.tags = [
      ...new Set([...joined.matchAll(TAG_URL_RE)].map((m) => m[1])),
    ];
    return parsed;
  }
  if (kind !== "security" && kind !== "fixed") return parsed;

  const lines = allLines(texts);
  const sev = SEVERITY_RE.exec(texts.join("\n"));
  const severity = severityOf(sev?.[1]) ?? "high";
  const rows = parseRows(lines);
  const advisories = parseAdvisoryList(lines);

  if (kind === "fixed") {
    parsed.fixed = { kind, severity, rows, advisories };
    return parsed;
  }

  const security: SecurityCard = { kind, severity, rows, advisories };
  const raisedFrom = severityOf(sev?.[2]);
  if (raisedFrom && sev?.[3]) {
    security.raisedFrom = raisedFrom;
    security.raisedAt = Number(sev[3]) * 1000;
  }
  const updated = UPDATED_RE.exec(texts.join("\n"));
  if (updated) security.updatedAt = Number(updated[1]) * 1000;
  parsed.security = security;
  return parsed;
}

function isTextDisplay(
  component: APIComponentInContainer,
): component is APITextDisplayComponent {
  return component.type === ComponentType.TextDisplay;
}

function isNotesBlock(component: APIComponentInContainer): boolean {
  if (!isTextDisplay(component)) return false;
  return component.content.split("\n").every((line) => NOTE_RE.test(line));
}

// Adds "Includes a Medium security fix" lines to a release or patch card,
// keeping any notes it already has. Returns new components; the input is left
// untouched. Returns null when every advisory is already noted.
export function addSecurityNotes(
  components: APIMessageTopLevelComponent[],
  advisories: AdvisoryRef[],
): APIMessageTopLevelComponent[] | null {
  const next = structuredClone(components);
  const box = next.find(
    (c): c is APIContainerComponent => c.type === ComponentType.Container,
  );
  if (!box) return null;

  const existingIndex = box.components.findIndex(isNotesBlock);
  const existing =
    existingIndex >= 0
      ? parseAdvisoryLines(
          (
            box.components[existingIndex] as APITextDisplayComponent
          ).content.split("\n"),
          NOTE_RE,
        )
      : [];
  const known = new Set(existing.map((a) => a.ghsa));
  const added = advisories.filter((a) => !known.has(a.ghsa.toUpperCase()));
  if (added.length === 0) return null;

  const notes: APITextDisplayComponent = {
    type: ComponentType.TextDisplay,
    content: [...existing, ...added].map(noteLine).join("\n"),
  };

  if (existingIndex >= 0) {
    box.components[existingIndex] = notes;
    return next;
  }
  // Insert above the trailing separator + buttons, if the card has them.
  let at = box.components.length;
  if (box.components[at - 1]?.type === ComponentType.ActionRow) at -= 1;
  if (box.components[at - 1]?.type === ComponentType.Separator) at -= 1;
  box.components.splice(at, 0, notes);
  return next;
}
