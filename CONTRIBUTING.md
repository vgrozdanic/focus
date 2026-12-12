# Contributing

## Set up

Install Node.js 24, pnpm 10, and project dependencies:

```bash
pnpm install
```

Run development servers:

```bash
make dev
```

## Check changes

Run all checks before opening pull request:

```bash
pnpm check
```

UI changes must include Playwright coverage that clicks new controls with mouse. Open generated screenshots under
`e2e/screenshots/` and inspect both dark and light themes where relevant.

Keep fixtures synthetic. Do not commit copied private repository data, personal data, tokens, credentials, or local
Focus state.

## Scope

Prefer focused changes. Reuse existing helpers and patterns. Explain user-visible intent and behavior in pull request
description.
