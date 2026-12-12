// Automatic guided reviews: after every poll, settings change and finished guide, start guides for PRs that match an
// enabled rule (see shared/auto.ts), at most `maxConcurrent` at a time. Failures are not retried automatically.
import { autoGuideCandidates, existingWithoutGuide } from "../shared/auto.ts";
import type { PrSummary } from "../shared/types.ts";
import * as agent from "./agent.ts";
import { settings } from "./local.ts";
import * as prStore from "./prStore.ts";

const queue = new Map<string, PrSummary>();
/** PRs whose guide could not even start (GitHub or storage error), with why. Cleared when one starts. */
const failures = new Map<string, string>();
/** Fires when the queue or the failures change, so open windows show progress at once. */
export const autoEvents = new EventTarget();
const changed = () => autoEvents.dispatchEvent(new Event("change"));
/** `key@headSha` started by this process, so a slow state update never starts the same guide twice. */
const started = new Set<string>();
let pumping = false;

export function start() {
  prStore.subscribe((_list, changed) => changed && void evaluate());
  settings.subscribe(() => void evaluate());
  agent.guideEvents.addEventListener("change", () => void pump());
  void evaluate();
}

async function evaluate() {
  const list = prStore.get();
  if (!list.fetchedAt) return;
  const guides = await agent.allGuides();
  for (const pr of autoGuideCandidates(list.groups, prStore.getFirstSeen(), guides, settings.get())) enqueue(pr);
  await pump();
}

/** "Run for existing PRs" on a rule: queue the group's PRs that have no guide yet. */
export async function backfill(groupKey: string) {
  const guides = await agent.allGuides();
  const prs = existingWithoutGuide(prStore.get().groups, guides, settings.get(), groupKey);
  prs.forEach(enqueue);
  // Answer right away; starting each guide fetches the PR first, which takes seconds. Progress arrives as events.
  void pump();
  return prs.length;
}

function enqueue(pr: PrSummary) {
  if (started.has(`${pr.key}@${pr.headSha}`) || queue.has(pr.key)) return;
  queue.set(pr.key, pr);
  failures.delete(pr.key);
  changed();
}

export const queued = () => [...queue.keys()];
export const failed = () => Object.fromEntries(failures);

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (queue.size) {
      const guides = await agent.allGuides();
      const running = Object.values(guides).filter((g) => g.status === "running").length;
      if (running >= settings.get().autoGuide.maxConcurrent) return;
      const [key, pr] = queue.entries().next().value!;
      queue.delete(key);
      started.add(`${pr.key}@${pr.headSha}`);
      changed();
      console.log(`auto-guide: starting ${key}`);
      try {
        await agent.startGuide(key, pr.repo, pr.number);
      } catch (error) {
        // Keep it visible instead of only logging it: the UI shows these next to the rule.
        console.error(`auto-guide ${key}:`, (error as Error).message);
        failures.set(key, (error as Error).message.split("\n")[0]);
        started.delete(`${pr.key}@${pr.headSha}`);
        changed();
      }
    }
  } finally {
    pumping = false;
  }
}
