/* oxlint-disable t3code/no-untranslated-copy -- code navigation popover */
import { XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import type { DefinitionCandidate } from "./goToDefinition";

export function DefinitionPickerPopover({
  symbol,
  candidates,
  x,
  y,
  onSelect,
  onClose,
}: {
  readonly symbol: string;
  readonly candidates: readonly DefinitionCandidate[];
  readonly x: number;
  readonly y: number;
  readonly onSelect: (candidate: DefinitionCandidate) => void;
  readonly onClose: () => void;
}) {
  const [selectedIndex, setSelectedIndex] = useState(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keyboard navigation and outside-click dismissal for fixed popover
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % candidates.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + candidates.length) % candidates.length);
      } else if (event.key === "Enter") {
        event.preventDefault();
        const chosen = candidates[selectedIndex];
        if (chosen) onSelect(chosen);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest("[data-definition-picker]")) onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [candidates, onClose, onSelect, selectedIndex]);

  const clampedLeft = Math.max(
    12,
    Math.min(x, (typeof window === "undefined" ? 800 : window.innerWidth) - 432),
  );
  const clampedTop = Math.max(
    12,
    Math.min(y + 16, (typeof window === "undefined" ? 600 : window.innerHeight) - 300),
  );

  return (
    <div
      data-definition-picker
      role="listbox"
      aria-label={`Definitions for ${symbol}`}
      className="fixed z-50 w-[min(26rem,calc(100vw-1.5rem))] overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-xl"
      style={{ left: clampedLeft, top: clampedTop }}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs">
        <span className="truncate font-medium">
          Definitions for <code className="font-mono text-primary">{symbol}</code>
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close definitions"
          className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      <div className="max-h-64 overflow-y-auto p-1">
        {candidates.map((candidate, index) => (
          <button
            key={`${candidate.path}:${candidate.lineNumber}`}
            type="button"
            role="option"
            aria-selected={index === selectedIndex}
            onMouseEnter={() => setSelectedIndex(index)}
            onClick={() => onSelect(candidate)}
            className={`flex w-full flex-col gap-0.5 rounded-md px-2.5 py-1.5 text-left text-xs ${
              index === selectedIndex ? "bg-accent text-accent-foreground" : "hover:bg-secondary"
            }`}
          >
            <span className="flex items-center justify-between gap-2 font-mono">
              <span className="min-w-0 flex-1 truncate">{candidate.path}</span>
              {candidate.isExternal ? (
                <span className="shrink-0 rounded bg-secondary px-1 py-px text-2xs text-muted-foreground">
                  {candidate.path.includes("/node_modules/") ? "node_modules" : "external"}
                </span>
              ) : null}
              <span className="shrink-0 text-muted-foreground">:{candidate.lineNumber}</span>
            </span>
            <code className="truncate font-mono text-2xs text-muted-foreground">
              {candidate.preview}
            </code>
          </button>
        ))}
      </div>
    </div>
  );
}
