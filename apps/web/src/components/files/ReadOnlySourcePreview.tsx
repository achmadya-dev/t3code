import type { CodeViewItem, File as FileInstance, FileDiff, PostRenderPhase } from "@pierre/diffs";
import type { FileOptions } from "@pierre/diffs/react";
import { type ClipboardEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";

import { StyledDiffCodeView } from "~/components/diffs/StyledDiffCodeView";
import { useClientSettings } from "~/hooks/useSettings";
import { useRenderedAppearance } from "~/hooks/useTheme";
import { useDiffThemeName } from "~/lib/diffRendering";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import { PREFERRED_HIGHLIGHTER } from "~/lib/syntaxHighlighting";

import readOnlySourceCss from "./readOnlySourcePreview.css?inline";
import { FILE_LINK_REVEAL_UNSAFE_CSS, isScopedSelectAllEvent } from "./fileSurfaceChrome";
import {
  type FileSelectionPlacement,
  FileSelectionToolbar,
  type ResolvedFileSelection,
  resolveMountedLineSelectionPlacement,
  resolveVisibleSelectionPlacement,
} from "./FileSelectionToolbar";
import {
  fileRows,
  isEditableOrSearchTarget,
  isEditableTarget,
  SourceSelection,
} from "./sourceSelection";
import { resolveCodePointInShadowRoot, resolveCodeTokenInShadowRoot } from "./goToDefinition";
import { GoToHoverOverlay, useGoToHover } from "./GoToHoverOverlay";

export interface GoToDefinitionRequest {
  readonly lineNumber: number;
  readonly column: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly contents?: string | undefined;
}

export interface ReadOnlySourceQuoteSelection {
  readonly startLine: number;
  readonly endLine: number;
  readonly contents: string;
}

const READ_ONLY_SOURCE_UNSAFE_CSS = FILE_LINK_REVEAL_UNSAFE_CSS + "\n" + readOnlySourceCss;

export default function ReadOnlySourcePreview(props: {
  readonly name: string;
  readonly text: string;
  readonly cacheKey?: string;
  readonly onPostRender?: FileOptions<unknown, undefined>["onPostRender"];
  /** A preview's own wrap toggle; omitted follows the word wrap setting. */
  readonly wordWrap?: boolean;
  /** Files with more lines than this render without highlighting; omitted keeps Pierre's limit. */
  readonly tokenizeMaxLength?: number;
  readonly onQuoteSelection?: (selection: ReadOnlySourceQuoteSelection) => void;
  readonly onGoToDefinition?: ((request: GoToDefinitionRequest) => void) | undefined;
  readonly goToWarming?: boolean | undefined;
  readonly goToResolving?: boolean | undefined;
  readonly onFetchHoverPreview?:
    | ((lineNumber: number, column: number, signal: AbortSignal) => Promise<string | null>)
    | undefined;
}) {
  const resolvedTheme = useRenderedAppearance();
  const diffThemeName = useDiffThemeName(resolvedTheme);
  const defaultWordWrap = useClientSettings((settings) => settings.wordWrap);
  const wordWrap = props.wordWrap ?? defaultWordWrap;
  const { text, onPostRender, onQuoteSelection, onGoToDefinition } = props;
  const wrapper = useRef<HTMLDivElement>(null);
  const [scrollContainer, setScrollContainer] = useState<HTMLElement | null>(null);
  const { hoveredToken, hoverSignature, clearHover } = useGoToHover({
    container: scrollContainer,
    enabled: Boolean(onGoToDefinition),
    isResolving: props.goToResolving,
    fetchHoverPreview: props.onFetchHoverPreview,
  });
  const [selection] = useState(() => new SourceSelection());
  const rows = fileRows(text);
  // CodeView only re-renders a reused item when its version changes; bump it as streaming or
  // refreshed files update text without remounting and losing scroll position.
  const [sourceRevision, setSourceRevision] = useState({
    text: props.text,
    cacheKey: props.cacheKey,
    version: 0,
  });
  if (sourceRevision.text !== props.text || sourceRevision.cacheKey !== props.cacheKey) {
    setSourceRevision({
      text: props.text,
      cacheKey: props.cacheKey,
      version: sourceRevision.version + 1,
    });
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the document's selection, which only it reports
  useEffect(() => {
    const root = () => wrapper.current?.querySelector("diffs-container")?.shadowRoot;
    const sync = () => {
      const shadowRoot = root();
      if (shadowRoot) selection.sync(shadowRoot, rows);
    };
    // A drag that autoscrolls is usually released outside the preview.
    const release = (event: PointerEvent) => {
      const shadowRoot = root();
      if (shadowRoot) selection.release(event, shadowRoot, rows);
    };
    // The preview's own document: a thread pop-out is another one.
    const doc = wrapper.current?.ownerDocument ?? document;
    const view = doc.defaultView ?? window;
    const element = wrapper.current;
    const allowCopy = (event: Event) => selection.allowCopy(event);
    element?.addEventListener("beforecopy", allowCopy);
    doc.addEventListener("selectionchange", sync);
    view.addEventListener("pointerup", release, true);
    view.addEventListener("pointercancel", release, true);
    return () => {
      element?.removeEventListener("beforecopy", allowCopy);
      doc.removeEventListener("selectionchange", sync);
      view.removeEventListener("pointerup", release, true);
      view.removeEventListener("pointercancel", release, true);
    };
  }, [selection, rows]);
  const copySelection = (event: ClipboardEvent<HTMLDivElement>) => {
    if (isEditableOrSearchTarget(event.nativeEvent)) return;
    const root =
      (isElementOfAnyWindow(event.target)
        ? event.target.closest("diffs-container")?.shadowRoot
        : undefined) ?? wrapper.current?.querySelector("diffs-container")?.shadowRoot;
    const copied = root ? selection.copy(root, rows) : undefined;
    if (copied === undefined) return;
    event.clipboardData.setData("text/plain", copied);
    event.preventDefault();
  };
  const selectAllSource = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!isScopedSelectAllEvent(event) || isEditableTarget(event.nativeEvent)) return;
    event.preventDefault();
    const root = wrapper.current?.querySelector("diffs-container")?.shadowRoot;
    const pre = root?.querySelector("pre");
    if (!root || !pre || pre.childNodes.length === 0) return;
    selection.selectAll(root, pre, rows);
  };
  const drawSelection = (
    node: HTMLElement,
    instance: FileInstance<unknown, undefined> | FileDiff<unknown, undefined>,
    phase: PostRenderPhase,
  ) => {
    if (phase !== "unmount" && node.shadowRoot) selection.render(node.shadowRoot, rows);
    if (onPostRender && "file" in instance) return onPostRender(node, instance, phase);
  };
  const items: CodeViewItem<unknown>[] = [
    {
      id: "source",
      type: "file",
      version: sourceRevision.version,
      file: {
        name: props.name,
        contents: props.text,
        ...(props.cacheKey ? { cacheKey: props.cacheKey } : {}),
      },
    },
  ];
  const resolveQuoteSelection = (): ResolvedFileSelection | null => {
    if (!scrollContainer) return null;
    const shadowRoot = scrollContainer.querySelector("diffs-container")?.shadowRoot;
    if (!shadowRoot) return null;
    const range = selection.selectedLineRange(shadowRoot, rows);
    if (!range) return null;
    const bounds = scrollContainer.getBoundingClientRect();
    let placement: FileSelectionPlacement | null = null;
    const browserSelection = scrollContainer.ownerDocument.defaultView?.getSelection();
    let composedRange: StaticRange | undefined;
    try {
      composedRange = browserSelection?.getComposedRanges({ shadowRoots: [shadowRoot] })[0];
    } catch {
      composedRange = undefined;
    }
    if (
      composedRange &&
      shadowRoot.contains(composedRange.startContainer) &&
      shadowRoot.contains(composedRange.endContainer)
    ) {
      const domRange = scrollContainer.ownerDocument.createRange();
      try {
        domRange.setStart(composedRange.startContainer, composedRange.startOffset);
        domRange.setEnd(composedRange.endContainer, composedRange.endOffset);
        placement = resolveVisibleSelectionPlacement(bounds, Array.from(domRange.getClientRects()));
      } catch {
        placement = null;
      }
    }
    const resolvedPlacement =
      placement ?? resolveMountedLineSelectionPlacement(shadowRoot, bounds, range);
    return resolvedPlacement ? { range, placement: resolvedPlacement } : null;
  };
  const triggerGoToFromKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "F12" && onGoToDefinition) {
      const root = wrapper.current?.querySelector("diffs-container")?.shadowRoot;
      const doc = wrapper.current?.ownerDocument ?? document;
      const sel = (doc.defaultView ?? window).getSelection();
      const range =
        root &&
        (
          sel as
            | (Selection & {
                getComposedRanges?: (opts: { shadowRoots: ShadowRoot[] }) => StaticRange[];
              })
            | null
        )?.getComposedRanges?.({ shadowRoots: [root] })[0];
      if (root && range) {
        const lineEl =
          range.startContainer instanceof Element
            ? range.startContainer.closest("[data-line]")
            : range.startContainer.parentElement?.closest("[data-line]");
        const rawLine = lineEl?.getAttribute("data-line");
        const lineNumber = rawLine ? Number.parseInt(rawLine, 10) : Number.NaN;
        if (Number.isFinite(lineNumber) && lineEl) {
          const domRange = doc.createRange();
          const walker = doc.createTreeWalker(lineEl, NodeFilter.SHOW_TEXT);
          let column = 0;
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const parent = n.parentElement;
            if (parent?.closest("[data-column-number]")) continue;
            if (n === range.startContainer) {
              column += range.startOffset;
              break;
            }
            if (range.startContainer.contains(n)) {
              domRange.setStart(n, 0);
              domRange.setEnd(range.startContainer, range.startOffset);
              column += domRange.toString().length;
              break;
            }
            column += n.nodeValue?.length ?? 0;
          }
          const rect = lineEl.getBoundingClientRect();
          event.preventDefault();
          onGoToDefinition({
            lineNumber,
            column,
            clientX: rect.left + 80,
            clientY: rect.bottom,
            contents: text,
          });
          return;
        }
      }
    }
    selectAllSource(event);
  };
  return (
    <div
      ref={wrapper}
      className="contents"
      aria-keyshortcuts="Space Shift+Space"
      onCopy={copySelection}
      onKeyDown={triggerGoToFromKey}
      onPointerDownCapture={(event) => {
        if (isElementOfAnyWindow(event.target) && event.target.closest("[data-search-panel]")) {
          return;
        }
        if (
          !onGoToDefinition ||
          !(event.metaKey || event.ctrlKey) ||
          event.altKey ||
          event.shiftKey ||
          event.button !== 0
        ) {
          return;
        }
        const root = event.currentTarget.querySelector("diffs-container")?.shadowRoot;
        if (!root) return;
        const token = resolveCodeTokenInShadowRoot(root, event.clientX, event.clientY);
        const point = token
          ? { lineNumber: token.lineNumber, column: token.column }
          : resolveCodePointInShadowRoot(root, event.clientX, event.clientY, text.split(/\r?\n/));
        if (!point) return;
        clearHover();
        event.preventDefault();
        event.stopPropagation();
        onGoToDefinition({
          ...point,
          clientX: event.clientX,
          clientY: event.clientY,
          contents: text,
        });
      }}
      onPointerDown={(event) => {
        if (isElementOfAnyWindow(event.target) && event.target.closest("[data-search-panel]")) {
          return;
        }
        const root = event.currentTarget.querySelector("diffs-container")?.shadowRoot;
        if (
          onGoToDefinition &&
          (event.metaKey || event.ctrlKey) &&
          !event.altKey &&
          !event.shiftKey &&
          event.button === 0
        ) {
          return;
        }
        selection.press(event.nativeEvent, root ?? undefined, rows);
      }}
      // Scrolling unmounts rows, and a selection made in the same task has not been reported yet.
      onScrollCapture={(event) => {
        const root = event.currentTarget.querySelector("diffs-container")?.shadowRoot;
        if (root) selection.sync(root, rows);
      }}
    >
      <div
        // Not keyed on the text: a file that grows or finishes downloading keeps its scroll position.
        key={`${props.name}:${resolvedTheme}`}
        className="contents"
      >
        <StyledDiffCodeView<unknown>
          // Mounts after the diff worker pool is ready, which can be after this component commits.
          containerRef={setScrollContainer}
          className="file-preview-virtualizer min-h-0 flex-1 overflow-auto"
          items={items}
          unsafeCSSExtra={READ_ONLY_SOURCE_UNSAFE_CSS}
          options={{
            disableFileHeader: true,
            overflow: wordWrap ? "wrap" : "scroll",
            theme: diffThemeName,
            preferredHighlighter: PREFERRED_HIGHLIGHTER,
            ...(props.tokenizeMaxLength === undefined
              ? {}
              : { tokenizeMaxLength: props.tokenizeMaxLength }),
            themeType: resolvedTheme,
            onPostRender: drawSelection,
          }}
        />
      </div>
      {onQuoteSelection ? (
        <FileSelectionToolbar
          container={scrollContainer}
          resetKey={`${props.name}:${resolvedTheme}:${sourceRevision.version}`}
          resolveSelection={resolveQuoteSelection}
          onQuote={(range) => {
            onQuoteSelection({ ...range, contents: text });
            selection.clear();
            scrollContainer?.ownerDocument.defaultView?.getSelection()?.removeAllRanges();
          }}
        />
      ) : null}
      {onGoToDefinition ? (
        <GoToHoverOverlay
          token={hoveredToken}
          signature={hoverSignature}
          isWarming={props.goToWarming}
          ownerDocument={scrollContainer?.ownerDocument}
        />
      ) : null}
    </div>
  );
}
