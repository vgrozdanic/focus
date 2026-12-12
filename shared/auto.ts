// Which PRs get a guided review without being asked, per the auto-guide settings. Shared with the test backend.
import { type AutoRule, DEFAULT_SETTINGS, type GuideSummary, type PrGroup, type PrSummary, type Settings } from "./types.ts";

export const PERSONAL = "@me";

export function ruleFor(settings: Settings, groupKey: string): AutoRule | undefined {
  return groupKey === PERSONAL ? settings.autoGuide.personal : settings.autoGuide.groups[groupKey];
}

/**
 * PRs to start a guide for now: in a group whose rule is on, first seen after the rule was turned on, and without a
 * guide (a failed one is not retried automatically). With `rerunOnPush`, also guides written for an older commit.
 */
export function autoGuideCandidates(
  groups: PrGroup[],
  firstSeen: Record<string, string>,
  guides: Record<string, GuideSummary>,
  settings: Settings,
): PrSummary[] {
  const out = new Map<string, PrSummary>();
  for (const group of groups) {
    const rule = ruleFor(settings, group.key);
    if (!rule?.enabled) continue;
    for (const pr of group.prs) {
      if (settings.autoGuide.skipDrafts && pr.draft) continue;
      const guide = guides[pr.key];
      const none = !guide || guide.status === "none";
      const stale = guide?.status === "ready" && guide.headSha !== pr.headSha;
      if ((none && (firstSeen[pr.key] ?? "") > rule.since) || (stale && settings.autoGuide.rerunOnPush)) out.set(pr.key, pr);
    }
  }
  return [...out.values()];
}

/** PRs already in a group, without a guide: what "Run for existing PRs" would start for that rule. */
export function existingWithoutGuide(groups: PrGroup[], guides: Record<string, GuideSummary>, settings: Settings, groupKey: string): PrSummary[] {
  const group = groups.find((g) => g.key === groupKey);
  return (group?.prs ?? []).filter(
    (pr) => !(settings.autoGuide.skipDrafts && pr.draft) && (!guides[pr.key] || guides[pr.key].status === "none"),
  );
}

/**
 * Automatic guides run for the inbox groups only: each group's rule is on when automatic guides are on and the group is
 * in the inbox. A rule switched on now applies to PRs that arrive from now on: the server sets `since`, not the browser.
 */
export function stampRules(before: Settings, next: Settings): Settings {
  const now = new Date().toISOString();
  const inbox = next.inbox ?? before.inbox ?? DEFAULT_SETTINGS.inbox;
  const enabled = next.autoGuide.enabled ?? false;
  const stamp = (was: AutoRule | undefined, on: boolean): AutoRule =>
    on ? { enabled: true, since: was?.enabled && was.since ? was.since : now } : { enabled: false, since: was?.since ?? "" };
  const keys = new Set([...inbox.teams, ...Object.keys(before.autoGuide.groups)]);
  return {
    inbox,
    ...(next.model ? { model: next.model } : {}),
    autoGuide: {
      ...next.autoGuide,
      enabled,
      maxConcurrent: Math.max(1, Math.min(5, Math.round(next.autoGuide.maxConcurrent) || 1)),
      personal: stamp(before.autoGuide.personal, enabled && inbox.personal),
      groups: Object.fromEntries([...keys].map((k) => [k, stamp(before.autoGuide.groups[k], enabled && inbox.teams.includes(k))])),
    },
  };
}

