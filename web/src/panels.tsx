import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useLocal } from "./api.ts";

/** A side panel's width and visibility, remembered per browser. */
export function usePanel(name: string, defaults: { width: number; min: number; max: number }) {
  const [state, setState] = useLocal(`focus.panel.${name}`, { width: defaults.width, open: true });
  const clamp = (w: number) => Math.min(defaults.max, Math.max(defaults.min, w));
  return {
    width: clamp(state.width),
    open: state.open,
    min: defaults.min,
    setWidth: (width: number) => setState({ width: clamp(width), open: true }),
    setOpen: (open: boolean) => setState({ ...state, open }),
    toggle: () => setState({ ...state, open: !state.open }),
    reset: () => setState({ width: defaults.width, open: true }),
  };
}

export type Panel = ReturnType<typeof usePanel>;

/**
 * A drag handle on a panel's inner edge. Drag to resize, drag well past the minimum to collapse, double-click to
 * reset. `side` is where the panel sits: a left panel grows to the right, a right panel to the left.
 */
export function ResizeHandle({ panel, side }: { panel: Panel; side: "left" | "right" }) {
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; width: number } | undefined>(undefined);
  const live = useRef(panel);
  live.current = panel;

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      start.current = { x: e.clientX, width: live.current.width };
      setDragging(true);
    },
    [],
  );
  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!start.current) return;
      const delta = (e.clientX - start.current.x) * (side === "left" ? 1 : -1);
      const next = start.current.width + delta;
      // Dragging far below the minimum collapses the panel, like VS Code.
      if (next < live.current.min - 80) live.current.setOpen(false);
      else live.current.setWidth(next);
    },
    [side],
  );
  const onPointerUp = useCallback(() => {
    start.current = undefined;
    setDragging(false);
  }, []);

  useEffect(() => {
    if (!dragging) return;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    return () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [dragging]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={() => panel.reset()}
      className={`group absolute top-0 bottom-0 z-20 w-2 cursor-col-resize ${side === "left" ? "-right-1" : "-left-1"}`}
    >
      <div
        className={`mx-auto h-full w-px transition-colors ${dragging ? "bg-brand" : "bg-transparent group-hover:bg-brand/60"}`}
      />
    </div>
  );
}

/** The slim strip a collapsed panel leaves behind, with the button that reopens it. */
export function Rail({ side, children }: { side: "left" | "right"; children: ReactNode }) {
  return (
    <div
      className={`flex w-11 shrink-0 flex-col items-center gap-2 bg-sidebar py-3 ${side === "left" ? "border-r" : "border-l"} border-border`}
    >
      {children}
    </div>
  );
}

export function RailButton({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...props} className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground">
      {children}
    </button>
  );
}

/** ⌘/Ctrl + key shortcuts that work everywhere except while typing with a modifier-free key. */
export function useShortcut(key: string, action: () => void) {
  const live = useRef(action);
  live.current = action;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === key) {
        e.preventDefault();
        live.current();
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [key]);
}

export const isMac = navigator.platform.toLowerCase().includes("mac");
export const mod = isMac ? "⌘" : "Ctrl+";
