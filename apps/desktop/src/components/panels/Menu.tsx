import { useEffect, useRef } from "react";

/** A context menu anchored to an element. */
export function Menu({
  anchor,
  items,
  onClose,
}: {
  anchor: { x: number; y: number } | null;
  items: MenuItem[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!anchor) return;
    const previous = document.activeElement as HTMLElement | null;
    const timer = window.setTimeout(() => {
      ref.current
        ?.querySelector<HTMLButtonElement>(".menu-item:not(:disabled)")
        ?.focus();
    }, 0);
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        closeRef.current();
      }
    };
    const moveFocus = (key: string) => {
      const buttons = Array.from(
        ref.current?.querySelectorAll<HTMLButtonElement>(
          ".menu-item:not(:disabled)",
        ) ?? [],
      );
      if (buttons.length === 0) return;
      const current = buttons.indexOf(
        document.activeElement as HTMLButtonElement,
      );
      const next =
        key === "Home"
          ? 0
          : key === "End"
            ? buttons.length - 1
            : key === "ArrowUp"
              ? (current <= 0 ? buttons.length : current) - 1
              : (current + 1) % buttons.length;
      buttons[next].focus();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
      } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        moveFocus(event.key);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      if (previous?.isConnected) previous.focus();
    };
  }, [anchor]);

  if (!anchor) return null;

  // Keep the menu inside the viewport.
  const width = 200;
  const height = items.length * 30 + 8;
  const left = Math.min(anchor.x, window.innerWidth - width - 8);
  const top = Math.min(anchor.y, window.innerHeight - height - 8);

  return (
    <div
      ref={ref}
      className="menu"
      style={{ left, top, width }}
      role="menu"
      onContextMenu={(event) => event.preventDefault()}
    >
      {items.map((item, index) =>
        item.kind === "separator" ? (
          <div key={index} className="menu-separator" />
        ) : (
          <button
            key={index}
            type="button"
            className={`menu-item ${item.tone ?? ""}`}
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              item.onSelect?.();
              onClose();
            }}
          >
            <span>{item.label}</span>
            {item.hint && <span className="menu-hint">{item.hint}</span>}
          </button>
        ),
      )}
    </div>
  );
}

export type MenuItem =
  | { kind: "separator" }
  | {
      kind?: "item";
      label: string;
      hint?: string;
      tone?: "danger";
      disabled?: boolean;
      onSelect?: () => void;
    };
