import { ArrowUp, ChevronRight, Code2, ListOrdered, Loader2, PanelRightClose, Square, Wrench, X } from "lucide-react";
import { type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChatItem, ReviewView } from "../../shared/types.ts";
import { api } from "./api.ts";
import { linesLabel, parseSelectionMessage } from "./ask.tsx";
import { Markdown } from "./Markdown.tsx";
import { mod } from "./panels.tsx";
import { describeArgs } from "./PrView.tsx";
import { Tooltip } from "./Tooltip.tsx";

export function ChatPanel({ prKey, review, step, onClose }: { prKey: string; review?: ReviewView; step: number; onClose: () => void }) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  // The step being read goes along with each message unless the reviewer leaves it out; a new step brings it back.
  const [withContext, setWithContext] = useState(true);
  useEffect(() => setWithContext(true), [step]);
  const scroller = useRef<HTMLDivElement>(null);
  const guide = review?.guide.status === "ready" ? review.guide.guide : undefined;
  const currentStep = guide && step >= 1 && step <= guide.steps.length ? guide.steps[step - 1] : undefined;

  const items = review?.chat ?? [];
  const last = items.at(-1);
  useEffect(() => {
    const el = scroller.current;
    // Follow the stream when already near the bottom, and always jump to a message the reviewer just sent.
    if (el && (last?.kind === "user" || el.scrollHeight - el.scrollTop - el.clientHeight < 200)) el.scrollTop = el.scrollHeight;
  }, [items.length, last && "text" in last ? last.text.length : 0]);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [prKey]);

  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError(undefined);
    // Tell the agent which step the reviewer is looking at, so "this" and "here" resolve.
    const context = currentStep && withContext ? `<viewing step="${step}">${currentStep.title} — files: ${currentStep.files.join(", ")}</viewing>\n` : "";
    try {
      await api.chat(prKey, context + text);
      setDraft("");
    } catch (e) {
      setError(String((e as Error).message));
    } finally {
      setSending(false);
    }
  };

  return (
    <aside aria-label="Chat" className="flex w-full min-w-0 flex-col border-l border-border bg-sidebar">
      <header className="flex items-center gap-2 border-b border-border px-4 py-3">
        <span className="text-sm font-medium">Chat</span>
        <span className="truncate text-xs text-muted-foreground">about {prKey}</span>
        <Tooltip label="Hide chat" shortcut={`${mod}L`} side="left">
          <button onClick={onClose} className="ml-auto rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
            <PanelRightClose size={15} />
          </button>
        </Tooltip>
      </header>
      <div ref={scroller} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {items.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Questions about this PR. The assistant keeps what it read for the guide and can open any file in the repo.
          </p>
        )}
        {items.map((item) => (
          <div key={item.id} id={`chat-${item.id}`} className="scroll-mt-3">
            <ChatRow item={item} />
          </div>
        ))}
        {review?.error && <p className="text-xs text-error">{review.error}</p>}
      </div>
      <ChatComposer
        busy={!!review?.busy}
        draft={draft}
        setDraft={setDraft}
        sending={sending}
        error={error}
        onSend={send}
        onStop={() => api.abort(prKey)}
        context={currentStep && { step, title: currentStep.title }}
        withContext={withContext}
        setWithContext={setWithContext}
      />
    </aside>
  );
}

/**
 * The message box: grows with what you type (wrapped lines too) up to a limit, then scrolls. Below the text sit the
 * step that goes along as context, the key hint and the send / stop buttons, all inside one field.
 */
function ChatComposer({
  busy,
  draft,
  setDraft,
  sending,
  error,
  onSend,
  onStop,
  context,
  withContext,
  setWithContext,
}: {
  busy: boolean;
  draft: string;
  setDraft: (text: string) => void;
  sending: boolean;
  error?: string;
  onSend: () => void;
  onStop: () => void;
  context?: { step: number; title: string };
  withContext: boolean;
  setWithContext: (on: boolean) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 260)}px`;
  }, [draft]);
  const canSend = !!draft.trim() && !sending;
  // Clicks on the field's padding or footer land in the text, like a native input.
  const focusText = (e: MouseEvent) => {
    if (e.target !== e.currentTarget) return;
    e.preventDefault();
    input.current?.focus();
  };

  return (
    <div className="border-t border-border p-3">
      <div
        onMouseDown={focusText}
        className="flex cursor-text flex-col rounded-md border border-border bg-background shadow-sm transition-colors focus-within:border-brand/60"
      >
        <textarea
          ref={input}
          aria-label="Message"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              onSend();
            }
          }}
          rows={2}
          placeholder={busy ? "Agent is working — your message will queue" : "Ask about the changes…"}
          className="block max-h-[260px] min-h-[44px] w-full resize-none overflow-y-auto bg-transparent px-3 pt-2.5 pb-1 text-[13px] leading-relaxed outline-none placeholder:text-muted-foreground field-input"
        />
        <div
          className="flex items-center gap-2 px-2 pb-2"
          onMouseDown={focusText}
        >
          {context &&
            (withContext ? (
              <span className="flex min-w-0 items-center gap-1 rounded border border-border py-0.5 pr-0.5 pl-1.5 text-[11px] text-muted-foreground">
                <ListOrdered size={11} className="shrink-0" />
                <span className="truncate">
                  Step {context.step} · {context.title}
                </span>
                <Tooltip label="Leave this step out of the message" side="top">
                  <button onClick={() => setWithContext(false)} className="shrink-0 rounded p-0.5 hover:bg-accent hover:text-foreground">
                    <X size={11} />
                  </button>
                </Tooltip>
              </span>
            ) : (
              <button
                onClick={() => setWithContext(true)}
                className="flex items-center gap-1 rounded px-1 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <ListOrdered size={11} />
                Include step {context.step}
              </button>
            ))}
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {busy && (
              <Tooltip label="Stop the agent" side="top">
                <button onClick={onStop} className="rounded-md border border-border p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground">
                  <Square size={13} />
                </button>
              </Tooltip>
            )}
            <Tooltip label={busy ? "Queue message" : "Send"} shortcut="Enter" side="top">
              <button onClick={onSend} disabled={!canSend} className="rounded-md bg-foreground p-1.5 text-background transition-opacity disabled:opacity-25">
                {sending ? <Loader2 size={14} className="animate-spin" /> : <ArrowUp size={14} />}
              </button>
            </Tooltip>
          </div>
        </div>
      </div>
      {error ? (
        <p className="mt-1.5 text-xs text-error">{error}</p>
      ) : (
        // Only while typing, so the idle box stays quiet.
        draft && (
          <p className="mt-1.5 flex items-center justify-end gap-1 text-[11px] text-muted-foreground">
            <kbd>Enter</kbd> to send · <kbd>Shift</kbd> <kbd>Enter</kbd> for a new line
          </p>
        )
      )}
    </div>
  );
}

function ChatRow({ item }: { item: ChatItem }) {
  const [open, setOpen] = useState(false);
  if (item.kind === "user") {
    if (item.hidden)
      return (
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
          <span className="h-px flex-1 bg-border" />
          {item.text}
          <span className="h-px flex-1 bg-border" />
        </div>
      );
    const { selection, question } = parseSelectionMessage(item.text.replace(/^<viewing step="\d+">.*<\/viewing>\n/, ""));
    return (
      <div className={`ml-8 rounded-md bg-accent px-3 py-2 text-sm ${item.queued ? "border border-dashed border-border opacity-70" : ""}`}>
        {selection && (
          <div className="mb-1.5">
            <Tooltip label={open ? "Hide the selected code" : "Show the selected code"} side="left">
              <button
                onClick={() => setOpen(!open)}
                className="flex max-w-full items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
              >
                <Code2 size={11} className="shrink-0" />
                <span className="truncate">{selection.path.split("/").pop()}</span>
                <span className="shrink-0">
                  {linesLabel(selection)}
                  {selection.side === "old" ? " (old)" : ""}
                </span>
                <ChevronRight size={11} className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
              </button>
            </Tooltip>
            {open && (
              <pre className="mt-1.5 max-h-56 overflow-auto rounded-md bg-background p-2 font-mono text-[11px] leading-relaxed">{selection.code}</pre>
            )}
          </div>
        )}
        <div className="whitespace-pre-wrap">{question}</div>
        {item.queued && (
          <div className="mt-1 text-[11px] text-muted-foreground">Queued · sent when the agent finishes its current step</div>
        )}
      </div>
    );
  }
  if (item.kind === "assistant") {
    return (
      <div className="text-sm">
        {item.streaming && !item.text && <div className="text-xs text-muted-foreground italic">Thinking…</div>}
        {item.text && <Markdown text={item.text} streaming={item.streaming} />}
      </div>
    );
  }
  if (item.name === "submit_guided_review")
    return (
      <div className="text-xs text-muted-foreground">
        {item.status === "running" ? "Submitting guide…" : item.status === "error" ? "Guide rejected, fixing…" : "Guide submitted"}
      </div>
    );
  return (
    <div className="text-xs">
      <Tooltip label={`${item.status === "running" ? "Running" : item.status === "error" ? "Failed" : "Ran"} ${item.name} · click to ${open ? "hide" : "show"} output`} side="left">
      <button onClick={() => setOpen(!open)} className="flex max-w-full items-center gap-1.5 text-muted-foreground hover:text-foreground">
        {item.status === "running" ? <Loader2 size={11} className="animate-spin" /> : <Wrench size={11} className={item.status === "error" ? "text-error" : ""} />}
        <span className="font-mono">{item.name}</span>
        <span className="truncate font-mono">{describeArgs(item.args)}</span>
        <ChevronRight size={11} className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      </Tooltip>
      {open && item.output && (
        <pre className="mt-1 max-h-64 overflow-auto rounded-md bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap">{item.output}</pre>
      )}
    </div>
  );
}
