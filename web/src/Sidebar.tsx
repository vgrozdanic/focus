import {
  AtSign,
  Check,
  CheckCheck,
  CircleDot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  History,
  Loader2,
  MessageSquare,
  PanelLeftClose,
  RefreshCw,
  Sparkles,
  TriangleAlert,
  User,
  Users,
  XCircle,
} from "lucide-react";
import type { ReactNode } from "react";
import type { GuideSummary, InboxReason, IssueSummary, MyPr, PrGroup, PrSummary } from "../../shared/types.ts";
import { api, type PrListView, timeAgo, useLocal, useNow } from "./api.ts";
import { mod } from "./panels.tsx";
import { Tooltip } from "./Tooltip.tsx";

export type ListMode = "inbox" | "all" | "mine" | "issues";

export const isIssue = (item: PrSummary | IssueSummary): item is IssueSummary => "kind" in item && item.kind === "issue";

/** Open PRs you reviewed or commented on that no longer ask for your review: shown last under All PRs. */
export const INVOLVED_GROUP = "involved";
/** Others' open PRs that @-mention you, where your review was not requested. */
export const MENTIONED_GROUP = "mentioned";

export function Sidebar(props: {
  mode: ListMode;
  list?: PrListView;
  guides: Record<string, GuideSummary>;
  refreshing: boolean;
  error?: string;
  viewer?: string;
  claude?: { loggedIn: boolean; plan?: string; model: string };
  selected?: string;
  /** `issue` when the key is an issue's, so the app opens the issue page. */
  onSelect: (key: string, kind?: "issue") => void;
  onRefresh: () => void;
  onCollapse: () => void;
}) {
  useNow();
  const list = props.list;
  const queued = new Set(list?.autoQueued);
  const row = (item: PrSummary | IssueSummary, extra?: ReactNode) =>
    isIssue(item) ? (
      <IssueRow key={item.key} issue={item} selected={props.selected === item.key} onSelect={() => props.onSelect(item.key, "issue")}>
        {extra}
      </IssueRow>
    ) : (
      <PrRow key={item.key} pr={item} guide={props.guides[item.key]} queued={queued.has(item.key)} selected={props.selected === item.key} onSelect={props.onSelect}>
        {extra}
      </PrRow>
    );
  return (
    <aside aria-label="Pull requests" className="flex w-full min-w-0 flex-col border-r border-border bg-sidebar">
      <header className="flex items-center gap-2 px-4 pt-4 pb-3">
        <h1 className="font-semibold tracking-tight">{TITLES[props.mode]}</h1>
        {props.mode === "inbox" && !!list?.inbox.length && (
          <Tooltip label="Mark all as read">
            <button
              onClick={() => list.inbox.forEach((item) => void api.seen(item.pr.key, { dismiss: true }))}
              className="ml-auto rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <CheckCheck size={14} />
            </button>
          </Tooltip>
        )}
        <Tooltip label="Refresh review requests">
          <button onClick={props.onRefresh} className={`${props.mode === "inbox" && list?.inbox.length ? "" : "ml-auto"} rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground`}>
            <RefreshCw size={14} className={props.refreshing ? "animate-spin" : ""} />
          </button>
        </Tooltip>
        <Tooltip label="Hide pull requests" shortcut={`${mod}B`}>
          <button onClick={props.onCollapse} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
            <PanelLeftClose size={14} />
          </button>
        </Tooltip>
      </header>
      {list?.fetchedAt && (
        <Tooltip
          label={`Fetched at ${clock(list.fetchedAt)}${list.nextAt ? ` · next refresh at ${clock(list.nextAt)}` : ""}`}
          side="right"
        >
          <p className="-mt-2 mb-3 ml-4 w-fit text-[11px] text-muted-foreground">
            {props.refreshing ? "Refreshing…" : `Updated ${agoText(list.fetchedAt)} · ${every(list.pollMs)}`}
          </p>
        </Tooltip>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {list?.error && (
          <p role="alert" className="mx-2 mb-1 rounded border border-warning/40 px-2 py-1 text-xs text-warning">
            Couldn't refresh{list.groups.length ? ", showing the last list" : ""}: {list.error}
          </p>
        )}
        {props.error && <p className="px-2 text-sm text-error">{props.error}</p>}
        {!list && !props.error && <p className="px-2 text-sm text-muted-foreground">Loading review requests…</p>}
        {list &&
          (props.mode === "inbox" ? (
            <Inbox list={list} row={row} />
          ) : props.mode === "mine" ? (
            <MyPrs list={list} row={row} />
          ) : props.mode === "issues" ? (
            <Issues list={list} row={row} />
          ) : (
            <AllPrs list={list} row={row} />
          ))}
      </div>
      {props.claude && !props.claude.loggedIn && (
        <footer role="alert" className="border-t border-border px-4 py-2 text-[11px] text-warning">
          Claude CLI is not logged in: guides and questions won't run. Run <code>claude</code> to log in.
        </footer>
      )}
    </aside>
  );
}

const TITLES: Record<ListMode, string> = { inbox: "Inbox", all: "All pull requests", mine: "My pull requests", issues: "Issues" };

const names = (from: string[]) => `${from.slice(0, 2).join(", ")}${from.length > 2 ? ` +${from.length - 2}` : ""}`;

type Row = (item: PrSummary | IssueSummary, extra?: ReactNode) => ReactNode;

function Inbox({ list, row }: { list: PrListView; row: Row }) {
  if (!list.inbox.length)
    return (
      <div className="px-2 pt-6 text-center text-sm text-muted-foreground">
        <p className="text-foreground">Nothing needs you right now.</p>
        <p className="mt-1 text-xs">
          The inbox holds PRs that ask for your review personally, guides you haven't opened, replies after your own comment
          or review, approvals and change requests on your PRs, and issues or PRs that were assigned to you or mention you.
        </p>
      </div>
    );
  return (
    <div className="space-y-0.5">
      {list.inbox.map((item) => (
        // The row is a button itself, so "Mark as read" sits beside it rather than inside it.
        <div key={item.pr.key} className="group/item relative">
          {row(item.pr, <Reasons reasons={item.reasons} />)}
          <Tooltip label="Mark as read: hide until something new happens" side="left">
            <button
              aria-label={`Mark as read: ${item.pr.title}`}
              onClick={() => void api.seen(item.pr.key, { dismiss: true })}
              className="absolute right-2 bottom-2 rounded border border-border bg-sidebar p-0.5 text-muted-foreground opacity-0 group-hover/item:opacity-100 group-has-[[aria-current=true]]/item:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100"
            >
              <Check size={12} />
            </button>
          </Tooltip>
        </div>
      ))}
    </div>
  );
}

/**
 * Your own open PRs in GitHub's dashboard sections: what needs you first (changes requested, failing checks, new
 * comments), then what is ready to merge, what waits on reviewers or CI, and drafts.
 */
function MyPrs({ list, row }: { list: PrListView; row: Row }) {
  const mine = list.mine ?? [];
  if (!mine.length) return <p className="px-2 pt-4 text-muted-foreground">You have no open pull requests.</p>;
  const inbox = new Map(list.inbox.map((item) => [item.pr.key, item]));
  const failing = (my: MyPr) => my.checks === "FAILURE" || my.checks === "ERROR";
  const section = (my: MyPr) =>
    my.pr.draft
      ? "Drafts"
      : my.decision === "CHANGES_REQUESTED" || failing(my) || inbox.get(my.pr.key)?.reasons.some((r) => r.kind === "comments")
        ? "Needs action"
        : my.decision === "APPROVED" && (!my.checks || my.checks === "SUCCESS")
          ? "Ready to merge"
          : "Waiting for review or checks";
  const order = ["Needs action", "Ready to merge", "Waiting for review or checks", "Drafts"];
  return (
    <>
      {order.map((name) => {
        const items = mine.filter((my) => section(my) === name);
        if (!items.length) return null;
        return (
          <section key={name} aria-label={name} className="mt-4 first:mt-0">
            <h2 className="flex items-center justify-between px-2.5 py-1.5 text-xs font-medium text-muted-foreground">
              {name} <span className="tabular-nums">{items.length}</span>
            </h2>
            {items.map((my) =>
              row(
                my.pr,
                <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-1">
                  {my.verdicts.map((v) => (
                    <span key={v.login} data-verdict={v.state} className={`status ${v.state === "APPROVED" ? "text-success" : "text-error"}`}>
                      {v.login}
                    </span>
                  ))}
                  {!my.verdicts.length && <span className="text-[11.5px] text-muted-foreground">No reviews yet</span>}
                  {my.checks && (
                    <span data-checks={my.checks} className={`status ${failing(my) ? "text-error" : my.checks === "SUCCESS" ? "text-success" : "text-muted-foreground"}`}>
                      {failing(my) ? "Checks failing" : my.checks === "SUCCESS" ? "Checks passed" : "Checks running"}
                    </span>
                  )}
                  {inbox.get(my.pr.key)?.reasons.filter((r) => r.kind === "comments").map((r) => <Reasons key="c" reasons={[r]} inline />)}
                </div>,
              ),
            )}
          </section>
        );
      })}
    </>
  );
}

/** Why a PR is in the inbox: short coloured-dot labels, read left to right like a sentence. */
export function Reasons({ reasons, inline }: { reasons: InboxReason[]; inline?: boolean }) {
  return (
    <div className={inline ? "contents" : "mt-0.5 flex flex-wrap gap-x-3 gap-y-1 pr-6"}>
      {reasons.map((r) => {
        const [text, color] =
          r.kind === "requested"
            ? [r.team ? `Requested from ${r.team}` : "Review requested", "text-brand"]
            : r.kind === "guide"
              ? ["Guide ready", "text-foreground"]
              : r.kind === "approved"
                ? [`Approved by ${names(r.from)}`, "text-success"]
                : r.kind === "changes"
                  ? [`Changes requested by ${names(r.from)}`, "text-error"]
                  : r.kind === "assigned"
                    ? ["Assigned to you", "text-brand"]
                    : r.kind === "mentioned"
                      ? [`Mentioned by ${names(r.from)}`, "text-brand"]
                      : [`New from ${names(r.from)}`, "text-warning"];
        return (
          <span key={r.kind} data-reason={r.kind} className={`status ${color}`}>
            {text}
          </span>
        );
      })}
    </div>
  );
}

function AllPrs({ list, row }: { list: PrListView; row: Row }) {
  const [collapsed, setCollapsed] = useLocal<Record<string, boolean>>("focus.collapsed", {});
  const listed = new Set(list.groups.flatMap((g) => g.prs.map((pr) => pr.key)));
  const involved = (list.involved ?? []).filter((inv) => !listed.has(inv.pr.key)).map((inv) => inv.pr);
  const mentioned = (list.mentionedPrs ?? []).filter((m) => !listed.has(m.pr.key) && !involved.some((p) => p.key === m.pr.key)).map((m) => m.pr);
  const groups: PrGroup[] = [
    ...list.groups,
    ...(mentioned.length ? [{ key: MENTIONED_GROUP, name: "Mentioned you", prs: mentioned }] : []),
    ...(involved.length ? [{ key: INVOLVED_GROUP, name: "You reviewed or commented", prs: involved }] : []),
  ];
  if (!groups.length) return <p className="px-2 text-sm text-muted-foreground">{list.error ? "" : "No review requests."}</p>;
  return (
    <>
      {groups.map((group) => {
        const isCollapsed = collapsed[group.key] ?? false;
        return (
          <section key={group.key} className="mt-4 first:mt-0">
            <button
              onClick={() => setCollapsed({ ...collapsed, [group.key]: !isCollapsed })}
              className="flex w-full items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
              <Tooltip label={groupLabel(group.key)} side="right">
                <span className="flex">{group.key === "@me" ? <User size={12} /> : group.key === INVOLVED_GROUP ? <History size={12} /> : group.key === MENTIONED_GROUP ? <AtSign size={12} /> : <Users size={12} />}</span>
              </Tooltip>
              <span className="truncate">{group.name}</span>
              <span className="ml-auto tabular-nums">{group.prs.length}</span>
            </button>
            {!isCollapsed && group.prs.map((pr) => row(pr))}
          </section>
        );
      })}
    </>
  );
}

const groupLabel = (key: string) =>
  key === "@me"
    ? "Review requested from you directly"
    : key === "other"
      ? "Requested through a team not in your list"
      : key === INVOLVED_GROUP
        ? "Open PRs you already reviewed or commented on"
        : key === MENTIONED_GROUP
          ? "Open PRs that mention you, though your review was not requested"
        : `Review requested from team ${key}`;

/** Issues assigned to you, then issues that mention you. */
function Issues({ list, row }: { list: PrListView; row: Row }) {
  const issues = list.issues ?? [];
  const inbox = new Map(list.inbox.map((item) => [item.pr.key, item]));
  const sections = [
    { name: "Assigned to you", items: issues.filter((i) => i.assignedAt) },
    { name: "Mentioned you", items: issues.filter((i) => !i.assignedAt) },
  ].filter((s) => s.items.length);
  if (!sections.length) return <p className="px-2 pt-4 text-muted-foreground">No open issues assigned to you or mentioning you.</p>;
  return (
    <>
      {sections.map((section) => (
        <section key={section.name} className="mt-4 first:mt-0">
          <h2 className="flex items-center justify-between px-2.5 py-1.5 text-xs font-medium text-muted-foreground">
            {section.name} <span className="tabular-nums">{section.items.length}</span>
          </h2>
          {section.items.map((i) => {
            const reasons = inbox.get(i.issue.key)?.reasons;
            return row(i.issue, reasons ? <Reasons reasons={reasons} /> : undefined);
          })}
        </section>
      ))}
    </>
  );
}

function IssueRow(props: { issue: IssueSummary; selected: boolean; onSelect: () => void; children?: ReactNode }) {
  const { issue } = props;
  return (
    <button
      data-pr={issue.key}
      onClick={props.onSelect}
      aria-current={props.selected}
      className={`group mt-0.5 flex w-full flex-col gap-1 rounded-md px-2.5 py-2.5 text-left ${props.selected ? "bg-accent" : "hover:bg-accent/60"}`}
    >
      <div className="flex items-start gap-1.5">
        <CircleDot size={13} className="mt-0.5 shrink-0 text-success" aria-label="Issue" />
        <span className="line-clamp-2 flex-1 text-[13px] leading-snug">{issue.title}</span>
      </div>
      <div className="flex items-center gap-1.5 pl-[19px] text-[11px] text-muted-foreground">
        <span className="max-w-[45%] shrink-0 truncate">{issue.author}</span>
        <span>·</span>
        <span className="min-w-0 truncate">
          {issue.repo.split("/")[1]}#{issue.number}
        </span>
        <Tooltip label={`Updated ${new Date(issue.updatedAt).toLocaleString()}`}>
          <span className="ml-auto w-6 shrink-0 text-right">{timeAgo(issue.updatedAt)}</span>
        </Tooltip>
      </div>
      {props.children}
    </button>
  );
}

function PrRow(props: { pr: PrSummary; guide?: GuideSummary; queued: boolean; selected: boolean; onSelect: (key: string) => void; children?: ReactNode }) {
  const { pr } = props;
  return (
    <button
      data-pr={pr.key}
      onClick={() => props.onSelect(pr.key)}
      aria-current={props.selected}
      className={`group mt-0.5 flex w-full flex-col gap-1 rounded-md px-2.5 py-2.5 text-left ${props.selected ? "bg-accent" : "hover:bg-accent/60"}`}
    >
      <div className="flex items-start gap-1.5">
        <span className={`line-clamp-2 flex-1 text-[13px] leading-snug ${pr.draft ? "text-muted-foreground" : ""}`}>{pr.title}</span>
        <GuideBadge summary={props.guide} headSha={pr.headSha} queued={props.queued} />
      </div>
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        {pr.authorAvatar && <img src={pr.authorAvatar} className="size-3.5 rounded-full" alt="" />}
        <span className="truncate">{pr.author}</span>
        <span>·</span>
        <span className="shrink-0">
          {pr.repo.split("/")[1]}#{pr.number}
        </span>
        <Tooltip label={`Updated ${new Date(pr.updatedAt).toLocaleString()} · ${pr.additions} added, ${pr.deletions} removed in ${pr.changedFiles} ${pr.changedFiles === 1 ? "file" : "files"}`}>
          <span className="ml-auto w-6 shrink-0 text-right">{timeAgo(pr.updatedAt)}</span>
        </Tooltip>
      </div>
      {props.children}
    </button>
  );
}

export const every = (ms = 60_000) => (ms <= 60_000 ? "every minute" : `every ${Math.round(ms / 60_000)} min`);

export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function agoText(iso: string) {
  return Date.now() - new Date(iso).getTime() < 60_000 ? "just now" : `${timeAgo(iso)} ago`;
}

/**
 * Whether a guided review was already run on the PR: "Guide" when there is one for the current head, "Guide · outdated"
 * when commits landed after it, a spinner while one is being prepared, and a warning when the only attempt failed.
 */
/** Whether the PR has a guided review: quiet grey text, coloured only when it needs attention. */
function GuideBadge({ summary, headSha, queued }: { summary?: GuideSummary; headSha: string; queued?: boolean }) {
  let badge: { label: string; text: string; icon?: ReactNode; style: string } | undefined;
  if (queued && summary?.status !== "running") badge = { label: "Waiting for its automatic guided review (Settings)", text: "Queued", style: "text-muted-foreground" };
  else if (!summary || summary.status === "none") return null;
  else {
    const written = summary.finishedAt ? `written ${timeAgo(new Date(summary.finishedAt).toISOString())} ago` : "";
    const stale = summary.headSha !== undefined && summary.headSha !== headSha;
    badge =
      summary.status === "running"
        ? {
            label: summary.finishedAt ? `Regenerating the guided review (previous one ${written})` : "Preparing a guided review",
            text: summary.finishedAt ? "Updating" : "Preparing",
            icon: <Loader2 size={10} className="animate-spin" />,
            style: "text-muted-foreground",
          }
        : summary.finishedAt
          ? {
              label: `${stale ? "Guided review is outdated: new commits since it was" : "Guided review ready,"} ${written}${summary.status === "failed" ? " (the last rerun failed)" : ""}`,
              text: stale ? "Guide · outdated" : "Guide",
              style: stale ? "text-warning" : "text-muted-foreground",
            }
          : { label: "Guided review failed", text: "Failed", style: "text-error" };
  }
  return (
    <Tooltip label={badge.label} side="left">
      <span data-guide-badge className={`mt-0.5 flex shrink-0 items-center gap-1 text-[11px] whitespace-nowrap ${badge.style}`}>
        {badge.icon}
        {badge.text}
      </span>
    </Tooltip>
  );
}
