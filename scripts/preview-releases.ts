// Posts every #releases card type to a test channel, using real coder/coder
// releases and advisories from December 2026 plus two made-up advisories, so
// the cards can be checked in Discord before the notifier is turned on.
//
//   Codercord_token=... bun scripts/preview-releases.ts --channel <id> \
//     [--releases-role <id>] [--patch-role <id>]
//
// Use test roles, not the real @Releases / @Patch Releases: role mentions
// ping everyone with the role who can see the channel.

import { parseArgs } from "node:util";
import {
  Client,
  Events,
  GatewayIntentBits,
  type Message,
  MessageFlags,
  type SendableChannels,
} from "discord.js";
import { GitHubClient } from "../src/lib/releases/github.js";
import type { Card, Release, VersionRow } from "../src/lib/releases/model.js";
import { toRef } from "../src/lib/releases/model.js";
import { addSecurityNotes } from "../src/lib/releases/parse.js";
import { advisoryRows, mergeRows } from "../src/lib/releases/planner.js";
import { patchRows, renderCard } from "../src/lib/releases/render.js";
import {
  CRITICAL_SAME,
  HIGH_NEWER,
  REPO,
} from "../src/lib/releases/testdata.js";

const { values } = parseArgs({
  options: {
    channel: { type: "string" },
    "releases-role": { type: "string" },
    "patch-role": { type: "string" },
  },
});

const token = process.env.Codercord_token;
if (!token || !values.channel) {
  console.error(
    "usage: Codercord_token=... bun scripts/preview-releases.ts --channel <id> [--releases-role <id>] [--patch-role <id>]",
  );
  process.exit(1);
}

const opts = {
  repo: REPO,
  releasesRoleId: values["releases-role"],
  patchReleasesRoleId: values["patch-role"],
};

const github = new GitHubClient(
  REPO,
  process.env.Codercord_releaseNotifier__githubToken,
);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function releases(tags: string[]): Promise<Release[]> {
  const found = await Promise.all(tags.map((tag) => github.getRelease(tag)));
  return found.filter((r): r is Release => r !== null);
}

async function main(channel: SendableChannels) {
  const post = async (label: string, card: Card): Promise<Message> => {
    await channel.send(`-# Preview: ${label}`);
    const { components, roles } = renderCard(card, opts);
    return channel.send({
      flags: MessageFlags.IsComponentsV2,
      components,
      allowedMentions: { parse: [], roles },
    });
  };
  const edit = async (message: Message, card: Card) => {
    await sleep(3000);
    await message.edit({
      components: renderCard(card, opts).components,
      allowedMentions: { parse: [] },
    });
  };

  const [v240] = await releases(["v2.40.0"]);
  if (v240) await post("1. new release", { kind: "release", release: v240 });

  const dec8 = await releases(["v2.40.1", "v2.39.6", "v2.38.12", "v2.34.23"]);
  const patch = await post("2. patch batch (Dec 8)", {
    kind: "patch",
    releases: dec8,
  });

  const advisories = await github.listAdvisories(Date.parse("2026-12-01"));
  const byId = (id: string) => {
    const found = advisories.find((a) => a.ghsa === id);
    if (!found) throw new Error(`advisory ${id} not found`);
    return found;
  };

  // Low advisory noted on the Dec 8 patch card, no ping.
  await sleep(3000);
  const noted = addSecurityNotes(
    patch.components.map((c) => c.toJSON()) as never,
    [toRef(byId("GHSA-3FMR-8RPV-59J7"))],
  );
  if (noted)
    await patch.edit({ components: noted, allowedMentions: { parse: [] } });

  // Dec 9: one High posts and pings, two more Highs and a made-up Critical
  // with the same versions are edited in quietly.
  const highs = [
    "GHSA-9JW5-958P-75PV",
    "GHSA-X932-CJJG-377Q",
    "GHSA-7MMM-XX5G-CQRC",
  ].map(byId);
  const card = {
    kind: "security" as const,
    severity: "high" as const,
    rows: patchRows(highs[0].fixedTags),
    advisories: [toRef(highs[0])],
    updatedAt: highs[0].publishedAt,
  };
  const security = await post(
    "3. security update (pings, then quiet edits)",
    card,
  );
  for (const advisory of highs.slice(1)) {
    card.advisories.push(toRef(advisory));
    card.updatedAt = advisory.publishedAt;
    await edit(security, card);
  }
  await edit(security, {
    ...card,
    severity: "critical",
    raisedFrom: "high",
    raisedAt: CRITICAL_SAME.publishedAt,
    advisories: [...card.advisories, toRef(CRITICAL_SAME)],
    updatedAt: CRITICAL_SAME.publishedAt,
  });

  // A High that needs a newer version: new card, new ping.
  await post("4. security update needing a newer version (made up)", {
    kind: "security",
    severity: "high",
    rows: [
      { line: "2.40", tag: "v2.40.1" },
      { line: "2.39", tag: "v2.39.7" },
    ],
    advisories: [toRef(HIGH_NEWER)],
  });

  // Dec 4: late advisories, no ping.
  const late = [
    "GHSA-R3VQ-3M7G-CWW5",
    "GHSA-XRXH-8542-73G6",
    "GHSA-2PQM-6QQ9-H4QP",
    "GHSA-F7WQ-HP5C-37FF",
  ].map(byId);
  await post("5. fixes that shipped before their advisories (no ping)", {
    kind: "fixed",
    severity: "medium",
    rows: late.reduce(
      (rows, a) => mergeRows(rows, advisoryRows(a)),
      [] as VersionRow[],
    ),
    advisories: late.map(toRef),
  });
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.once(Events.ClientReady, async () => {
  try {
    const channel = await client.channels.fetch(values.channel ?? "");
    if (!channel?.isSendable()) throw new Error("channel is not sendable");
    await main(channel);
    console.log("preview posted");
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await client.destroy();
  }
});
client.login(token);
