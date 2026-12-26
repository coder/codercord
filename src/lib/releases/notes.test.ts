import { describe, expect, test } from "bun:test";
import {
  cleanEntry,
  countBreakingChanges,
  patchHighlights,
  summarizeMinor,
} from "./notes.js";
import { V2_38_12_BODY, V2_39_6_BODY, V2_40_0_BODY } from "./testdata.js";
import { compareTags, extractTag, lineOf, parseVersion } from "./version.js";

describe("release notes", () => {
  test("summarizes a minor release", () => {
    expect(summarizeMinor(V2_40_0_BODY)).toEqual({
      labels: ["Mainline", "Extended Support Release"],
      breakingChanges: 2,
      highlights: ["AI Governance", "Coder Agents"],
    });
  });

  test("dedupes patch highlights across release lines", () => {
    const result = patchHighlights([V2_39_6_BODY, V2_38_12_BODY]);
    expect(result.items).toEqual([
      "Bump Go version from 1.26.10 to 1.26.11",
      "Server: Strip session tokens before proxying to apps",
      "Stricter session token host validation",
      "Dashboard: Encode path parameters in API requests",
    ]);
    expect(result.total).toBe(4);
  });

  test("strips PR and commit suffixes", () => {
    expect(cleanEntry("Fix a thing (#123, abcdef1234)")).toBe("Fix a thing");
    expect(cleanEntry("Fix a thing (#123)")).toBe("Fix a thing");
  });

  test("strips stacked author, PR and release line suffixes", () => {
    for (const suffix of [
      "(#33582, 06a763e384) (@Lisa-Fiander)",
      "(#33231, #33232) (#33544, a3c86fd8a9)",
      "(2.40) (#34100, 878c09207f)",
      "(backport 2.40) (#33516, a2f4c2b2ed)",
      " (conflicts) (#32760, 22b2cacc33) (@kylecarbs)",
    ]) {
      expect(cleanEntry(`Fix a thing ${suffix}`)).toBe("Fix a thing");
    }
    // Parentheses that are part of the text stay.
    expect(cleanEntry("Fix a thing (again) (#123)")).toBe(
      "Fix a thing (again)",
    );
  });

  test("dedupes backports with different authors, commits and lines", () => {
    const result = patchHighlights([
      "### Bug fixes\n\n- Send client_id (2.40) (#34100, 878c09207f)\n- Bump Go (#33582, 06a763e384) (@Lisa-Fiander)\n",
      "### Bug fixes\n\n- Send client_id (2.39) (#34101, 0c5f1abbea)\n- Bump Go (#33582, 562d1fa9f7) (@Lisa-Fiander)\n",
    ]);
    expect(result).toEqual({ items: ["Send client_id", "Bump Go"], total: 2 });
  });

  test("counts breaking changes, not their details", () => {
    expect(countBreakingChanges(V2_39_6_BODY)).toBe(0);
    expect(
      countBreakingChanges(
        "### BREAKING CHANGES\n\n> [!IMPORTANT]\n> Read this.\n\n- One (#1)\n  Details.\n  - Nested detail\n- Two (#2)\n\n### Bug fixes\n\n- Three (#3)\n",
      ),
    ).toBe(2);
  });
});

describe("versions", () => {
  test("parses and compares tags", () => {
    expect(parseVersion("v2.39.6")).toEqual({ major: 2, minor: 39, patch: 6 });
    expect(parseVersion("v2.40.0-rc.1")).toBeNull();
    expect(compareTags("v2.39.10", "v2.39.9")).toBeGreaterThan(0);
    expect(lineOf("v2.9.1")).toBe("2.9");
    expect(extractTag(">= 2.38.12")).toBe("v2.38.12");
    expect(extractTag(null)).toBeNull();
  });
});
