/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import { MultiFileDiff, PatchDiff } from "@pierre/diffs/react";
import { Columns2Icon, Rows3Icon, WrapTextIcon } from "lucide-react";
import { Component, type ReactNode } from "react";

import { DiffWorkerPoolProvider } from "../../components/DiffWorkerPoolProvider";
import { Button } from "../../components/ui/button";
import { useRenderedAppearance } from "../../hooks/useTheme";
import { useDiffThemeName } from "../../lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "../../lib/syntaxHighlighting";
import { cn } from "../../lib/utils";
import { useHarnessStore } from "../harnessStore";

type DiffPreviewLine = {
  readonly key: string;
  readonly line: string;
  readonly kind: "add" | "del" | "hunk" | undefined;
};

function parseDiffFallbackLines(diff: string, keyPrefix: string): readonly DiffPreviewLine[] {
  const result: DiffPreviewLine[] = [];
  const rawLines = diff.split("\n").slice(0, 600);
  let lineNumber = 1;
  for (const line of rawLines) {
    const kind =
      line.startsWith("+") && !line.startsWith("+++")
        ? "add"
        : line.startsWith("-") && !line.startsWith("---")
          ? "del"
          : line.startsWith("@@") || line.startsWith("diff --git")
            ? "hunk"
            : undefined;
    result.push({ key: `${keyPrefix}:${lineNumber}`, line, kind });
    lineNumber += 1;
  }
  return result;
}

class DiffErrorBoundary extends Component<
  { readonly fallback: ReactNode; readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (this.state.failed) return this.props.fallback;
    return this.props.children;
  }
}

function FallbackDiffPre({
  diff,
  cacheKey,
  wrapLines,
}: {
  readonly diff: string;
  readonly cacheKey: string;
  readonly wrapLines: boolean;
}) {
  if (!diff.trim()) {
    return <p className="text-xs text-muted-foreground">No diff content to display.</p>;
  }
  return (
    <pre className={cn("harness-git-diff", wrapLines && "whitespace-pre-wrap break-all")}>
      {parseDiffFallbackLines(diff, cacheKey).map((entry) => (
        <div key={entry.key} data-diff-line={entry.kind}>
          {entry.line || " "}
        </div>
      ))}
    </pre>
  );
}

export function GitGraphDiffView({
  fileName,
  diff,
  oldContents,
  newContents,
  cacheKey,
  showStyleToggle = true,
  fillHeight = false,
  headerLeft,
  headerActions,
}: {
  readonly fileName: string;
  readonly diff: string;
  readonly oldContents?: string | undefined;
  readonly newContents?: string | undefined;
  readonly cacheKey: string;
  readonly showStyleToggle?: boolean;
  readonly fillHeight?: boolean;
  readonly headerLeft?: ReactNode;
  readonly headerActions?: ReactNode;
}) {
  const diffStyle = useHarnessStore((state) => state.gitGraphDiffStyle);
  const setDiffStyle = useHarnessStore((state) => state.setGitGraphDiffStyle);
  const wrapLines = useHarnessStore((state) => state.gitGraphDiffWrap);
  const setWrapLines = useHarnessStore((state) => state.setGitGraphDiffWrap);
  const resolvedTheme = useRenderedAppearance();
  const diffThemeName = useDiffThemeName(resolvedTheme);

  const hasBothContents = oldContents !== undefined && newContents !== undefined;
  const isSingleFilePatch =
    !hasBothContents && diff.trim().length > 0 && (diff.match(/^diff --git /gm)?.length ?? 0) <= 1;

  const canToggle = showStyleToggle && (hasBothContents || isSingleFilePatch);
  const headerBar =
    headerLeft || headerActions || canToggle ? (
      <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">{headerLeft}</div>
        <div className="flex shrink-0 items-center gap-1">
          {headerActions}
          {canToggle ? (
            <>
              <Button
                variant={wrapLines ? "secondary" : "ghost"}
                size="xs"
                aria-pressed={wrapLines}
                onClick={() => setWrapLines(!wrapLines)}
              >
                <WrapTextIcon />
                Wrap
              </Button>
              <Button
                variant={diffStyle === "unified" ? "secondary" : "ghost"}
                size="xs"
                aria-pressed={diffStyle === "unified"}
                onClick={() => setDiffStyle("unified")}
              >
                <Rows3Icon />
                Unified
              </Button>
              <Button
                variant={diffStyle === "split" ? "secondary" : "ghost"}
                size="xs"
                aria-pressed={diffStyle === "split"}
                onClick={() => setDiffStyle("split")}
              >
                <Columns2Icon />
                Split
              </Button>
            </>
          ) : null}
        </div>
      </div>
    ) : null;

  const overflowMode = wrapLines ? "wrap" : "scroll";
  const fallback = <FallbackDiffPre diff={diff} cacheKey={cacheKey} wrapLines={wrapLines} />;
  const wrapperClass = fillHeight ? "flex min-h-0 min-w-0 flex-1 flex-col" : "min-w-0";
  const diffBoxClass = fillHeight
    ? "harness-scroll min-h-0 flex-1 overflow-auto rounded-md border border-border/70"
    : "overflow-auto rounded-md border border-border/70";

  if (hasBothContents) {
    return (
      <div className={wrapperClass}>
        {headerBar}
        <DiffErrorBoundary key={`${cacheKey}:${diffStyle}:${overflowMode}`} fallback={fallback}>
          <DiffWorkerPoolProvider>
            <div className={diffBoxClass}>
              <MultiFileDiff
                oldFile={{
                  name: fileName,
                  contents: oldContents,
                  cacheKey: `${cacheKey}:old`,
                }}
                newFile={{
                  name: fileName,
                  contents: newContents,
                  cacheKey: `${cacheKey}:new`,
                }}
                options={{
                  diffStyle,
                  disableFileHeader: true,
                  overflow: overflowMode,
                  theme: diffThemeName,
                  preferredHighlighter: PREFERRED_HIGHLIGHTER,
                  themeType: resolvedTheme,
                }}
              />
            </div>
          </DiffWorkerPoolProvider>
        </DiffErrorBoundary>
      </div>
    );
  }

  if (isSingleFilePatch) {
    return (
      <div className={wrapperClass}>
        {headerBar}
        <DiffErrorBoundary key={`${cacheKey}:${diffStyle}:${overflowMode}`} fallback={fallback}>
          <DiffWorkerPoolProvider>
            <div className={diffBoxClass}>
              <PatchDiff
                patch={diff}
                options={{
                  diffStyle,
                  disableFileHeader: true,
                  overflow: overflowMode,
                  theme: diffThemeName,
                  preferredHighlighter: PREFERRED_HIGHLIGHTER,
                  themeType: resolvedTheme,
                }}
              />
            </div>
          </DiffWorkerPoolProvider>
        </DiffErrorBoundary>
      </div>
    );
  }

  return (
    <div className={wrapperClass}>
      {headerBar}
      <div className={fillHeight ? "harness-scroll min-h-0 flex-1 overflow-auto" : undefined}>
        {fallback}
      </div>
    </div>
  );
}
