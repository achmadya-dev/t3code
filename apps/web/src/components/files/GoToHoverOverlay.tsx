/* oxlint-disable t3code/no-untranslated-copy -- code navigation hover overlay */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Spinner } from "~/components/ui/spinner";
import { isMacPlatform } from "~/lib/utils";

import { type ResolvedCodeToken, resolveCodeTokenInShadowRoot } from "./goToDefinition";

const GOTO_HIGHLIGHT_NAME = "t3-goto-link";
const HOVER_PREVIEW_DEBOUNCE_MS = 130;

function tokenKeyOf(token: ResolvedCodeToken | null): string | null {
  if (!token) return null;
  const label = token.target.kind === "symbol" ? token.target.name : token.target.specifier;
  const first = token.rects[0];
  return `${token.lineNumber}:${token.column}:${token.target.kind}:${label}:${first ? Math.round(first.left) : 0}:${first ? Math.round(first.top) : 0}`;
}

function setHighlightRange(range: Range | null): void {
  try {
    const registry = globalThis.CSS?.highlights;
    if (!registry) return;
    if (!range || typeof Highlight === "undefined") {
      registry.delete(GOTO_HIGHLIGHT_NAME);
      return;
    }
    registry.set(GOTO_HIGHLIGHT_NAME, new Highlight(range));
  } catch {
    // Ignore environments without CSS Custom Highlight API support.
  }
}

export function useGoToHover(options: {
  readonly container: HTMLElement | null;
  readonly enabled: boolean;
  readonly isResolving?: boolean | undefined;
  readonly fetchHoverPreview?:
    | ((lineNumber: number, column: number, signal: AbortSignal) => Promise<string | null>)
    | undefined;
}): {
  readonly hoveredToken: ResolvedCodeToken | null;
  readonly hoverSignature: string | null;
  readonly clearHover: () => void;
} {
  const { container, enabled, isResolving = false, fetchHoverPreview } = options;
  const [hoveredToken, setHoveredToken] = useState<ResolvedCodeToken | null>(null);
  const [previewState, setPreviewState] = useState<{
    readonly key: string;
    readonly signature: string;
  } | null>(null);
  const lastPointerRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const currentKeyRef = useRef<string | null>(null);
  const rafRef = useRef<number | null>(null);

  const clearHover = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    currentKeyRef.current = null;
    setHoveredToken(null);
    setPreviewState(null);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks Ctrl/Cmd pointer hover inside shadow DOM code rows
  useEffect(() => {
    if (!container || !enabled) {
      return;
    }
    const doc = container.ownerDocument;
    const view = doc.defaultView ?? window;

    const applyToken = (next: ResolvedCodeToken | null) => {
      const nextKey = tokenKeyOf(next);
      if (currentKeyRef.current === nextKey) return;
      currentKeyRef.current = nextKey;
      setHoveredToken(next);
    };

    const evaluatePoint = (clientX: number, clientY: number) => {
      const diffsContainer = container.querySelector<HTMLElement>("diffs-container");
      const shadowRoot = diffsContainer?.shadowRoot;
      if (!shadowRoot) {
        applyToken(null);
        return;
      }
      const token = resolveCodeTokenInShadowRoot(
        shadowRoot,
        clientX,
        clientY,
        container.getBoundingClientRect(),
      );
      applyToken(token);
    };

    const scheduleEvaluate = (clientX: number, clientY: number) => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        evaluatePoint(clientX, clientY);
      });
    };

    const onPointerMove = (event: PointerEvent) => {
      lastPointerRef.current = { x: event.clientX, y: event.clientY };
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
        scheduleEvaluate(event.clientX, event.clientY);
      } else if (currentKeyRef.current !== null) {
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        applyToken(null);
      }
    };

    const onPointerLeave = () => {
      lastPointerRef.current = null;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      applyToken(null);
    };

    const onScroll = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      applyToken(null);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Control" && event.key !== "Meta") return;
      if (event.altKey || event.shiftKey) return;
      const last = lastPointerRef.current;
      if (!last) return;
      const bounds = container.getBoundingClientRect();
      if (
        last.x >= bounds.left &&
        last.x <= bounds.right &&
        last.y >= bounds.top &&
        last.y <= bounds.bottom
      ) {
        evaluatePoint(last.x, last.y);
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Control" || event.key === "Meta") {
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        applyToken(null);
      }
    };

    const onBlur = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      applyToken(null);
    };

    const onVisibilityChange = () => {
      if (doc.hidden) onBlur();
    };

    container.addEventListener("pointermove", onPointerMove);
    container.addEventListener("pointerleave", onPointerLeave);
    container.addEventListener("scroll", onScroll, { passive: true });
    view.addEventListener("keydown", onKeyDown);
    view.addEventListener("keyup", onKeyUp);
    view.addEventListener("blur", onBlur);
    doc.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      currentKeyRef.current = null;
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerleave", onPointerLeave);
      container.removeEventListener("scroll", onScroll);
      view.removeEventListener("keydown", onKeyDown);
      view.removeEventListener("keyup", onKeyUp);
      view.removeEventListener("blur", onBlur);
      doc.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [container, enabled]);

  const effectiveToken = enabled ? hoveredToken : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs Shadow DOM host cursor attributes and Custom Highlight API range
  useEffect(() => {
    const diffsContainer = container?.querySelector<HTMLElement>("diffs-container") ?? null;
    if (diffsContainer) {
      if (effectiveToken) diffsContainer.setAttribute("data-goto-hover", "true");
      else diffsContainer.removeAttribute("data-goto-hover");
      if (isResolving) diffsContainer.setAttribute("data-goto-resolving", "true");
      else diffsContainer.removeAttribute("data-goto-resolving");
    }
    setHighlightRange(effectiveToken?.range ?? null);
    return () => {
      if (diffsContainer) {
        diffsContainer.removeAttribute("data-goto-hover");
        diffsContainer.removeAttribute("data-goto-resolving");
      }
      setHighlightRange(null);
    };
  }, [container, effectiveToken, isResolving]);

  const activeKey = tokenKeyOf(effectiveToken);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounced LSP hover signature preview for hovered token
  useEffect(() => {
    if (!effectiveToken || !activeKey || !fetchHoverPreview) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetchHoverPreview(
        effectiveToken.lineNumber,
        effectiveToken.column,
        controller.signal,
      ).then((signature) => {
        if (controller.signal.aborted || !signature) return;
        setPreviewState({ key: activeKey, signature });
      });
    }, HOVER_PREVIEW_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeKey, fetchHoverPreview, effectiveToken]);

  const hoverSignature =
    activeKey && previewState?.key === activeKey ? previewState.signature : null;

  return { hoveredToken: effectiveToken, hoverSignature, clearHover };
}

export function GoToHoverOverlay({
  token,
  signature,
  isWarming = false,
  ownerDocument,
}: {
  readonly token: ResolvedCodeToken | null;
  readonly signature?: string | null | undefined;
  readonly isWarming?: boolean | undefined;
  readonly ownerDocument?: Document | null | undefined;
}) {
  if (!token) return null;
  const doc = ownerDocument ?? (typeof document !== "undefined" ? document : null);
  if (!doc) return null;

  const firstRect = token.rects[0];
  if (!firstRect) return null;

  const viewWidth = doc.defaultView?.innerWidth ?? 1024;
  const mac = typeof navigator !== "undefined" && isMacPlatform(navigator.platform);
  const placeBelow = firstRect.top < 42;
  const pillTop = placeBelow ? firstRect.top + firstRect.height + 6 : firstRect.top - 30;
  const pillLeft = Math.max(8, Math.min(firstRect.left, viewWidth - 360));
  const hint = mac ? "⌘+Click · Go to definition" : "Ctrl+Click · Go to definition";

  return createPortal(
    <>
      {token.rects.map((rect) => (
        <div
          key={`${token.lineNumber}:${Math.round(rect.left)}:${Math.round(rect.top)}:${Math.round(rect.width)}:${Math.round(rect.height)}`}
          data-goto-hover-underline="true"
          className="pointer-events-none fixed z-40 rounded-xs border-b-2 border-info bg-info/15"
          style={{
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          }}
        />
      ))}
      <div
        data-goto-hover-tooltip="true"
        className="pointer-events-none fixed z-40 flex max-w-[min(22rem,calc(100vw-1rem))] items-center gap-2 rounded-md border border-border bg-popover/95 px-2 py-1 text-2xs text-popover-foreground shadow-md backdrop-blur-sm"
        style={{ left: pillLeft, top: pillTop }}
      >
        {signature ? (
          <code className="min-w-0 truncate font-mono text-2xs text-foreground">{signature}</code>
        ) : null}
        <span className="flex shrink-0 items-center gap-1 text-2xs text-muted-foreground">
          {isWarming ? (
            <>
              <Spinner className="size-2.5" />
              <span>Indexing…</span>
            </>
          ) : (
            hint
          )}
        </span>
      </div>
    </>,
    doc.body,
  );
}
