// Light, dark, or whatever the system uses. The choice lives in localStorage and shows as `data-theme` on <html>,
// which index.css reads; with no choice (or "system") the page follows prefers-color-scheme.
import { useSyncExternalStore } from "react";

export type Theme = "system" | "light" | "dark";

const KEY = "focus.theme";
const media = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

function read(): Theme {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

let theme = read();
apply();

function apply() {
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export function setTheme(next: Theme) {
  theme = next;
  try {
    if (next === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {}
  apply();
  listeners.forEach((l) => l());
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  media.addEventListener("change", cb);
  return () => (listeners.delete(cb), media.removeEventListener("change", cb));
};

export const useTheme = () => useSyncExternalStore(subscribe, () => theme);

/** Whether the page is dark right now: the explicit choice, else the system's. */
export const useIsDark = () => useSyncExternalStore(subscribe, () => (theme === "system" ? media.matches : theme === "dark"));
