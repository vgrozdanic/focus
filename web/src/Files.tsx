// The Files tab: every changed file, with a file tree that tracks what you have viewed, like GitHub's "Viewed" boxes
// and Critique's per-file reviewed marks. Keyboard: j / k move between files, v marks the current one viewed.
import type { FileDiffMetadata } from "@pierre/diffs";
import { Check, MessageSquare } from "lucide-react";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLocal } from "./api.ts";
import { DiffSettings, FileDiffView, fileSignature, type ViewedApi } from "./Diff.tsx";
import { useDrafts } from "./Write.tsx";

/** Viewed marks for one PR: path → the file signature it was viewed at. */
export function useViewed(prKey: string, files: FileDiffMetadata[]): ViewedApi {
  const [marks, setMarks] = useLocal<Record<string, string>>(`focus.viewed.${prKey}`, {});
  const isViewed = useCallback((file: FileDiffMetadata) => marks[file.name] === fileSignature(file), [marks]);
  return useMemo(
    () => ({
      isViewed,
      toggle: (file: FileDiffMetadata) => {
        const next = { ...marks };
        if (isViewed(file)) delete next[file.name];
        else next[file.name] = fileSignature(file);
        setMarks(next);
      },
      count: files.filter(isViewed).length,
    }),
    [marks, files, isViewed, setMarks],
  );
}

export function FilesView({ files, layout }: { files: FileDiffMetadata[]; layout: "split" | "unified" }) {
  const settings = useContext(DiffSettings);
  const viewed = settings.viewed!;
  const { drafts } = useDrafts();
  const [current, setCurrent] = useState(files[0]?.name);
  const scroller = useRef<HTMLDivElement>(null);

  const go = (name: string) => {
    setCurrent(name);
    scroller.current?.querySelector(`[data-file="${CSS.escape(name)}"]`)?.scrollIntoView({ block: "start" });
  };

  // Keep "current" in step with scrolling: the file whose header is nearest the top.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => {
      const top = el.getBoundingClientRect().top;
      let best: string | undefined;
      for (const section of el.querySelectorAll<HTMLElement>("[data-file]")) {
        if (section.getBoundingClientRect().top - top <= 60) best = section.dataset.file;
      }
      if (best) setCurrent(best);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest("input,textarea,select,[contenteditable]")) return;
      const index = files.findIndex((f) => f.name === current);
      if (e.key === "j" && index < files.length - 1) go(files[index + 1].name);
      else if (e.key === "k" && index > 0) go(files[index - 1].name);
      else if (e.key === "v" && index >= 0) {
        const file = files[index];
        const wasViewed = viewed.isViewed(file);
        viewed.toggle(file);
        // Marking viewed moves on, as in GitHub: the next unviewed file comes up.
        if (!wasViewed) {
          const next = files.slice(index + 1).find((f) => !viewed.isViewed(f));
          if (next) go(next.name);
        }
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  const comments = (path: string) =>
    (settings.threads?.get(path) ?? []).filter((t) => !t.outdated && !t.resolved).length + drafts.filter((d) => d.path === path).length;

  return (
    <div className="flex min-h-0 flex-1">
      <nav aria-label="Changed files" className="flex w-64 shrink-0 flex-col border-r border-border">
        <div className="border-b border-border px-3 py-2">
          <div className="flex items-center justify-between text-[12px]">
            <span className="font-semibold">Files</span>
            <span data-progress className="text-muted-foreground tabular-nums">
              {viewed.count} of {files.length} viewed
            </span>
          </div>
          <div className="mt-1.5 h-1 overflow-hidden rounded bg-muted">
            <div className="h-full bg-success transition-[width]" style={{ width: `${files.length ? (viewed.count / files.length) * 100 : 0}%` }} />
          </div>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto py-1">
          {files.map((file) => {
            const slash = file.name.lastIndexOf("/");
            const isViewed = viewed.isViewed(file);
            const n = comments(file.name);
            const stats = settings.stats?.get(file.name);
            return (
              <li key={file.name}>
                <button
                  onClick={() => go(file.name)}
                  aria-current={current === file.name}
                  title={file.name}
                  className={`flex w-full items-center gap-2 px-3 py-1 text-left text-[12px] ${current === file.name ? "bg-accent" : "hover:bg-accent/60"}`}
                >
                  <span className={`flex size-3.5 shrink-0 items-center justify-center rounded-sm border ${isViewed ? "border-success bg-success text-background" : "border-border"}`}>
                    {isViewed && <Check size={10} strokeWidth={3} />}
                  </span>
                  <span className={`min-w-0 flex-1 ${isViewed ? "text-muted-foreground" : ""}`}>
                    <span className="block truncate">{file.name.slice(slash + 1)}</span>
                    {slash > 0 && <span className="block truncate text-[11px] text-muted-foreground">{file.name.slice(0, slash)}</span>}
                  </span>
                  {n > 0 && (
                    <span className="flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground">
                      <MessageSquare size={11} />
                      {n}
                    </span>
                  )}
                  {stats && (
                    <span className="shrink-0 font-mono text-[10.5px]">
                      <span className="text-success">+{stats.additions}</span> <span className="text-error">−{stats.deletions}</span>
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">
          <kbd>j</kbd> <kbd>k</kbd> move · <kbd>v</kbd> viewed
        </p>
      </nav>
      <div ref={scroller} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {files.map((file) => (
          <FileDiffView key={file.name} file={file} layout={layout} />
        ))}
      </div>
    </div>
  );
}
