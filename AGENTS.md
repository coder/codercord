# Codercord Agent Guidelines

Discord bot for the Coder community server. TypeScript on Bun, using
discord.js v14.

## Stack

- **Runtime**: [Bun](https://bun.sh) (ESM, `"type": "module"`). No build step
  for local dev, Bun runs the TypeScript entrypoint directly.
- **Library**: [discord.js v14](https://discord.js.org/docs) (Gateway +
  slash/context-menu commands, Components V2). For the underlying platform,
  see the [Discord developer docs](https://discord.dev).
- **Tooling**: [Biome](https://biomejs.dev) for formatting and linting.
- **Config**: `@uwu/configmasher`.

## Commands

| Task            | Command            | Notes                                  |
|-----------------|--------------------|----------------------------------------|
| Run             | `bun start`        | Starts the bot (`bun .`).              |
| Watch           | `bun watch`        | Restarts on file change.               |
| Format          | `bun format`       | Biome, writes changes.                 |
| Lint            | `bun lint`         | Biome, writes fixes.                   |
| Deploy commands | `bun src/deploy-commands.ts` | Registers guild slash commands. |
| Test            | `bun test`         | Unit tests (`bun:test`).               |
| Preview cards   | `bun preview:releases` | Posts sample #releases cards to a test channel. |

CI runs `bun format:ci` and `bun lint:ci` (report-only, non-writing). Run
`bun format` and `bun lint` locally before pushing so CI passes.

`bun test` runs the unit tests (`*.test.ts`, currently the #releases
notifier). CI runs them too.

## Project layout

```
src/
  index.ts              Entrypoint: builds the Client, registers events, logs in.
  deploy-commands.ts    Registers slash/context commands with the guild.
  commands/
    index.ts            Aggregates every command into a name -> command map.
    util/               close, reopen, walkthrough.
  events/               commands, messages, channels, walkthrough, bridge handlers,
                        releases (#releases notifier).
  bridge/
    linear/             Discord -> Linear mirror (client, api, orchestration).
  lib/
    config.ts           Typed config loader + mandatory field list.
    discord/            channels, users, messages, help, helpThread helpers.
    releases/           #releases notifier: GitHub client, planner, renderer, parser.
  ui/components/        StringSelectMenu builders for the walkthrough.
scripts/
  preview-releases.ts   Posts sample #releases cards to a test channel.
assets/tags.json        Canned response text.
```

## Linear bridge

The Linear bridge (`src/events/bridge.ts`) registers its own Discord listeners
(`ThreadCreate`, `MessageCreate`, `ThreadUpdate`) and mirrors #help forum posts
into Linear via `src/bridge/linear`. It reads enriched thread state through
`new HelpThread(thread)` (`src/lib/discord/helpThread.ts`), whose getters derive
status/waiting/tags from the thread's applied tags. Disabled by default via
`config.linearBridge.enabled`.

## #releases notifier

`src/events/releases.ts` posts coder/coder releases and security advisories
to #releases. Disabled by default via `config.releaseNotifier.enabled`. The
rules are pure functions in `src/lib/releases/planner.ts`, covered by
`bun test`.

- **New release** (`vX.Y.0`): blue card, pings `releasesRoleId`, posted on
  the next poll.
- **Patches**: batched until no new patch has appeared for
  `patchQuietMinutes` (2 hours), then one gray card with a "find your
  version, update to" table. If any patch in the batch has breaking changes,
  the card names those releases. Pings `patchReleasesRoleId`.
- **High/Critical advisory** (published, public API only): orange (High) or
  red (Critical) card that pings both roles. A later High/Critical advisory
  whose fixed versions are already on the latest security card is edited
  into that card instead: no new post, no ping. If it raises the severity,
  the card says "raised from High at <time>". A new card and ping happen only
  when some release line needs a newer version.
- **Late advisory** (fix shipped more than `lateAdvisoryDays` before the
  advisory) and **Low/Medium advisories without a matching card**: one
  no-ping "already available" card, which absorbs more entries for 24 hours.
- **Low/Medium advisory**: a quiet note is edited onto the release or patch
  card that shipped the fix.
- Only versions that exist as GitHub releases are listed. Items published
  before `releaseNotifier.since` are ignored, so turning it on does not
  announce old releases.

State lives in the channel: each run reads the bot's last 100 messages there
and parses its own cards (`src/lib/releases/parse.ts`) to see which tags and
advisories are already posted and what the latest security card says. Keep
`render.ts` and `parse.ts` in sync when changing card text.

Polling: every `pollMinutes` (30), or `busyPollMinutes` (10) for `busyHours`
(3) after the newest release, derived from GitHub release dates so restarts
are safe. Advisories are checked every `advisoryPollMinutes` (30). Posts in
an announcement channel are published to following servers (`publish`).
Role mentions are only allowed when a card is first posted; edits never ping.

The bot needs View Channel, Send Messages and Read Message History in the
channel. Sending in an announcement channel also lets it publish its own
posts. `githubToken` is optional (`Codercord_releaseNotifier__githubToken`);
without it GitHub allows 60 requests an hour per IP.

To check the cards in a test channel, with test roles so nobody real is
pinged:

```sh
Codercord_token=... bun preview:releases --channel <id> \
  --releases-role <id> --patch-role <id>
```

To run the notifier itself against a test channel, point `channelId` and the
role IDs at test values, or set `dryRun` to log instead of posting.

## Conventions

- **Imports**: Use the `.js` extension on relative imports (ESM/NodeNext),
  even though the source is `.ts`. Prefer the `tsconfig` path aliases:
  `@lib/*`, `@commands/*`, `@events/*`, `@components/*`.
- **Formatting** (enforced by Biome): 2-space indent, 80-char line width.
  Biome ignores `package.json`, `bun.lockb`, and `*.md`.
- **Adding a command**: create it under `src/commands/`, export a
  `{ data, execute }` default, then add it to the array in
  `src/commands/index.ts`. Run `bun src/deploy-commands.ts` to register it.
- **Adding an event handler**: export a `registerEvents(client)` default and
  call it from `src/index.ts`.
- **Commits**: `type(scope): message` (e.g. `chore: update example config`).

## Configuration

`@uwu/configmasher` merges, in order: `defaults` -> `config.json` ->
environment file -> process environment. Keys are **case-sensitive**.

- Copy `config.json.example` to `config.json` (gitignored) for local IDs.
- Secrets come from the environment, e.g. `Codercord_token` (the bot token).
- The Linear bridge API key is a secret too: `Codercord_linearBridge__apiKey`
  (nested keys use `__`). `linearBridge.teamId` and `enabled` live in
  `config.json`; the bridge exits at startup if enabled without apiKey/teamId.
- Mandatory fields are declared in `src/lib/config.ts`; the process exits if
  any are missing.

## Runtime notes

- **Stay stateless**: the bot keeps no persistent store. All state lives on
  Discord's servers (channels, tags, pinned messages) plus a few clever hacks,
  so any change should ideally survive a restart. Avoid relying on in-memory
  state that is lost when the process dies; if you must hold state in memory,
  keep it ephemeral and reconstructable from Discord.
- Intents: `Guilds` and `GuildMessages` only.
- The bot targets a single guild (`serverId`); commands are registered
  per-guild, not globally.
- The help forum flow (walkthrough, `/close`, `/reopen`, auto-tagging) keys
  off `helpChannel` IDs and tag IDs from config.

## Deployment

Pushing to `main` triggers `.github/workflows/deploy-docker.yaml`, which
builds the `Dockerfile` (`oven/bun:1`) and publishes the image to GHCR with a
build-provenance attestation.

The bot runs on Vercel as a [Daemon](https://vercel.com/docs/daemons), declared
in `vercel.json`. Vercel builds the same `Dockerfile` on each production
deployment. Keep `instances` at exactly `1`: more than one instance makes every
Gateway event fire twice. On deploy, Vercel sends `SIGTERM` to the old
instance, and `src/index.ts` disconnects at once so the two instances do not
overlap. Secrets are project environment variables (Production scope).
