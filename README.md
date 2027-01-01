<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="design/brand/canopy-wordmark-inverse.svg">
    <img src="design/brand/canopy-wordmark.svg" alt="Canopy" width="254" height="86">
  </picture>
</h1>
<p align="center">
  <strong>Canopy is a free workspace for AI coding agents running on your own computers or servers.</strong>
</p>
<p align="center">
  Session traffic goes straight to your gateway over LAN, Tailscale, or your own proxy — no account, no cloud relay for session traffic.
</p>
<p align="center">
  <a href="https://canopy.itsol.tech/#download"><strong>Download Canopy</strong></a>
  &nbsp;·&nbsp; <a href="#quickstart">Quickstart</a>
  &nbsp;·&nbsp; <a href="#documentation">Docs</a>
</p>
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/thread-dark.webp">
    <img src="docs/screenshots/thread-light.webp" alt="A Canopy thread with a before-and-after chart of preview build times, local changes, and a linked pull request. The project uses demo data.">
  </picture>
</p>
<p align="center">
  <a href="https://canopy.itsol.tech/demo/"><strong>Watch two bots handle a bug report from Slack (0:32)</strong></a>
</p>

This README covers the development branch (`dev`). Features reach nightly builds first, then beta and stable. [Release notes by version](https://github.com/itsoltech/canopy/releases)

## Quickstart

1. [Install Canopy Desktop](https://canopy.itsol.tech/#download). Choose **Run Canopy on this computer**, then **Open Canopy**. The gateway stores your threads in SQLite. A local worker runs your agents.
2. In **Set up Canopy**, choose Claude Code, Codex, Grok, or Antigravity. Install the CLI if needed, then sign in or connect a compatible model service.
3. Choose **Try sample task → Open thread draft**. Send the draft to get a test plan for a sample bug report. The task uses read-only access and needs no repository.

For your own code, select a directory under **Add projects**, then choose **Start a thread**. Use **Preview import** to [bring in existing sessions and skills](https://canopy.itsol.tech/guides/import-history/).

[Desktop setup](https://canopy.itsol.tech/guides/setup/) · [OpenCode and other ACP agents](#acp-agents) · [Linux server](#linux-server) · [Mobile app](#mobile-app)

## From issue to pull request

In the demo, a CSV export loses its header row when a filter returns no matches.

1. In **Connectors** on web or desktop, give your project access to [GitHub](docs/github.md) and your [issue tracker](docs/connectors.md#lista-zgłoszeń-właściciela). In **Issues**, select a GitHub, Linear, or Jira issue and choose **Start thread**.
2. Choose [**New worktree**](docs/worktrees.md) to give the fix its own branch and directory. Keep the issue mention in the draft and ask Codex to write a regression test for empty exports and fix the bug.
3. Ask Claude Code to [review the patch in a side thread](docs/agent-bus.md). You can send instructions to either agent as they work.
4. Create a GitHub pull request from the thread. Open **Pull requests** to [review the diff](https://canopy.itsol.tech/guides/github-pull-requests/). By default, Canopy tells the agent about merge conflicts and the final CI result.

To pick up the work later, open [**Linked threads**](docs/threads.md#historia-pracy-przy-zgłoszeniu) on the issue.

<details>
<summary>Pull request review in Canopy</summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/pull-request-dark.webp">
  <img src="docs/screenshots/pull-request-light.webp" alt="The Code tab of a sample pull request with a file diff and the Review changes button">
</picture>

</details>

## Bots and routines

Send a bug report to a [bot](docs/bots.md) in Canopy, [Slack](https://canopy.itsol.tech/guides/slack-setup/), Telegram, or Discord. A bot with project access can start a thread and report back when the tests finish.

In a [group chat](docs/pokoje-botow.md), ask several bots for independent opinions and have one summarize them. Each bot keeps its own permissions.

In a private Canopy chat, ask a bot which pull requests have failing checks. To get that report every morning, choose [**Turn into routine**](docs/bots.md#rutyna-z-odpowiedzi-bota) on the reply, pick a schedule, and send the request. You can also [trigger a bot when an agent run fails](docs/bots.md#wyzwalacze-zdarzeń).

## Web and desktop tools

- Use [**Today**](docs/threads.md#priorytety-na-dziś) to prioritize threads across projects. Open [**Decisions**](docs/execution.md#kolejka-decyzji-właściciela) to answer questions and approval requests from threads and bots.
- [Switch providers](docs/thread-provider-switching.md) mid-thread or [move an idle Claude Code or Codex thread](docs/thread-transfers.md) between project workers on the same gateway.
- [Talk to Codex](docs/ui-api.md#tryb-głosowy) in a thread or private bot chat. Voice mode requires Codex CLI 0.164.0 or later and [Realtime access](docs/codex-adapter.md#rozmowy-głosowe).
- In [Preview](https://canopy.itsol.tech/guides/live-preview/), choose [**Report a bug**](docs/automation-tools.md#zgłaszanie-błędu-z-preview). Highlight the problem, redact private details, and attach the screenshot to your next message.
- Revisit [charts and recordings](docs/agent-visuals.md) from earlier replies or [measure a 3D model](https://canopy.itsol.tech/guides/model-preview/) beside the thread.

## Installation

Agents can send messages, file contents, and tool results to your model service. Your provider’s fees and usage limits apply.

New [desktop](docs/desktop.md#dzienny-ping-użycia) and [mobile](docs/mobile.md#dzienny-ping-użycia) installations send a daily usage ping by default. You can turn it off during setup.

### Desktop app

[Download the stable release](https://github.com/itsoltech/canopy/releases/latest) for macOS (Apple Silicon or Intel), Windows x64, or Linux x64 (AppImage or `.deb`). Linux ARM64 builds are experimental.

To use an existing gateway, enable **Network access** in its settings. Under **Devices → Pairing**, choose **Pair a desktop app → Copy invitation**. On the new computer, choose **Connect to a Canopy gateway**, paste the invitation, and select **Open Canopy**. The computer joins as a worker.

If both computers run local desktop gateways, you can [link them](docs/linked-computers.md) and keep their databases separate.

### Linux server

The gateway serves the web app and stores its data in SQLite. After startup, open `http://127.0.0.1:3000` on the server and [add a worker](#add-a-worker) where your files live.

> [!IMPORTANT]
> Anyone who can reach the web app has owner access. Keep it on localhost. For remote access, use an SSH tunnel, a private network with access controls, or an [authenticated reverse proxy](https://canopy.itsol.tech/guides/server-setup/#browser-access).

If you’re upgrading an older PostgreSQL installation, upgrade through Canopy 0.14.0 first to migrate your database to SQLite before upgrading to newer releases.

#### Linux server without Docker

Download `canopy-gateway-linux-x64` or `canopy-gateway-linux-arm64` and `checksums.txt` from the [same release](https://github.com/itsoltech/canopy/releases/latest). Follow the [systemd guide](https://canopy.itsol.tech/guides/systemd/) to verify the binary, configure the service token and encryption key, and start the gateway.

#### Server with Docker Compose

For a **fresh install**, use Docker Compose 2.24.4 or later, Python 3.8 or later, `curl`, and OpenSSL. These commands create a private `canopy` directory and write both secrets to `.env`.

```sh
(
  set -eu
  umask 077
  mkdir canopy
  cd canopy
  base="https://raw.githubusercontent.com/itsoltech/canopy/main/deploy"
  curl -fsSLO "$base/docker-compose.yml"
  curl -fsSLO "$base/canopy-server"
  chmod +x canopy-server

  token=$(openssl rand -hex 32)
  key=$(openssl rand -base64 32)
  cat > .env <<EOF
CANOPY_TAG=stable
CANOPY_UI_SERVICE_TOKEN=$token
CANOPY_SECRETS_KEY=$key
NETWORK_BIND=127.0.0.1
EOF

  ./canopy-server install
  docker compose ps
)
```

To connect phones, desktop apps, or remote workers, [set `NETWORK_BIND` to the server’s private IP](https://canopy.itsol.tech/guides/server-setup/#connect-worker) in `.env` and run `docker compose up -d`.

Back up the [SQLite volume and installation directory](https://canopy.itsol.tech/guides/server-setup/#server-data), including `.env`. You need `CANOPY_SECRETS_KEY` to decrypt stored credentials.

For updates, keep the same project name and volumes. Run `./canopy-server update` in the existing deployment directory.

### Add a worker

In [**Settings → Workers → Add worker**](docs/worker-config.md#dodanie-maszyny-z-ui), choose an installation method. Enable **Network access** for remote workers. Open **Agent CLIs** for the worker to install or update [supported tools](docs/provider-cli.md), then set up model access.

### ACP agents

For OpenCode, GitHub Copilot CLI, Pi, or another [Agent Client Protocol (ACP) agent](docs/configured-acp.md), choose **Settings → Providers → Add → ACP agent**. Use an installed command or [install a supported release on the worker](docs/acp-registry.md).

### Mobile app

iOS requires a TestFlight invitation. Android requires a [manually built APK](docs/mobile.md#instalacja-i-dostępność).

On the gateway, open **Settings → Devices → Pairing → Pair a phone**. [Scan the QR code](https://canopy.itsol.tech/guides/mobile-access/) to review diffs, answer approval requests, or control a [live preview](docs/mobile.md#podgląd-automatyzacji-i-limity-kont).

## Documentation

The [Canopy guides](https://canopy.itsol.tech/guides/) are in English. The technical docs in this repository are in Polish.

- **Projects and agents** · [Imports](docs/import.md) · [Thread transfers](docs/thread-transfers.md) · [Memory](docs/agent-memory.md) · [Usage](docs/usage.md)
- **Integrations** · [GitHub](docs/github.md) · [Connectors](docs/connectors.md) · [Canopy as an MCP server](docs/external-mcp.md) · [Plugins](docs/plugins.md)
- **Operations** · [Deployment](docs/deploy.md) · [Network access](docs/network-access.md) · [Updates](docs/updates.md) · [Release channels](docs/release.md)

<details>
<summary>Build from source</summary>

Install the [pinned version of Bun](mise.toml) and run `bun install` from the repository root. Building the gateway’s SQLite extension requires Clang, plus LLD on Linux and Windows. Desktop also requires Node.js 24 or later.

See the [architecture](docs/architecture.md), [desktop build instructions](docs/desktop.md#build-i-uruchomienie), [mobile setup](docs/mobile.md), and [contributing guide](docs/contributing.md).

</details>

## License

Canopy is free for personal and commercial use ($0) and source-available under the [Canopy Source-Available License](LICENSE.md). Only IT SOL Sp. z o.o. and its authorized contractors may modify the code. You need written permission to redistribute Canopy or create derivative works.

[Report a bug or request a feature](https://github.com/itsoltech/canopy/issues) · [Report a security vulnerability privately](SECURITY.md)
