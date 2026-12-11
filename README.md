# Codercord

A Discord bot for the Coder community server written in TypeScript.

## How to run

1. Clone the repository

    ```sh
    git clone git@github.com:coder/codercord.git
    cd codercord
    ```

2. Configure the project

3. Run the project

    ```
    bun start
    ```

## Configuration

### Environment variables (case sensitive)

- `Codercord_token` : The Discord bot's token

### Configuration file

Example `config.json` provided [here](https://github.com/coder/codercord/blob/typescript/config.json.example)

## #releases notifier

Codercord can post coder/coder releases and security advisories to #releases.
It is off by default. This is what people see:

![#releases cards: new release, patch batch, security update, raised to Critical, fix already available](docs/releases/cards.png)

The image comes from the bot's own card renderer with real December 2026
releases and advisories; the Critical advisory is made up. Rules, config and
how to preview the cards in a test channel are in
[AGENTS.md](AGENTS.md#releases-notifier).

## Contributing

Use the `.devcontainer` to develop in a containerized environment.
