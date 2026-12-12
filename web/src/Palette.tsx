// Keyboard-first navigation: ⌘K jumps to any PR or command; ? lists every shortcut.
import { useEffect, useMemo, useRef, useState } from "react";
import type { PrSummary } from "../../shared/types.ts";
import type { PrListView } from "./api.ts";
import { mod } from "./panels.tsx";

export type Command = { id: string; label: string; hint?: string; run: () => void };

/** All PRs the app knows about (requested, involved, yours), each once. */
function allPrs(list?: PrListView): PrSummary[] {
  const byKey = new Map<string, PrSummary>();
  for (const pr of [...(list?.groups.flatMap((g) => g.prs) ?? []), ...(list?.involved?.map((i) => i.pr) ?? []), ...(list?.mine?.map((m) => m.pr) ?? [])])
    byKey.set(pr.key, pr);
  return [...byKey.values()];
}

export function CommandPalette({
  list,
  commands,
  onSelectPr,
  onClose,
}: {
  list?: PrListView;
  commands: Command[];
  onSelectPr: (key: string, kind?: "issue") => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const items = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const match = (text: string) => words.every((w) => text.toLowerCase().includes(w));
    const prs = allPrs(list)
      .filter((pr) => match(`${pr.title} ${pr.repo}#${pr.number} ${pr.number} ${pr.author}`))
      .slice(0, 30)
      .map((pr) => ({ id: pr.key, label: pr.title, hint: `${pr.repo.split("/")[1]}#${pr.number} · ${pr.author}`, run: () => onSelectPr(pr.key) }));
    const issues = (list?.issues ?? [])
      .map((i) => i.issue)
      .filter((issue) => match(`${issue.title} ${issue.repo}#${issue.number} ${issue.number} ${issue.author} issue`))
      .slice(0, 20)
      .map((issue) => ({ id: `issue:${issue.key}`, label: issue.title, hint: `issue · ${issue.repo.split("/")[1]}#${issue.number}`, run: () => onSelectPr(issue.key, "issue") }));
    return [...commands.filter((c) => match(`${c.label} ${c.hint ?? ""}`)), ...prs, ...issues];
  }, [query, list, commands, onSelectPr]);

  useEffect(() => setIndex(0), [query]);
  const choose = (i: number) => {
    const item = items[i];
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/30 pt-[12vh]" onMouseDown={onClose}>
      <div role="dialog" aria-label="Go to" className="w-[560px] max-w-[calc(100vw-32px)] overflow-hidden rounded-md border border-border bg-card shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={input}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            else if (e.key === "ArrowDown") (e.preventDefault(), setIndex((i) => Math.min(items.length - 1, i + 1)));
            else if (e.key === "ArrowUp") (e.preventDefault(), setIndex((i) => Math.max(0, i - 1)));
            else if (e.key === "Enter") (e.preventDefault(), choose(index));
          }}
          placeholder="Go to a pull request, issue or command…"
          className="w-full border-b border-border bg-transparent px-4 py-3 text-[14px] outline-none placeholder:text-muted-foreground"
        />
        <ul role="listbox" className="max-h-[50vh] overflow-y-auto py-1">
          {items.length === 0 && <li className="px-4 py-3 text-muted-foreground">Nothing matches.</li>}
          {items.map((item, i) => (
            <li key={item.id} role="option" aria-selected={i === index}>
              <button
                onMouseEnter={() => setIndex(i)}
                onClick={() => choose(i)}
                className={`flex w-full items-baseline gap-3 px-4 py-1.5 text-left ${i === index ? "bg-accent" : ""}`}
              >
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.hint && <span className="shrink-0 text-[11.5px] text-muted-foreground">{item.hint}</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

const SHORTCUTS: [string, [string, string][]][] = [
  [
    "Everywhere",
    [
      [`${mod}K`, "Go to a pull request or command"],
      [`${mod}B`, "Show or hide the pull request list"],
      [`${mod}L`, "Show or hide the chat"],
      [`${mod},`, "Settings"],
      ["?", "This list"],
    ],
  ],
  [
    "Inbox overview",
    [
      ["↑  ↓  j  k", "Move"],
      ["Enter  o", "Open"],
      ["e", "Mark as read"],
    ],
  ],
  [
    "Guide",
    [
      ["→  j", "Next step"],
      ["←  k", "Previous step"],
    ],
  ],
  [
    "Files",
    [
      ["j", "Next file"],
      ["k", "Previous file"],
      ["v", "Mark the file viewed and go to the next one"],
    ],
  ],
  [
    "Diff",
    [
      ["Click a line number", "Select a line; shift-click for a range"],
      ["Esc", "Close the box under the selection"],
      [`${mod}Enter`, "Post a comment or reply"],
    ],
  ],
];

export function ShortcutsSheet({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => (e.key === "Escape" || e.key === "?") && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/30 pt-[12vh]" onMouseDown={onClose}>
      <div role="dialog" aria-label="Keyboard shortcuts" className="w-[520px] max-w-[calc(100vw-32px)] rounded-md border border-border bg-card p-5 shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <h2 className="text-[14px] font-semibold">Keyboard shortcuts</h2>
        <div className="mt-3 space-y-4">
          {SHORTCUTS.map(([section, rows]) => (
            <section key={section}>
              <h3 className="section-title mb-1">{section}</h3>
              <dl className="divide-y divide-border">
                {rows.map(([keys, what]) => (
                  <div key={keys} className="flex items-center justify-between py-1.5">
                    <dd className="text-muted-foreground">{what}</dd>
                    <dt>
                      <kbd>{keys}</kbd>
                    </dt>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
