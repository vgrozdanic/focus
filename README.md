# Focus

Focus is a local inbox for GitHub pull requests and issues. See who needs a reply, then open a PR and follow the
change from implementation to tests. Your selected model suggests a reading order and shows what to check beside the diff.

[Set up with an agent](#set-up-with-an-agent) · [Set up manually](#set-up-manually) · [Configuration](#configuration)

![Guided review of a sample parser change, with a checklist and a concern on line 275](docs/screenshots/guided-review.png)

## Set up with an agent

Paste this prompt into a coding agent that can run commands on your machine:

```text
Set up Focus locally from https://github.com/vgrozdanic/focus.git

Check for Git, Node.js 24+, pnpm 10, GitHub CLI (gh), and at least one of
Claude Code (claude), Codex (codex), or Pi (pi). Ask before installing system
tools. Check gh auth status without displaying its output.
If login or GitHub read:org access is missing,
pause and tell me which command to run. Never ask for tokens or print credentials.

Reuse an existing checkout or clone into a new directory. Read README.md.
Run pnpm install --frozen-lockfile from the repo root. If port 4848 is busy,
set FOCUS_PORT to a free port. Leave other processes alone. Run pnpm start.
Verify the app loads on 127.0.0.1 and /api/status returns a viewer and
a nonempty models list. Don't print account details, start a guided review,
or post anything to GitHub. Leave Focus running and tell me the URL and
how to shut it down.
```

## Set up manually

Install Git, Node.js 24 or newer, pnpm 10, [GitHub CLI](https://cli.github.com/) and
one of [Claude Code](https://docs.anthropic.com/en/docs/claude-code), Codex or Pi. Focus uses your existing CLI sessions.
You don't need a GitHub App or a separate API key.

If you haven't signed in yet, run:

```bash
gh auth login -s read:org
claude auth login  # or use codex login or pi auth login <provider>
```

Already signed in but missing team access? Run `gh auth refresh -s read:org`.

```bash
git clone https://github.com/vgrozdanic/focus.git
cd focus
pnpm install --frozen-lockfile
pnpm start
```

Focus builds the app and opens <http://127.0.0.1:4848>. Press `Ctrl+C` in the terminal to shut it down.

## Choose a model

Focus looks for signed-in Claude Code, Codex and Pi CLIs on `PATH` at startup. Restart Focus after installing or
signing in. Choose **Settings → Assistant → Default model** for new conversations, including automatic guides.
Focus keeps existing PRs on their original model. To switch, use the picker in the PR header while the agent is idle.
After you confirm, future runs share the PR and conversation history with the selected model.

## Review a pull request

The inbox shows why each item needs your attention: a review request for you or your team, an update on your PR,
a reply, an assignment or a mention. Filter by repository or press `?` to see keyboard shortcuts.

![Sample inbox showing review requests, an approval, a reply and assigned issues](docs/screenshots/inbox.png)

1. Open a PR. Choose **Files** to browse the diff or **Prepare guided review** to get a reading order.
2. Select **Start reading** to follow the guide. Ask about specific lines and mark files **Viewed** as you go.
3. Add pending inline comments and submit them together as one GitHub review. Focus never merges PRs.

Both screenshots use fictional repositories, accounts and code from [test fixtures](e2e/fixtures/).

## Configuration

Set environment variables before starting Focus. For example, `FOCUS_PORT=4949 pnpm start` changes the local port.

| Variable | Default | Purpose |
| --- | --- | --- |
| `FOCUS_MODEL` | `claude-opus-5-5` | Initial Claude model until you save a default in Settings |
| `FOCUS_PORT` | `4848` | API and production web port |
| `FOCUS_HOME` | `~/.focus` | Local state directory |
| `FOCUS_NO_OPEN` | unset | Set to `1` to skip opening a browser |
| `FOCUS_POLL_MS` | `60000` | GitHub refresh interval in milliseconds |
| `FOCUS_WEB_PORT` | `5173` | Vite port during development |

## Data and security

Focus binds to `127.0.0.1` and rejects non-local hosts and browser origins. Don't expose it through a public interface
or reverse proxy. Treat `~/.focus` as private: it can contain repository metadata, PR content and conversations.
Focus restricts access to the current user where Unix permissions are available. It doesn't copy CLI tokens into its settings.

Focus talks to GitHub through `gh`. Guides and chat send PR content to the selected model through its CLI.
The review agent can read repository files but has no tools to write to GitHub. You decide which comments and reviews to post.

See [SECURITY.md](SECURITY.md) to report a security issue.

## Development

Run `pnpm dev` to start the API and the Vite dev server. Open <http://127.0.0.1:5173>.
Run `pnpm check` for type checks, server tests and Playwright tests. Tests don't call GitHub or Claude.
See [CONTRIBUTING.md](CONTRIBUTING.md).

## Acknowledgements

Focus uses [Pi Durable](https://earendil.com/posts/pi-durable/) and
[`pi-claude-code`](https://github.com/earendil-works/pi-claude-code). [Ultimate](https://github.com/HazAT/ultimate)
inspired the local setup.

## License

[MIT](LICENSE)
