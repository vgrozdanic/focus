// A tiny JSON file with change listeners, for local state that is not part of a conversation (settings, seen marks).
import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function jsonStore<T>(dir: string, name: string, initial: T, normalize: (raw: Partial<T>) => T = (raw) => ({ ...initial, ...raw })) {
  const file = join(dir, name);
  let value: T = initial;
  let existed = false;
  try {
    value = normalize(JSON.parse(readFileSync(file, "utf8")));
    existed = true;
  } catch {}
  const listeners = new Set<(value: T) => void>();
  return {
    /** Whether the file was there at startup (false on a first run). */
    existed,
    get: () => value,
    set(next: T) {
      value = next;
      const temporary = `${file}.tmp`;
      writeFileSync(temporary, JSON.stringify(next, null, 2), { mode: 0o600 });
      chmodSync(temporary, 0o600);
      renameSync(temporary, file);
      for (const listener of listeners) listener(value);
    },
    subscribe(listener: (value: T) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
