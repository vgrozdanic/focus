import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Side = "top" | "bottom" | "left" | "right";

/** Whether an element shows text of its own: then the tooltip only describes it, and must not replace its name. */
function hasText(node: ReactNode): boolean {
  return Children.toArray(node).some((child) =>
    typeof child === "string" || typeof child === "number"
      ? String(child).trim() !== ""
      : isValidElement(child) && hasText((child.props as { children?: ReactNode }).children),
  );
}

/**
 * A small styled tooltip. Rendered in a portal with fixed positioning, so panels with `overflow: hidden` never clip
 * it. It shows after a short delay on hover, at once on keyboard focus, and is clamped to the viewport.
 */
export function Tooltip({
  label,
  shortcut,
  side = "bottom",
  children,
}: {
  label: string;
  shortcut?: string;
  side?: Side;
  children: ReactElement<Record<string, unknown>>;
}) {
  const [anchor, setAnchor] = useState<DOMRect>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const show = (target: HTMLElement, delay: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setAnchor(target.getBoundingClientRect()), delay);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setAnchor(undefined);
  };
  const props = children.props as Record<string, ((e: unknown) => void) | undefined>;
  const trigger = cloneElement(children, {
    // Icon-only controls are named by their tooltip; controls with visible text keep that text as their name.
    ...(hasText((children.props as { children?: ReactNode }).children)
      ? { title: undefined }
      : { "aria-label": (children.props as { "aria-label"?: string })["aria-label"] ?? label }),
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      props.onMouseEnter?.(e);
      show(e.currentTarget, 350);
    },
    onMouseLeave: (e: React.MouseEvent<HTMLElement>) => {
      props.onMouseLeave?.(e);
      hide();
    },
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      props.onFocus?.(e);
      if (e.currentTarget.matches(":focus-visible")) show(e.currentTarget, 0);
    },
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      props.onBlur?.(e);
      hide();
    },
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      props.onPointerDown?.(e);
      hide();
    },
  });

  return (
    <>
      {trigger}
      {anchor && createPortal(<Bubble anchor={anchor} side={side} label={label} shortcut={shortcut} />, document.body)}
    </>
  );
}

function Bubble({ anchor, side, label, shortcut }: { anchor: DOMRect; side: Side; label: string; shortcut?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const gap = 6;
    let left =
      side === "left" ? anchor.left - width - gap : side === "right" ? anchor.right + gap : anchor.left + anchor.width / 2 - width / 2;
    let top =
      side === "top" ? anchor.top - height - gap : side === "bottom" ? anchor.bottom + gap : anchor.top + anchor.height / 2 - height / 2;
    left = Math.min(innerWidth - width - 6, Math.max(6, left));
    top = Math.min(innerHeight - height - 6, Math.max(6, top));
    setPos({ left, top });
  }, [anchor, side]);
  return (
    <div
      ref={ref}
      role="tooltip"
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}
      className="pointer-events-none fixed z-50 flex items-center gap-2 rounded-md border border-border bg-card px-2 py-1 text-xs whitespace-nowrap text-foreground shadow-lg"
    >
      {label}
      {shortcut && <kbd className="rounded bg-muted px-1 font-sans text-[10px] text-muted-foreground">{shortcut}</kbd>}
    </div>
  );
}
