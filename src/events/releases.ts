// Posts coder/coder releases and security advisories to #releases. Polls
// GitHub's public API, compares against the bot's own recent posts in the
// channel (no database), and posts or edits cards. Rules: AGENTS.md,
// "#releases notifier".

import { config, validateReleaseNotifierConfig } from "@lib/config.js";
import { GitHubClient } from "@lib/releases/github.js";
import type { Advisory } from "@lib/releases/model.js";
import {
  addSecurityNotes,
  type ParsedMessage,
  parseMessage,
} from "@lib/releases/parse.js";
import {
  type Action,
  DEFAULT_PLANNER_OPTIONS,
  type PlannerOptions,
  plan,
} from "@lib/releases/planner.js";
import { type RenderOptions, renderCard } from "@lib/releases/render.js";

import {
  type APIMessageTopLevelComponent,
  ChannelType,
  type Client,
  MessageFlags,
  type NewsChannel,
  type TextChannel,
} from "discord.js";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

type ReleasesChannel = TextChannel | NewsChannel;

export type ReleaseSource = Pick<
  GitHubClient,
  "listReleases" | "listAdvisories"
>;

export class ReleaseNotifier {
  private readonly cfg = config.releaseNotifier;
  private readonly github: ReleaseSource;
  private lastAdvisoryCheck = 0;

  constructor(
    private readonly client: Client,
    github?: ReleaseSource,
  ) {
    this.github =
      github ?? new GitHubClient(this.cfg.repo, this.cfg.githubToken);
  }

  private get since(): number {
    return Date.parse(this.cfg.since ?? "");
  }

  private get plannerOptions(): PlannerOptions {
    return {
      ...DEFAULT_PLANNER_OPTIONS,
      since: this.since,
      patchQuietMs: this.cfg.patchQuietMinutes * MINUTE,
      lateMs: this.cfg.lateAdvisoryDays * 24 * HOUR,
    };
  }

  private get renderOptions(): RenderOptions {
    return {
      repo: this.cfg.repo,
      releasesRoleId: this.cfg.releasesRoleId,
      patchReleasesRoleId: this.cfg.patchReleasesRoleId,
    };
  }

  start(): void {
    console.log(
      "[releases]",
      `watching ${this.cfg.repo} for #releases`,
      this.cfg.dryRun ? "(dry run)" : "",
    );
    void this.tick();
  }

  private async tick(): Promise<void> {
    let delay = this.cfg.pollMinutes * MINUTE;
    try {
      delay = await this.run();
    } catch (err) {
      console.error("[releases]", "run failed", err);
    }
    setTimeout(() => void this.tick(), delay);
  }

  private async channel(): Promise<ReleasesChannel> {
    const channel = await this.client.channels.fetch(this.cfg.channelId ?? "");
    if (
      channel?.type !== ChannelType.GuildText &&
      channel?.type !== ChannelType.GuildAnnouncement
    ) {
      throw new Error(
        `releaseNotifier.channelId ${this.cfg.channelId} is not a text or announcement channel`,
      );
    }
    return channel;
  }

  // The bot's own recent cards in the channel.
  private async history(channel: ReleasesChannel): Promise<ParsedMessage[]> {
    const messages = await channel.messages.fetch({ limit: 100 });
    return [...messages.values()]
      .filter(
        (m) =>
          m.author.id === this.client.user?.id &&
          m.flags.has(MessageFlags.IsComponentsV2),
      )
      .map((m) =>
        parseMessage({
          id: m.id,
          createdAt: m.createdTimestamp,
          components: m.components.map(
            (c) => c.toJSON() as APIMessageTopLevelComponent,
          ),
        }),
      );
  }

  // One poll. Returns how long to wait before the next one.
  async run(): Promise<number> {
    const channel = await this.channel();
    const now = Date.now();
    const releases = await this.github.listReleases();

    // A failed advisory check must not hold up release cards. It counts as a
    // check, so it is retried on the advisory schedule instead of every minute.
    let advisories: Advisory[] | null = null;
    const advisoriesDue =
      now - this.lastAdvisoryCheck >= this.cfg.advisoryPollMinutes * MINUTE;
    if (advisoriesDue) {
      this.lastAdvisoryCheck = now;
      try {
        advisories = await this.github.listAdvisories(this.since);
      } catch (err) {
        console.error("[releases]", "advisory check failed", err);
      }
    }

    const history = await this.history(channel);
    const { actions, patchDueAt } = plan({
      now,
      releases,
      advisories,
      history,
      options: this.plannerOptions,
    });

    // One failing post or edit must not block the others. The next run plans
    // from the channel again, so a failed action is simply retried.
    for (const action of actions) {
      try {
        await this.apply(channel, action, history);
      } catch (err) {
        console.error("[releases]", `${action.type} failed`, err);
      }
    }

    return this.nextDelay(now, releases[0]?.publishedAt, patchDueAt);
  }

  // Every pollMinutes normally; every busyPollMinutes for busyHours after the
  // newest release, when follow-up patches are likely. Wakes up early when a
  // patch batch or the next advisory check is due. Derived from GitHub data,
  // so a restart picks up where it left off.
  private nextDelay(
    now: number,
    newestRelease: number | undefined,
    patchDueAt: number | undefined,
  ): number {
    const busy =
      newestRelease !== undefined &&
      now - newestRelease < this.cfg.busyHours * HOUR;
    const candidates = [
      (busy ? this.cfg.busyPollMinutes : this.cfg.pollMinutes) * MINUTE,
      this.lastAdvisoryCheck + this.cfg.advisoryPollMinutes * MINUTE - now,
    ];
    if (patchDueAt !== undefined) candidates.push(patchDueAt - now + 5000);
    return Math.max(MINUTE, Math.min(...candidates));
  }

  private async apply(
    channel: ReleasesChannel,
    action: Action,
    history: ParsedMessage[],
  ): Promise<void> {
    if (action.type === "post") {
      const { components, roles } = renderCard(action.card, this.renderOptions);
      if (this.cfg.dryRun) {
        console.log("[releases]", "dry run: post", JSON.stringify(components));
        return;
      }
      const message = await channel.send({
        flags: MessageFlags.IsComponentsV2,
        components,
        allowedMentions: { parse: [], roles },
      });
      console.log("[releases]", `posted ${action.card.kind} card`, message.id);
      if (channel.type === ChannelType.GuildAnnouncement && this.cfg.publish) {
        await message
          .crosspost()
          .catch((err) => console.error("[releases]", "publish failed", err));
      }
      return;
    }

    const components =
      action.type === "edit"
        ? renderCard(action.card, this.renderOptions).components
        : addSecurityNotes(
            history.find((m) => m.id === action.messageId)?.components ?? [],
            action.advisories,
          );
    if (!components) return;
    if (this.cfg.dryRun) {
      console.log(
        "[releases]",
        `dry run: edit ${action.messageId}`,
        JSON.stringify(components),
      );
      return;
    }
    // Edits never ping, even though the card still shows the role mentions.
    const message = await channel.messages.fetch(action.messageId);
    await message.edit({ components, allowedMentions: { parse: [] } });
    console.log("[releases]", `edited card (${action.type})`, message.id);
  }
}

export default function registerEvents(client: Client) {
  if (!config.releaseNotifier.enabled) return;
  validateReleaseNotifierConfig();
  new ReleaseNotifier(client).start();
}
