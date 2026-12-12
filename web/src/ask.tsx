// Asking the agent about a selected range of a diff, the way Plannotator does: select lines, ask inline, read the
// answer in the chat panel.
import type { FileDiffMetadata, SelectedLineRange } from "@pierre/diffs";
import { ArrowUp, Loader2, X } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ChatItem } from "../../shared/types.ts";
import { api } from "./api.ts";
import { Tooltip } from "./Tooltip.tsx";
import { Composer, DiscussionActions, useDrafts } from "./Write.tsx";

/** A selected range of one file, on one side of the diff. */
export type CodeSelection = { path: string; side: "old" | "new"; start: number; end: number; code: string };

type AskApi = {
  /** The one open ask box, across every diff on screen. */
  open?: { path: string; range: SelectedLineRange };
  setOpen: (open?: { path: string; range: SelectedLineRange }) => void;
  ask: (selection: CodeSelection, question: string) => Promise<void>;
  chat: ChatItem[];
};

export const AskContext = createContext<AskApi>({ setOpen: () => {}, ask: async () => {}, chat: [] });
export const useAsk = () => useContext(AskContext);

const strip = (line: string | undefined) => (line ?? "").replace(/\r?\n$/, "");

/** Each side's lines the patch shows, by line number. After Ultimate's `extensions/review/lines.ts`. */
function linesOf(diff: FileDiffMetadata) {
  const old = new Map<number, string>();
  const next = new Map<number, string>();
  for (const hunk of diff.hunks) {
    let oldLine = hunk.deletionStart;
    let newLine = hunk.additionStart;
    for (const part of hunk.hunkContent) {
      if (part.type === "context")
        for (let i = 0; i < part.lines; i++) {
          old.set(oldLine++, strip(diff.deletionLines[part.deletionLineIndex + i]));
          next.set(newLine++, strip(diff.additionLines[part.additionLineIndex + i]));
        }
      else {
        for (let i = 0; i < part.deletions; i++) old.set(oldLine++, strip(diff.deletionLines[part.deletionLineIndex + i]));
        for (let i = 0; i < part.additions; i++) next.set(newLine++, strip(diff.additionLines[part.additionLineIndex + i]));
      }
    }
  }
  return { old, new: next };
}

const MAX_LINES = 120;

/** The selected lines' text: from the full file when it was loaded (expanded context), else from the patch. */
export function selectionOf(
  diff: FileDiffMetadata,
  range: SelectedLineRange,
  full?: { old: string[] | null; new: string[] },
): CodeSelection {
  const side = (range.endSide ?? range.side) === "deletions" ? "old" : "new";
  const start = Math.min(range.start, range.end);
  const end = Math.max(range.start, range.end);
  const fullLines = full?.[side];
  const patchLines = linesOf(diff)[side];
  const shown: string[] = [];
  for (let line = start; line <= end && shown.length < MAX_LINES; line++) {
    const text = fullLines ? fullLines[line - 1] : patchLines.get(line);
    if (text !== undefined) shown.push(text.replace(/\r$/, ""));
  }
  if (end - start + 1 > MAX_LINES) shown.push(`… (${end - start + 1 - MAX_LINES} more lines; read the file for the rest)`);
  return { path: diff.name, side, start, end, code: shown.join("\n") };
}

export const linesLabel = (s: { start: number; end: number }) => (s.start === s.end ? `L${s.start}` : `L${s.start}–${s.end}`);

// --- The message format: a tagged excerpt the agent reads, and the chat parses back into a chip. -----------------

const fence = (code: string) => "`".repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map((m) => m[0].length + 1)));

export function selectionMessage(s: CodeSelection, question: string) {
  const ext = s.path.split(".").pop() ?? "";
  const f = fence(s.code);
  return `<code-selection path="${s.path}" side="${s.side}" start="${s.start}" end="${s.end}">
Lines ${s.start}-${s.end} of the ${s.side === "new" ? "new (head)" : "old (base)"} version:
${f}${ext}
${s.code}
${f}
</code-selection>
${question}`;
}

const TAG = /^<code-selection path="([^"]+)" side="(old|new)" start="(\d+)" end="(\d+)">\n[^\n]*\n([\s\S]*?)\n<\/code-selection>\n?/;

/** Splits a chat message into its code selection (if any) and the question. */
export function parseSelectionMessage(text: string): { selection?: CodeSelection; question: string } {
  const m = TAG.exec(text);
  if (!m) return { question: text };
  const code = m[5].replace(/^`{3,}[^\n]*\n/, "").replace(/\n`{3,}$/, "");
  return { selection: { path: m[1], side: m[2] as "old" | "new", start: Number(m[3]), end: Number(m[4]), code }, question: text.slice(m[0].length) };
}

// --- The inline box -------------------------------------------------------------------------------------------------

/** Markdown as plain text, for one-line previews. */
const plain = (md: string) =>
  md
    .replace(/```[\s\S]*?```/g, "[code]")
    .replace(/[*_~`#>]+/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

const QUICK = ["Explain this", "Could this break anything?", "Who calls this?", "Why was this changed?"];

export function AskBox({ selection, onClose }: { selection: CodeSelection; onClose: () => void }) {
  const { ask, chat } = useAsk();
  const github = useContext(DiscussionActions);
  const drafts = useDrafts();
  const [mode, setMode] = useState<"ask" | "comment">("ask");
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  // `autoFocus` loses to the diff, which keeps focus on the line number or gutter button it was clicked through.
  // Focus once the click has fully finished.
  useEffect(() => {
    const id = setTimeout(() => input.current?.focus(), 0);
    return () => clearTimeout(id);
  }, []);

  const submit = async (text: string) => {
    if (!text.trim() || sending) return;
    setSending(true);
    setError(undefined);
    try {
      await ask(selection, text.trim());
      setQuestion("");
      setSent(true);
      setTimeout(() => setSent(false), 4000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  // Earlier questions on overlapping lines of this file, newest first, each with its answer so far.
  const history = chat
    .flatMap((item, index) => {
      if (item.kind !== "user") return [];
      const { selection: s, question: q } = parseSelectionMessage(item.text);
      if (!(s && s.path === selection.path && s.side === selection.side && s.start <= selection.end && s.end >= selection.start)) return [];
      const next = chat.slice(index + 1);
      const until = next.findIndex((c) => c.kind === "user" && !c.queued);
      const answer = (until < 0 ? next : next.slice(0, until)).filter((c) => c.kind === "assistant" && c.text).at(-1);
      const status = item.queued ? "queued" : answer?.kind === "assistant" ? (answer.streaming ? "answering" : "answered") : "thinking";
      return [{ id: item.id, question: q, lines: s, status, answer: answer?.kind === "assistant" ? answer.text : "" }];
    })
    .reverse()
    .slice(0, 5);

  return (
    <div className="mx-3 my-2 max-w-xl rounded-md border border-border bg-card p-3 font-sans text-[13px] shadow-md" onClick={(e) => e.stopPropagation()}>
      <div className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
        <div role="tablist" className="flex gap-0.5 rounded-md bg-muted p-0.5">
          <button
            role="tab"
            aria-selected={mode === "ask"}
            onClick={() => setMode("ask")}
            className={`flex items-center gap-1 rounded px-1.5 py-0.5 ${mode === "ask" ? "bg-card text-foreground shadow-sm" : "hover:text-foreground"}`}
          >
            Ask
          </button>
          {github && (
            <button
              role="tab"
              aria-selected={mode === "comment"}
              onClick={() => setMode("comment")}
              className={`flex items-center gap-1 rounded px-1.5 py-0.5 ${mode === "comment" ? "bg-card text-foreground shadow-sm" : "hover:text-foreground"}`}
            >
              Comment
            </button>
          )}
        </div>
        <span className="font-mono">{linesLabel(selection)}</span>
        {selection.side === "old" && <span>(old version)</span>}
        <Tooltip label="Close" shortcut="Esc" side="left">
          <button onClick={onClose} className="ml-auto rounded p-0.5 hover:bg-accent hover:text-foreground">
            <X size={13} />
          </button>
        </Tooltip>
      </div>
      {mode === "comment" && github ? (
        <Composer
          autoFocus
          placeholder="Comment on these lines…"
          submitLabel="Add to review"
          onCancel={onClose}
          // Like GitHub's "Start a review": comments wait and go out together with your verdict.
          onSubmit={async (body) => {
            drafts.add({ path: selection.path, line: selection.end, startLine: selection.start, side: selection.side === "old" ? "LEFT" : "RIGHT", body });
            onClose();
          }}
          secondary={{
            label: "Comment now",
            onSubmit: async (body) => {
              const side = selection.side === "old" ? "LEFT" : "RIGHT";
              github.update(await api.inline(github.prKey, { path: selection.path, line: selection.end, side, startLine: selection.start, startSide: side, body }));
              onClose();
            },
          }}
        />
      ) : (
        <>
      <div className="flex items-end gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 focus-within:border-brand/60">
        <textarea
          ref={input}
          value={question}
          disabled={sending}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit(question);
            }
          }}
          rows={Math.min(6, Math.max(1, question.split("\n").length))}
          placeholder="Ask about these lines…"
          className="field-input flex-1 resize-none bg-transparent outline-none placeholder:text-muted-foreground"
        />
        <Tooltip label="Send question" shortcut="Enter" side="top">
          <button
            onClick={() => submit(question)}
            disabled={!question.trim() || sending}
            className="rounded-md bg-foreground p-1 text-background disabled:opacity-30"
          >
            {sending ? <Loader2 size={13} className="animate-spin" /> : <ArrowUp size={13} />}
          </button>
        </Tooltip>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {QUICK.map((q) => (
          <button
            key={q}
            disabled={sending}
            onClick={() => submit(q)}
            className="rounded border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:border-foreground/40 hover:text-foreground"
          >
            {q}
          </button>
        ))}
      </div>
      {error && <p className="mt-2 text-xs text-error">{error}</p>}
      {sent && (
        <p role="status" className="mt-2 text-xs text-success">
          ✓ Sent. The answer appears in the chat{chat.some((c) => c.kind === "user" && c.queued) ? " once the agent finishes what it's doing" : ""}.
        </p>
      )}
      {history.length > 0 && (
        <div className="mt-3 space-y-1 border-t border-border pt-2">
          <div className="text-[11px] text-muted-foreground">Asked on these lines</div>
          {history.map((h) => (
            <Tooltip key={h.id} label="Show in chat" side="left">
              <button
                onClick={() => document.getElementById(`chat-${h.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                className="block w-full rounded px-1.5 py-1 text-left hover:bg-accent"
              >
                <span className="flex items-baseline gap-2">
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{linesLabel(h.lines)}</span>
                  <span className="truncate text-xs">{h.question}</span>
                  <span className={`ml-auto shrink-0 text-[10px] ${h.status === "answered" ? "text-muted-foreground" : "text-brand"}`}>{h.status}</span>
                </span>
                {h.answer && <span className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">{plain(h.answer)}</span>}
              </button>
            </Tooltip>
          ))}
        </div>
      )}
        </>
      )}
    </div>
  );
}
