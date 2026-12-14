import { config } from "./lib/config.js";
import { catchUpHelpPosts } from "./lib/discord/help.js";

import registerCommandEvents from "./events/commands.js";
import registerWalkthroughEvents from "./events/walkthrough.js";
import registerMessageEvents from "./events/messages.js";
import registerChannelEvents from "./events/channels.js";
import registerReleaseEvents from "./events/releases.js";
import { registerBridge, backfillBridge } from "@bridge/core/bridge.js";

import {
  Client,
  Events,
  GatewayIntentBits,
  ActivityType,
  Partials,
} from "discord.js";

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.MessageContent,
  ],
  // Needed so edits/deletes/reactions on uncached messages still emit events.
  partials: [
    Partials.Message,
    Partials.Channel,
    Partials.Reaction,
    Partials.User,
  ],
});

const presenceList = [
  { type: ActivityType.Playing, name: "with Coder" },
  { type: ActivityType.Playing, name: "with code-server" },
  { type: ActivityType.Playing, name: "with wush" },
  { type: ActivityType.Playing, name: "with Mux (mux.coder.com)" },
  { type: ActivityType.Playing, name: "with Terraform" },
  { type: ActivityType.Listening, name: "to your issues" },
  { type: ActivityType.Watching, name: "over the Coder community" },
];

function shufflePresence() {
  const randomPresence =
    presenceList[Math.floor(Math.random() * presenceList.length)];

  return client.user.setPresence({
    activities: [randomPresence],

    status: "online",
  });
}

client.once(Events.ClientReady, () => {
  console.log("[bot]", "logged in as", client.user?.tag);

  registerCommandEvents(client);
  registerWalkthroughEvents(client);
  registerMessageEvents(client);
  registerChannelEvents(client);
  registerReleaseEvents(client);
  registerBridge(client);

  shufflePresence();
  setInterval(shufflePresence, config.presenceDelay);

  catchUpHelpPosts(client).catch((err) =>
    console.error("[help]", "catch-up failed", err),
  );

  backfillBridge(client).catch((err) =>
    console.error("[bridge]", "backfill failed", err),
  );
});

client.login(config.token);

// Disconnect at once on SIGTERM, so that the old and new instances do not
// both handle events during a deploy.
process.once("SIGTERM", async () => {
  console.log("[bot]", "received SIGTERM, shutting down");
  await client.destroy();
  process.exit(0);
});
