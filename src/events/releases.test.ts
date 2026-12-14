import { describe, expect, mock, test } from "bun:test";
import type { Release } from "@lib/releases/model.js";
import { ChannelType, type Client } from "discord.js";

// The real config demands the whole bot's settings; the notifier only reads
// its own section.
mock.module("@lib/config.js", () => ({
  config: {
    releaseNotifier: {
      enabled: true,
      channelId: "chan",
      repo: "coder/coder",
      since: "2026-01-01T00:00:00Z",
      pollMinutes: 30,
      busyPollMinutes: 10,
      busyHours: 3,
      advisoryPollMinutes: 30,
      patchQuietMinutes: 120,
      lateAdvisoryDays: 30,
      publish: false,
      dryRun: false,
    },
  },
  validateReleaseNotifierConfig: () => {},
}));

const { ReleaseNotifier } = await import("./releases.js");

function minor(tag: string): Release {
  return {
    tag,
    url: `https://github.com/coder/coder/releases/tag/${tag}`,
    publishedAt: Date.now() - 60_000,
    body: "",
  };
}

// A channel with no history that records what was sent. `failFirst` makes
// the first send throw, like a Discord error.
function fakeClient(failFirst = false) {
  const sent: string[] = [];
  let calls = 0;
  const channel = {
    type: ChannelType.GuildText,
    messages: { fetch: async () => new Map() },
    send: async (payload: { components: unknown[] }) => {
      calls++;
      if (failFirst && calls === 1) throw new Error("Discord said no");
      sent.push(JSON.stringify(payload.components));
      return { id: String(calls) };
    },
  };
  const client = {
    user: { id: "bot" },
    channels: { fetch: async () => channel },
  } as unknown as Client;
  return { client, sent, calls: () => calls };
}

describe("release notifier run", () => {
  test("a failed advisory check still posts release cards", async () => {
    const { client, sent } = fakeClient();
    const notifier = new ReleaseNotifier(client, {
      listReleases: async () => [minor("v2.41.0")],
      listAdvisories: async () => {
        throw new Error("GitHub returned 403");
      },
    });
    await notifier.run();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("Coder v2.41.0");
  });

  test("one failed post does not stop the next", async () => {
    const { client, sent, calls } = fakeClient(true);
    const notifier = new ReleaseNotifier(client, {
      listReleases: async () => [minor("v2.42.0"), minor("v2.41.0")],
      listAdvisories: async () => [],
    });
    await notifier.run();
    expect(calls()).toBe(2);
    expect(sent).toHaveLength(1);
  });
});
