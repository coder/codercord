import { describe, expect, test } from "bun:test";
import type { Advisory, Card, Release } from "./model.js";
import { type HistoryMessage, parseMessage } from "./parse.js";
import {
  type Action,
  DEFAULT_PLANNER_OPTIONS,
  type PlanInput,
  plan,
} from "./planner.js";
import { renderCard } from "./render.js";
import {
  CRITICAL_SAME,
  DEC_8,
  HIGH_7MMM,
  HIGH_9JW5,
  HIGH_NEWER,
  HIGH_X932,
  LATE_HIGH,
  LATE_MEDIUM,
  LOW_3FMR,
  REPO,
  release,
  V2_40_0_BODY,
} from "./testdata.js";

const HOUR = 60 * 60 * 1000;
const SINCE = Date.parse("2026-11-01T00:00:00Z");

// A fake channel: posting a card turns it into a history message, exactly as
// the bot would read it back from Discord.
class Channel {
  messages: HistoryMessage[] = [];
  private nextId = 1;

  post(card: Card, at: number): string {
    const id = String(this.nextId++);
    const { components } = renderCard(card, { repo: REPO });
    this.messages.push({ id, createdAt: at, components });
    return id;
  }

  apply(actions: Action[], at: number): void {
    for (const action of actions) {
      if (action.type === "post") this.post(action.card, at);
      if (action.type === "edit") {
        const message = this.messages.find((m) => m.id === action.messageId);
        if (!message) throw new Error("edit of unknown message");
        message.components = renderCard(action.card, { repo: REPO }).components;
      }
    }
  }

  get history() {
    return this.messages.map(parseMessage);
  }
}

function run(
  channel: Channel,
  at: string,
  releases: Release[],
  advisories: Advisory[] | null,
) {
  const now = Date.parse(at);
  const input: PlanInput = {
    now,
    releases,
    advisories,
    history: channel.history,
    options: { ...DEFAULT_PLANNER_OPTIONS, since: SINCE },
  };
  const result = plan(input);
  channel.apply(result.actions, now);
  return result;
}

describe("releases", () => {
  test("a new minor release posts right away", () => {
    const channel = new Channel();
    const v240 = release("v2.40.0", "2026-12-01T16:47:00Z", V2_40_0_BODY);
    const { actions } = run(channel, "2026-12-01T16:50:00Z", [v240], null);
    expect(actions).toEqual([
      { type: "post", card: { kind: "release", release: v240 } },
    ]);

    // Already announced: nothing on the next run.
    expect(run(channel, "2026-12-01T17:20:00Z", [v240], null).actions).toEqual(
      [],
    );
  });

  test("patches wait for a 2-hour quiet window, then post as one card", () => {
    const channel = new Channel();
    const early = run(channel, "2026-12-08T21:00:00Z", DEC_8, null);
    expect(early.actions).toEqual([]);
    expect(early.patchDueAt).toBe(DEC_8[3].publishedAt + 2 * HOUR);

    const due = run(channel, "2026-12-08T22:46:00Z", DEC_8, null);
    expect(due.actions).toHaveLength(1);
    expect(due.actions[0]).toMatchObject({
      type: "post",
      card: { kind: "patch" },
    });

    // Every tag in the batch counts as announced afterwards.
    expect(channel.history[0].tags.sort()).toEqual(
      ["v2.34.23", "v2.38.12", "v2.39.6", "v2.40.1"].sort(),
    );
    expect(run(channel, "2026-12-08T23:30:00Z", DEC_8, null).actions).toEqual(
      [],
    );
  });

  test("anything published before go-live is ignored", () => {
    const channel = new Channel();
    const old = release("v2.39.0", "2026-10-01T00:00:00Z");
    expect(run(channel, "2026-10-01T01:00:00Z", [old], null).actions).toEqual(
      [],
    );
  });
});

describe("security advisories", () => {
  test("Dec 9: three Highs with the same versions make one card", () => {
    const channel = new Channel();
    channel.post(
      { kind: "patch", releases: DEC_8 },
      Date.parse("2026-12-08T22:46:00Z"),
    );

    const first = run(channel, "2026-12-09T15:05:00Z", DEC_8, [HIGH_9JW5]);
    expect(first.actions).toHaveLength(1);
    expect(first.actions[0]).toMatchObject({
      type: "post",
      card: { kind: "security", severity: "high" },
    });

    const second = run(channel, "2026-12-09T15:35:00Z", DEC_8, [
      HIGH_X932,
      HIGH_9JW5,
    ]);
    expect(second.actions).toHaveLength(1);
    expect(second.actions[0]).toMatchObject({ type: "edit", messageId: "2" });

    const third = run(channel, "2026-12-09T16:10:00Z", DEC_8, [
      HIGH_7MMM,
      HIGH_X932,
      HIGH_9JW5,
    ]);
    expect(third.actions).toMatchObject([{ type: "edit", messageId: "2" }]);

    const card = channel.history.find((m) => m.kind === "security")?.security;
    expect(card?.advisories.map((a) => a.ghsa)).toEqual([
      HIGH_9JW5.ghsa,
      HIGH_X932.ghsa,
      HIGH_7MMM.ghsa,
    ]);
    expect(card?.rows).toHaveLength(4);
    expect(card?.raisedFrom).toBeUndefined();
    expect(card?.updatedAt).toBe(
      Math.floor(HIGH_7MMM.publishedAt / 1000) * 1000,
    );
  });

  test("a Critical with the same versions raises the card quietly", () => {
    const channel = new Channel();
    run(channel, "2026-12-09T15:05:00Z", [], [HIGH_9JW5]);
    const { actions } = run(
      channel,
      "2026-12-09T17:20:00Z",
      [],
      [CRITICAL_SAME, HIGH_9JW5],
    );
    expect(actions).toMatchObject([
      { type: "edit", card: { severity: "critical", raisedFrom: "high" } },
    ]);
    const card = channel.history[0].security;
    expect(card?.severity).toBe("critical");
    expect(card?.raisedFrom).toBe("high");
    expect(card?.raisedAt).toBe(
      Math.floor(CRITICAL_SAME.publishedAt / 1000) * 1000,
    );
    // Critical sorts first on the card.
    expect(card?.advisories[0].ghsa).toBe(CRITICAL_SAME.ghsa);
  });

  test("a Critical in the same run as the first High just posts as Critical", () => {
    const channel = new Channel();
    const { actions } = run(
      channel,
      "2026-12-09T17:20:00Z",
      [],
      [CRITICAL_SAME, HIGH_9JW5],
    );
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      type: "post",
      card: { severity: "critical" },
    });
    expect(channel.history[0].security?.raisedFrom).toBeUndefined();
  });

  test("a High that needs a newer version posts a new card", () => {
    const channel = new Channel();
    run(channel, "2026-12-09T15:05:00Z", DEC_8, [HIGH_9JW5]);
    const { actions } = run(channel, "2026-12-09T18:05:00Z", DEC_8, [
      HIGH_NEWER,
      HIGH_9JW5,
    ]);
    expect(actions).toMatchObject([
      { type: "post", card: { kind: "security" } },
    ]);
  });

  test("a Low advisory is noted on the patch card that shipped the fix", () => {
    const channel = new Channel();
    const id = channel.post(
      { kind: "patch", releases: DEC_8 },
      Date.parse("2026-12-08T22:46:00Z"),
    );
    const { actions } = run(channel, "2026-12-09T13:05:00Z", DEC_8, [LOW_3FMR]);
    expect(actions).toEqual([
      {
        type: "note",
        messageId: id,
        advisories: [
          {
            ghsa: LOW_3FMR.ghsa,
            url: LOW_3FMR.url,
            title: LOW_3FMR.title,
            severity: "low",
          },
        ],
      },
    ]);
  });

  test("a Low advisory waits while its patch batch is still pending", () => {
    const channel = new Channel();
    const { actions } = run(channel, "2026-12-08T21:00:00Z", DEC_8, [
      { ...LOW_3FMR, publishedAt: Date.parse("2026-12-08T20:50:00Z") },
    ]);
    expect(actions).toEqual([]);
  });

  test("late advisories and unmatched Low/Medium share one no-ping card", () => {
    const channel = new Channel();
    const first = run(channel, "2026-12-04T10:35:00Z", [], [LATE_MEDIUM]);
    expect(first.actions).toMatchObject([
      { type: "post", card: { kind: "fixed", severity: "medium" } },
    ]);

    const second = run(
      channel,
      "2026-12-04T11:05:00Z",
      [],
      [LATE_HIGH, LATE_MEDIUM],
    );
    expect(second.actions).toMatchObject([
      {
        type: "edit",
        messageId: "1",
        card: { kind: "fixed", severity: "high" },
      },
    ]);
    const fixed = channel.history[0].fixed;
    expect(fixed?.advisories.map((a) => a.ghsa).sort()).toEqual(
      [LATE_HIGH.ghsa, LATE_MEDIUM.ghsa].sort(),
    );
    expect(fixed?.rows).toEqual([
      { line: "2.26", tag: "v2.26.1" },
      { line: "2.25", tag: "v2.25.3" },
    ]);
  });

  test("advisories older than 45 days are never posted", () => {
    // Their card may have scrolled out of the 100 messages the bot reads.
    const channel = new Channel();
    const old = run(channel, "2027-02-01T00:00:00Z", [], [HIGH_9JW5, LOW_3FMR]);
    expect(old.actions).toEqual([]);
    const fresh = run(channel, "2027-01-01T00:00:00Z", [], [HIGH_9JW5]);
    expect(fresh.actions).toHaveLength(1);
  });

  test("advisories already on a card are never posted twice", () => {
    const channel = new Channel();
    run(channel, "2026-12-09T15:05:00Z", DEC_8, [HIGH_9JW5]);
    expect(
      run(channel, "2026-12-09T15:35:00Z", DEC_8, [HIGH_9JW5]).actions,
    ).toEqual([]);
  });
});
