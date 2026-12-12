import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { streamSSE } from "hono/streaming";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import type { ReviewView } from "../shared/types.ts";
import * as agent from "./agent.ts";
import * as gh from "./gh.ts";
import { computeInbox } from "../shared/inbox.ts";
import { stampRules } from "../shared/auto.ts";
import type { Settings } from "../shared/types.ts";
import * as auto from "./auto.ts";
import { DATA_DIR, defaultModel, markSeen, seen, settings } from "./local.ts";
import { discoverModels } from "./models.ts";
import * as prStore from "./prStore.ts";
import { isTrustedLocalRequest } from "./security.ts";
import { toChat } from "./view.ts";

const ctx = BACKGROUND_CONTEXT;
const PORT = Number(process.env.FOCUS_PORT ?? 4848);
const app = new Hono();

app.use("*", async (c, next) => {
  if (
    !isTrustedLocalRequest(
      c.req.method,
      c.req.header("host"),
      c.req.header("origin"),
      c.req.header("content-type"),
    )
  )
    throw new HTTPException(403, { message: "Focus only accepts local requests." });
  await next();
});

const prKey = (owner: string, repo: string, number: string) => `${owner}/${repo}#${Number(number)}`;

app.onError((error, c) => {
  if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
  console.error(error);
  return c.json({ error: error.message }, 500);
});

function validModel(id: unknown) {
  return catalog.some((option) => option.id === id);
}

app.get("/api/status", async (c) => c.json({ viewer: await gh.viewer(), models: catalog }));

/** The list, every PR's guide state, the inbox computed from them, and the auto-guide queue. */
async function prsPayload(list = prStore.get()) {
  const guides = await agent.allGuides();
  return { ...list, defaultModel: defaultModel(), guides, inbox: computeInbox(list, guides, seen.get(), settings.get().inbox), autoQueued: auto.queued(), autoFailed: auto.failed() };
}

app.get("/api/prs", async (c) => {
  const list = c.req.query("refresh") === "1" ? await prStore.refresh() : await prStore.ready();
  return c.json(await prsPayload(list));
});

/**
 * Pushes the whole payload when the list, a guide or a seen mark changes (coalesced), and a small `checked` event with
 * the fetch times after a poll that found nothing new.
 */
app.get("/api/prs/events", (c) =>
  streamSSE(c, async (stream) => {
    let closed = false;
    let pending: ReturnType<typeof setTimeout> | undefined;
    stream.onAbort(() => void (closed = true));
    const push = () =>
      (pending ??= setTimeout(async () => {
        pending = undefined;
        if (!closed) await stream.writeSSE({ data: JSON.stringify(await prsPayload()) }).catch(() => (closed = true));
      }, 150));
    const unsubscribeList = prStore.subscribe((list, changed) => {
      if (changed) push();
      else void stream.writeSSE({ event: "checked", data: JSON.stringify({ fetchedAt: list.fetchedAt, nextAt: list.nextAt }) }).catch(() => (closed = true));
    });
    const unsubscribeSeen = seen.subscribe(push);
    // The inbox depends on settings too (which review requests count).
    const unsubscribeSettings = settings.subscribe(push);
    agent.guideEvents.addEventListener("change", push);
    auto.autoEvents.addEventListener("change", push);
    while (!closed) await stream.sleep(15_000).then(() => stream.writeSSE({ event: "ping", data: "" }).catch(() => (closed = true)));
    unsubscribeList();
    unsubscribeSeen();
    unsubscribeSettings();
    agent.guideEvents.removeEventListener("change", push);
    auto.autoEvents.removeEventListener("change", push);
  }),
);

/**
 * Marks a PR's guide (`guide`: its finishedAt) and/or its latest comments (`activity: true`) as seen; `dismiss: true`
 * is the inbox's "Mark as read".
 */
app.post("/api/prs/:owner/:repo/:number/seen", async (c) => {
  const { owner, repo, number } = c.req.param();
  markSeen(prKey(owner, repo, number), await c.req.json<{ guide?: number; activity?: boolean; dismiss?: boolean }>());
  return c.json({ ok: true });
});

// Writing to GitHub. Each returns the PR's refreshed discussion, so the page shows the result at once.
const discussionAfter = async (owner: string, repo: string, number: string, write: () => Promise<unknown>) => {
  await write();
  return gh.prDiscussion(`${owner}/${repo}`, Number(number), true);
};
const needText = (text: unknown) => {
  if (typeof text !== "string" || !text.trim()) throw new HTTPException(400, { message: "Write something first." });
  return text.trim();
};

app.post("/api/prs/:owner/:repo/:number/comments", async (c) => {
  const { owner, repo, number } = c.req.param();
  const { body } = await c.req.json<{ body: string }>();
  return c.json(await discussionAfter(owner, repo, number, () => gh.postComment(`${owner}/${repo}`, Number(number), needText(body))));
});

app.post("/api/prs/:owner/:repo/:number/reviews", async (c) => {
  const { owner, repo, number } = c.req.param();
  const { event, body = "", comments = [] } = await c.req.json<{ event: gh.ReviewEvent; body?: string; comments?: gh.InlineComment[] }>();
  if (!["APPROVE", "REQUEST_CHANGES", "COMMENT"].includes(event)) return c.json({ error: "Unknown review type" }, 400);
  // A comment-only review needs words or inline comments; changes requested always need an explanation.
  const text = event === "APPROVE" || (event === "COMMENT" && comments.length) ? body.trim() : needText(body);
  const details = await gh.prDetails(`${owner}/${repo}`, Number(number));
  return c.json(
    await discussionAfter(owner, repo, number, () => gh.postReview(details.repo, details.number, event, text, details.headSha, comments)),
  );
});

app.post("/api/prs/:owner/:repo/:number/inline", async (c) => {
  const { owner, repo, number } = c.req.param();
  const comment = await c.req.json<gh.InlineComment>();
  const details = await gh.prDetails(`${owner}/${repo}`, Number(number));
  return c.json(
    await discussionAfter(owner, repo, number, () =>
      gh.postInlineComment(details.repo, details.number, details.headSha, { ...comment, body: needText(comment.body) }),
    ),
  );
});

app.post("/api/prs/:owner/:repo/:number/threads/:thread/reply", async (c) => {
  const { owner, repo, number, thread } = c.req.param();
  const { body } = await c.req.json<{ body: string }>();
  return c.json(await discussionAfter(owner, repo, number, () => gh.replyToThread(thread, needText(body))));
});

app.post("/api/prs/:owner/:repo/:number/threads/:thread/resolve", async (c) => {
  const { owner, repo, number, thread } = c.req.param();
  const { resolved } = await c.req.json<{ resolved: boolean }>();
  return c.json(await discussionAfter(owner, repo, number, () => gh.resolveThread(thread, resolved)));
});

app.get("/api/issues/:owner/:repo/:number", async (c) => {
  const { owner, repo, number } = c.req.param();
  return c.json(await gh.issueDetails(`${owner}/${repo}`, Number(number)));
});
app.post("/api/issues/:owner/:repo/:number/comments", async (c) => {
  const { owner, repo, number } = c.req.param();
  const { body } = await c.req.json<{ body: string }>();
  await gh.postComment(`${owner}/${repo}`, Number(number), needText(body));
  return c.json(await gh.issueDetails(`${owner}/${repo}`, Number(number)));
});

app.get("/api/teams", async (c) => c.json([...(await gh.myTeams())].map(([key, name]) => ({ key, name }))));

app.get("/api/settings", (c) => c.json(settings.get()));
app.put("/api/settings", async (c) => {
  const next = await c.req.json<Settings>();
  if (next.model !== undefined && next.model !== settings.get().model && !validModel(next.model))
    return c.json({ error: "Model unavailable." }, 400);
  settings.set(stampRules(settings.get(), next));
  return c.json(settings.get());
});
/** Starts guides for the PRs already in a group that have none ("Run for existing PRs"). */
app.post("/api/settings/backfill", async (c) => {
  const { group } = await c.req.json<{ group: string }>();
  return c.json({ queued: await auto.backfill(group) });
});

app.get("/api/prs/:owner/:repo/:number", async (c) => {
  const { owner, repo, number } = c.req.param();
  return c.json(await gh.prDetails(`${owner}/${repo}`, Number(number), c.req.query("refresh") === "1"));
});

app.get("/api/prs/:owner/:repo/:number/discussion", async (c) => {
  const { owner, repo, number } = c.req.param();
  return c.json(await gh.prDiscussion(`${owner}/${repo}`, Number(number), c.req.query("refresh") === "1"));
});

/** A changed file's full contents on both sides of the diff, so the UI can expand the context around hunks. */
app.get("/api/prs/:owner/:repo/:number/contents", async (c) => {
  const { owner, repo, number } = c.req.param();
  const path = c.req.query("path");
  const oldPath = c.req.query("oldPath") ?? path;
  if (!path || !oldPath) return c.json({ error: "path is required" }, 400);
  const details = await gh.prDetails(`${owner}/${repo}`, Number(number));
  const [oldContents, newContents] = await Promise.all([
    gh.fileAt(details.repo, details.baseSha, oldPath),
    gh.fileAt(details.repo, details.headSha, path),
  ]);
  return c.json({ baseSha: details.baseSha, headSha: details.headSha, old: oldContents ?? null, new: newContents ?? null });
});

async function snapshot(key: string): Promise<ReviewView> {
  const conversation = await agent.conversationFor(key);
  if (!conversation) return { key, guide: { status: "none" }, chat: [], busy: false };
  const watch = await conversation.watch(ctx, { min: 200, max: 400 });
  const value = watch.value;
  await watch.stop();
  const pr = await agent.prState(conversation);
  return { key, conversationId: conversation.id, guide: pr?.guide ?? { status: "none" }, ...toChat(value) };
}

app.get("/api/reviews/:owner/:repo/:number", async (c) => {
  const { owner, repo, number } = c.req.param();
  return c.json(await snapshot(prKey(owner, repo, number)));
});

/** Live view of one PR's review: a full ReviewView on every commit that touches its conversation (throttled). */
app.get("/api/reviews/:owner/:repo/:number/events", (c) => {
  const { owner, repo, number } = c.req.param();
  const key = prKey(owner, repo, number);
  return streamSSE(c, async (stream) => {
    let closed = false;
    stream.onAbort(() => void (closed = true));
    // The conversation may not exist yet: poll for it cheaply until the first guide or chat creates it.
    let conversation = await agent.conversationFor(key);
    await stream.writeSSE({ data: JSON.stringify(await snapshot(key)) });
    while (!conversation && !closed) {
      await stream.sleep(1000);
      conversation = await agent.conversationFor(key);
    }
    if (closed || !conversation) return;
    const watch = await conversation.watch(ctx, { min: 200, max: 400 });
    let pending: ReturnType<typeof setTimeout> | undefined;
    let latest = watch.value;
    const flush = async () => {
      pending = undefined;
      if (closed) return;
      const pr = await agent.prState(conversation!);
      const view: ReviewView = { key, conversationId: conversation!.id, guide: pr?.guide ?? { status: "none" }, ...toChat(latest) };
      await stream.writeSSE({ data: JSON.stringify(view) }).catch(() => (closed = true));
    };
    await flush();
    watch.start(async (call) => {
      if (call.kind !== "value") return;
      latest = call.value;
      pending ??= setTimeout(flush, 80);
    });
    // Guide doc changes from our own commits (e.g. marking a run failed) may not touch the transcript.
    const docWatch = await agent.harness.watchDoc(agent.PrDoc, conversation.id, ctx);
    docWatch?.start(async () => void (pending ??= setTimeout(flush, 80)));
    while (!closed) await stream.sleep(15_000).then(() => stream.writeSSE({ event: "ping", data: "" }).catch(() => (closed = true)));
    await watch.stop();
    await docWatch?.stop();
  });
});

app.post("/api/reviews/:owner/:repo/:number/model", async (c) => {
  const { owner, repo, number } = c.req.param();
  const { model, confirmed } = await c.req.json<{ model: string; confirmed?: boolean }>();
  if (!validModel(model)) return c.json({ error: "Model unavailable." }, 400);
  if (!(await agent.switchModel(`${owner}/${repo}`, Number(number), model, confirmed === true)))
    return c.json({ error: "Review changed or busy. Wait for it to finish and try again." }, 409);
  return c.json({ ok: true });
});

app.post("/api/reviews/:owner/:repo/:number/guide", async (c) => {
  const { owner, repo, number } = c.req.param();
  await agent.startGuide(prKey(owner, repo, number), `${owner}/${repo}`, Number(number));
  return c.json({ ok: true });
});

app.post("/api/reviews/:owner/:repo/:number/chat", async (c) => {
  const { owner, repo, number } = c.req.param();
  const { text } = await c.req.json<{ text: string }>();
  if (!text?.trim()) return c.json({ error: "Empty message" }, 400);
  await agent.chat(prKey(owner, repo, number), `${owner}/${repo}`, Number(number), text.trim());
  return c.json({ ok: true });
});

app.post("/api/reviews/:owner/:repo/:number/abort", async (c) => {
  const { owner, repo, number } = c.req.param();
  await agent.abort(prKey(owner, repo, number));
  return c.json({ ok: true });
});

const production = process.env.NODE_ENV === "production";
if (production && existsSync("dist")) {
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("*", serveStatic({ path: "./dist/index.html" }));
}

// First run with the inbox: guides written before it existed were already seen, so they don't all land in the inbox.
if (!seen.existed) {
  const guides = await agent.allGuides();
  seen.set(Object.fromEntries(Object.entries(guides).flatMap(([key, g]) => (g.finishedAt ? [[key, { guide: g.finishedAt }]] : []))));
}
prStore.start(DATA_DIR);
const catalog = await discoverModels();
auto.start();
await agent.resumeGuides();
serve({ fetch: app.fetch, port: PORT, hostname: "127.0.0.1" }, () => {
  const url = production ? `http://127.0.0.1:${PORT}` : "http://127.0.0.1:5173";
  console.log(`Focus: ${url}  (state in ${DATA_DIR})`);
  if (production && process.env.FOCUS_NO_OPEN !== "1") openAppWindow(url);
});

/** Opens a chromeless Chrome app window like Ultimate does, falling back to the default browser. */
function openAppWindow(url: string) {
  const chrome = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium", "/Applications/Arc.app/Contents/MacOS/Arc"].find(existsSync);
  const [command, args] = chrome
    ? [chrome, [`--app=${url}`, "--new-window"]]
    : process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  const child = spawn(command, args, { detached: true, stdio: "ignore" });
  child.on("error", (error) => console.error(`Could not open Focus: ${error.message}`));
  child.unref();
}

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, async () => {
    if (stopping) process.exit(1);
    stopping = true;
    prStore.stop();
    await agent.shutdown().catch(() => {});
    process.exit(0);
  });
