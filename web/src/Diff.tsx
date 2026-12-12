import { type FileDiffContentsLoader, type FileDiffMetadata, parsePatchFiles, type SelectedLineRange } from "@pierre/diffs";
import { FileDiff } from "@pierre/diffs/react";
import { ChevronDown, ChevronRight, MessageSquare, Trash2 } from "lucide-react";
import { createContext, useContext, useMemo, useState } from "react";
import type { GuideConcern, ReviewThread } from "../../shared/types.ts";
import { type Draft, useDrafts } from "./Write.tsx";
import { prPath } from "./api.ts";
import { AskBox, selectionOf, useAsk } from "./ask.tsx";
import { ThreadCard } from "./Discussion.tsx";
import { Markdown } from "./Markdown.tsx";
import { SeverityBadge } from "./PrView.tsx";
import { Tooltip } from "./Tooltip.tsx";
import { useIsDark } from "./theme.ts";

/** One object type, not a union: the library's annotation type distributes over unions. */
type Note = {
  note:
    | { kind: "concern"; concern: GuideConcern }
    | { kind: "ask"; range: SelectedLineRange }
    | { kind: "thread"; thread: ReviewThread }
    | { kind: "draft"; draft: Draft };
};


export function useParsedPatch(patch: string | undefined, cacheKey: string) {
  return useMemo(() => {
    const byPath = new Map<string, FileDiffMetadata>();
    if (!patch) return byPath;
    for (const parsed of parsePatchFiles(patch, { cacheKeyPrefix: cacheKey })) for (const file of parsed.files) byPath.set(file.name, file);
    return byPath;
  }, [patch, cacheKey]);
}

/** Per-PR diff settings shared by every diff on screen. */
export const DiffSettings = createContext<{
  loadFiles?: FileDiffContentsLoader;
  fullFile: boolean;
  loaded?: LoadedFiles;
  /** GitHub review threads by path, shown on their lines. */
  threads?: Map<string, ReviewThread[]>;
  /** Per-file "Viewed" marks (reset when the file's content changes). */
  viewed?: ViewedApi;
  /** Lines added/removed per path, for the file headers. */
  stats?: Map<string, { additions: number; deletions: number }>;
  /** Distance from the top of the scroll area that file headers stick at (below other sticky bars). */
  stickyTop?: number;
}>({ fullFile: false });

export type ViewedApi = { isViewed: (file: FileDiffMetadata) => boolean; toggle: (file: FileDiffMetadata) => void; count: number };

/** A file's content identity on both sides: "Viewed" holds only while it is unchanged, as in Critique and GitHub. */
export const fileSignature = (file: FileDiffMetadata) => `${file.prevObjectId ?? ""}..${file.newObjectId ?? ""}:${file.cacheKey ?? ""}`;

/** Full contents fetched so far, by path: lets a question quote lines revealed by expanding the context. */
export type LoadedFiles = Map<string, { old: string[] | null; new: string[] }>;

/**
 * Loads a changed file's full contents on both sides (the PR's merge base and head), so the diff can expand the
 * unchanged lines around each hunk. Only called for changed or renamed files; added and deleted ones are complete.
 */
export function contentsLoader(prKey: string, loaded: LoadedFiles): FileDiffContentsLoader {
  return async (file) => {
    const params = new URLSearchParams({ path: file.name, oldPath: file.prevName ?? file.name });
    const res = await fetch(`/api/prs/${prPath(prKey)}/contents?${params}`);
    if (!res.ok) throw new Error(`Could not load ${file.name}`);
    const body = (await res.json()) as { baseSha: string; headSha: string; old: string | null; new: string | null };
    if (body.new === null) throw new Error(`${file.name} is missing at head`);
    loaded.set(file.name, { old: body.old?.split("\n") ?? null, new: body.new.split("\n") });
    const newFile = { name: file.name, contents: body.new, cacheKey: `${body.headSha}:${file.name}` };
    if (file.type === "rename-pure") return { oldFile: null, newFile };
    if (body.old === null) throw new Error(`${file.prevName ?? file.name} is missing at the merge base`);
    return { oldFile: { name: file.prevName ?? file.name, contents: body.old, cacheKey: `${body.baseSha}:${file.prevName ?? file.name}` }, newFile };
  };
}

/**
 * One file's diff under a sticky header (path, size, comments, Viewed). Click a line number (shift-click or drag for a
 * range) or the gutter `+` to ask about those lines or comment on them; the box opens inline under the selection.
 * GitHub threads, pending comments and the guide's concerns sit on their lines. Viewed files fold away.
 */
export function FileDiffView({
  file,
  concerns = [],
  layout,
  ...overrides
}: {
  file: FileDiffMetadata;
  concerns?: GuideConcern[];
  layout: "split" | "unified";
  /** Full contents for expanding the context; without it only the patch's own lines can be shown. */
  loadFiles?: FileDiffContentsLoader;
  /** Show every line of the file instead of collapsing unchanged runs. */
  fullFile?: boolean;
}) {
  const isDark = useIsDark();
  const settings = useContext(DiffSettings);
  const loadFiles = overrides.loadFiles ?? settings.loadFiles;
  const fullFile = overrides.fullFile ?? settings.fullFile;
  const { open, setOpen } = useAsk();
  const [dragging, setDragging] = useState<SelectedLineRange | null>(null);
  const mine = open?.path === file.name ? open.range : undefined;

  const threads = settings.threads?.get(file.name);
  const { drafts, remove: removeDraft } = useDrafts();
  const fileDrafts = useMemo(() => drafts.filter((d) => d.path === file.name), [drafts, file.name]);
  const viewed = settings.viewed?.isViewed(file) ?? false;
  const [folded, setFolded] = useState<boolean>();
  const collapsed = folded ?? viewed;
  const annotations = useMemo(() => {
    const notes: { side: "additions" | "deletions"; lineNumber: number; metadata: Note }[] = [
      ...fileDrafts.map((d) => ({ side: d.side === "LEFT" ? "deletions" : "additions", lineNumber: d.line, metadata: { note: { kind: "draft", draft: d } } }) as const),
      ...(threads ?? [])
        .filter((t) => !t.outdated && t.line)
        .map((t) => ({ side: t.side === "LEFT" ? "deletions" : "additions", lineNumber: t.line!, metadata: { note: { kind: "thread", thread: t } } }) as const),
      ...concerns
        .filter((c) => c.line)
        .map((c) => ({ side: "additions", lineNumber: c.line!, metadata: { note: { kind: "concern", concern: c } } }) as const),
    ];
    if (mine) {
      const side = (mine.endSide ?? mine.side) === "deletions" ? "deletions" : "additions";
      notes.push({ side, lineNumber: Math.max(mine.start, mine.end), metadata: { note: { kind: "ask", range: mine } } });
    }
    return notes;
  }, [concerns, mine, threads, fileDrafts]);

  const options = useMemo(
    () => ({
      theme: { dark: "vitesse-dark", light: "vitesse-light" } as const,
      themeType: isDark ? ("dark" as const) : ("light" as const),
      diffStyle: layout,
      diffIndicators: "bars" as const,
      lineDiffType: "word" as const,
      overflow: "scroll" as const,
      disableFileHeader: true,
      // Expand context around hunks: each click on a separator reveals this many lines above/below.
      loadDiffFiles: loadFiles,
      hunkSeparators: "line-info" as const,
      expansionLineCount: 20,
      expandUnchanged: fullFile,
      enableLineSelection: true,
      enableGutterUtility: true,
      onLineSelectionStart: setDragging,
      onLineSelectionChange: setDragging,
      onLineSelectionEnd: (range: SelectedLineRange | null) => {
        setDragging(null);
        // Clicking the selected line again clears it and closes the box.
        setOpen(range ? { path: file.name, range } : undefined);
      },
      onGutterUtilityClick: (range: SelectedLineRange) => setOpen({ path: file.name, range }),
    }),
    [isDark, layout, file.name, setOpen, loadFiles, fullFile],
  );

  const stats = settings.stats?.get(file.name);
  const comments = (threads ?? []).filter((t) => !t.outdated).length + fileDrafts.length;
  const slash = file.name.lastIndexOf("/");
  return (
    <section data-file={file.name} aria-label={file.name} className="scroll-mt-12 rounded-md border border-border">
      <header
        style={{ top: settings.stickyTop ?? 0 }}
        className={`sticky z-[5] flex h-9 items-center gap-2 border-border bg-card px-2 text-[12.5px] ${collapsed ? "rounded-md" : "rounded-t-md border-b"}`}
      >
        <button
          aria-label={collapsed ? `Expand ${file.name}` : `Collapse ${file.name}`}
          onClick={() => setFolded(!collapsed)}
          className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </button>
        <span className="min-w-0 truncate font-mono text-[12px]">
          <span className="text-muted-foreground">{file.name.slice(0, slash + 1)}</span>
          {file.name.slice(slash + 1)}
        </span>
        {file.prevName && file.prevName !== file.name && <span className="shrink-0 text-[11px] text-muted-foreground">renamed from {file.prevName}</span>}
        <span className="ml-auto flex shrink-0 items-center gap-3 text-[11.5px] text-muted-foreground">
          {comments > 0 && (
            <span className="flex items-center gap-1">
              <MessageSquare size={12} /> {comments}
            </span>
          )}
          {stats && (
            <span className="font-mono">
              <span className="text-success">+{stats.additions}</span> <span className="text-error">−{stats.deletions}</span>
            </span>
          )}
          {settings.viewed && (
            <Tooltip label="Mark as viewed; it unmarks itself if the file changes" shortcut="v" side="left">
              <label className="flex cursor-pointer items-center gap-1.5 rounded border border-border px-1.5 py-0.5 text-foreground hover:bg-accent">
                <input type="checkbox" className="accent-[var(--brand)]" checked={viewed} onChange={() => (setFolded(undefined), settings.viewed!.toggle(file))} />
                Viewed
              </label>
            </Tooltip>
          )}
        </span>
      </header>
      {!collapsed && (
    <FileDiff<Note>
      className="block overflow-hidden rounded-b-md"
      fileDiff={file}
      lineAnnotations={annotations}
      selectedLines={dragging ?? mine ?? null}
      options={options}
      renderAnnotation={(annotation) => {
        const note = annotation.metadata.note;
        if (note.kind === "thread") return <ThreadCard key={note.thread.id} thread={note.thread} />;
        if (note.kind === "draft") return <DraftCard draft={note.draft} onDelete={() => removeDraft(note.draft.id)} />;
        if (note.kind === "ask")
          return <AskBox key={`${note.range.start}-${note.range.end}`} selection={selectionOf(file, note.range, settings.loaded?.get(file.name))} onClose={() => setOpen(undefined)} />;
        return (
          <div className="mx-3 my-2 border-l-2 border-border bg-card py-1.5 pr-3 pl-3 font-sans text-[13px]">
            <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
              <SeverityBadge severity={note.concern.severity} />
              <span>from the guide</span>
              <Tooltip label="Ask the agent about this concern" side="left">
                <button
                  onClick={() => setOpen({ path: file.name, range: { start: note.concern.line!, end: note.concern.line!, side: "additions" } })}
                  className="ml-auto rounded px-1.5 py-0.5 hover:bg-accent hover:text-foreground"
                >
                  Ask about this
                </button>
              </Tooltip>
            </div>
            <Markdown text={note.concern.comment} className="mt-0.5" />
          </div>
        );
      }}
    />
      )}
    </section>
  );
}

/** A comment you wrote that waits in your pending review until you submit it. */
function DraftCard({ draft, onDelete }: { draft: Draft; onDelete: () => void }) {
  return (
    <div data-draft={draft.id} className="mx-3 my-2 rounded-md border border-dashed border-border bg-card px-3 py-2 font-sans text-[13px]">
      <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
        <span className="status text-warning">Pending</span>
        <span>{draft.startLine && draft.startLine !== draft.line ? `L${draft.startLine}–${draft.line}` : `L${draft.line}`}</span>
        <span>· posted when you submit your review</span>
        <Tooltip label="Delete this pending comment" side="left">
          <button onClick={onDelete} aria-label="Delete pending comment" className="ml-auto rounded p-0.5 hover:bg-accent hover:text-foreground">
            <Trash2 size={12} />
          </button>
        </Tooltip>
      </div>
      <Markdown text={draft.body} className="mt-1" />
    </div>
  );
}
