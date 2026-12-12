# Security

## Report vulnerability

Do not open public issue for security vulnerability. Use GitHub private vulnerability reporting for this repository.
Include affected version, reproduction steps, impact, and suggested mitigation when known.

## Security model

Focus is local single-user application. It binds to `127.0.0.1`, rejects non-local hosts and browser origins, and has
no remote authentication layer. Do not expose its port to a network or place it behind public reverse proxy.

Focus delegates authentication to GitHub CLI and Claude CLI. It stores review metadata and conversations under
`~/.focus`, but does not copy CLI auth tokens into its own files.

Treat pull request descriptions, diffs, comments, file contents, and links as untrusted input. Never add shell-based
command construction for GitHub values. Keep GitHub writes explicit and user initiated.
