# Focus

Local guided-review app: Pi Durable + Claude CLI (`server/agent.ts`), `gh` (`server/gh.ts`), React UI (`web/src`).
See README.md for how it runs.

## Gotchas

- Pi Durable state is **strict JSON**: a key set to `undefined` makes the whole commit fail ("non-JSON undefined").
  Leave optional fields out (`...(x ? { x } : {})`, see `withLast` in `shared/guide.ts`). The mock's `setGuide`
  checks the same, so e2e catches it; it once broke "Prepare guided review" for every PR without a guide.
- The mock mirrors the server's logic by importing it from `shared/`; behaviour that lives only in `server/` (durable
  storage, `gh` calls) is not covered by e2e. Smoke-test those against the real server on a spare port with a scratch
  `FOCUS_HOME` (and `FOCUS_MODEL=no-such-model` to exercise guide starts without spending Claude usage).

## Testing UI changes (required before saying a change works)

- `pnpm typecheck`, then `pnpm test:e2e`. The suite runs against `e2e/mock-server.ts`, a fake backend serving
  recorded fixtures (`e2e/fixtures/`) with a scripted agent: no `gh`, no Claude tokens, ~45 s.
- Every new control gets a spec that **clicks it with the mouse** (not only a keyboard path), and asserts what the
  user would see. Keyboard-only tests once hid that the ask box's buttons and gutter `+` were broken for clicks.
- Call `shot(page, "name")` at each meaningful state, then **open the PNGs in `e2e/screenshots/<spec>/`** and look at
  them: plural/copy mistakes, raw markdown, overlap and clipping only show up there.
- Test busy states too (`holdAgent(true)` keeps the scripted agent busy): inputs sent mid-run are queued in Pi
  Durable's `pi.inbox` and must still show up at once.
- Give icon-only controls a `<Tooltip>` (it names them for tests and screen readers); a control with visible text
  keeps its text as its name.
- Port map: real app 4848 (`pnpm start`), dev Vite 5173; mock backend 4850 + Vite 5175 for tests. Don't kill a
  server you didn't start; the user often has `pnpm start` running.

## Design rules (keep the UI looking like a tool, not like AI made it)

Modeled on Google's Critique, GitHub and Linear: simplicity first, minimal chrome, keyboard-first.

- **Colour:** neutral greys carry everything. `brand` (a quiet blue) is only for focus, selection and links.
  Red/green/amber only where they mean something (deletions/blocking, approvals/additions, warnings). No purple, no
  gradients, no tinted pills.
- **Primary actions** use `btn btn-primary` (foreground on background); everything else `btn` / `btn btn-sm`.
  One primary button per view.
- **Status** is coloured text with a dot (`status` class), not a filled badge. Counts are plain numbers.
- **Type:** system font, 13px base. Section titles use `section-title` (sentence case, semibold): never
  uppercase-with-tracking. Code and paths in the mono font.
- **No sparkles, no emoji, no "AI" in labels.** The assistant is a feature, not the brand: "Ask", "Prepare guided
  review", "Guide ready".
- **Structure with dividers and whitespace**, not boxes inside boxes. Radius 6px max.
- **Copy:** short, literal, sentence case; say what happens ("posted when you submit your review").
- **Review flow:** per-file Viewed marks (reset when the file changes), pending comments submitted as one review,
  and every frequent action has a key (`?` lists them). New shortcuts go in `Palette.tsx`'s list.
- Check both themes: `e2e/theme.spec.ts` takes light-mode screenshots; the rest run dark.
