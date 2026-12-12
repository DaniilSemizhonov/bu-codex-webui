# БУ · Codex WebUI

<p align="center"><img src="./public/assets/bu-wink.png" width="120" alt="БУ"></p>

<p align="center">
  <strong>A local, LAN-accessible WebUI for the real Codex app-server.</strong>
</p>

<p align="center">
  <a href="./README-zh.md">简体中文</a> ·
  <a href="./CONTRIBUTING.md">Contributing</a> ·
  <a href="./SECURITY.md">Security</a>
</p>

<p align="center">
  <a href="./LICENSE"><img alt="MIT License" src="https://img.shields.io/github/license/DaniilSemizhonov/bu-codex-webui?style=flat-square"></a>
  <a href="https://github.com/DaniilSemizhonov/bu-codex-webui/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/DaniilSemizhonov/bu-codex-webui?style=flat-square"></a>
  <a href="https://github.com/DaniilSemizhonov/bu-codex-webui/issues"><img alt="GitHub issues" src="https://img.shields.io/github/issues/DaniilSemizhonov/bu-codex-webui?style=flat-square"></a>
  <a href="https://bun.sh/"><img alt="Bun 1.3 or newer" src="https://img.shields.io/badge/Bun-1.3%2B-fbf0df?style=flat-square&amp;logo=bun&amp;logoColor=000"></a>
</p>

> [!IMPORTANT]
> This is an **unofficial community project**. It is not affiliated with, endorsed by, or maintained by OpenAI. OpenAI and Codex are trademarks of their respective owners.

This edition is based on [lezi-fun/codex-webui](https://github.com/lezi-fun/codex-webui) and adds БУ branding and drag-and-drop file attachments (up to 25 MiB per file).

Codex WebUI connects directly to `codex app-server --stdio` and exposes the local Codex experience through a responsive browser interface. It keeps real threads, models, streaming responses, tool activity, approval requests, diffs, and token usage instead of simulating them in a static frontend.

![Codex WebUI desktop screenshot](./docs/assets/overview.png)

## Highlights

- Real `codex app-server --stdio` bridge over WebSocket
- Real model catalog, reasoning effort options, threads, and streaming turns
- Command, file-change, network, and permission approval surfaces
- Approval scopes such as **Allow once**, **Allow similar commands**, and session-level approval
- Tool activity states driven by real item/turn notifications
- Unified and split diff review, word wrap, expand/collapse, Undo, and Reapply
- Safe Markdown, GFM, fenced code blocks, links, and KaTeX rendering
- Project-folder picker with restricted filesystem browsing
- Codex-style sidebar account identity with display name, same-origin avatar fallback, and plan
- Codex Desktop-style 46px header with separate Bottom Panel, Summary, and Task Side Panel controls; the Bottom Panel opens its native-style New tab launcher
- Real Bottom Panel PTY terminal powered by xterm.js, with 256-color ANSI output, terminal resize, and interactive Vim/control-key support
- Collapsed-by-default Summary panel matching the native Environment, Scheduled, Computer Use, Plan, Side tasks, and Sources sections; app-server data is shown when available and native-store-only sections use explicit unavailable or empty states instead of fabricated content
- Collapsed-by-default Task Side Panel mirroring the native New tab launcher: Review opens the real diff, Files links to the restricted project picker, and its native-bridge-only Terminal, Browser, and Side task entries show an explicit availability notice instead of a simulated tool
- Light and dark surfaces driven by shared Codex-style color tokens, including the monochrome transparent Codex Knot
- Windowed long conversations instead of rendering thousands of turns at once
- Responsive desktop and mobile layouts with full-screen Summary and Task Side Panel drawers on phones
- Optional [Telegram post editor](#telegram-post-editor) that follows the project's `AGENTS.md` and keeps the review in the same WebUI conversation
- Localhost-only by default; authenticated LAN access is opt-in

## Requirements

- [Bun](https://bun.sh/) 1.3 or newer
- Node.js 20 or newer, used by the native PTY worker
- [OpenAI Codex CLI](https://www.npmjs.com/package/@openai/codex), installed and authenticated
- Git, for Review Undo/Reapply
- macOS or Linux recommended; Windows has not been fully tested

Install Codex CLI if needed:

```bash
npm install -g @openai/codex
codex
```

Complete the Codex sign-in flow before starting this project.

## Quick start

```bash
git clone https://github.com/DaniilSemizhonov/bu-codex-webui.git
cd bu-codex-webui
bun install
bun run start
```

Open:

```text
http://127.0.0.1:8899
```

The default bind address is localhost. Use the folder button in the composer or sidebar to select the project Codex should work in.

### LAN password login

To listen on your LAN, start the server without an authentication variable:

```bash
HOST=0.0.0.0 bun run start
```

The first LAN browser sees a password setup screen. After a password of at least 12 characters is confirmed, Codex WebUI stores only a salted `scrypt` credential in `~/.codex/codex-webui-auth.json`, signs in that browser, and requires the password after a restart. Because the first reachable LAN client can claim this setup, complete it only on a trusted network.

For unattended deployments, provide the password at startup instead:

```bash
HOST=0.0.0.0 CODEX_WEBUI_PASSWORD='use-a-long-random-password' bun run start
```

Direct `localhost` access remains available without the password screen. LAN requests must set or enter a password before the main application bundle, HTTP APIs, or WebSocket bridges are available. Successful authentication uses a signed `HttpOnly`, `SameSite=Strict` session cookie.

`CODEX_WEBUI_ACCESS_TOKEN` remains available for compatibility with Basic/Bearer clients. `CODEX_WEBUI_PASSWORD` takes precedence over both the managed password and access token for browser login. Set `CODEX_WEBUI_AUTH_STORE` to move the managed credential file.

## Configuration

Copy the example file if you want custom settings:

```bash
cp .env.example .env
```

Bun does not automatically load every `.env` convention in all execution contexts, so exporting variables explicitly is the most predictable option:

```bash
export HOST=0.0.0.0
export PORT=8899
export CODEX_WEBUI_ACCESS_TOKEN="$(openssl rand -hex 32)"
export CODEX_WEBUI_CWD="$HOME/projects/my-project"
export CODEX_WEBUI_REVIEW_ROOT="$HOME/projects/my-project"
bun run start
```

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | HTTP/WebSocket bind address |
| `PORT` | `8899` | HTTP/WebSocket port |
| `CODEX_WEBUI_PASSWORD` | unset | Optional browser login password for LAN access; bypasses first-run setup |
| `CODEX_WEBUI_AUTH_STORE` | `$CODEX_HOME/codex-webui-auth.json` | Salted managed password credential created by first-run setup |
| `CODEX_WEBUI_ACCESS_TOKEN` | unset | Compatibility secret for Basic/Bearer clients and browser login when no password is configured; username `codex` |
| `CODEX_WEBUI_CWD` | repository directory | Initial Codex working directory |
| `CODEX_WEBUI_REVIEW_ROOT` | `CODEX_WEBUI_CWD` | Exact Git root allowed for Undo/Reapply |
| `CODEX_HOME` | `~/.codex` | Codex state directory containing `auth.json` |
| `CODEX_AUTH_PATH` | `$CODEX_HOME/auth.json` | Optional explicit Codex authentication file path |
| `PLAYWRIGHT_EXECUTABLE_PATH` | auto-detected | Optional Chrome/Edge path for browser tests |

## Security model

Codex WebUI can approve command execution and file changes on your machine. Treat it like a local developer tool with shell access.

- Do **not** expose port `8899` directly to the public Internet.
- The default listener is `127.0.0.1`. A non-localhost listener requires first-run password setup, `CODEX_WEBUI_PASSWORD`, or `CODEX_WEBUI_ACCESS_TOKEN` before protected HTTP and WebSocket requests are accepted.
- Browser RPC uses an explicit allowlist and cannot invoke app-server `fs/*`, `config/*`, or account methods.
- Static serving uses an asset allowlist and rejects symbolic links.
- Filesystem browsing canonicalizes paths and rejects symlinks that escape the user's home directory.
- Review Undo/Reapply uses server-owned app-server diffs, rejects client-supplied `cwd`/diff data, symbolic-link patches, and sensitive targets such as `.git`, `.env`, and `node_modules`.
- Read approval prompts before allowing commands.
- Account identity combines app-server `account/read` data with Codex's authenticated profile endpoint. It is available only through direct localhost access; LAN clients receive the neutral Settings fallback. Email and raw avatar URLs are not exposed, avatars use a same-origin allowlisted proxy, and `auth.json` tokens remain server-only.
- Never paste credentials into issues, screenshots, or public logs.

See [SECURITY.md](./SECURITY.md) for the reporting policy.

## Review and approvals

The WebUI handles app-server requests instead of drawing fake approval cards:

- `item/commandExecution/requestApproval`
- `item/fileChange/requestApproval`
- `item/permissions/requestApproval`

Review data is driven by `turn/diff/updated`. Unified diffs are parsed into files and hunks, and the Review panel supports:

- Unified / Split view
- Word wrapping
- Expand / Collapse all
- Git-backed Undo (`git apply --reverse`)
- Git-backed Reapply (`git apply`)

Undo/Reapply is deliberately restricted to the configured repository root.

The shell mirrors Codex Desktop's separate Bottom Panel, Summary, and Task Side Panel controls. The Bottom Panel provides a real authenticated local PTY terminal, while the app-server bridge provides the Review flow and restricted local project selection. Native Desktop-only Task Side Panel Terminal, embedded Browser, and Side task tabs remain visible for structural parity but show a clear unavailable message instead of simulating those capabilities.

## Architecture

```mermaid
flowchart LR
    Browser[Browser UI] <-->|WebSocket JSON-RPC| Server[Bun HTTP + WS server]
    Server <-->|stdio JSON-RPC| Codex[codex app-server]
    Browser <-->|Authenticated terminal WebSocket| PTY[Node PTY worker]
    PTY <-->|xterm-256color| Shell[Local login shell]
    Browser -->|Folder API| Server
    Browser -->|Review patch API| Server
    Server -->|git apply / reverse| Repo[Local Git repository]
```

Main files:

| Path | Responsibility |
| --- | --- |
| `server.ts` | HTTP server, WebSocket bridge, app-server process, folder/config/review APIs |
| `public/app.js` | Browser state, RPC, threads, approvals, activity, Review, project selection |
| `public/codex-surfaces.js` | Approval models, unified-diff parsing, split alignment, activity summaries |
| `public/rendering.js` | Sanitized Markdown and KaTeX rendering |
| `folder-service.js` | Restricted directory browsing |
| `review-service.js` | Validated Git Undo/Reapply operations |
| `tests/` | Unit, integration, browser, mobile, and real approval tests |

`public/app.bundle.js` is generated automatically when the server starts and is not committed.

During development, `bun run dev` watches both `server.ts` and the browser entry graph rooted at `public/app.js`. Backend changes restart the server, while frontend changes rebuild `public/app.bundle.js`; reload the page to use the new bundle.

Build the browser bundle and a runnable `dist/server.js`:

```bash
bun run build
bun dist/server.js
```

## Docker Compose и Portainer

Образ включает Bun, собранный WebUI и Linux-версию Codex CLI. Docker создаёт том `codex-home` при первом запуске. В нём хранятся проекты, сессии, авторизация и вложения. В контейнере том доступен по пути `/home/codex`.

1. Из каталога репозитория соберите и запустите стэк.

   ```sh
   docker compose up -d --build
   docker compose logs -f codex-webui
   ```

   В Portainer на локальном **Docker Standalone** откройте **Stacks → Add stack → Git Repository**. Укажите URL этого репозитория, reference `refs/heads/main` и Compose path `docker-compose.yml`. Для **Web editor** вставьте тот же Compose-файл и задайте переменную `CODEX_WEBUI_BUILD_CONTEXT=https://github.com/DaniilSemizhonov/bu-codex-webui.git#main`. Если Portainer не поддерживает сборку на подключённом удалённом Docker-хосте, запустите команду Compose на самом хосте.

2. Войдите в свою учётную запись ChatGPT с контейнера. Для входа по коду может понадобиться включить Device code login в настройках безопасности ChatGPT.

   ```sh
   docker compose exec codex-webui codex login --device-auth
   ```

   В Portainer ту же команду `codex login --device-auth` можно выполнить в консоли контейнера. После входа перезапустите контейнер, чтобы WebUI увидел сессию.

По умолчанию WebUI доступен на Docker-хосте по адресу `http://127.0.0.1:8899`. Для доступа с другой машины задайте `WEBUI_BIND_IP` и настройте HTTPS через обратный прокси. Задайте пароль через переменную `CODEX_WEBUI_PASSWORD` в Portainer или локальном `.env`. Без неё первый посетитель увидит экран создания пароля. Если прокси ограничивает размер запроса, установите лимит не ниже 25 МиБ для загрузки вложений.

Чтобы использовать папку на Docker-хосте вместо тома, задайте `CODEX_WEBUI_DATA_HOST` с абсолютным путём. Заранее создайте эту папку и подкаталог `projects` с владельцем, который совпадает с `PUID:PGID` (по умолчанию `1000:1000`). Если у вас уже есть данные в `/opt/bu-codex-webui`, сохраните доступ к ним с помощью `CODEX_WEBUI_DATA_HOST=/opt/bu-codex-webui`.

Для открытия проекта при запуске укажите его путь внутри контейнера в `CODEX_WEBUI_CWD`, например `/home/codex/projects/my-project`. Для Undo/Reapply укажите корень этого Git-репозитория в `CODEX_WEBUI_REVIEW_ROOT`.

## Telegram post editor

The optional `telegram-bot` Compose service reviews posts using the Codex account signed in to WebUI. An administrator can configure commands such as `/review_news` or `/review_social` in a private chat with the bot. Each command in each group uses its own WebUI conversation and the selected project's `AGENTS.md`. The bot uses Telegram long polling; it needs no separate OpenAI API key, public webhook, or published port.

### Set up

1. Create a bot via `/newbot` in `@BotFather` and save its token. Add it to the target groups as a regular member and leave Telegram privacy mode enabled. The token must not be in use by another poller or webhook.
2. Find your Telegram user ID. Before starting the poller, open a private chat with the bot and send `/start`. In a terminal:

   ```sh
   read -rs BOT_TOKEN
   curl -fsS "https://api.telegram.org/bot${BOT_TOKEN}/getUpdates"
   unset BOT_TOKEN
   ```

   Paste the token when `read` waits for input. In the matching update, `message.from.id` is your positive user ID.
3. Fill in the following variables in the Compose `.env` file. Use `openssl rand -hex 32` to generate the bridge token.

   ```dotenv
   TELEGRAM_BOT_TOKEN=<token from BotFather>
   TELEGRAM_ADMIN_ID=<message.from.id>
   CODEX_WEBUI_TELEGRAM_BRIDGE_TOKEN=<generated service token>
   ```

4. Start the services and check the bot's logs:

   ```sh
   docker compose --profile telegram up -d --build
   docker compose logs -f telegram-bot
   ```

### Manage commands from Telegram

Send `/start` in the bot's private chat. If you don't know a group's ID, send `/chatid@your_bot` in that group from the administrator account; the bot sends the ID to you privately. For channel comments, use the linked discussion group's ID.

In the private chat, send commands such as:

```text
/addreview news -1001234567890 /home/codex/projects/news
/addreview social -1001234567890 /home/codex/projects/social
/reviews
/delreview social -1001234567890
```

The administrator is the only person who can change bindings. Use the **absolute path inside the WebUI container**; projects must be under `/home/codex/projects` by default (override with `CODEX_WEBUI_TELEGRAM_PROJECT_ROOT` if needed). Put the style and format rules in each project's `AGENTS.md`.

The first review creates a conversation automatically. Bindings and conversation IDs persist in the WebUI volume. Re-running `/addreview` with a new folder switches the command to a new conversation; removing a command leaves the old conversation in WebUI. If that conversation was manually deleted and you want a fresh one, remove and re-add the command. An existing legacy `/review` still works if `TELEGRAM_CHAT_ID` and `CODEX_WEBUI_TELEGRAM_THREAD_ID` are both set.

### Review a post

Anyone in the configured group can reply to a draft with a private command such as `/review_news` from Telegram's command menu. The bot shows “Проверяю пост…” only to the person who called it, then replaces it with the review. If Telegram doesn't include the source post, paste the draft after the command. Ordinary public review commands are ignored. If the command's WebUI conversation is busy, the bot asks you to try again after the current turn.

Drafts and answers from members who use the same command in the same group share that conversation's context. Even if the ephemeral Telegram reply disappears, the review stays in WebUI.

## Testing

Install Playwright's Chromium if you do not already have a compatible Chrome/Edge binary:

```bash
bunx playwright install chromium
```

Run the portable unit suite:

```bash
bun run test:unit
```

Check both Bun and browser bundles:

```bash
bun run check
```

With a running server:

```bash
bun run test:browser
```

Tests that require a working, authenticated Codex installation:

```bash
bun run test:integration
bun run test:e2e
```

The real approval E2E asks Codex to execute a harmless command, waits for the actual approval request, clicks **Allow once**, verifies the result, and cleans up its temporary file.

## Codex visual assets

The repository currently includes Codex-style brand and motion assets extracted from a local Codex.app installation to reproduce the desktop experience. Their source and status are documented in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md). These assets are not covered by this repository's MIT license and may be removed or replaced if requested by the relevant rights holder.

## Known limitations

- The Codex app-server protocol is evolving and may change between CLI versions.
- Browser tests need a compatible Chromium browser.
- Undo/Reapply currently operates on the complete aggregated diff, not one hunk at a time.
- Authentication and public-Internet deployment are intentionally out of scope.

## Contributing

Please read [CONTRIBUTING.md](./CONTRIBUTING.md) before submitting a pull request. Bug reports and feature requests can be opened through the repository's Issue templates.

## License

Source code is available under the [MIT License](./LICENSE). Third-party components and optional local assets are covered by their own licenses and terms; see [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
