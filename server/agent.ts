// The review agent, built on Pi Durable. One durable conversation per PR: the guided review is its first run, and
// the side-panel chat continues in the same conversation, so the agent remembers everything it read.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { closeClaudeProcesses, getClaudeStatus } from "@earendil-works/pi-claude-code/src/claude-cli.ts";
import { claudeCodeEnv, createClaudeCodeProvider } from "@earendil-works/pi-claude-code/src/provider.ts";
import {
  type Conversation,
  type ConversationId,
  type ToolExecutionApi,
  createRegistry,
  defineDoc,
  defineExtension,
  defineTool,
  Harness,
  section,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { arr, int, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { chmodSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { finishedGuide, guideSummary, withLast } from "../shared/guide.ts";
import type { Guide, GuideState, GuideSummary, PrDetails } from "../shared/types.ts";
import { fileAt, prDetails, splitPatch } from "./gh.ts";

const ctx = BACKGROUND_CONTEXT;

/** Fires whenever a PR's guide state changes (started, finished, failed), for the inbox and auto-guide queue. */
export const guideEvents = new EventTarget();
const guideChanged = (key: string) => guideEvents.dispatchEvent(new CustomEvent("change", { detail: key }));

export const DATA_DIR = process.env.FOCUS_HOME ?? join(homedir(), ".focus");
export const MODEL = { provider: "claude-code", modelId: process.env.FOCUS_MODEL ?? "claude-opus-5-5" };
export const GUIDE_MARKER = "<guided-review-request>";
/** Diffs up to this size go straight into the first prompt; bigger ones are read file by file through tools. */
const INLINE_PATCH_LIMIT = 150_000;

// ---------------------------------------------------------------------------------------------------------------
// Durable state

/** Which conversation belongs to which PR. */
const ReviewIndex = defineDoc<{ prs: Record<string, number> }>({
  kind: "focus.index",
  version: 1,
  scope: "session",
  initial: () => ({ prs: {} }),
  checkpointWhen: () => true,
});

type PrDocValue = { key: string; repo: string; number: number; baseSha: string; headSha: string; guide: GuideState };

/** The PR a conversation reviews, and its guide. */
export const PrDoc = defineDoc<PrDocValue>({
  kind: "focus.pr",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ key: "", repo: "", number: 0, baseSha: "", headSha: "", guide: { status: "none" } }),
  checkpointWhen: () => true,
});

// ---------------------------------------------------------------------------------------------------------------
// Tools

async function prOf(api: ToolExecutionApi, context = ctx) {
  const doc = await api.snapshot(PrDoc, api.conversationId, context);
  if (!doc?.repo) throw new Error("This conversation is not attached to a PR.");
  return doc;
}

const text = (t: string) => ({ output: [{ type: "text" as const, text: t }] });

const listFiles = defineTool({
  name: "list_changed_files",
  description: "List the files this PR changes, with added/removed line counts.",
  parameters: obj({}),
  replay: "safe",
  execute: async (_args, api, context) => {
    const pr = await prOf(api, context);
    const details = await prDetails(pr.repo, pr.number);
    return text(details.files.map((f) => `${f.path} (+${f.additions} -${f.deletions})`).join("\n"));
  },
});

const fileDiff = defineTool({
  name: "file_diff",
  description: "Show the PR's unified diff for one changed file.",
  parameters: obj({ path: str({ description: "Path of a changed file, as list_changed_files prints it" }) }),
  replay: "safe",
  execute: async (args, api, context) => {
    const pr = await prOf(api, context);
    const patch = splitPatch((await prDetails(pr.repo, pr.number)).patch).get(args.path);
    if (!patch) throw new Error(`No diff for ${args.path}. Use list_changed_files for the exact paths.`);
    return text(patch.length > 60_000 ? `${patch.slice(0, 60_000)}\n… (diff truncated)` : patch);
  },
});

const readFile = defineTool({
  name: "read_file",
  description:
    "Read any file of the repository at the PR's head (after the change) or base (before it), with line numbers. " +
    "Use it for context around a change: callers, definitions, tests.",
  parameters: obj({
    path: str(),
    version: opt(oneOf(["head", "base"] as const, { description: "Default: head" })),
    start_line: opt(int({ minimum: 1 })),
    end_line: opt(int({ minimum: 1 })),
  }),
  replay: "safe",
  execute: async (args, api, context) => {
    const pr = await prOf(api, context);
    const sha = args.version === "base" ? pr.baseSha : pr.headSha;
    const content = await fileAt(pr.repo, sha, args.path);
    if (content === undefined) throw new Error(`${args.path} does not exist at ${args.version ?? "head"}.`);
    const lines = content.split("\n");
    const start = Math.max(1, args.start_line ?? 1);
    const end = Math.min(lines.length, args.end_line ?? start + 399);
    const body = lines
      .slice(start - 1, end)
      .map((line, i) => `${String(start + i).padStart(5)}  ${line}`)
      .join("\n");
    const more = end < lines.length ? `\n… ${lines.length - end} more lines (file has ${lines.length})` : "";
    return text(body + more);
  },
});

const concern = obj({
  severity: oneOf(["blocker", "major", "minor", "nit", "question"] as const),
  file: str(),
  line: opt(int({ minimum: 1, description: "Line in the new version of the file" })),
  comment: str({ description: "Markdown. What is wrong or unclear, and what to do about it." }),
});

const GuideSchema = obj({
  summary: str({ description: "Markdown, 2-5 sentences: what the PR does and why." }),
  risk: oneOf(["low", "medium", "high"] as const),
  riskReason: str({ description: "One sentence on why this risk level." }),
  steps: arr(
    obj({
      title: str({ description: "Short imperative title, e.g. 'Start with the new data model'" }),
      explanation: str({ description: "Markdown: what this part of the change does, how it connects to the previous steps, and what matters about it." }),
      files: arr(str(), { minItems: 1, description: "Changed files to read in this step, in reading order" }),
      checklist: arr(str(), { description: "Concrete things to verify while reading this step" }),
      concerns: arr(concern, { description: "Real problems or open questions found in this step's files; empty when none" }),
    }),
    { minItems: 1 },
  ),
  skippable: arr(obj({ file: str(), reason: str() }), {
    description: "Changed files not worth a close read: lockfiles, generated code, snapshots, pure renames",
  }),
});

const submitGuide = defineTool({
  name: "submit_guided_review",
  description:
    "Submit the finished guided review. Every changed file must appear in exactly one step or in `skippable`. " +
    "Call it once, at the end; if it reports a problem, fix it and call it again.",
  parameters: GuideSchema,
  execute: async (args, api, context) => {
    const pr = await prOf(api, context);
    const details = await prDetails(pr.repo, pr.number);
    const changed = new Set(details.files.map((f) => f.path));
    const mentioned = [...args.steps.flatMap((s) => s.files), ...args.skippable.map((s) => s.file)];
    const unknown = mentioned.filter((f) => !changed.has(f));
    const missing = [...changed].filter((f) => !mentioned.includes(f));
    if (unknown.length || missing.length) {
      const problems = [
        unknown.length ? `Not changed by this PR (check exact paths): ${unknown.join(", ")}` : "",
        missing.length ? `Changed but not placed in any step or skippable: ${missing.join(", ")}` : "",
      ].filter(Boolean);
      return { ...text(`Guide not saved.\n${problems.join("\n")}`), isError: true };
    }
    const guide = args as Guide;
    await api.commit(async (tx) => {
      const doc = await tx.doc(PrDoc, api.conversationId);
      doc.guide = { status: "ready", headSha: pr.headSha, guide, finishedAt: Date.now() };
    }, context);
    guideChanged(pr.key);
    return { ...text("Guide saved and shown to the reviewer."), control: { terminate: true } };
  },
});

const PREAMBLE = `You are a senior engineer preparing a *guided review* of a GitHub pull request for a human reviewer, and then answering their questions about it.

A guided review is a reading order: a short sequence of steps that walks the reviewer through the change the way its author would explain it at a whiteboard. Start where the change starts (new types, schemas, interfaces, config), follow the data or control flow through the logic, then the call sites, and end with tests. Group files that only make sense together. Small PRs may need one or two steps; do not pad.

For each step, explain what the code does and why, in plain words, naming the functions and types involved. The reviewer will read the diff right next to your explanation, so do not restate the diff line by line: tell them what to look for. Checklists hold concrete things to verify ("the migration is reversible", "\`retry\` is not called on 4xx"), never generic advice.

Report concerns only when you are reasonably confident or have a real question, with the exact file and the new-side line number. Use read_file to check callers, definitions, and tests before claiming something is broken. No praise, no filler.

When chatting afterwards, answer concisely, cite \`path:line\`, and use the tools to check code instead of guessing.

A message may start with a <code-selection path=… side=… start=… end=…> block: the reviewer selected those lines in the diff and is asking about exactly them. Answer about that code first; read the rest of the file or its callers with read_file when the answer depends on them.`;

const ReviewExtension = defineExtension({
  name: "pr-review",
  sections: [section("preamble", () => PREAMBLE, { tag: false })],
  tools: [listFiles, fileDiff, readFile, submitGuide],
});

// ---------------------------------------------------------------------------------------------------------------
// Harness

const models = createModels();
models.setProvider(createClaudeCodeProvider());
const registry = createRegistry();
registry.install(ReviewExtension);

process.umask(0o077);
mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
chmodSync(DATA_DIR, 0o700);

export const harness = await Harness.open(
  await openNodeSqliteStorage(join(DATA_DIR, "state.sqlite")),
  {
    models,
    registry,
    identity: { attribution: null },
    settings: { afterFailedRun: "continue" },
    onReport: (report) => console.error(`[pi-durable] ${report.kind}`, report.error ?? ""),
  },
  ctx,
);
for (const entry of readdirSync(DATA_DIR, { withFileTypes: true })) {
  if (entry.isFile()) chmodSync(join(DATA_DIR, entry.name), 0o600);
}

// Discover the account's Claude models in the background; requests work before it finishes.
void models.refresh({ providers: ["claude-code"] }).catch((error) => console.error("model refresh failed", error));

export async function claudeStatus() {
  const status = await getClaudeStatus(claudeCodeEnv());
  return { available: status.available, loggedIn: status.loggedIn, plan: status.plan, model: MODEL.modelId };
}

export async function conversationFor(key: string): Promise<Conversation | undefined> {
  const index = await harness.snapshot(ReviewIndex, ctx);
  const id = index?.prs[key];
  return id === undefined ? undefined : harness.conversation(id as unknown as ConversationId, ctx);
}

export async function prState(conversation: Conversation): Promise<PrDocValue | undefined> {
  return harness.snapshot(PrDoc, conversation.id, ctx);
}

export async function allGuides(): Promise<Record<string, GuideSummary>> {
  const index = await harness.snapshot(ReviewIndex, ctx);
  const out: Record<string, GuideSummary> = {};
  await Promise.all(
    Object.entries(index?.prs ?? {}).map(async ([key, id]) => {
      out[key] = guideSummary((await harness.snapshot(PrDoc, id as unknown as ConversationId, ctx))?.guide ?? { status: "none" });
    }),
  );
  return out;
}

async function ensureConversation(details: PrDetails): Promise<Conversation> {
  const existing = await conversationFor(details.key);
  if (existing) {
    // Keep the shas current so tools read the PR as it is now.
    await existing.commit(async (tx) => {
      const doc = await tx.doc(PrDoc, existing.id);
      doc.baseSha = details.baseSha;
      doc.headSha = details.headSha;
    }, ctx);
    return existing;
  }
  const conversation = await harness.createConversation(
    {
      ownership: { kind: "ownerless" },
      agent: { model: MODEL, thinkingLevel: "high" },
    },
    ctx,
  );
  await conversation.commit(async (tx) => {
    const doc = await tx.doc(PrDoc, conversation.id);
    Object.assign(doc, { key: details.key, repo: details.repo, number: details.number, baseSha: details.baseSha, headSha: details.headSha });
    (await tx.doc(ReviewIndex)).prs[details.key] = conversation.id as unknown as number;
  }, ctx);
  return conversation;
}

function prContext(details: PrDetails, includePatch: boolean): string {
  const body = details.body.trim() ? details.body.trim().slice(0, 8_000) : "(no description)";
  const files = details.files.map((f) => `- ${f.path} (+${f.additions} -${f.deletions})`).join("\n");
  const patch =
    includePatch && details.patch.length <= INLINE_PATCH_LIMIT
      ? `\n\n<diff>\n${details.patch}\n</diff>`
      : `\n\nThe full diff is ${Math.round(details.patch.length / 1000)} KB: read it file by file with file_diff.`;
  return `<pr repo="${details.repo}" number="${details.number}">
Title: ${details.title}
Author: ${details.author}
Branch: ${details.headRef} → ${details.baseRef}
Labels: ${details.labels.join(", ") || "none"}
Commits:
${details.commits.map((c) => `- ${c}`).join("\n")}

Description:
${body}

Changed files (${details.changedFiles}, +${details.additions} -${details.deletions}):
${files}${patch}
</pr>`;
}

/** Waits for a guide run to end, and records a failure when it ended without a submitted guide. */
async function settleGuide(conversation: Conversation, submissionId?: Parameters<Harness["submission"]>[0]) {
  try {
    if (submissionId !== undefined) {
      const submission = await harness.submission(submissionId, ctx);
      const settled = await submission?.wait(ctx);
      if (settled && settled.status !== "done") {
        await markFailed(conversation, `Run ended without an answer (${JSON.stringify(settled).slice(0, 200)})`);
        return;
      }
    }
    await conversation.waitForIdle(ctx);
    await markFailed(conversation, "The agent finished without submitting a guide. Ask it in the chat, or retry.");
  } catch (error) {
    await markFailed(conversation, error instanceof Error ? error.message : String(error));
  }
}

async function markFailed(conversation: Conversation, error: string) {
  await conversation.commit(async (tx) => {
    const doc = await tx.doc(PrDoc, conversation.id);
    if (doc.guide.status === "running") doc.guide = { status: "failed", headSha: doc.headSha, error, ...withLast(doc.guide.last) };
  }, ctx);
  guideChanged((await prState(conversation))?.key ?? "");
}

export async function startGuide(key: string, repo: string, number: number) {
  const details = await prDetails(repo, number, true);
  const conversation = await ensureConversation(details);
  const state = await prState(conversation);
  if (state?.guide.status === "running") return conversation;
  const rerun = state?.guide.status === "ready" || state?.guide.status === "failed";
  await conversation.commit(async (tx) => {
    const doc = await tx.doc(PrDoc, conversation.id);
    // Keep the previous guide until the new one is submitted, so a failed or stopped rerun loses nothing.
    doc.guide = { status: "running", headSha: details.headSha, startedAt: Date.now(), ...withLast(finishedGuide(doc.guide)) };
  }, ctx);
  guideChanged(key);
  const prompt = `${GUIDE_MARKER}
${rerun ? "Prepare the guided review again for the PR as it is now (it may have new commits)." : "Prepare a guided review of this pull request."} Read what you need, then call submit_guided_review.
</guided-review-request>

${prContext(details, true)}`;
  const submission = await conversation.submit(
    { type: "input", content: prompt, requestId: `guide:${details.headSha}:${Date.now()}` },
    ctx,
  );
  void settleGuide(conversation, submission.id);
  return conversation;
}

export async function chat(key: string, repo: string, number: number, message: string) {
  let conversation = await conversationFor(key);
  if (!conversation) conversation = await ensureConversation(await prDetails(repo, number));
  const empty = (await conversation.entries({}, 1, undefined, ctx)).items.length === 0;
  // A chat that starts before any guide still needs to know what PR it is about.
  const content = empty ? `${prContext(await prDetails(repo, number), false)}\n\n${message}` : message;
  await conversation.submit({ type: "input", content }, ctx);
  return conversation;
}

export async function abort(key: string) {
  const conversation = await conversationFor(key);
  if (!conversation) return;
  await conversation.abort(ctx);
  await markFailed(conversation, "Stopped.");
}

/** After a restart, re-attach the failure check to guides that were still running. */
export async function resumeGuides() {
  harness.resume();
  const index = await harness.snapshot(ReviewIndex, ctx);
  for (const id of Object.values(index?.prs ?? {})) {
    const conversation = await harness.conversation(id as unknown as ConversationId, ctx);
    if (conversation && (await prState(conversation))?.guide.status === "running") void settleGuide(conversation);
  }
}

export async function shutdown() {
  await harness.close(ctx);
  await closeClaudeProcesses();
}
