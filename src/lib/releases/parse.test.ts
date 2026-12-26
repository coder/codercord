import { describe, expect, test } from "bun:test";
import type { SecurityCard } from "./model.js";
import { addSecurityNotes, collectStrings, parseMessage } from "./parse.js";
import { patchRows, renderCard } from "./render.js";
import {
  DEC_8,
  HIGH_7MMM,
  HIGH_9JW5,
  HIGH_X932,
  LOW_3FMR,
  REPO,
  release,
} from "./testdata.js";

const opts = {
  repo: REPO,
  releasesRoleId: "111",
  patchReleasesRoleId: "222",
};

const ref = ({ ghsa, url, title, severity }: typeof HIGH_9JW5) => ({
  ghsa,
  url,
  title,
  severity,
});

describe("security card", () => {
  const card: SecurityCard = {
    kind: "security",
    severity: "critical",
    raisedFrom: "high",
    raisedAt: Date.parse("2026-12-09T17:15:00Z"),
    rows: patchRows(DEC_8.map((r) => r.tag)),
    advisories: [ref(HIGH_9JW5), ref(HIGH_X932), ref(HIGH_7MMM)],
    updatedAt: Date.parse("2026-12-09T16:08:00Z"),
  };

  test("round-trips through render and parse", () => {
    const { components } = renderCard(card, opts);
    const parsed = parseMessage({ id: "1", createdAt: 0, components });
    expect(parsed.kind).toBe("security");
    expect(parsed.security).toEqual(card);
    expect(parsed.advisoryIds.sort()).toEqual(
      [HIGH_9JW5.ghsa, HIGH_X932.ghsa, HIGH_7MMM.ghsa].sort(),
    );
    // Version links on a security card do not count as announced releases.
    expect(parsed.tags).toEqual([]);
  });

  test("pings both roles and shows the escalation", () => {
    const { components, roles } = renderCard(card, opts);
    expect(roles).toEqual(["111", "222"]);
    const { texts } = collectStrings(components);
    expect(texts[0]).toBe("<@&111> <@&222>");
    expect(texts.join("\n")).toContain(
      "Severity: 🔴 **CRITICAL** (raised from High at <t:1796836500:t>)",
    );
    expect(texts.join("\n")).toContain("**2.40** → [v2.40.1](");
    // Advisories are grouped: one heading per severity, then bullets.
    const list = texts.find((t) => t.startsWith("**Advisories**")) ?? "";
    expect(list.match(/\*\*HIGH\*\*/g)).toHaveLength(1);
    expect(list).toMatch(/^\*\*HIGH\*\*\n- \[/m);
  });

  test("uses an orange stripe for High and red for Critical", () => {
    const high = renderCard({ ...card, severity: "high" }, opts).components[1];
    const critical = renderCard(card, opts).components[1];
    expect(high).toMatchObject({ accent_color: 0xf4900c });
    expect(critical).toMatchObject({ accent_color: 0xda373c });
  });
});

describe("breaking changes on a patch card", () => {
  const breaking =
    "### BREAKING CHANGES\n\n- Refuse cross-origin requests (#1)\n";
  const releases = [
    release("v2.40.4", "2026-12-23T21:39:02Z"),
    release("v2.40.3", "2026-12-22T22:36:42Z", breaking),
    release("v2.39.8", "2026-12-22T22:16:34Z", breaking),
  ];
  const warning = (card: Parameters<typeof renderCard>[0]) =>
    collectStrings(renderCard(card, opts).components).texts.find((t) =>
      t.includes("Breaking changes"),
    );

  test("names every release that has them, even if a newer patch exists", () => {
    expect(warning({ kind: "patch", releases })).toBe(
      `⚠️ **Breaking changes**: read the notes for [v2.40.3](${releases[1].url}), [v2.39.8](${releases[2].url}) before upgrading`,
    );
    const { components } = renderCard({ kind: "patch", releases }, opts);
    const parsed = parseMessage({ id: "1", createdAt: 0, components });
    expect(parsed.kind).toBe("patch");
    expect(parsed.tags.sort()).toEqual(["v2.39.8", "v2.40.3", "v2.40.4"]);
  });

  test("says nothing when there are none", () => {
    expect(warning({ kind: "patch", releases: DEC_8 })).toBeUndefined();
  });
});

describe("security notes on a patch card", () => {
  test("adds a note above the buttons and keeps existing notes", () => {
    const { components } = renderCard({ kind: "patch", releases: DEC_8 }, opts);
    const once = addSecurityNotes(components, [ref(LOW_3FMR)]);
    expect(once).not.toBeNull();
    const texts = collectStrings(once ?? []).texts;
    expect(texts).toContain(
      `⚪ Includes a Low security fix: [${LOW_3FMR.title}](${LOW_3FMR.url})`,
    );
    // The input is not modified.
    expect(collectStrings(components).texts.join()).not.toContain("Includes");

    // Same advisory again: nothing to do.
    expect(addSecurityNotes(once ?? [], [ref(LOW_3FMR)])).toBeNull();

    const twice = addSecurityNotes(once ?? [], [
      {
        ...ref(LOW_3FMR),
        ghsa: "GHSA-AAAA-BBBB-CCCC",
        url: "https://github.com/coder/coder/security/advisories/GHSA-aaaa-bbbb-cccc",
        severity: "medium",
      },
    ]);
    const notes = collectStrings(twice ?? []).texts.find((t) =>
      t.includes("Includes"),
    );
    expect(notes?.split("\n")).toHaveLength(2);

    // Still recognized as the same patch card with the same tags.
    const parsed = parseMessage({
      id: "1",
      createdAt: 0,
      components: twice ?? [],
    });
    expect(parsed.kind).toBe("patch");
    expect(parsed.tags).toHaveLength(4);
    expect(parsed.advisoryIds).toContain(LOW_3FMR.ghsa);
  });
});
