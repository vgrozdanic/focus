// Settings: which review requests reach the inbox, whether they get guided reviews automatically, and how.
import { Loader2, Play, User, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { existingWithoutGuide, PERSONAL, ruleFor } from "../../shared/auto.ts";
import type { ModelOption, Settings } from "../../shared/types.ts";
import { api, type PrListView, timeAgo } from "./api.ts";
import { ModelPicker } from "./ModelPicker.tsx";
import { Tooltip } from "./Tooltip.tsx";

export function SettingsView({ list, models }: { list?: PrListView; models?: ModelOption[] }) {
  const [settings, setSettings] = useState<Settings>();
  const [teams, setTeams] = useState<{ key: string; name: string }[]>();
  const [error, setError] = useState<string>();
  const [running, setRunning] = useState<Record<string, string>>({});
  useEffect(() => {
    api.settings().then(setSettings, (e) => setError(String(e.message ?? e)));
    api.teams().then(setTeams, () => setTeams([]));
  }, []);

  const save = (next: Settings) => {
    setSettings(next);
    api.saveSettings(next).then(setSettings, (e) => setError(String(e.message ?? e)));
  };
  const showInInbox = (key: string, on: boolean) => {
    const inbox = settings!.inbox;
    save({
      ...settings!,
      inbox:
        key === PERSONAL
          ? { ...inbox, personal: on }
          : { ...inbox, teams: on ? [...new Set([...inbox.teams, key])] : inbox.teams.filter((t) => t !== key) },
    });
  };
  const backfill = async (key: string) => {
    setRunning((r) => ({ ...r, [key]: "Queuing…" }));
    try {
      await api.backfill(key);
      // From here the progress line below shows what is happening, live.
      setRunning((r) => ({ ...r, [key]: "" }));
    } catch (e) {
      setRunning((r) => ({ ...r, [key]: `Couldn't queue: ${(e as Error).message}` }));
    }
  };

  if (error) return <div className="p-8 text-error">Could not load settings: {error}</div>;
  if (!settings || !teams) return <div className="p-8 text-muted-foreground">Loading settings…</div>;

  // Your teams, those with open review requests first.
  const count = (key: string) => list?.groups.find((g) => g.key === key)?.prs.length ?? 0;
  const rows = [
    { key: PERSONAL, name: "Requested from you personally", hint: "PRs that ask for your review by name" },
    ...[...teams]
      .sort((a, b) => count(b.key) - count(a.key) || a.name.localeCompare(b.name))
      .map((t) => ({ key: t.key, name: t.name, hint: t.key })),
  ];

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl px-6 py-8">
        <h2 className="text-lg font-semibold">Settings</h2>

        <section aria-label="Inbox" className="mt-6">
          <h3 className="text-sm font-semibold">Inbox</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Review requests from the groups turned on here go to your inbox
            {settings.autoGuide.enabled ? ", and new ones get a guided review prepared automatically" : ""}. Requests from
            other teams go there only once they have a guided review.
          </p>
          <ul className="mt-4 divide-y divide-border rounded-md border border-border">
            {rows.map((row) => {
              const on = row.key === PERSONAL ? settings.inbox.personal : settings.inbox.teams.includes(row.key);
              const rule = ruleFor(settings, row.key);
              const auto = on && settings.autoGuide.enabled;
              const existing = list && auto ? existingWithoutGuide(list.groups, list.guides, settings, row.key).length : 0;
              const progress = groupProgress(list, row.key);
              return (
                <li key={row.key} data-rule={row.key} className="flex items-start gap-3 px-4 py-3">
                  <span className="mt-0.5 text-muted-foreground">{row.key === PERSONAL ? <User size={14} /> : <Users size={14} />}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm">{row.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {row.hint} · {count(row.key)} open {count(row.key) === 1 ? "PR" : "PRs"}
                    </div>
                    {auto && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span>
                          Guides on since {rule?.enabled && rule.since ? `${timeAgo(rule.since)} ago` : "now"}: new requests get one as soon as
                          they arrive.
                        </span>
                        {running[row.key] ? (
                          <span className="text-foreground">{running[row.key]}</span>
                        ) : (
                          existing > 0 &&
                          !progress.queued && (
                            <button onClick={() => backfill(row.key)} className="btn btn-sm">
                              <Play size={10} /> Also run for {existing} existing {existing === 1 ? "PR" : "PRs"}
                            </button>
                          )
                        )}
                      </div>
                    )}
                    {(progress.running > 0 || progress.queued > 0 || progress.failed.length > 0) && (
                      <div data-progress className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                        {progress.running > 0 && (
                          <span className="flex items-center gap-1.5 text-foreground">
                            <Loader2 size={11} className="animate-spin" /> {progress.running} preparing
                          </span>
                        )}
                        {progress.queued > 0 && <span className="text-muted-foreground">{progress.queued} queued</span>}
                        {progress.ready > 0 && <span className="status text-success">{progress.ready} ready</span>}
                        {progress.failed.length > 0 && (
                          <Tooltip label={progress.failed.map(([key, why]) => `${key}: ${why}`).join("\n")}>
                            <span className="status text-error">{progress.failed.length} failed</span>
                          </Tooltip>
                        )}
                      </div>
                    )}
                  </div>
                  <Switch label={`Show in inbox: ${row.name}`} checked={on} onChange={(next) => showInInbox(row.key, next)} />
                </li>
              );
            })}
          </ul>
        </section>

        <section aria-label="Automatic guided reviews" className="mt-10">
          <h3 className="text-sm font-semibold">Automatic guided reviews</h3>
          <div className="mt-3 space-y-2 text-sm">
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5 accent-[var(--brand)]"
                checked={settings.autoGuide.enabled}
                onChange={(e) => save({ ...settings, autoGuide: { ...settings.autoGuide, enabled: e.target.checked } })}
              />
              <span>
                Prepare a guided review for each new request in your inbox groups
                <span className="block text-xs text-muted-foreground">Requests that arrive from then on; runs use your selected model.</span>
              </span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="accent-[var(--brand)]"
                checked={settings.autoGuide.skipDrafts}
                onChange={(e) => save({ ...settings, autoGuide: { ...settings.autoGuide, skipDrafts: e.target.checked } })}
              />
              Skip draft PRs
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="accent-[var(--brand)]"
                checked={settings.autoGuide.rerunOnPush}
                onChange={(e) => save({ ...settings, autoGuide: { ...settings.autoGuide, rerunOnPush: e.target.checked } })}
              />
              Regenerate the guide when new commits are pushed
            </label>
            <label className="flex items-center gap-2">
              Run at most
              <select
                aria-label="Guides at once"
                value={settings.autoGuide.maxConcurrent}
                onChange={(e) => save({ ...settings, autoGuide: { ...settings.autoGuide, maxConcurrent: Number(e.target.value) } })}
                className="rounded border border-border bg-card px-1.5 py-0.5"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              {settings.autoGuide.maxConcurrent === 1 ? "guide" : "guides"} at a time; the rest wait in a queue.
            </label>
          </div>
        </section>

        <section aria-label="Assistant" className="mt-10">
          <h3 className="text-sm font-semibold">Assistant</h3>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            Default model
            {models && list && (
              <ModelPicker label="Default model" models={models} value={settings.model ?? list.defaultModel}
                onChange={async (model) => setSettings(await api.saveSettings({ ...settings, model }))} />
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Applies to new PR conversations, including automatic guides. Change an existing PR’s model in its header.
          </p>
          {models?.length === 0 && <p className="mt-1 text-xs text-warning">
            Sign in to Claude Code, Codex or Pi, then restart Focus to detect models.
          </p>}
        </section>

        <section aria-label="Sync" className="mt-10">
          <h3 className="text-sm font-semibold">Sync</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            While the app runs it syncs your open pull requests from GitHub {list?.pollMs && list.pollMs > 60_000 ? `every ${Math.round(list.pollMs / 60_000)} minutes` : "every minute"}
            {list?.fetchedAt ? `; last sync ${timeAgo(list.fetchedAt)} ago` : ""}.
          </p>
        </section>
      </div>
    </div>
  );
}

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? "bg-brand" : "bg-muted"}`}
    >
      <span className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition-[left] ${checked ? "left-[18px]" : "left-0.5"}`} />
    </button>
  );
}

/**
 * Live progress of a group's guides, from the pushed list: preparing, waiting in the auto-guide queue, ready, and
 * failed (could not start, or the run failed).
 */
function groupProgress(list: PrListView | undefined, groupKey: string) {
  const prs = list?.groups.find((g) => g.key === groupKey)?.prs ?? [];
  const queued = new Set(list?.autoQueued);
  let running = 0;
  let ready = 0;
  let inQueue = 0;
  const failed: [string, string][] = [];
  for (const pr of prs) {
    const guide = list?.guides[pr.key];
    const startError = list?.autoFailed?.[pr.key];
    if (guide?.status === "running") running++;
    else if (queued.has(pr.key)) inQueue++;
    else if (startError) failed.push([pr.key, startError]);
    else if (guide?.status === "failed") failed.push([pr.key, "the run failed; open the PR to retry"]);
    else if (guide?.status === "ready") ready++;
  }
  // "Ready" only matters next to work in progress; on its own it is noise.
  return { running, queued: inQueue, ready: running || inQueue ? ready : 0, failed };
}
