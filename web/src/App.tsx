import { CircleDot, GitPullRequest, Inbox, Loader2, MessageSquare, PanelRightOpen, Settings, UserRound } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { guideSummary } from "../../shared/guide.ts";
import { api, useAsync, useLocal, usePrList, useReview } from "./api.ts";
import { AskContext, selectionMessage } from "./ask.tsx";
import { ChatPanel } from "./ChatPanel.tsx";
import { PrView } from "./PrView.tsx";
import { mod, Rail, RailButton, ResizeHandle, usePanel, useShortcut } from "./panels.tsx";
import { type ListMode, Sidebar } from "./Sidebar.tsx";
import { SettingsView } from "./SettingsView.tsx";
import { IssueView } from "./IssueView.tsx";
import { InboxHome } from "./InboxHome.tsx";
import { type Command, CommandPalette, ShortcutsSheet } from "./Palette.tsx";
import { Tooltip } from "./Tooltip.tsx";
import { setTheme, useIsDark, useTheme } from "./theme.ts";

/** `#/owner/repo/123` ↔ `owner/repo#123`; `#/settings` is the settings page. */
function useRoute() {
  const parse = () => {
    const pr = /^#\/([^/]+)\/([^/]+)\/(\d+)/.exec(location.hash);
    const issue = /^#\/([^/]+)\/([^/]+)\/issues\/(\d+)/.exec(location.hash);
    return {
      key: pr ? `${pr[1]}/${pr[2]}#${pr[3]}` : undefined,
      issue: issue ? `${issue[1]}/${issue[2]}#${issue[3]}` : undefined,
      settings: location.hash === "#/settings",
    };
  };
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const onHash = () => setRoute(parse());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);
  // Remember the last PR, so leaving the settings page goes back to it.
  const [lastPr, setLastPr] = useLocal<string | null>("focus.lastPr", null);
  useEffect(() => {
    if (route.key) setLastPr(route.key);
  }, [route.key, setLastPr]);
  return {
    ...route,
    select: (next: string, kind?: "issue") => (location.hash = `/${next.replace("#", kind === "issue" ? "/issues/" : "/")}`),
    openSettings: () => (location.hash = "/settings"),
    closeSettings: () => (location.hash = lastPr ? `/${lastPr.replace("#", "/")}` : ""),
  };
}

export function App() {
  const route = useRoute();
  const selected = route.key;
  const select = route.select;
  const [mode, setMode] = useLocal<ListMode>("focus.nav", "inbox");
  const prs = usePrList();
  const status = useAsync(() => api.status(), []);
  const review = useReview(selected);
  const models = status.data?.models;
  const modelUnavailable = !!models && !!prs.data && !models.some((m) => m.id === prs.data?.defaultModel);
  const left = usePanel("sidebar", { width: 320, min: 220, max: 560 });
  const right = usePanel("chat", { width: 420, min: 300, max: 900 });
  useShortcut("b", left.toggle);
  useShortcut("l", right.toggle);
  const [step, setStep] = useState(0);
  const [askOpen, setAskOpen] = useState<Parameters<typeof AskContext.Provider>[0]["value"]["open"]>();
  useEffect(() => {
    setStep(0);
    setAskOpen(undefined);
  }, [selected]);
  const askApi = useMemo(
    () => ({
      open: askOpen,
      setOpen: setAskOpen,
      chat: review?.chat ?? [],
      ask: async (selection: Parameters<typeof selectionMessage>[0], question: string) => {
        if (!selected) return;
        right.setOpen(true);
        await api.chat(selected, selectionMessage(selection, question));
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [askOpen, review?.chat, selected, right.open],
  );

  // Keep sidebar badges in step with the open review.
  const guides = { ...prs.data?.guides, ...(selected && review ? { [selected]: guideSummary(review.guide) } : {}) };

  const home = !route.settings && !route.issue && !selected;
  const prCount = new Set(prs.data?.groups.flatMap((g) => g.prs.map((p) => p.key))).size;
  useShortcut(",", () => (route.settings ? route.closeSettings() : route.openSettings()));
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  useShortcut("k", () => setPalette((p) => !p));
  // "?" opens the shortcut list (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "?" && !(e.target as HTMLElement).closest("input,textarea,select,[contenteditable]")) setHelp(true);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  const showList = (next: ListMode) => {
    if (route.settings) route.closeSettings();
    setMode(next);
    left.setOpen(true);
  };
  const theme = useTheme();
  const isDark = useIsDark();
  const commands: Command[] = [
    { id: "inbox", label: "Inbox", hint: "view", run: () => showList("inbox") },
    { id: "home", label: "Inbox overview", hint: "page", run: () => (location.hash = "") },
    { id: "all", label: "All pull requests", hint: "view", run: () => showList("all") },
    { id: "mine", label: "My pull requests", hint: "view", run: () => showList("mine") },
    { id: "issues", label: "Issues", hint: "view", run: () => showList("issues") },
    { id: "settings", label: "Settings", hint: `${mod},`, run: route.openSettings },
    { id: "chat", label: right.open ? "Hide chat" : "Show chat", hint: `${mod}L`, run: right.toggle },
    { id: "refresh", label: "Refresh pull requests", run: prs.refresh },
    { id: "theme", label: isDark ? "Switch to light mode" : "Switch to dark mode", hint: "theme", run: () => setTheme(isDark ? "light" : "dark") },
    ...(theme !== "system" ? [{ id: "theme-system", label: "Match system theme", hint: "theme", run: () => setTheme("system") }] : []),
    { id: "help", label: "Keyboard shortcuts", hint: "?", run: () => setHelp(true) },
  ];

  return (
    <AskContext.Provider value={askApi}>
    <div className="flex h-full overflow-hidden">
      <NavRail
        active={route.settings ? "settings" : mode}
        listOpen={left.open}
        inboxCount={prs.data?.inbox.length ?? 0}
        prCount={prCount}
        myCount={prs.data?.mine?.length ?? 0}
        issueCount={prs.data?.issues?.length ?? 0}
        activity={{
          running: Object.values(guides).filter((g) => g.status === "running").length,
          queued: prs.data?.autoQueued.length ?? 0,
        }}
        onActivity={() => showList("all")}
        onList={(next) => {
          if (route.settings) route.closeSettings();
          // Clicking the list you are on hides it; any other list opens.
          if (next === mode && left.open && !route.settings) left.setOpen(false);
          else {
            setMode(next);
            left.setOpen(true);
          }
        }}
        onSettings={() => (route.settings ? route.closeSettings() : route.openSettings())}
      />
      {/* The overview is the inbox: a second copy of it beside it would only repeat the same rows. */}
      {left.open && !(home && mode === "inbox") && (
        <div className="relative flex shrink-0" style={{ width: left.width }}>
          <Sidebar
            mode={mode}
            list={prs.data}
            guides={guides}
            refreshing={prs.refreshing}
            error={prs.error}
            viewer={status.data?.viewer}
            modelUnavailable={modelUnavailable}
            selected={selected ?? route.issue}
            onSelect={select}
            onRefresh={prs.refresh}
            onCollapse={() => left.setOpen(false)}
          />
          <ResizeHandle panel={left} side="left" />
        </div>
      )}
      <main className="relative flex min-w-0 flex-1 flex-col">
        {route.settings ? (
          <SettingsView list={prs.data} models={models} />
        ) : route.issue ? (
          <IssueView key={route.issue} issueKey={route.issue} />
        ) : selected ? (
          <PrView key={selected} prKey={selected} models={models} defaultModel={prs.data?.defaultModel} review={review} step={step} onStep={setStep} />
        ) : (
          <InboxHome
            list={prs.data}
            viewer={status.data?.viewer}
            modelUnavailable={modelUnavailable}
            refreshing={prs.refreshing}
            error={prs.error}
            onRefresh={prs.refresh}
            onOpen={select}
          />
        )}
      </main>
      {selected &&
        !route.settings &&
        (right.open ? (
          <div className="relative flex shrink-0" style={{ width: right.width }}>
            <ResizeHandle panel={right} side="right" />
            <ChatPanel prKey={selected} review={review} step={step} onClose={() => right.setOpen(false)} />
          </div>
        ) : (
          <Rail side="right">
            <Tooltip label="Show chat" shortcut={`${mod}L`} side="left">
              <RailButton onClick={() => right.setOpen(true)}>
                <PanelRightOpen size={16} />
              </RailButton>
            </Tooltip>
            <Tooltip label={review?.busy ? "Agent is working" : "Chat about this PR"} side="left">
              <div className="relative text-muted-foreground">
                <MessageSquare size={14} />
                {review?.busy && <span className="absolute -top-0.5 -right-0.5 size-1.5 animate-pulse rounded-full bg-brand" />}
              </div>
            </Tooltip>
          </Rail>
        ))}
      {palette && <CommandPalette list={prs.data} commands={commands} onSelectPr={select} onClose={() => setPalette(false)} />}
      {help && <ShortcutsSheet onClose={() => setHelp(false)} />}
    </div>
    </AskContext.Provider>
  );
}

/** The leftmost bar: switch between the inbox, all PRs and settings. */
function NavRail(props: {
  active: ListMode | "settings";
  listOpen: boolean;
  inboxCount: number;
  prCount: number;
  myCount: number;
  issueCount: number;
  /** Guides being prepared or waiting in the auto-guide queue, across all PRs. */
  activity: { running: number; queued: number };
  onActivity: () => void;
  onList: (mode: ListMode) => void;
  onSettings: () => void;
}) {
  const item = (active: boolean) =>
    `relative rounded-md p-2 ${active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`;
  return (
    <nav aria-label="Navigation" className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-border bg-sidebar py-3">
      <Tooltip label={`Inbox: ${props.inboxCount} ${props.inboxCount === 1 ? "PR needs" : "PRs need"} you`} side="right">
        <button aria-label="Inbox" aria-current={props.active === "inbox"} onClick={() => props.onList("inbox")} className={item(props.active === "inbox")}>
          <Inbox size={17} />
          {props.inboxCount > 0 && (
            <span data-count className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-foreground px-1 text-center text-[10px] leading-4 font-semibold text-background tabular-nums">
              {props.inboxCount}
            </span>
          )}
        </button>
      </Tooltip>
      <Tooltip label={`All pull requests (${props.prCount})`} side="right">
        <button aria-label="All pull requests" aria-current={props.active === "all"} onClick={() => props.onList("all")} className={item(props.active === "all")}>
          <GitPullRequest size={17} />
        </button>
      </Tooltip>
      <Tooltip label={`Issues (${props.issueCount})`} side="right">
        <button aria-label="Issues" aria-current={props.active === "issues"} onClick={() => props.onList("issues")} className={item(props.active === "issues")}>
          <CircleDot size={17} />
        </button>
      </Tooltip>
      <Tooltip label={`My pull requests (${props.myCount})`} side="right">
        <button aria-label="My pull requests" aria-current={props.active === "mine"} onClick={() => props.onList("mine")} className={item(props.active === "mine")}>
          <UserRound size={17} />
        </button>
      </Tooltip>
      <div className="flex-1" />
      {props.activity.running + props.activity.queued > 0 && (
        <Tooltip
          label={`Preparing ${props.activity.running} ${props.activity.running === 1 ? "guide" : "guides"}${props.activity.queued ? ` · ${props.activity.queued} queued` : ""}`}
          side="right"
        >
          <button aria-label="Guides in progress" onClick={props.onActivity} className={`${item(false)} mb-1`}>
            <Loader2 size={16} className="animate-spin" />
            <span data-count className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-muted px-1 text-center text-[10px] leading-4 font-semibold text-foreground tabular-nums">
              {props.activity.running + props.activity.queued}
            </span>
          </button>
        </Tooltip>
      )}
      <Tooltip label="Settings" shortcut={`${mod},`} side="right">
        <button aria-label="Settings" aria-current={props.active === "settings"} onClick={props.onSettings} className={item(props.active === "settings")}>
          <Settings size={17} />
        </button>
      </Tooltip>
    </nav>
  );
}
