// The inbox: the few PRs that need you now. Shared by the server and the test backend so both compute it the same way.
import { DEFAULT_SETTINGS, type GuideSummary, type InboxItem, type InboxReason, type IssueSummary, type PrList, type PrSummary, type Seen, type Settings } from "./types.ts";

/** Issues and mentions older than this never enter the inbox: long-assigned backlogs would bury what is new. */
export const ISSUE_WINDOW_DAYS = 14;

/**
 * A PR is in the inbox when (each is a "reason", and the PR shows once with all of them):
 * - your review was requested from you personally (until you review it, which removes the request on GitHub), or
 *   from one of the teams picked in Settings (until you open it or mark it read; a later update brings it back). A
 *   request from any other team, or a personal one with personal requests off, comes in only once it has a guide.
 *   Draft PRs are left out of both this and guide news until they are marked ready;
 * - it has a finished guided review you have not opened yet (not on drafts);
 * - someone (not a bot) commented or reviewed after your own latest comment or review, and after you last opened it;
 * - on your own PRs: someone commented, approved, or asked for changes since your last word and your last visit;
 * - an issue was assigned to you, or someone (not a bot) @-mentioned you on an issue or a PR, after your last word and
 *   visit, and within the last ISSUE_WINDOW_DAYS; on assigned issues, new comments count too.
 * "Mark as read" (`dismissed`) hides every reason up to that moment; anything newer brings the PR back.
 */
export function computeInbox(
  list: Pick<PrList, "groups" | "involved" | "mine" | "issues" | "mentionedPrs">,
  guides: Record<string, GuideSummary>,
  seen: Seen,
  inbox: Settings["inbox"] = DEFAULT_SETTINGS.inbox,
  now = Date.now(),
): InboxItem[] {
  const cutoff = new Date(now - ISSUE_WINDOW_DAYS * 86_400_000).toISOString();
  const open = new Map<string, PrSummary>();
  for (const g of list.groups) for (const pr of g.prs) open.set(pr.key, pr);
  for (const inv of list.involved ?? []) if (!open.has(inv.pr.key)) open.set(inv.pr.key, inv.pr);
  for (const my of list.mine ?? []) if (!open.has(my.pr.key)) open.set(my.pr.key, my.pr);
  for (const m of list.mentionedPrs ?? []) if (!open.has(m.pr.key)) open.set(m.pr.key, m.pr);

  const items = new Map<string, InboxItem>();
  const add = (pr: PrSummary | IssueSummary, reason: InboxReason) => {
    if (reason.at <= (seen[pr.key]?.dismissed ?? "")) return;
    const item = items.get(pr.key) ?? { pr, reasons: [], at: reason.at };
    item.reasons.push(reason);
    if (reason.at > item.at) item.at = reason.at;
    items.set(pr.key, item);
  };

  // Personal requests first, so a PR asked of you and of a team says "Review requested" once.
  const requested = new Set<string>();
  for (const group of [...list.groups].sort((a, b) => Number(b.key === "@me") - Number(a.key === "@me"))) {
    const personal = group.key === "@me";
    const chosen = personal ? inbox.personal : inbox.teams.includes(group.key);
    for (const pr of group.prs) {
      // Drafts are not ready for review yet: they come in once marked ready (which updates the PR).
      if (pr.draft || requested.has(pr.key) || !(chosen || guides[pr.key]?.finishedAt)) continue;
      // A team request stays on GitHub after you review, so opening the PR is what clears it here.
      if (!personal && pr.updatedAt <= (seen[pr.key]?.activity ?? "")) continue;
      requested.add(pr.key);
      add(pr, { kind: "requested", at: pr.updatedAt, ...(personal ? {} : { team: group.name }) });
    }
  }

  for (const [key, guide] of Object.entries(guides)) {
    const pr = open.get(key);
    if (pr && !pr.draft && guide.finishedAt && guide.finishedAt > (seen[key]?.guide ?? 0)) add(pr, { kind: "guide", at: new Date(guide.finishedAt).toISOString() });
  }

  for (const inv of list.involved ?? []) {
    const since = [inv.myLastAt, seen[inv.pr.key]?.activity ?? "", seen[inv.pr.key]?.dismissed ?? ""].sort().at(-1)!;
    const after = inv.others.filter((o) => o.at > since);
    if (after.length) add(open.get(inv.pr.key)!, { kind: "comments", at: after[0].at, from: after.map((o) => o.login) });
  }

  for (const my of list.mine ?? []) {
    const since = [my.myLastAt, seen[my.pr.key]?.activity ?? "", seen[my.pr.key]?.dismissed ?? ""].sort().at(-1)!;
    const after = my.others.filter((o) => o.at > since);
    if (after.length) add(my.pr, { kind: "comments", at: after[0].at, from: after.map((o) => o.login) });
    for (const state of ["APPROVED", "CHANGES_REQUESTED"] as const) {
      const fresh = my.verdicts.filter((v) => v.state === state && v.at > since).sort((a, b) => b.at.localeCompare(a.at));
      if (fresh.length) add(my.pr, { kind: state === "APPROVED" ? "approved" : "changes", at: fresh[0].at, from: fresh.map((v) => v.login) });
    }
  }

  const sinceFor = (key: string, myLastAt?: string) => [myLastAt ?? "", seen[key]?.activity ?? "", seen[key]?.dismissed ?? "", cutoff].sort().at(-1)!;
  for (const item of list.issues ?? []) {
    const since = sinceFor(item.issue.key, item.myLastAt);
    if (item.assignedAt && item.assignedAt > since) add(item.issue, { kind: "assigned", at: item.assignedAt });
    if (item.mentioned && item.mentioned.at > since) add(item.issue, { kind: "mentioned", at: item.mentioned.at, from: [item.mentioned.by] });
    const after = item.others.filter((o) => o.at > since);
    if (after.length) add(item.issue, { kind: "comments", at: after[0].at, from: after.map((o) => o.login) });
  }
  for (const m of list.mentionedPrs ?? []) {
    if (m.mentioned.at > sinceFor(m.pr.key, m.myLastAt)) add(m.pr, { kind: "mentioned", at: m.mentioned.at, from: [m.mentioned.by] });
  }

  return [...items.values()].sort((a, b) => b.at.localeCompare(a.at));
}
