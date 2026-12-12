// A fake backend for UI tests: the real API's shapes, served from recorded fixtures, with a scripted agent instead of
// Claude and gh. Deterministic and fast; nothing leaves the machine. Test-only controls live under /__test.
import { serve } from "@hono/node-server";
import { type Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { readFileSync } from "node:fs";
import { finishedGuide, guideSummary, withLast } from "../shared/guide.ts";
import { autoGuideCandidates, existingWithoutGuide, stampRules } from "../shared/auto.ts";
import { computeInbox } from "../shared/inbox.ts";
import { type ChatItem, type IssueDetails, type IssueItem, type MentionedPr, type MyPr, type PrDiscussion, DEFAULT_SETTINGS, type Guide, type GuideState, type InvolvedPr, type PrGroup, type PrList, type ReviewView, type Seen, type Settings } from "../shared/types.ts";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));
const PR = fixture("pr");
const GUIDE: Guide = fixture("guide");
const CONTENTS: Record<string, unknown> = {
  "src/messages/normalize.ts": fixture("contents-normalizer"),
  "tests/messages/normalize.test.ts": fixture("contents-test"),
};
const KEY: string = PR.key;
/** The recorded PR's reviews and comments; writes from the UI change this copy (reset per test). */
let discussion: PrDiscussion = fixture("discussion");
/** Every write the UI sent to "GitHub", for assertions. */
let writes: { kind: string; [k: string]: unknown }[] = [];
const ME = { login: "octocat" };

// The PR list as the real prStore serves it; tests change it via /__test/prs to simulate a background poll.
let prList: PrList;
const prListeners = new Set<(changed: boolean) => void>();
// Local state the real server keeps in ~/.focus: seen marks, settings, first-seen times, other PRs' guides.
let seen: Seen = {};
let settings: Settings;
let firstSeen: Record<string, string> = {};
/** Guides of PRs other than the scripted one (only auto-guides create these). */
let otherGuides: Record<string, GuideState> = {};
const autoQueue: string[] = [];

/** Fixture times like "-2h" / "-20d" are offsets from now, so windows ("the last 14 days") hold in every test run. */
function relative<T>(value: T): T {
  return JSON.parse(JSON.stringify(value), (_k, v) => {
    const m = typeof v === "string" ? /^-(\d+)([hd])$/.exec(v) : null;
    return m ? new Date(Date.now() - Number(m[1]) * (m[2] === "h" ? 3_600_000 : 86_400_000)).toISOString() : v;
  });
}

let issueDetail: IssueDetails;

const resetPrs = () => {
  prList = {
    groups: fixture("prs").groups as PrGroup[],
    involved: fixture("involved") as InvolvedPr[],
    // Recorded from a real PR of yours; the approval, the comment and the second PR are synthetic.
    mine: fixture("mine") as MyPr[],
    // Real issues with times relative to now; the mentioned PR is synthetic.
    issues: relative(fixture("issues")) as IssueItem[],
    mentionedPrs: relative(fixture("mentioned-prs")) as MentionedPr[],
    fetchedAt: new Date().toISOString(),
    nextAt: new Date(Date.now() + 60_000).toISOString(),
    pollMs: 60_000,
  };
  firstSeen = Object.fromEntries(prList.groups.flatMap((g) => g.prs.map((pr) => [pr.key, ""])));
  seen = {};
  settings = structuredClone(DEFAULT_SETTINGS);
  discussion = fixture("discussion");
  writes = [];
  issueDetail = fixture("issue");
  otherGuides = {};
  autoQueue.length = 0;
};
resetPrs();

const defaultModel = () => settings.model ?? "claude-code/claude-opus-5-5";
type State = { model?: string; guide: GuideState; chat: ChatItem[]; busy: boolean; hold: boolean; queue: string[]; received: string[] };
let state: State;
let seq = 0;
const listeners = new Set<() => void>();
const changed = () => {
  listeners.forEach((l) => l());
  prListeners.forEach((l) => l(true));
};
const later = (ms: number, fn: () => void) => setTimeout(() => (fn(), changed()), ms);

/** `stale`: a guide written two days ago for an older commit. */
function reset(opts: { guide?: "none" | "ready" | "stale" | "running" | "failed" } = {}) {
  resetPrs();
  const guide = opts.guide ?? "ready";
  state = {
    model: guide === "none" ? undefined : defaultModel(),
    guide:
      guide === "ready"
        ? { status: "ready", headSha: PR.headSha, guide: GUIDE, finishedAt: Date.now() }
        : guide === "stale"
          ? { status: "ready", headSha: "0123456789abcdef0123456789abcdef01234567", guide: GUIDE, finishedAt: Date.now() - 2 * 86_400_000 }
        : guide === "running"
          ? { status: "running", headSha: PR.headSha, startedAt: Date.now() }
          : guide === "failed"
            ? { status: "failed", headSha: PR.headSha, error: "The agent finished without submitting a guide." }
            : { status: "none" },
    chat:
      guide === "ready" || guide === "stale"
        ? [
            { kind: "user", id: "g:0", text: "Prepare a guided review", hidden: true },
            { kind: "tool", id: "g:1", name: "read_file", args: { path: "src/messages/normalize.ts", start_line: 220, end_line: 320 }, status: "done", output: "  220  // context …" },
            { kind: "tool", id: "g:2", name: "submit_guided_review", args: {}, status: "done", output: "Guide saved." },
          ]
        : [],
    busy: guide === "running",
    hold: false,
    queue: [],
    received: [],
  };
  changed();
}
reset();

const view = (): ReviewView => ({ key: KEY, model: state.model, conversationId: state.model ? 1 : undefined, guide: state.guide, chat: state.chat, busy: state.busy });

/**
 * Guide state goes through the same check Pi Durable applies to every commit: strict JSON, no `undefined` values. A
 * value that would fail there fails here too (it once broke "Prepare guided review" for PRs without a guide).
 */
function strictJson(value: unknown, path = "guide"): void {
  if (value === undefined) throw new Error(`Value contains a non-JSON undefined at ${path}; expected strict JSON`);
  if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) strictJson(v, `${path}.${k}`);
}
function setGuide(guide: GuideState) {
  strictJson(guide);
  state.guide = guide;
}

/** The scripted agent: stream a short answer, then take the next queued message. */
function answer(text: string) {
  state.busy = true;
  const question = text.replace(/^<viewing[^\n]*\n/, "").replace(/^<code-selection[\s\S]*?<\/code-selection>\n/, "").trim();
  const id = `a:${++seq}`;
  later(150, () => state.chat.push({ kind: "assistant", id, text: "", streaming: true }));
  later(400, () => {
    const item = state.chat.find((c) => c.id === id);
    if (item?.kind === "assistant") item.text = "Looking at the selected code…";
  });
  later(800, () => {
    const item = state.chat.find((c) => c.id === id);
    if (item?.kind === "assistant") Object.assign(item, { text: `Mock answer to: **${question.split("\n")[0]}**`, streaming: false });
    if (state.hold) return; // stays busy until the test releases it
    finish();
  });
}

function finish() {
  state.busy = false;
  const next = state.queue.shift();
  if (next !== undefined) {
    const queued = state.chat.find((c) => c.kind === "user" && c.queued);
    if (queued?.kind === "user") delete queued.queued;
    answer(next);
  }
}

const app = new Hono();
const prKeyOf = (p: { owner: string; repo: string; number: string }) => `${p.owner}/${p.repo}#${p.number}`;

app.get("/api/status", (c) => c.json(fixture("status")));
const guides = () => ({
  [KEY]: guideSummary(state.guide),
  ...Object.fromEntries(Object.entries(otherGuides).map(([k, g]) => [k, guideSummary(g)])),
});
const prsBody = () => ({ ...prList, defaultModel: defaultModel(), guides: guides(), inbox: computeInbox(prList, guides(), seen, settings.inbox), autoQueued: [...autoQueue] });

/** The auto-guide runner, as in server/auto.ts: queue matching PRs, run up to maxConcurrent. */
function runAuto(extra: string[] = []) {
  for (const pr of autoGuideCandidates(prList.groups, firstSeen, guides(), settings)) if (!autoQueue.includes(pr.key)) autoQueue.push(pr.key);
  for (const key of extra) if (!autoQueue.includes(key)) autoQueue.push(key);
  while (autoQueue.length && Object.values(guides()).filter((g) => g.status === "running").length < settings.autoGuide.maxConcurrent) {
    startGuide(autoQueue.shift()!);
  }
  changed();
}

const prOf = (key: string) => prList.groups.flatMap((g) => g.prs).find((pr) => pr.key === key);

/** The scripted PR runs its scripted guide; any other PR just finishes after a moment (unless the agent is held). */
function startGuide(key: string) {
  if (key === KEY) return startScriptedGuide();
  otherGuides[key] = { status: "running", headSha: prOf(key)?.headSha ?? "", startedAt: Date.now() };
  const finish = () => {
    if (state.hold) return void setTimeout(finish, 200);
    otherGuides[key] = { status: "ready", headSha: prOf(key)?.headSha ?? "", guide: GUIDE, finishedAt: Date.now() };
    runAuto();
  };
  setTimeout(finish, 1200);
}
app.get("/api/prs", (c) => {
  if (c.req.query("refresh") === "1") prList = { ...prList, fetchedAt: new Date().toISOString(), error: undefined };
  return c.json(prsBody());
});
app.get("/api/prs/events", (c) =>
  streamSSE(c, async (stream) => {
    let closed = false;
    stream.onAbort(() => void (closed = true));
    const push = (changed: boolean) =>
      void (changed
        ? stream.writeSSE({ data: JSON.stringify(prsBody()) })
        : stream.writeSSE({ event: "checked", data: JSON.stringify({ fetchedAt: prList.fetchedAt, nextAt: prList.nextAt }) })
      ).catch(() => (closed = true));
    prListeners.add(push);
    while (!closed) await stream.sleep(1000);
    prListeners.delete(push);
  }),
);
app.post("/api/prs/:owner/:repo/:number/seen", async (c) => {
  const key = prKeyOf(c.req.param());
  const mark = await c.req.json<{ guide?: number; activity?: boolean; dismiss?: boolean }>();
  const entry = { ...seen[key] };
  if (mark.guide && mark.guide > (entry.guide ?? 0)) entry.guide = mark.guide;
  if (mark.activity) entry.activity = new Date().toISOString();
  if (mark.dismiss) entry.dismissed = new Date().toISOString();
  seen = { ...seen, [key]: entry };
  changed();
  return c.json({ ok: true });
});
app.get("/api/teams", (c) =>
  c.json([
    { key: "acme/runtime", name: "runtime" },
    { key: "acme/backend", name: "backend" },
    { key: "acme/reviewers", name: "reviewers" },
  ]),
);
app.get("/api/settings", (c) => c.json(settings));
app.put("/api/settings", async (c) => {
  settings = stampRules(settings, await c.req.json<Settings>());
  runAuto();
  prListeners.forEach((l) => l(true)); // the inbox depends on settings
  return c.json(settings);
});
app.post("/api/settings/backfill", async (c) => {
  const { group } = await c.req.json<{ group: string }>();
  const prs = existingWithoutGuide(prList.groups, guides(), settings, group);
  runAuto(prs.map((pr) => pr.key));
  return c.json({ queued: prs.length });
});
app.get("/api/prs/:owner/:repo/:number", (c) => (prKeyOf(c.req.param()) === KEY ? c.json(PR) : c.json({ error: "not in fixtures" }, 404)));
app.get("/api/prs/:owner/:repo/:number/discussion", (c) => (prKeyOf(c.req.param()) === KEY ? c.json(discussion) : c.json({ error: "not in fixtures" }, 404)));

// Writes. A body containing "FAIL" gets GitHub's validation error, to test error display.
const write = async (c: Context, kind: string, apply: (body: Record<string, any>) => void) => {
  const body = await c.req.json<Record<string, any>>();
  if (String(body.body ?? "").includes("FAIL")) return c.json({ error: "Validation Failed: pull_request_review_thread.line must be part of the diff" }, 500);
  writes.push({ kind, ...body, ...c.req.param() });
  apply(body);
  return c.json(discussion);
};
const now = () => new Date().toISOString();
let writeSeq = 0;
const newComment = (body: string) => ({ id: `w${++writeSeq}`, author: ME, body, createdAt: now(), url: "https://github.invalid/x" });
app.post("/api/prs/:owner/:repo/:number/comments", (c) =>
  write(c, "comment", (b) => discussion.timeline.push({ kind: "comment", ...newComment(b.body) })),
);
app.post("/api/prs/:owner/:repo/:number/reviews", (c) =>
  write(c, "review", (b) => {
    discussion.timeline.push({ kind: "review", state: b.event === "APPROVE" ? "APPROVED" : b.event === "REQUEST_CHANGES" ? "CHANGES_REQUESTED" : "COMMENTED", ...newComment(b.body ?? "") });
    if (b.event !== "COMMENT") {
      discussion.verdicts = discussion.verdicts.filter((v) => v.author.login !== ME.login);
      discussion.verdicts.push({ author: ME, state: b.event === "APPROVE" ? "APPROVED" : "CHANGES_REQUESTED", at: now(), url: "https://github.invalid/x" });
    }
  }),
);
app.post("/api/prs/:owner/:repo/:number/inline", (c) =>
  write(c, "inline", (b) =>
    discussion.threads.push({ id: `nt${++writeSeq}`, path: b.path, line: b.line, startLine: b.startLine, originalLine: b.line, side: b.side, resolved: false, outdated: false, comments: [newComment(b.body)] }),
  ),
);
app.post("/api/prs/:owner/:repo/:number/threads/:thread/reply", (c) =>
  write(c, "reply", (b) => discussion.threads.find((t) => t.id === c.req.param("thread"))?.comments.push(newComment(b.body))),
);
app.post("/api/prs/:owner/:repo/:number/threads/:thread/resolve", (c) =>
  write(c, "resolve", (b) => {
    const thread = discussion.threads.find((t) => t.id === c.req.param("thread"));
    if (thread) thread.resolved = b.resolved;
  }),
);
app.get("/api/issues/:owner/:repo/:number", (c) =>
  prKeyOf(c.req.param()) === issueDetail.key ? c.json(issueDetail) : c.json({ error: "not in fixtures" }, 404),
);
app.post("/api/issues/:owner/:repo/:number/comments", async (c) => {
  const { body } = await c.req.json<{ body: string }>();
  writes.push({ kind: "issue-comment", body, ...c.req.param() });
  issueDetail.comments.push(newComment(body));
  return c.json(issueDetail);
});
app.get("/__test/writes", (c) => c.json(writes));
app.get("/api/prs/:owner/:repo/:number/contents", (c) => {
  const body = CONTENTS[c.req.query("path") ?? ""];
  return body ? c.json(body) : c.json({ error: "not in fixtures" }, 404);
});
app.get("/api/reviews/:owner/:repo/:number", (c) => c.json(view()));
app.get("/api/reviews/:owner/:repo/:number/events", (c) =>
  streamSSE(c, async (stream) => {
    let closed = false;
    stream.onAbort(() => void (closed = true));
    const push = () => void stream.writeSSE({ data: JSON.stringify(view()) }).catch(() => (closed = true));
    listeners.add(push);
    push();
    while (!closed) await stream.sleep(1000);
    listeners.delete(push);
  }),
);
app.post("/api/reviews/:owner/:repo/:number/model", async (c) => {
  const { model, confirmed } = await c.req.json();
  if (state.busy || (state.model && !confirmed)) return c.json({ error: "Review changed or busy." }, 409);
  state.model = model;
  changed();
  return c.json({ ok: true });
});
app.post("/api/reviews/:owner/:repo/:number/guide", (c) => {
  startScriptedGuide();
  return c.json({ ok: true });
});
function startScriptedGuide() {
  state.model ??= defaultModel();
  setGuide({ status: "running", headSha: PR.headSha, startedAt: Date.now(), ...withLast(finishedGuide(state.guide)) });
  state.busy = true;
  state.chat.push({ kind: "user", id: `u:${++seq}`, text: "Prepare a guided review", hidden: true });
  const tool = `t:${++seq}`;
  state.chat.push({ kind: "tool", id: tool, name: "read_file", args: { path: "src/messages/normalize.ts" }, status: "running" });
  changed();
  later(500, () => {
    const t = state.chat.find((x) => x.id === tool);
    if (t?.kind === "tool") t.status = "done";
  });
  later(1200, () => {
    if (state.guide.status !== "running" || state.hold) return;
    state.chat.push({ kind: "tool", id: `t:${++seq}`, name: "submit_guided_review", args: {}, status: "done" });
    setGuide({ status: "ready", headSha: PR.headSha, guide: GUIDE, finishedAt: Date.now() });
    state.busy = false;
    setTimeout(runAuto);
  });
}
app.post("/api/reviews/:owner/:repo/:number/chat", async (c) => {
  const { text } = await c.req.json<{ text: string }>();
  state.model ??= defaultModel();
  state.received.push(text);
  if (state.busy) {
    state.queue.push(text);
    state.chat.push({ kind: "user", id: `u:${++seq}`, text, queued: true });
  } else {
    state.chat.push({ kind: "user", id: `u:${++seq}`, text });
    answer(text);
  }
  changed();
  return c.json({ ok: true });
});
app.post("/api/reviews/:owner/:repo/:number/abort", (c) => {
  state.busy = false;
  state.hold = false;
  state.queue = [];
  state.chat = state.chat.filter((x) => !(x.kind === "user" && x.queued));
  if (state.guide.status === "running") setGuide({ status: "failed", headSha: PR.headSha, error: "Stopped.", ...withLast(state.guide.last) });
  changed();
  return c.json({ ok: true });
});

// Test controls.
app.post("/__test/reset", async (c) => {
  reset(await c.req.json().catch(() => ({})));
  return c.json({ ok: true });
});
/** `hold: true` keeps the agent busy (as during a long run) until released with `hold: false`. */
app.post("/__test/busy", async (c) => {
  const { hold } = await c.req.json<{ hold: boolean }>();
  state.hold = hold;
  if (hold) state.busy = true;
  else finish();
  changed();
  return c.json({ ok: true });
});
/**
 * Simulates a background poll: `groups` replaces the list (pushed as a change), `error` makes the poll fail (the list is
 * kept), and `fetchedAt` alone is an unchanged poll (only the time is pushed).
 */
app.post("/__test/prs", async (c) => {
  const body = await c.req.json<{ groups?: PrGroup[]; involved?: InvolvedPr[]; mine?: MyPr[]; issues?: IssueItem[]; mentionedPrs?: MentionedPr[]; error?: string; fetchedAt?: string }>();
  // The page may not have opened its event stream yet: wait for it, so the push is not lost.
  for (let i = 0; i < 50 && prListeners.size === 0; i++) await new Promise((r) => setTimeout(r, 100));
  if (body.error) prList = { ...prList, error: body.error };
  else
    prList = {
      ...prList,
      groups: body.groups ?? prList.groups,
      involved: body.involved ?? prList.involved,
      mine: body.mine ?? prList.mine,
      issues: body.issues ? relative(body.issues) : prList.issues,
      mentionedPrs: body.mentionedPrs ? relative(body.mentionedPrs) : prList.mentionedPrs,
      error: undefined,
      fetchedAt: body.fetchedAt ?? new Date().toISOString(),
    };
  const now = new Date().toISOString();
  for (const g of prList.groups) for (const pr of g.prs) firstSeen[pr.key] ??= now;
  const isChange = [body.groups, body.involved, body.mine, body.issues, body.mentionedPrs, body.error].some((v) => v !== undefined);
  prListeners.forEach((l) => l(isChange));
  if (isChange) runAuto();
  return c.json({ ok: true });
});
app.get("/__test/received", (c) => c.json(state.received));

const port = Number(process.env.MOCK_PORT ?? 4850);
serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, () => console.log(`mock backend on http://127.0.0.1:${port}`));
