import { describe, expect, test } from "bun:test";
import { cleanEntry, patchHighlights, summarizeMinor } from "./notes.js";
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
