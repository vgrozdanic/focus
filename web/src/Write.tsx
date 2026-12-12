// Writing to GitHub from the app: PR comments, reviews (approve / request changes / comment), inline comments,
// thread replies and resolving. Merging is deliberately left to GitHub.
import { Check, CheckCircle2, ChevronDown, Loader2, MessageSquare, XCircle } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { PrDiscussion } from "../../shared/types.ts";
import { useLocal } from "./api.ts";
import { mod } from "./panels.tsx";
import { Tooltip } from "./Tooltip.tsx";

/** The open PR, and how to show the discussion GitHub returns after a write. */
export const DiscussionActions = createContext<{ prKey: string; update: (d: PrDiscussion) => void } | undefined>(undefined);

/**
 * A pending inline comment. Like GitHub's "Start a review" and Critique's drafts, comments collect while you read and
 * go out together, with your verdict, as one review: one notification for the author instead of one per comment.
 * Kept in localStorage per PR, so they survive a reload.
 */
export type Draft = { id: string; path: string; line: number; startLine?: number; side: "LEFT" | "RIGHT"; body: string };

type DraftsApi = { drafts: Draft[]; add: (d: Omit<Draft, "id">) => void; remove: (id: string) => void; clear: () => void };
export const DraftsContext = createContext<DraftsApi>({ drafts: [], add() {}, remove() {}, clear() {} });
export const useDrafts = () => useContext(DraftsContext);

export function useDraftStore(prKey: string): DraftsApi {
  const [drafts, setDrafts] = useLocal<Draft[]>(`focus.drafts.${prKey}`, []);
  return {
    drafts,
    add: (d) => setDrafts([...drafts, { ...d, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` }]),
    remove: (id) => setDrafts(drafts.filter((d) => d.id !== id)),
    clear: () => setDrafts([]),
  };
}

export function useDiscussionActions() {
  const actions = useContext(DiscussionActions);
  if (!actions) throw new Error("DiscussionActions missing");
  return actions;
}

/**
 * A textarea with a submit button. ⌘/Ctrl+Enter submits (plain Enter is a new line: GitHub comments are often
 * several paragraphs); Escape cancels. Keeps the text if posting fails.
 */
export function Composer(props: {
  placeholder: string;
  submitLabel: string;
  onSubmit: (text: string) => Promise<void>;
  onCancel?: () => void;
  allowEmpty?: boolean;
  autoFocus?: boolean;
  /** Extra controls left of the submit button. */
  children?: React.ReactNode;
  /** A second way to submit, shown as a plain button before the primary one (⌘Enter still means primary). */
  secondary?: { label: string; onSubmit: (text: string) => Promise<void> };
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!props.autoFocus) return;
    const id = setTimeout(() => input.current?.focus(), 0);
    return () => clearTimeout(id);
  }, [props.autoFocus]);

  const canSubmit = (props.allowEmpty || text.trim() !== "") && !busy;
  const submit = async (action = props.onSubmit) => {
    if (!canSubmit) return;
    setBusy(true);
    setError(undefined);
    try {
      await action(text.trim());
      setText("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="font-sans">
      <textarea
        ref={input}
        value={text}
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && props.onCancel) props.onCancel();
          else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void submit();
          }
        }}
        rows={Math.min(10, Math.max(3, text.split("\n").length + 1))}
        placeholder={props.placeholder}
        className="w-full resize-y rounded-md border border-border bg-background px-2.5 py-1.5 text-[13px] outline-none placeholder:text-muted-foreground focus:border-brand/60"
      />
      {error && (
        <p role="alert" className="mt-1 text-xs text-error">
          GitHub said: {error}
        </p>
      )}
      <div className="mt-1.5 flex items-center gap-2">
        <span className="text-[11px] text-muted-foreground">Markdown · {mod}Enter to post</span>
        <div className="ml-auto flex items-center gap-2">
          {props.children}
          {props.onCancel && (
            <button onClick={props.onCancel} className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
              Cancel
            </button>
          )}
          {props.secondary && (
            <button onClick={() => submit(props.secondary!.onSubmit)} disabled={!canSubmit} className="btn btn-sm">
              {props.secondary.label}
            </button>
          )}
          <button
            onClick={() => submit()}
            disabled={!canSubmit}
            className="btn btn-primary btn-sm"
          >
            {busy && <Loader2 size={12} className="animate-spin" />}
            {props.submitLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

const REVIEW_TYPES = [
  { event: "COMMENT", label: "Comment", hint: "General feedback, no verdict", icon: <MessageSquare size={13} /> },
  { event: "APPROVE", label: "Approve", hint: "Ready to merge", icon: <CheckCircle2 size={13} className="text-success" /> },
  { event: "REQUEST_CHANGES", label: "Request changes", hint: "Must be addressed before merging", icon: <XCircle size={13} className="text-error" /> },
] as const;
type ReviewEvent = (typeof REVIEW_TYPES)[number]["event"];

/** The header's "Review" button: submit a review with a verdict, like GitHub's "Review changes". */
export function ReviewButton({ pending, onSubmit }: { pending: number; onSubmit: (event: ReviewEvent, body: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [event, setEvent] = useState<ReviewEvent>("APPROVE");
  const [done, setDone] = useState<string>();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("pointerdown", onDown);
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("pointerdown", onDown);
      removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={pending ? `Review (${pending} pending)` : "Review"}
        className={`btn btn-sm ${pending ? "btn-primary" : ""}`}
      >
        {done && !pending ? <Check size={12} className="text-success" /> : null}
        {pending ? `Finish review · ${pending} pending` : "Review"} <ChevronDown size={12} />
      </button>
      {open && (
        <div role="dialog" aria-label="Submit a review" className="absolute top-full right-0 z-30 mt-1 w-96 rounded-md border border-border bg-card p-3 shadow-xl">
          <div className="mb-2 text-sm font-medium">Submit a review on GitHub</div>
          {pending > 0 && (
            <p className="mb-2 text-xs text-muted-foreground">
              Your {pending} pending {pending === 1 ? "comment goes" : "comments go"} out with this review.
            </p>
          )}
          <div role="radiogroup" className="mb-2 space-y-1">
            {REVIEW_TYPES.map((t) => (
              <label key={t.event} className="flex cursor-pointer items-start gap-2 rounded px-1.5 py-1 hover:bg-accent">
                <input type="radio" name="review-event" className="mt-1 accent-[var(--brand)]" checked={event === t.event} onChange={() => setEvent(t.event)} />
                <span className="mt-0.5">{t.icon}</span>
                <span>
                  <span className="block text-sm">{t.label}</span>
                  <span className="block text-[11px] text-muted-foreground">{t.hint}</span>
                </span>
              </label>
            ))}
          </div>
          <Composer
            autoFocus
            placeholder={event === "APPROVE" || (event === "COMMENT" && pending) ? "Optional comment" : "Leave a comment (required)"}
            submitLabel="Submit review"
            allowEmpty={event === "APPROVE" || (event === "COMMENT" && pending > 0)}
            onCancel={() => setOpen(false)}
            onSubmit={async (body) => {
              await onSubmit(event, body);
              setOpen(false);
              setDone(event);
            }}
          />
        </div>
      )}
    </div>
  );
}

/** A small "Reply / Resolve" footer for a review thread. */
export function ThreadActions({ resolved, onReply, onResolve }: { resolved: boolean; onReply: (body: string) => Promise<void>; onResolve: (resolved: boolean) => Promise<void> }) {
  const [replying, setReplying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (replying)
    return (
      <div className="py-2">
        <Composer
          autoFocus
          placeholder="Reply…"
          submitLabel="Reply"
          onCancel={() => setReplying(false)}
          onSubmit={async (body) => {
            await onReply(body);
            setReplying(false);
          }}
        />
      </div>
    );
  return (
    <div className="flex items-center gap-2 py-1.5">
      <button onClick={() => setReplying(true)} className="btn btn-sm">
        Reply
      </button>
      <Tooltip label={resolved ? "Mark the conversation unresolved on GitHub" : "Mark the conversation resolved on GitHub"}>
        <button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(undefined);
            await onResolve(!resolved).catch((e) => setError((e as Error).message));
            setBusy(false);
          }}
          className="flex items-center gap-1 rounded px-2 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {busy && <Loader2 size={11} className="animate-spin" />}
          {resolved ? "Unresolve" : "Resolve"}
        </button>
      </Tooltip>
      {error && <span className="text-xs text-error">{error}</span>}
    </div>
  );
}
