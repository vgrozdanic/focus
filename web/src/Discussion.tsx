// Reviews and comments from GitHub: approvals in the header, threads on their lines, the rest under the description.
import { ChevronDown, ChevronRight, ExternalLink, FileWarning, MessageSquare } from "lucide-react";
import { useState } from "react";
import type { Person, PrComment, PrDiscussion, ReviewThread, ReviewVerdict } from "../../shared/types.ts";
import { Markdown } from "./Markdown.tsx";
import { Tooltip } from "./Tooltip.tsx";
import { api, timeAgo } from "./api.ts";
import { Composer, ThreadActions, useDiscussionActions } from "./Write.tsx";

const ago = (iso: string) => `${timeAgo(iso)} ago`;

function Avatar({ person, size = 16 }: { person: Person; size?: number }) {
  return person.avatar ? (
    <img src={person.avatar} alt="" style={{ width: size, height: size }} className="shrink-0 rounded-full bg-muted" />
  ) : (
    <span style={{ width: size, height: size }} className="shrink-0 rounded-full bg-muted" />
  );
}

const verdictLabel: Partial<Record<ReviewVerdict, string>> = { APPROVED: "approved", CHANGES_REQUESTED: "requested changes" };

/** Header summary: who approved, who asked for changes, who is still asked, and how much discussion there is. */
export function ReviewStatus({ discussion, onShowComments }: { discussion: PrDiscussion; onShowComments: () => void }) {
  const approved = discussion.verdicts.filter((v) => v.state === "APPROVED");
  const changes = discussion.verdicts.filter((v) => v.state === "CHANGES_REQUESTED");
  const open = discussion.threads.filter((t) => !t.resolved).length;
  const comments = discussion.timeline.filter((t) => t.body.trim()).length + discussion.threads.reduce((n, t) => n + t.comments.length, 0);
  const sep = <span className="text-border">|</span>;
  return (
    <div className="flex flex-wrap items-center gap-2 text-[12px]" aria-label="Review status">
      {approved.length > 0 && (
        <Tooltip label={`Approved by ${approved.map((v) => `${v.author.login} (${ago(v.at)})`).join(", ")}`}>
          <a href={approved.at(-1)!.url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-success hover:underline">
            <span className="status">Approved</span>
            <span className="flex -space-x-1">{approved.map((v) => <Avatar key={v.author.login} person={v.author} size={14} />)}</span>
          </a>
        </Tooltip>
      )}
      {changes.length > 0 && (
        <Tooltip label={`Changes requested by ${changes.map((v) => `${v.author.login} (${ago(v.at)})`).join(", ")}`}>
          <a href={changes.at(-1)!.url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-error hover:underline">
            <span className="status">Changes requested</span>
            <span className="flex -space-x-1">{changes.map((v) => <Avatar key={v.author.login} person={v.author} size={14} />)}</span>
          </a>
        </Tooltip>
      )}
      {discussion.verdicts.length === 0 && (
        <span className="status text-muted-foreground">{discussion.decision === "REVIEW_REQUIRED" ? "Review required" : "No reviews yet"}</span>
      )}
      {discussion.pending.length > 0 && (
        <>
          {sep}
          <Tooltip label={`Still requested: ${discussion.pending.join(", ")}`}>
            <span className="text-muted-foreground">{discussion.pending.length} waiting</span>
          </Tooltip>
        </>
      )}
      {comments > 0 && (
        <>
          {sep}
          <Tooltip label={open ? `${open} unresolved ${open === 1 ? "thread" : "threads"}. Show the conversation` : "Show the conversation"}>
            <button onClick={onShowComments} className="flex items-center gap-1 text-muted-foreground hover:text-foreground">
              <MessageSquare size={12} /> {comments}
              {open > 0 && <span className="text-warning">· {open} open</span>}
            </button>
          </Tooltip>
        </>
      )}
    </div>
  );
}

export function CommentBody({ comment, verb, tone }: { comment: PrComment; verb?: string; tone?: string }) {
  return (
    <div className="py-3">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Avatar person={comment.author} size={18} />
        <span className="font-medium text-foreground">{comment.author.login}</span>
        {verb && <span className={tone}>{verb}</span>}
        <Tooltip label={new Date(comment.createdAt).toLocaleString()}>
          <span>{ago(comment.createdAt)}</span>
        </Tooltip>
        <Tooltip label="Open on GitHub" side="left">
          <a href={comment.url} target="_blank" rel="noreferrer" className="ml-auto hover:text-foreground">
            <ExternalLink size={12} />
          </a>
        </Tooltip>
      </div>
      {comment.body.trim() && <Markdown text={comment.body} className="mt-1.5 pl-[26px] text-[13px] break-words" />}
    </div>
  );
}

const lines = (t: ReviewThread) => {
  const end = t.line ?? t.originalLine;
  return t.startLine && t.startLine !== end ? `L${t.startLine}–${end}` : `L${end}`;
};

/** One inline review thread. Resolved threads start collapsed, as on GitHub. */
export function ThreadCard({ thread, showPath = false }: { thread: ReviewThread; showPath?: boolean }) {
  const [open, setOpen] = useState(!thread.resolved);
  const first = thread.comments[0];
  return (
    <div
      data-thread={thread.id}
      className={`mx-3 my-2 rounded-md border border-border bg-card px-3 font-sans ${thread.resolved ? "" : "border-l-2 border-l-warning"}`}
    >
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-1.5 py-1.5 text-left text-xs text-muted-foreground hover:text-foreground">
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <MessageSquare size={12} />
        {showPath && (
          <span className="truncate font-mono">
            {thread.path} {lines(thread)}
          </span>
        )}
        {!showPath && <span>{lines(thread)}{thread.side === "LEFT" ? " (old)" : ""}</span>}
        {thread.resolved && <span className="text-success">Resolved</span>}
        {thread.outdated && <span className="text-warning">Outdated</span>}
        {!open && first && (
          <span className="truncate">
            · {first.author.login}: {first.body.split("\n")[0]}
          </span>
        )}
        <span className="ml-auto shrink-0">
          {thread.comments.length} {thread.comments.length === 1 ? "comment" : "comments"}
        </span>
      </button>
      {open && (
        <div className="divide-y divide-border border-t border-border">
          {thread.comments.map((c) => (
            <CommentBody key={c.id} comment={c} />
          ))}
          <ThreadFooter thread={thread} />
        </div>
      )}
    </div>
  );
}

function ThreadFooter({ thread }: { thread: ReviewThread }) {
  const { prKey, update } = useDiscussionActions();
  return (
    <ThreadActions
      resolved={thread.resolved}
      onReply={async (body) => update(await api.reply(prKey, thread.id, body))}
      onResolve={async (resolved) => update(await api.resolve(prKey, thread.id, resolved))}
    />
  );
}

/**
 * General comments and review summaries in time order, then threads that cannot sit on a line of the current diff
 * (outdated, or on a file this view does not show).
 */
export function Conversation({ discussion, shownPaths }: { discussion: PrDiscussion; shownPaths: Set<string> }) {
  const elsewhere = discussion.threads.filter((t) => t.outdated || !t.line || !shownPaths.has(t.path));
  const inline = discussion.threads.length - elsewhere.length;
  return (
    <section id="conversation" aria-label="Conversation" className="scroll-mt-14">
      <h4 className="section-title mt-12 mb-1">
        Conversation ({discussion.timeline.length})
      </h4>
      {discussion.timeline.length === 0 && <p className="text-sm text-muted-foreground">No comments yet.</p>}
      <ol className="divide-y divide-border">
        {discussion.timeline.map((item) => (
          <li key={item.id}>
            <CommentBody
              comment={item}
              verb={item.kind === "review" ? (verdictLabel[item.state] ?? "reviewed") : "commented"}
              tone={item.kind === "review" ? (item.state === "APPROVED" ? "text-success" : item.state === "CHANGES_REQUESTED" ? "text-error" : undefined) : undefined}
            />
          </li>
        ))}
      </ol>
      <div className="mt-4">
        <CommentComposer />
      </div>
      {inline > 0 && (
        <p className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground">
          <MessageSquare size={12} /> {inline} more {inline === 1 ? "thread sits" : "threads sit"} on the diff, next to {inline === 1 ? "its lines" : "their lines"}.
        </p>
      )}
      {elsewhere.length > 0 && (
        <>
          <h4 className="section-title mt-10 mb-2 flex items-center gap-1.5">
            <FileWarning size={12} /> Not on the current diff ({elsewhere.length})
          </h4>
          <div className="-mx-3 space-y-2">
            {elsewhere.map((t) => (
              <ThreadCard key={t.id} thread={t} showPath />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function CommentComposer() {
  const { prKey, update } = useDiscussionActions();
  return <Composer placeholder="Leave a comment on the PR…" submitLabel="Comment" onSubmit={async (body) => update(await api.comment(prKey, body))} />;
}
