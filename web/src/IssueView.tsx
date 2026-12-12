// An issue: its description and conversation, and a box to reply. Opening it marks its activity seen.
import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import type { IssueDetails } from "../../shared/types.ts";
import { api, timeAgo } from "./api.ts";
import { CommentBody } from "./Discussion.tsx";
import { Markdown } from "./Markdown.tsx";
import { Tooltip } from "./Tooltip.tsx";
import { Composer } from "./Write.tsx";

export function IssueView({ issueKey }: { issueKey: string }) {
  const [issue, setIssue] = useState<IssueDetails>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    setIssue(undefined);
    setError(undefined);
    api.issue(issueKey).then(setIssue, (e) => setError(String(e.message ?? e)));
    api.seen(issueKey, { activity: true }).catch(() => {});
  }, [issueKey]);

  if (error) return <div className="p-8 text-error">Could not load {issueKey}: {error}</div>;
  if (!issue) return <div className="p-8 text-muted-foreground">Loading {issueKey}…</div>;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="border-b border-border px-5 py-3">
        <div className="flex items-start gap-3">
          <h2 className="min-w-0 flex-1 text-[15px] leading-snug font-semibold">
            {issue.title} <span className="font-normal text-muted-foreground">#{issue.number}</span>
          </h2>
          <Tooltip label="Open on GitHub">
            <a href={issue.url} target="_blank" rel="noreferrer" className="btn btn-sm px-1.5">
              <ExternalLink size={13} />
            </a>
          </Tooltip>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted-foreground">
          <span className={`status ${issue.state === "OPEN" ? "text-success" : "text-muted-foreground"}`}>{issue.state === "OPEN" ? "Open" : "Closed"}</span>
          <span>·</span>
          <span className="text-foreground">{issue.author}</span>
          <span>opened {timeAgo(issue.createdAt)} ago in {issue.repo}</span>
          {issue.assignees.length > 0 && (
            <>
              <span>·</span>
              <span>assigned to {issue.assignees.join(", ")}</span>
            </>
          )}
          {issue.labels.map((l) => (
            <span key={l} className="rounded border border-border px-1 text-[11px]">
              {l}
            </span>
          ))}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-6 py-6">
          <Markdown text={issue.body || "_No description._"} className="text-[14px]" />
          <section aria-label="Conversation" className="mt-8">
            <h3 className="section-title mb-2">Conversation ({issue.comments.length})</h3>
            <ol className="space-y-2">
              {issue.comments.map((c) => (
                <li key={c.id} className="rounded-md border border-border bg-card px-3">
                  <CommentBody comment={c} verb="commented" />
                </li>
              ))}
            </ol>
            <div className="mt-3">
              <Composer placeholder="Leave a comment on the issue…" submitLabel="Comment" onSubmit={async (body) => setIssue(await api.issueComment(issueKey, body))} />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
