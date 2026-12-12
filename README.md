# Focus

Focus is a local workspace for GitHub work that needs your attention. It collects review requests, active discussions,
your pull requests, issues, and mentions. It also prepares guided pull request reviews with Claude Code, Codex or Pi.

Focus runs on your machine and uses your existing CLI sessions. It does not require a GitHub App,
server account, or API token in configuration.

## Features

- Group review requests by personal and team assignment.
- Track replies, mentions, approvals, change requests, and CI state.
- Prepare a guided reading order for each pull request.
- Browse diffs, mark files viewed, and ask about selected lines.
- Post comments, inline comments, and reviews through `gh`.
- Keep conversations and settings in local storage.

Focus does not merge pull requests.

## Requirements

- Node.js 24 or newer
- pnpm 10
- [GitHub CLI](https://cli.github.com/) authenticated with `read:org`
- One of [Claude Code](https://docs.anthropic.com/en/docs/claude-code), Codex or Pi authenticated locally

```bash
gh auth login
claude auth login  # or use codex login or pi auth login <provider>
```

If `gh` is already authenticated without organization access, run:

```bash
gh auth refresh -s read:org
```

## Run

```bash
pnpm install
make run
```

Focus builds the web app, serves it at <http://127.0.0.1:4848>, and opens a browser window.

For development:

```bash
make dev
```

This starts the API server with file watching and Vite at <http://127.0.0.1:5173>.

## Choose a model

Focus looks for signed-in Claude Code, Codex and Pi CLIs on `PATH` at startup. Restart Focus after installing or
signing in. Choose **Settings → Assistant → Default model** for new conversations, including automatic guides.
Focus keeps existing PRs on their original model. To switch, use the picker in the PR header while the agent is idle.
After you confirm, future runs share the PR and conversation history with the selected model.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `FOCUS_MODEL` | `claude-opus-5-5` | Initial Claude model until you save a default in Settings |
| `FOCUS_PORT` | `4848` | Local API and production web port |
| `FOCUS_HOME` | `~/.focus` | Local state directory |
| `FOCUS_NO_OPEN` | unset | Set to `1` to avoid opening a browser |
| `FOCUS_POLL_MS` | `60000` | GitHub refresh interval in milliseconds |
| `FOCUS_WEB_PORT` | `5173` | Vite port during development |

## Data and security

Focus binds only to `127.0.0.1` and rejects non-local hosts and browser origins. Do not expose it through a public
interface or reverse proxy.

Local state lives in `~/.focus`. It can contain private repository metadata, pull request content, and assistant
conversations. Focus restricts that directory to the current user where the operating system supports Unix file
permissions.

Focus talks to GitHub through `gh`. Guides and chat send PR content to the selected model through its CLI.
Focus does not store CLI tokens in its repository or settings files.

Pull request content is untrusted input. The review agent can read repository files and submit a guide, but it does not
receive tools that write to GitHub. User-initiated comment and review actions are sent directly through `gh`.

See [SECURITY.md](SECURITY.md) for reporting instructions.

## Development

```bash
pnpm install
pnpm check
```

`pnpm check` runs TypeScript checks, server tests, and Playwright tests against a local fake backend. The test suite does
not call GitHub or live models.

Key modules:

- `server/gh.ts` wraps GitHub CLI reads and writes.
- `server/agent.ts` owns durable conversations and guided reviews.
- `server/models.ts` discovers and runs local model CLIs.
- `server/prStore.ts` polls and caches GitHub work.
- `shared/` contains rules shared by server and test backend.
- `web/` contains React interface.
- `e2e/` contains synthetic fixtures and browser tests.

See [CONTRIBUTING.md](CONTRIBUTING.md) before sending a change.

## Acknowledgements

Focus uses [Pi Durable](https://earendil.com/posts/pi-durable/) and
[`pi-claude-code`](https://github.com/earendil-works/pi-claude-code). Its local run model was inspired by
[Ultimate](https://github.com/HazAT/ultimate).

## License

[MIT](LICENSE)
