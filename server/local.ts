// Local, per-user state kept next to the durable store: settings and what you have already seen.
import { chmodSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETTINGS, type Seen, type Settings } from "../shared/types.ts";
import { jsonStore } from "./jsonStore.ts";
import { stampRules } from "../shared/auto.ts";

export const DATA_DIR = process.env.FOCUS_HOME ?? join(homedir(), ".focus");
process.umask(0o077);
mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
chmodSync(DATA_DIR, 0o700);

export const settings = jsonStore<Settings>(DATA_DIR, "settings.json", DEFAULT_SETTINGS, (raw) => {
  const autoGuide = { ...DEFAULT_SETTINGS.autoGuide, ...raw.autoGuide };
  // Older files had per-group switches and no master switch: automatic guides were on if any group was.
  if (raw.autoGuide?.enabled === undefined)
    autoGuide.enabled = autoGuide.personal.enabled || Object.values(autoGuide.groups).some((r) => r.enabled);
  const loaded: Settings = { model: raw.model, inbox: { ...DEFAULT_SETTINGS.inbox, ...raw.inbox }, autoGuide };
  // Re-derive the rules from the inbox groups, keeping each rule's `since` where it stays on.
  return stampRules(loaded, loaded);
});

export const defaultModel = () => settings.get().model ?? `claude-code/${process.env.FOCUS_MODEL ?? "claude-opus-5-5"}`;

export const seen = jsonStore<Seen>(DATA_DIR, "seen.json", {}, (raw) => raw as Seen);

/** Records that you looked at a PR's guide (its `finishedAt`) and/or its latest activity (now). */
export function markSeen(key: string, mark: { guide?: number; activity?: boolean; dismiss?: boolean }) {
  const all = seen.get();
  const entry = { ...all[key] };
  if (mark.guide && mark.guide > (entry.guide ?? 0)) entry.guide = mark.guide;
  if (mark.activity) entry.activity = new Date().toISOString();
  if (mark.dismiss) entry.dismissed = new Date().toISOString();
  seen.set({ ...all, [key]: entry });
}
