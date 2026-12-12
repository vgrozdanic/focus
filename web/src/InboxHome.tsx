// The start screen: the inbox as a wide, keyboard-driven list, shown while no PR or issue is open.
import { Check, CheckCheck, CircleDot, GitPullRequest, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { InboxItem } from "../../shared/types.ts";
import { api, type PrListView, timeAgo, useLocal, useNow } from "./api.ts";
import { mod } from "./panels.tsx";
import { agoText, clock, every, isIssue, Reasons } from "./Sidebar.tsx";
import { Tooltip } from "./Tooltip.tsx";

const SECTIONS = ["Review requested", "Your pull requests", "Replies", "Assigned and mentioned"] as const;
type Section = (typeof SECTIONS)[number];

/** Where an item goes: what is asked of you first, then news on your own PRs, then conversations. */
function sectionOf(item: InboxItem, viewer?: string): Section {
  const kinds = new Set(item.reasons.map((r) => r.kind));
  if (kinds.has("requested") || kinds.has("guide")) return "Review requested";
  if (!isIssue(item.pr) && (item.pr.author === viewer || kinds.has("approved") || kinds.has("changes"))) return "Your pull requests";
  if (kinds.has("assigned") || kinds.has("mentioned")) return "Assigned and mentioned";
  return "Replies";
}

const typing = (e: KeyboardEvent) => !!(e.target as HTMLElement).closest("input,textarea,select,[contenteditable],[role=dialog]");

export function InboxHome(props: {
  list?: PrListView;
  viewer?: string;
  claude?: { loggedIn: boolean };
  refreshing: boolean;
  error?: string;
  onRefresh: () => void;
  onOpen: (key: string, kind?: "issue") => void;
}) {
  useNow();
  const [repo, setRepo] = useLocal<string | null>("focus.homeRepo", null);
  const all = props.list?.inbox ?? [];
  const repos = [...new Set(all.map((i) => i.pr.repo))].sort((a, b) => count(all, b) - count(all, a) || a.localeCompare(b));
  const shown = repo && repos.includes(repo) ? all.filter((i) => i.pr.repo === repo) : all;
  // Rows in screen order, so the cursor walks the sections top to bottom.
  const sections = SECTIONS.map((name) => ({ name, items: shown.filter((i) => sectionOf(i, props.viewer) === name) })).filter((s) => s.items.length);
  const rows = sections.flatMap((s) => s.items);
  const [cursor, setCursor] = useState(0);
  const at = Math.min(cursor, Math.max(0, rows.length - 1));
  const current = rows[at];
  const open = (item: InboxItem) => props.onOpen(item.pr.key, isIssue(item.pr) ? "issue" : undefined);
  const dismiss = (item: InboxItem) => void api.seen(item.pr.key, { dismiss: true });

  const live = useRef({ rows, at, open, dismiss });
  live.current = { rows, at, open, dismiss };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const { rows, at, open, dismiss } = live.current;
      if (e.key === "ArrowDown" || e.key === "j") setCursor(Math.min(rows.length - 1, at + 1));
      else if (e.key === "ArrowUp" || e.key === "k") setCursor(Math.max(0, at - 1));
      else if ((e.key === "Enter" || e.key === "o") && rows[at]) open(rows[at]);
      else if (e.key === "e" && rows[at]) dismiss(rows[at]);
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    document.querySelector("[data-inbox-row][aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [at]);

  if (!props.list) return <p className="m-auto text-muted-foreground">{props.error ?? "Loading…"}</p>;
  const list = props.list;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[880px] px-8 pt-12 pb-12">
          {list.error && (
            <p role="alert" className="mb-4 rounded border border-warning/40 px-2 py-1 text-xs text-warning">
              Couldn't refresh{list.groups.length ? ", showing the last list" : ""}: {list.error}
            </p>
          )}
          {all.length > 0 && <div className="mb-8 flex items-start gap-3 border-b border-border pb-4">
            <nav aria-label="Repositories" className="flex flex-1 flex-wrap gap-1">
              {(repos.length > 1 ? [null, ...repos] : [null]).map((r) => (
                <button
                  key={r ?? "all"}
                  aria-current={(repo && repos.includes(repo) ? repo : null) === r}
                  onClick={() => (setRepo(r), setCursor(0))}
                  className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[12.5px] text-muted-foreground hover:bg-accent hover:text-foreground aria-[current=true]:bg-accent aria-[current=true]:text-foreground"
                >
                  {r ? r.split("/")[1] : "All"}
                  <span className="tabular-nums">{r ? count(all, r) : all.length}</span>
                </button>
              ))}
            </nav>
            {rows.length > 0 && (
              <button onClick={() => rows.forEach(dismiss)} className="btn btn-sm shrink-0">
                <CheckCheck size={13} /> Mark all as read
              </button>
            )}
          </div>}
          {!rows.length ? (
            <div className="pt-[18vh] text-center">
              <h2 className="text-[16px] font-semibold">All caught up</h2>
              <p className="mx-auto mt-2 max-w-[460px] text-[12.5px] text-muted-foreground">
                Review requests, guides you haven't opened, replies after your own comment, news on your pull requests, and
                issues assigned to you or mentioning you land here.
              </p>
            </div>
          ) : (
            sections.map((section) => (
              <section key={section.name} aria-label={section.name} className="mb-10 last:mb-0">
                <h2 className="section-title mb-2 flex items-center gap-2 px-3">
                  {section.name} <span className="font-normal text-muted-foreground tabular-nums">{section.items.length}</span>
                </h2>
                <ul className="divide-y divide-border border-y border-border">
                  {section.items.map((item) => (
                    <Row
                      key={item.pr.key}
                      item={item}
                      selected={item === current}
                      onHover={() => setCursor(rows.indexOf(item))}
                      onOpen={() => open(item)}
                      onDismiss={() => dismiss(item)}
                    />
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>
      <footer className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-4 py-1.5 text-[11.5px] text-muted-foreground">
        <span><kbd>↑</kbd> <kbd>↓</kbd> move</span>
        <span><kbd>Enter</kbd> open</span>
        <span><kbd>e</kbd> mark as read</span>
        <span><kbd>{mod}K</kbd> go to</span>
        <span><kbd>?</kbd> shortcuts</span>
        {props.claude && !props.claude.loggedIn && (
          <span role="alert" className="text-warning">
            Claude CLI is not logged in: run <code>claude</code> to log in.
          </span>
        )}
        {list.fetchedAt && (
          <Tooltip label={`Fetched at ${clock(list.fetchedAt)}${list.nextAt ? ` · next refresh at ${clock(list.nextAt)}` : ""}`}>
            <span className="ml-auto">{props.refreshing ? "Refreshing…" : `Updated ${agoText(list.fetchedAt)} · ${every(list.pollMs)}`}</span>
          </Tooltip>
        )}
        <Tooltip label="Refresh review requests" side="left">
          <button onClick={props.onRefresh} className={`rounded p-1 hover:bg-accent hover:text-foreground ${list.fetchedAt ? "" : "ml-auto"}`}>
            <RefreshCw size={13} className={props.refreshing ? "animate-spin" : ""} />
          </button>
        </Tooltip>
      </footer>
    </div>
  );
}

const count = (items: InboxItem[], repo: string) => items.filter((i) => i.pr.repo === repo).length;

function Row(props: { item: InboxItem; selected: boolean; onHover: () => void; onOpen: () => void; onDismiss: () => void }) {
  const { pr } = props.item;
  const issue = isIssue(pr);
  return (
    <li
      data-inbox-row={pr.key}
      aria-selected={props.selected}
      onMouseMove={props.selected ? undefined : props.onHover}
      className={`group/row relative flex items-center gap-3 border-l-2 pr-4 pl-3 ${props.selected ? "border-l-brand bg-accent" : "border-l-transparent"}`}
    >
      <button onClick={props.onOpen} className="flex min-w-0 flex-1 items-center gap-3 py-3.5 text-left">
        {issue ? (
          <CircleDot size={15} className="shrink-0 text-success" aria-label="Issue" />
        ) : (
          <GitPullRequest size={15} className={`shrink-0 ${pr.draft ? "text-muted-foreground" : "text-success"}`} aria-label="Pull request" />
        )}
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[13.5px] ${!issue && pr.draft ? "text-muted-foreground" : ""}`}>{pr.title}</span>
          <span className="mt-1 flex min-w-0 items-center gap-2.5 text-[11.5px] text-muted-foreground">
            {!issue && pr.authorAvatar && <img src={pr.authorAvatar} className="size-3.5 shrink-0 rounded-full" alt="" />}
            <span className="shrink-0 font-mono text-[11px]">
              {pr.repo}#{pr.number}
            </span>
            <span className="truncate">{pr.author}</span>
            <span className="flex min-w-0 gap-x-3 overflow-hidden">
              <Reasons reasons={props.item.reasons} inline />
            </span>
          </span>
        </span>
      </button>
      <Tooltip label={`Updated ${new Date(props.item.at).toLocaleString()}`}>
        <span className={`shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums group-hover/row:invisible ${props.selected ? "invisible" : ""}`}>{timeAgo(props.item.at)} ago</span>
      </Tooltip>
      <Tooltip label="Mark as read: hide until something new happens" shortcut="E" side="left">
        <button
          aria-label={`Mark as read: ${pr.title}`}
          onClick={props.onDismiss}
          className={`absolute top-1/2 right-3 -translate-y-1/2 rounded border border-border bg-background p-1 text-muted-foreground group-hover/row:opacity-100 hover:text-foreground focus-visible:opacity-100 ${props.selected ? "opacity-100" : "opacity-0"}`}
        >
          <Check size={13} />
        </button>
      </Tooltip>
    </li>
  );
}
