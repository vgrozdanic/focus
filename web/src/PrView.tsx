import { ArrowLeft, ArrowRight, Check, ExternalLink, FoldVertical, Loader2, RotateCcw, Square, UnfoldVertical } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { finishedGuide } from "../../shared/guide.ts";
import type { FinishedGuide, Guide, GuideConcern, ModelOption, PrDetails, PrDiscussion, ReviewThread, ReviewView, Severity } from "../../shared/types.ts";
import { api, timeAgo, useAsync, useDiscussion, useLocal } from "./api.ts";
import { Conversation, ReviewStatus } from "./Discussion.tsx";
import { DiscussionActions, DraftsContext, ReviewButton, useDraftStore } from "./Write.tsx";
import { FilesView, useViewed } from "./Files.tsx";
import { contentsLoader, DiffSettings, FileDiffView, type LoadedFiles, useParsedPatch } from "./Diff.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { Markdown } from "./Markdown.tsx";
import { Tooltip } from "./Tooltip.tsx";

export function PrView({
  prKey,
  review,
  models,
  defaultModel,
  step,
  onStep,
}: {
  prKey: string;
  models?: ModelOption[];
  defaultModel?: string;
  review?: ReviewView;
  step: number;
  onStep: (step: number) => void;
}) {
  const pr = useAsync(() => api.pr(prKey), [prKey]);
  const [tab, setTab] = useState<"guide" | "files">("guide");
  const [layout, setLayout] = useLocal<"split" | "unified">("focus.layout", "unified");
  const [fullFile, setFullFile] = useLocal("focus.fullFile", false);
  const parsed = useParsedPatch(pr.data?.patch, `${prKey}@${pr.data?.headSha}`);
  const files = useMemo(() => [...parsed.values()], [parsed]);
  const loaded = useMemo(() => new Map() as LoadedFiles, [prKey]);
  const loadFiles = useMemo(() => contentsLoader(prKey, loaded), [prKey, loaded]);
  const [discussion, setDiscussion] = useDiscussion(prKey);
  const actions = useMemo(() => ({ prKey, update: setDiscussion }), [prKey, setDiscussion]);
  const drafts = useDraftStore(prKey);
  const viewed = useViewed(prKey, files);
  // Opening a PR marks its comments so far as seen (it leaves the inbox's "new comments" list).
  useEffect(() => {
    api.seen(prKey, { activity: true }).catch(() => {});
  }, [prKey]);
  const threads = useMemo(() => {
    const byPath = new Map<string, ReviewThread[]>();
    for (const t of discussion?.threads ?? []) byPath.set(t.path, [...(byPath.get(t.path) ?? []), t]);
    return byPath;
  }, [discussion]);
  const stats = useMemo(() => new Map((pr.data?.files ?? []).map((f) => [f.path, f])), [pr.data]);
  const diffSettings = useMemo(
    () => ({ loadFiles, fullFile, loaded, threads, viewed, stats, stickyTop: tab === "guide" ? 41 : 0 }),
    [loadFiles, fullFile, loaded, threads, viewed, stats, tab],
  );
  const [jump, setJump] = useState(0);
  useEffect(() => {
    if (jump) document.getElementById("conversation")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [jump]);
  const showComments = () => {
    setTab("guide");
    onStep(0);
    setJump((n) => n + 1);
  };
  const submitReview = async (event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT", body: string) => {
    const comments = drafts.drafts.map(({ id: _, ...d }) => ({ ...d, startSide: d.side }));
    setDiscussion(await api.review(prKey, event, body, comments));
    drafts.clear();
  };

  if (pr.error) return <div className="p-8 text-error">Could not load {prKey}: {pr.error}</div>;
  if (!pr.data) return <div className="p-8 text-muted-foreground">Loading {prKey}…</div>;
  const details = pr.data;
  const guideState = review?.guide;
  // Diff options only matter while a diff is on screen: the Files tab, or a guide step.
  const showsDiff = tab === "files" || step > 0;

  return (
    <DiscussionActions.Provider value={actions}>
    <DraftsContext.Provider value={drafts}>
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="border-b border-border px-6 pt-4">
        <div className="flex items-start gap-3">
          <h2 className="min-w-0 flex-1 text-[16px] leading-snug font-semibold">
            {details.title} <span className="font-normal text-muted-foreground">#{details.number}</span>
          </h2>
          <div className="flex shrink-0 items-center gap-2">
            <ReviewButton pending={drafts.drafts.length} onSubmit={submitReview} />
            <Tooltip label="Open on GitHub">
              <a href={details.url} target="_blank" rel="noreferrer" className="btn btn-sm px-1.5">
                <ExternalLink size={13} />
              </a>
            </Tooltip>
          </div>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[12px] text-muted-foreground">
          <span className="text-foreground">{details.author}</span>
          <span>wants to merge into</span>
          <Tooltip label={`${details.headRef} → ${details.baseRef}`}>
            <span className="rounded bg-muted px-1 font-mono text-[11.5px]">{details.baseRef}</span>
          </Tooltip>
          <span>·</span>
          <span>{details.repo}</span>
          <span>·</span>
          <span>opened {timeAgo(details.createdAt)} ago</span>
          {review?.key === prKey && models && defaultModel && (
            <ModelPicker label="PR model" models={models} value={review.model ?? defaultModel}
              disabled={review.busy || guideState?.status === "running"} confirmHistory={!!review.conversationId}
              onChange={(model) => api.switchModel(prKey, model, !!review.conversationId)} />
          )}
        </div>
        {discussion && (
          <div className="mt-2">
            <ReviewStatus discussion={discussion} onShowComments={showComments} />
          </div>
        )}
        <nav className="mt-4 flex items-center gap-6 text-[13px]">
          {(["guide", "files"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              aria-current={tab === t}
              className={`-mb-px flex items-center gap-1.5 border-b-2 pb-2.5 ${tab === t ? "border-foreground font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
            >
              {t === "guide" ? (
                <>
                  Guide
                  {guideState?.status === "running" ? (
                    <Loader2 size={11} aria-label="in progress" className="animate-spin" />
                  ) : review && finishedGuide(review.guide) ? (
                    <Check size={12} aria-label="ready" className="text-success" />
                  ) : null}
                </>
              ) : (
                <>
                  Files <span className="text-muted-foreground tabular-nums">{details.changedFiles}</span>
                  <span className="font-mono text-[11.5px]">
                    <span className="text-success">+{details.additions}</span> <span className="text-error">−{details.deletions}</span>
                  </span>
                </>
              )}
            </button>
          ))}
          {showsDiff && <div className="ml-auto flex items-center gap-2 pb-1.5 text-[12px]">
            <Tooltip label={fullFile ? "Collapse unchanged lines" : "Show every line of each file"}>
              <button onClick={() => setFullFile(!fullFile)} aria-pressed={fullFile} className={`btn btn-sm ${fullFile ? "bg-accent" : ""}`}>
                {fullFile ? <FoldVertical size={12} /> : <UnfoldVertical size={12} />} Full file
              </button>
            </Tooltip>
            <div role="group" aria-label="Diff layout" className="flex rounded-md border border-border p-0.5">
              {(["unified", "split"] as const).map((l) => (
                <button
                  key={l}
                  onClick={() => setLayout(l)}
                  aria-pressed={layout === l}
                  className={`rounded px-2 py-0.5 capitalize ${layout === l ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>}
        </nav>
      </header>
      <DiffSettings.Provider value={diffSettings}>
        {tab === "files" ? (
          <FilesView files={files} layout={layout} />
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <GuidePane prKey={prKey} details={details} discussion={discussion} review={review} step={step} onStep={onStep} parsed={parsed} layout={layout} />
          </div>
        )}
      </DiffSettings.Provider>
    </div>
    </DraftsContext.Provider>
    </DiscussionActions.Provider>
  );
}

function GuidePane({
  prKey,
  details,
  discussion,
  review,
  step,
  onStep,
  parsed,
  layout,
}: {
  prKey: string;
  details: PrDetails;
  discussion?: PrDiscussion;
  review?: ReviewView;
  step: number;
  onStep: (step: number) => void;
  parsed: ReturnType<typeof useParsedPatch>;
  layout: "split" | "unified";
}) {
  const below = (
    <>
      <h4 className="section-title mt-12 mb-3 border-t border-border pt-8">Description</h4>
      <Markdown text={details.body || "_No description._"} className="text-sm" />
      {discussion && <Conversation discussion={discussion} shownPaths={new Set(parsed.keys())} />}
    </>
  );
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string>();
  const start = () => {
    setStarting(true);
    setStartError(undefined);
    api
      .startGuide(prKey)
      .catch((e) => setStartError((e as Error).message))
      .finally(() => setStarting(false));
  };
  const guideState = review?.guide;

  if (!review) return <div className="p-8 text-muted-foreground">Connecting…</div>;

  if (guideState?.status === "running") {
    // Only this run's tool calls: everything after the latest (hidden) guide request.
    const runStart = review.chat.findLastIndex((c) => c.kind === "user" && c.hidden);
    const activity = review.chat.slice(runStart + 1).filter((c) => c.kind === "tool").slice(-8);
    return (
      <div className="mx-auto max-w-3xl px-6 py-8">
        <div className="flex items-center gap-2 text-[14px] font-semibold">
          <Loader2 size={14} className="animate-spin text-muted-foreground" /> Preparing the guided review…
        </div>
        <p className="mt-1 text-muted-foreground">
          Reading the diff and the code around it. It keeps running if you switch PRs or restart the app.
          {guideState.last && ` The previous guide (written ${timeAgo(new Date(guideState.last.finishedAt).toISOString())} ago) is kept until the new one is ready.`}
        </p>
        <ul className="mt-4 space-y-1 font-mono text-[11.5px] text-muted-foreground">
          {activity.map((t) =>
            t.kind === "tool" ? (
              <li key={t.id} className="flex items-center gap-2">
                {t.status === "running" ? <Loader2 size={11} className="animate-spin" /> : <span className="w-[11px] text-center">✓</span>}
                <span className="text-foreground">{t.name}</span>
                <span className="truncate">{describeArgs(t.args)}</span>
              </li>
            ) : null,
          )}
        </ul>
        <button onClick={() => api.abort(prKey)} className="btn btn-sm mt-4">
          <Square size={11} /> Stop
        </button>
        {below}
      </div>
    );
  }

  const finished = guideState && finishedGuide(guideState);
  if (!finished) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-8">
        {(startError || guideState?.status === "failed") && (
          <p role="alert" className="mb-4 border-l-2 border-warning pl-3 text-warning">
            {startError ? `Couldn't start: ${startError}` : `Last attempt failed: ${guideState?.status === "failed" ? guideState.error : ""}`}
          </p>
        )}
        <div className="flex items-start gap-4">
          <div className="flex-1">
            <h3 className="text-[14px] font-semibold">No guide yet</h3>
            <p className="mt-1 max-w-xl text-muted-foreground">
              A guide puts the change in reading order: what to read first, what each part does, what to check, and anything that
              looks wrong. It takes a few minutes and keeps running in the background.
            </p>
          </div>
          <button onClick={start} disabled={starting} className="btn btn-primary shrink-0">
            {starting && <Loader2 size={13} className="animate-spin" />}
            {guideState?.status === "failed" ? "Try again" : "Prepare guided review"}
          </button>
        </div>
        {below}
      </div>
    );
  }

  return (
    <GuideSteps
      prKey={prKey}
      finished={finished}
      currentHead={details.headSha}
      failure={guideState?.status === "failed" ? guideState.error : undefined}
      step={step}
      onStep={onStep}
      parsed={parsed}
      layout={layout}
      onRerun={start}
      below={below}
    />
  );
}

function GuideSteps({
  prKey,
  finished,
  currentHead,
  failure,
  step,
  onStep,
  parsed,
  layout,
  onRerun,
  below,
}: {
  prKey: string;
  finished: FinishedGuide;
  /** The PR's head now: a guide written for another commit is outdated. */
  currentHead: string;
  /** A rerun failed; the previous guide is shown. */
  failure?: string;
  step: number;
  onStep: (step: number) => void;
  parsed: ReturnType<typeof useParsedPatch>;
  layout: "split" | "unified";
  onRerun: () => void;
  /** The PR description and its conversation, under the overview. */
  below: React.ReactNode;
}) {
  const { guide } = finished;
  const stale = finished.headSha !== currentHead;
  // Showing a guide marks it seen: it leaves the inbox.
  useEffect(() => {
    api.seen(prKey, { guide: finished.finishedAt }).catch(() => {});
  }, [prKey, finished.finishedAt]);
  // 0 = overview, 1..n = steps, n+1 = skippable files (when there are any).
  const last = guide.steps.length + (guide.skippable.length ? 1 : 0);
  const [checked, setChecked] = useLocal<Record<string, boolean>>(`focus.checked.${prKey}`, {});

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,textarea")) return;
      if (e.key === "ArrowRight" || e.key === "j") onStep(Math.min(last, step + 1));
      if (e.key === "ArrowLeft" || e.key === "k") onStep(Math.max(0, step - 1));
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [step, last, onStep]);

  useEffect(() => {
    document.querySelector("[data-guide-top]")?.scrollIntoView({ block: "start" });
  }, [step]);

  const allConcerns = guide.steps.flatMap((s, i) => s.concerns.map((c) => ({ ...c, step: i + 1 })));
  const current = step >= 1 && step <= guide.steps.length ? guide.steps[step - 1] : undefined;

  return (
    <div className="px-6 pb-16" data-guide-top>
      <ol aria-label="Guide steps" className="sticky top-0 z-10 -mx-6 flex h-[41px] items-stretch gap-6 overflow-x-auto border-b border-border bg-background px-6">
        <StepPill active={step === 0} onClick={() => onStep(0)} label="Overview" />
        {guide.steps.map((s, i) => (
          <StepPill
            key={i}
            active={step === i + 1}
            onClick={() => onStep(i + 1)}
            label={`${i + 1}. ${s.title}`}
            done={s.checklist.length > 0 && s.checklist.every((_, j) => checked[`${i}:${j}`])}
            flagged={s.concerns.some((c) => c.severity === "blocker" || c.severity === "major")}
          />
        ))}
        {guide.skippable.length > 0 && <StepPill active={step === last} onClick={() => onStep(last)} label={`Skipped (${guide.skippable.length})`} />}
      </ol>

      {failure && (
        <div role="alert" className="mx-auto mt-4 flex max-w-3xl items-center gap-3 border-l-2 border-warning py-1 pl-3 text-warning">
          Regenerating failed: {failure} Showing the previous guide.
          <button onClick={onRerun} className="btn btn-sm ml-auto shrink-0">
            <RotateCcw size={12} /> Try again
          </button>
        </div>
      )}
      {stale && !failure && (
        <div className="mx-auto mt-4 flex max-w-3xl items-center gap-3 border-l-2 border-warning py-1 pl-3 text-warning">
          New commits were pushed after this guide was written.
          <button onClick={onRerun} className="btn btn-sm ml-auto">
            <RotateCcw size={12} /> Regenerate
          </button>
        </div>
      )}

      {step === 0 && (
        <div className="mx-auto mt-8 max-w-3xl">
          <div className="flex items-baseline gap-3">
            <RiskBadge risk={guide.risk} />
            <span className="text-muted-foreground">{guide.riskReason}</span>
          </div>
          <Markdown text={guide.summary} className="mt-4 text-[14px]" />
          <Tooltip label={new Date(finished.finishedAt).toLocaleString()}>
            <p className="mt-3 w-fit text-[11.5px] text-muted-foreground">
              Guide written {timeAgo(new Date(finished.finishedAt).toISOString())} ago for commit{" "}
              <span className="font-mono">{finished.headSha.slice(0, 7)}</span>
              {stale ? " (outdated)" : " (latest)"}
            </p>
          </Tooltip>
          <h4 className="section-title mt-10 mb-3">Reading order</h4>
          <ol className="divide-y divide-border border-y border-border">
            {guide.steps.map((s, i) => (
              <li key={i}>
                <button onClick={() => onStep(i + 1)} className="flex w-full items-baseline gap-3 px-2 py-2.5 text-left hover:bg-accent">
                  <span className="w-4 text-right text-muted-foreground tabular-nums">{i + 1}</span>
                  <span className="flex-1">{s.title}</span>
                  <span className="text-xs text-muted-foreground">{s.files.length} {s.files.length === 1 ? "file" : "files"}</span>
                </button>
              </li>
            ))}
          </ol>
          {allConcerns.length > 0 && (
            <>
              <h4 className="section-title mt-10 mb-3">Concerns ({allConcerns.length})</h4>
              <ul className="divide-y divide-border border-y border-border">
                {allConcerns.map((c, i) => (
                  <li key={i}>
                    <ConcernCard concern={c} onClick={() => onStep(c.step)} />
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="mt-10 flex items-center gap-3">
            <button onClick={() => onStep(1)} className="btn btn-primary">
              Start reading <ArrowRight size={14} />
            </button>
            <button onClick={onRerun} className="btn">
              <RotateCcw size={12} /> Regenerate guide
            </button>
          </div>
          {below}
        </div>
      )}

      {current && (
        <div className="mt-8">
          <div className="mx-auto max-w-3xl">
            <div className="text-[12px] text-muted-foreground">
              Step {step} of {guide.steps.length}
            </div>
            <h3 className="mt-1 text-[17px] font-semibold">{current.title}</h3>
            <Markdown text={current.explanation} className="mt-3 text-[14px]" />
            {current.checklist.length > 0 && (
              <div className="mt-6">
                <div className="section-title mb-1.5">Check</div>
                {current.checklist.map((item, j) => {
                  const id = `${step - 1}:${j}`;
                  return (
                    <label key={j} className="flex cursor-pointer items-start gap-2.5 py-1.5">
                      <input
                        type="checkbox"
                        className="mt-1 accent-[var(--brand)]"
                        checked={!!checked[id]}
                        onChange={(e) => setChecked({ ...checked, [id]: e.target.checked })}
                      />
                      <Markdown text={item} className={`-my-1.5 ${checked[id] ? "text-muted-foreground line-through" : ""}`} />
                    </label>
                  );
                })}
              </div>
            )}
            {current.concerns.filter((c) => !c.line || !parsed.has(c.file)).map((c, i) => (
              <div key={i} className="mt-4">
                <ConcernCard concern={c} />
              </div>
            ))}
          </div>
          <div className="mt-8 space-y-6">
            {current.files.map((path) => {
              const file = parsed.get(path);
              return file ? (
                <FileDiffView key={path} file={file} layout={layout} concerns={current.concerns.filter((c) => c.file === path)} />
              ) : (
                <div key={path} className="rounded-md border border-border px-4 py-3 font-mono text-xs text-muted-foreground">
                  {path} — no diff available (binary or too large)
                </div>
              );
            })}
          </div>
        </div>
      )}

      {step === last && guide.skippable.length > 0 && !current && step !== 0 && (
        <div className="mx-auto mt-6 max-w-3xl">
          <h3 className="text-[16px] font-semibold">Files you can skim or skip</h3>
          <ul className="mt-4 divide-y divide-border border-y border-border">
            {guide.skippable.map((s) => (
              <li key={s.file} className="px-2 py-2.5">
                <div className="font-mono text-[12px]">{s.file}</div>
                <div className="text-muted-foreground">{s.reason}</div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {step > 0 && (
        <div className="mx-auto mt-10 flex max-w-3xl justify-between">
          <Tooltip label="Previous step" shortcut="←" side="top">
            <button onClick={() => onStep(step - 1)} className="btn">
              <ArrowLeft size={14} /> {step === 1 ? "Overview" : "Previous"}
            </button>
          </Tooltip>
          {step < last && (
            <Tooltip label="Next step" shortcut="→" side="top">
              <button onClick={() => onStep(step + 1)} className="btn btn-primary">
                Next <ArrowRight size={14} />
              </button>
            </Tooltip>
          )}
        </div>
      )}
    </div>
  );
}

function StepPill({ active, onClick, label, done, flagged }: { active: boolean; onClick: () => void; label: string; done?: boolean; flagged?: boolean }) {
  return (
    <li className="flex shrink-0">
      <button
        onClick={onClick}
        aria-current={active}
        title={label}
        className={`-mb-px flex max-w-72 items-center gap-1.5 border-b-2 text-[12.5px] ${
          active ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
        }`}
      >
        <span className={`truncate ${done && !active ? "line-through" : ""}`}>{label}</span>
        {flagged && <span aria-label="has a major concern" className="size-1.5 shrink-0 rounded-full bg-error" />}
      </button>
    </li>
  );
}

const severityStyle: Record<Severity, string> = {
  blocker: "text-error",
  major: "text-error",
  minor: "text-warning",
  nit: "text-muted-foreground",
  question: "text-brand",
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  return <span className={`text-[11.5px] font-medium capitalize ${severityStyle[severity]}`}>{severity}</span>;
}

function RiskBadge({ risk }: { risk: Guide["risk"] }) {
  const style = risk === "high" ? "text-error" : risk === "medium" ? "text-warning" : "text-success";
  return <span className={`status shrink-0 font-medium ${style}`}>{risk[0].toUpperCase() + risk.slice(1)} risk</span>;
}

function ConcernCard({ concern, onClick }: { concern: GuideConcern; onClick?: () => void }) {
  return (
    <div onClick={onClick} className={`px-2 py-3 ${onClick ? "cursor-pointer hover:bg-accent" : ""}`}>
      <div className="flex items-center gap-2">
        <SeverityBadge severity={concern.severity} />
        <span className="truncate font-mono text-[11.5px] text-muted-foreground">
          {concern.file}
          {concern.line ? `:${concern.line}` : ""}
        </span>
      </div>
      <Markdown text={concern.comment} className="mt-1" />
    </div>
  );
}

export function describeArgs(args: unknown): string {
  if (!args || typeof args !== "object") return "";
  const a = args as Record<string, unknown>;
  if (typeof a.path === "string") return `${a.path}${a.start_line ? `:${a.start_line}-${a.end_line ?? ""}` : ""}${a.version === "base" ? " (base)" : ""}`;
  return "";
}
