// The review-request list, kept on disk and refreshed in the background.
//
// - One poller on the server (every FOCUS_POLL_MS, default 1 min) instead of every window polling GitHub.
// - The last list is saved to `<FOCUS_HOME>/prs.json`, so a restart shows it at once and refreshes behind it.
// - Refreshes are coalesced: a manual refresh during a poll waits for that poll instead of starting another.
// - Listeners get the full list only when it changed; otherwise just the new fetch time.
// - Cached PR details are dropped only for PRs whose head or updatedAt moved.
import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PrGroup, PrList, PrSummary } from "../shared/types.ts";
import * as gh from "./gh.ts";

export const POLL_MS = Number(process.env.FOCUS_POLL_MS ?? 60_000);

let file = "";
let current: PrList = { groups: [], pollMs: POLL_MS };
/** When each listed PR first showed up in a poll: auto-guide rules only act on PRs that arrive after they are on. */
let firstSeen: Record<string, string> = {};
let inflight: Promise<PrList> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
type Listener = (list: PrList, changed: boolean) => void;
const listeners = new Set<Listener>();

/** Loads the saved list (if any) and starts polling. */
export function start(dataDir: string) {
  file = join(dataDir, "prs.json");
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as PrList & { firstSeen?: Record<string, string> };
    if (Array.isArray(saved.groups)) current = { groups: saved.groups, involved: saved.involved, mine: saved.mine, issues: saved.issues, mentionedPrs: saved.mentionedPrs, fetchedAt: saved.fetchedAt, pollMs: POLL_MS };
    // Before first-seen times were recorded, every PR on disk counts as already there.
    firstSeen = saved.firstSeen ?? Object.fromEntries(saved.groups.flatMap((g) => g.prs.map((pr) => [pr.key, ""])));
  } catch {}
  void refresh();
}

export function stop() {
  clearTimeout(timer);
  timer = undefined;
  file = "";
}

export const get = () => current;
export const getFirstSeen = () => firstSeen;

/** Waits for the first fetch only when nothing was saved yet. */
export const ready = () => (current.fetchedAt ? Promise.resolve(current) : (inflight ?? refresh()));

export function subscribe(listener: Listener) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Fetches the list now, or joins the fetch already in flight. */
export function refresh(): Promise<PrList> {
  // Every fetch, manual or not, restarts the clock: the next poll is always POLL_MS after the last one.
  inflight ??= fetchList().finally(() => {
    inflight = undefined;
    if (!file) return;
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), POLL_MS);
    timer.unref();
  });
  return inflight;
}

const prsOf = (groups: PrGroup[]) => new Map(groups.flatMap((g) => g.prs.map((pr) => [pr.key, pr] as const)));
const version = (pr: PrSummary) => `${pr.headSha}@${pr.updatedAt}`;

async function fetchList(): Promise<PrList> {
  const previous = current;
  let next: PrList;
  try {
    const [groups, involved, mine, extra] = await Promise.all([
      gh.reviewRequests(true),
      // The inbox needs these; if one fails, keep its last answer rather than fail the whole poll.
      gh.involvedPrs().catch((error) => (console.error("involved PRs:", error.message), previous.involved)),
      gh.myPrs().catch((error) => (console.error("my PRs:", error.message), previous.mine)),
      gh
        .issuesAndMentions()
        .catch((error) => (console.error("issues and mentions:", error.message), { issues: previous.issues, mentionedPrs: previous.mentionedPrs })),
    ]);
    next = { groups, involved, mine, issues: extra.issues, mentionedPrs: extra.mentionedPrs, fetchedAt: new Date().toISOString(), nextAt: nextPoll(), pollMs: POLL_MS };
  } catch (error) {
    // Keep showing the last good list; just report the failure.
    next = { ...previous, error: (error as Error).message.split("\n")[0], nextAt: nextPoll() };
    current = next;
    notify(previous.error !== next.error);
    return next;
  }

  const before = prsOf(previous.groups);
  for (const [key, pr] of prsOf(next.groups)) {
    const old = before.get(key);
    if (old && version(old) !== version(pr)) gh.forgetDetails(pr.repo, pr.number);
  }
  const now = new Date().toISOString();
  const listed = prsOf(next.groups);
  firstSeen = Object.fromEntries([...listed.keys()].map((key) => [key, firstSeen[key] ?? now]));
  const changed =
    JSON.stringify([previous.groups, previous.involved, previous.mine, previous.issues, previous.mentionedPrs]) !==
      JSON.stringify([next.groups, next.involved, next.mine, next.issues, next.mentionedPrs]) || previous.error !== undefined;
  current = next;
  save();
  notify(changed);
  return next;
}

const nextPoll = () => new Date(Date.now() + POLL_MS).toISOString();

function notify(changed: boolean) {
  for (const listener of listeners) listener(current, changed);
}

function save() {
  if (!file) return;
  try {
    const { groups, involved, mine, issues, mentionedPrs, fetchedAt } = current;
    const temporary = `${file}.tmp`;
    writeFileSync(temporary, JSON.stringify({ groups, involved, mine, issues, mentionedPrs, fetchedAt, firstSeen }), { mode: 0o600 });
    chmodSync(temporary, 0o600);
    renameSync(temporary, file);
  } catch (error) {
    console.error("Could not save the PR list:", error);
  }
}
