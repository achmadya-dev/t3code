/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { VcsRef } from "@t3tools/contracts/git";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  AlertCircleIcon,
  ArchiveIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadCloudIcon,
  EllipsisIcon,
  FileDiffIcon,
  FolderGit2Icon,
  FolderXIcon,
  GitBranchIcon,
  HistoryIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
  TagIcon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { PullRequestGlyph } from "../../components/pullRequest/pullRequestIcons";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { InputGroup, InputGroupAddon } from "../../components/ui/input-group";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useRightPanelStore } from "../../rightPanelStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useProjects, useQuietThreadShell, useThreadWorkspace } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { reviewEnvironment } from "../../state/review";
import { vcsEnvironment } from "../../state/vcs";
import { computeGitGraphLayout, laneColor, type GraphNodeLayout } from "../gitGraphLayout";
import { formatRelativeTime, formatShortTimestamp } from "../harnessData";
import { useHarnessStore } from "../harnessStore";
import {
  checkBridgeHealth,
  fetchGitCommitDetail,
  fetchGitDiff,
  fetchGitGraph,
  fetchGitOverview,
  getCachedBridgeHealth,
  getCachedGitGraph,
  getCachedGitOverview,
  gitBranchAction,
  gitCheckout,
  gitCherryPick,
  gitCommit,
  gitDiscard,
  gitFetch,
  gitInit,
  gitMerge,
  gitPull,
  gitPush,
  gitRebase,
  gitReset,
  gitRevert,
  gitStage,
  gitStash,
  gitTag,
  gitUnstage,
  resetBridgeHealthCache,
  type BridgeGitCommit,
  type BridgeGitCommitDetail,
  type BridgeGitDiffResult,
  type BridgeGitFileEntry,
  type BridgeGitOverview,
} from "../localBridgeClient";
import { GitFileList, splitFilePath } from "./GitFileList";
import { GitGraphDiffView } from "./GitGraphDiffView";

export interface HarnessGitGraphPanelProps {
  readonly threadRef: ScopedThreadRef;
  readonly visible: boolean;
  readonly mode?: "panel" | "modal";
}

interface RepoOption {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly label: string;
  readonly subtitle?: string;
}

const LANE_SPACING = 16;
const ROW_H = 32;
const GRAPH_COL_MIN_WIDTH = 56;
const MergeIcon = PullRequestGlyph.merged;

function graphColumnWidth(maxLanes: number): number {
  return Math.max(GRAPH_COL_MIN_WIDTH, maxLanes * LANE_SPACING + 16);
}
const BRANCH_SCOPE_ALL = "__all__";
const BRANCH_SCOPE_CURRENT = "__current__";

type ConfirmAction =
  | { readonly kind: "push"; readonly commitAfter?: boolean }
  | { readonly kind: "discard"; readonly paths: readonly string[]; readonly untracked: boolean }
  | { readonly kind: "delete-branch"; readonly name: string; readonly force: boolean }
  | { readonly kind: "delete-tag"; readonly name: string }
  | { readonly kind: "drop-stash"; readonly ref: string }
  | { readonly kind: "reset"; readonly sha: string; readonly mode: "soft" | "mixed" | "hard" };

type ActionDialog =
  | { readonly kind: "create-branch"; readonly startPoint: string }
  | { readonly kind: "create-tag"; readonly sha: string }
  | { readonly kind: "merge" }
  | { readonly kind: "stash" };

type SelectedFileTarget = {
  readonly mode: "staged" | "unstaged" | "untracked";
  readonly entry: BridgeGitFileEntry;
};

function buildRepoOptions(
  threadRef: ScopedThreadRef,
  workspace: ReturnType<typeof useThreadWorkspace>,
  shell: ReturnType<typeof useQuietThreadShell>,
  projects: ReturnType<typeof useProjects>,
): readonly RepoOption[] {
  const options: RepoOption[] = [];
  const seen = new Set<string>();
  const addOption = (opt: RepoOption) => {
    if (!opt.cwd || seen.has(opt.cwd)) return;
    seen.add(opt.cwd);
    options.push(opt);
  };

  const activeProject = projects.find(
    (p) =>
      p.environmentId === threadRef.environmentId &&
      p.id === (workspace?.projectId ?? shell?.projectId),
  );
  const threadCwd = workspace?.worktreePath ?? shell?.worktreePath ?? activeProject?.workspaceRoot;
  if (threadCwd) {
    const isWorktree =
      Boolean(workspace?.worktreePath ?? shell?.worktreePath) &&
      (workspace?.worktreePath ?? shell?.worktreePath) !== activeProject?.workspaceRoot;
    addOption({
      environmentId: threadRef.environmentId,
      cwd: threadCwd,
      label: activeProject?.title ?? threadCwd.split(/[\\/]/).at(-1) ?? threadCwd,
      ...(isWorktree ? { subtitle: "worktree" } : {}),
    });
  }

  for (const project of projects) {
    if (project.archivedAt || !project.workspaceRoot) continue;
    addOption({
      environmentId: project.environmentId,
      cwd: project.workspaceRoot,
      label: project.title,
    });
  }

  return options;
}

function laneX(lane: number): number {
  return 10 + lane * LANE_SPACING;
}

function statusBadgeTone(status: string): "add" | "mod" | "del" | "ren" | "untracked" {
  const ch = status.toUpperCase();
  if (ch === "A") return "add";
  if (ch === "D" || ch === "U") return "del";
  if (ch === "R" || ch === "C") return "ren";
  if (ch === "?") return "untracked";
  return "mod";
}

function GraphCell({
  node,
  maxLanes,
  active,
}: {
  readonly node: GraphNodeLayout;
  readonly maxLanes: number;
  readonly active: boolean;
}) {
  const width = graphColumnWidth(maxLanes);
  const midY = ROW_H / 2;
  const cx = laneX(node.lane);
  const color = laneColor(node.colorIndex);
  const radius = active ? 4.5 : node.isMerge ? 4 : 3.5;
  return (
    <svg
      className="block shrink-0 overflow-hidden"
      width={width}
      height={ROW_H}
      viewBox={`0 0 ${width} ${ROW_H}`}
      aria-hidden
    >
      {node.edges.map((edge) => {
        const stroke = laneColor(edge.colorIndex);
        const x1 = laneX(edge.fromLane);
        const x2 = laneX(edge.toLane);
        const edgeKey = `${edge.kind}:${edge.fromLane}:${edge.toLane}:${edge.colorIndex}`;
        if (edge.kind === "top") {
          if (x1 === x2) {
            return (
              <line
                key={edgeKey}
                x1={x1}
                y1={0}
                x2={x2}
                y2={midY}
                stroke={stroke}
                strokeWidth={2}
                strokeLinecap="round"
              />
            );
          }
          return (
            <path
              key={edgeKey}
              d={`M ${x1} 0 C ${x1} ${midY * 0.6}, ${x2} ${midY * 0.4}, ${x2} ${midY}`}
              fill="none"
              stroke={stroke}
              strokeWidth={2}
              strokeLinecap="round"
            />
          );
        }
        if (x1 === x2) {
          return (
            <line
              key={edgeKey}
              x1={x1}
              y1={midY}
              x2={x2}
              y2={ROW_H}
              stroke={stroke}
              strokeWidth={2}
              strokeLinecap="round"
            />
          );
        }
        return (
          <path
            key={edgeKey}
            d={`M ${x1} ${midY} C ${x1} ${midY + midY * 0.6}, ${x2} ${midY + midY * 0.4}, ${x2} ${ROW_H}`}
            fill="none"
            stroke={stroke}
            strokeWidth={2}
            strokeLinecap="round"
          />
        );
      })}
      <circle cx={cx} cy={midY} r={radius + 1.5} fill="var(--background)" />
      <circle
        cx={cx}
        cy={midY}
        r={radius}
        fill={active || !node.isMerge ? color : "var(--background)"}
        stroke={color}
        strokeWidth={2}
      />
    </svg>
  );
}

function RepoSwitcher({
  options,
  value,
  onChange,
}: {
  readonly options: readonly RepoOption[];
  readonly value: string;
  readonly onChange: (cwd: string) => void;
}) {
  const current = options.find((opt) => opt.cwd === value);
  if (options.length === 0) return null;
  return (
    <div className="harness-repo-select">
      <Select
        value={value}
        onValueChange={(next) => {
          if (next) onChange(next);
        }}
      >
        <SelectTrigger size="compact" aria-label="Select repository">
          <FolderGit2Icon className="size-3.5 shrink-0" />
          <SelectValue>{current?.label ?? value.split(/[\\/]/).at(-1) ?? value}</SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {options.map((opt) => (
            <SelectItem key={opt.cwd} value={opt.cwd}>
              <div className="min-w-0">
                <div className="truncate font-medium">
                  {opt.label}
                  {opt.subtitle ? ` (${opt.subtitle})` : ""}
                </div>
                <div className="truncate font-mono text-xs text-muted-foreground">{opt.cwd}</div>
              </div>
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

export function HarnessGitGraphPanel({
  threadRef,
  visible,
  mode = "panel",
}: HarnessGitGraphPanelProps) {
  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) setMounted(true);
  if (!mounted) return null;
  return (
    <div className={visible ? "contents" : "hidden"} aria-hidden={!visible || undefined}>
      <GitManagerHost threadRef={threadRef} mode={mode} />
    </div>
  );
}

function GitManagerHost({
  threadRef,
  mode,
}: {
  threadRef: ScopedThreadRef;
  mode: "panel" | "modal";
}) {
  const workspace = useThreadWorkspace(threadRef);
  const shell = useQuietThreadShell(threadRef);
  const projects = useProjects();
  const options = buildRepoOptions(threadRef, workspace, shell, projects);
  const threadKey = scopedThreadKey(threadRef);
  const [overrideByThread, setOverrideByThread] = useState<Record<string, string>>({});
  const overrideCwd = overrideByThread[threadKey];
  const activeRepo =
    (overrideCwd ? options.find((opt) => opt.cwd === overrideCwd) : undefined) ??
    (overrideCwd
      ? {
          environmentId: threadRef.environmentId,
          cwd: overrideCwd,
          label: overrideCwd.split(/[\\/]/).at(-1) ?? overrideCwd,
        }
      : options[0]) ??
    null;

  const [engine, setEngine] = useState<"checking" | "bridge" | "fallback">(() =>
    getCachedBridgeHealth() ? "bridge" : "checking",
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- probe localhost companion bridge once when mounted
  useEffect(() => {
    let cancelled = false;
    void checkBridgeHealth().then((health) => {
      if (!cancelled) setEngine(health ? "bridge" : "fallback");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectCwd = (cwd: string) => {
    setOverrideByThread((prev) => ({ ...prev, [threadKey]: cwd }));
  };

  if (!activeRepo) {
    return (
      <div className="harness-ui harness-empty" lang="en">
        <GitBranchIcon className="size-6" />
        <p>No workspace repository is attached to this thread.</p>
      </div>
    );
  }

  if (engine === "checking") {
    return (
      <div className="harness-ui harness-empty" lang="en">
        <RefreshCwIcon className="size-5 animate-spin" />
        <p>Connecting to Git engine…</p>
      </div>
    );
  }

  const handleBridgeLost = () => {
    resetBridgeHealthCache();
    setEngine("fallback");
  };

  if (engine === "bridge") {
    return (
      <SourceTreeGitManager
        key={activeRepo.cwd}
        threadRef={threadRef}
        cwd={activeRepo.cwd}
        label={activeRepo.label}
        repoOptions={options}
        onSelectCwd={selectCwd}
        onBridgeLost={handleBridgeLost}
      />
    );
  }

  return (
    <FallbackGitGraph
      key={activeRepo.cwd}
      threadRef={threadRef}
      repo={activeRepo}
      repoOptions={options}
      onSelectCwd={selectCwd}
      mode={mode}
      onRetryBridge={() => {
        resetBridgeHealthCache();
        setEngine("checking");
        void checkBridgeHealth(true).then((health) => setEngine(health ? "bridge" : "fallback"));
      }}
    />
  );
}

function reconcileSelectedFile(
  prev: SelectedFileTarget | null,
  status: BridgeGitOverview["status"],
): SelectedFileTarget | null {
  if (!status) return null;
  if (prev) {
    const bucket =
      prev.mode === "staged"
        ? status.staged
        : prev.mode === "unstaged"
          ? status.unstaged
          : status.untracked;
    const match = bucket.find((entry) => entry.path === prev.entry.path);
    if (match) return { mode: prev.mode, entry: match };
  }
  if (status.unstaged[0]) return { mode: "unstaged", entry: status.unstaged[0] };
  if (status.untracked[0]) return { mode: "untracked", entry: status.untracked[0] };
  if (status.staged[0]) return { mode: "staged", entry: status.staged[0] };
  return null;
}

function SourceTreeGitManager({
  cwd,
  label,
  repoOptions,
  onSelectCwd,
  onBridgeLost,
}: {
  threadRef: ScopedThreadRef;
  cwd: string;
  label: string;
  repoOptions: readonly RepoOption[];
  onSelectCwd: (cwd: string) => void;
  onBridgeLost: () => void;
}) {
  const initialOverview = getCachedGitOverview(cwd);
  const initialGraph = getCachedGitGraph({
    cwd,
    limit: 120,
    skip: 0,
    allBranches: true,
    includeCheckpoints: false,
  });
  const [overview, setOverview] = useState<BridgeGitOverview | null>(() => initialOverview);
  const [commits, setCommits] = useState<readonly BridgeGitCommit[]>(
    () => initialGraph?.commits ?? [],
  );
  const [hasMore, setHasMore] = useState<boolean>(() => initialGraph?.hasMore ?? false);
  const [loading, setLoading] = useState<boolean>(() => !initialOverview || !initialGraph);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<"history" | "status">("history");
  const [branchScope, setBranchScope] = useState<string>(BRANCH_SCOPE_ALL);
  const [includeCheckpoints, setIncludeCheckpoints] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFileFilter, setStatusFileFilter] = useState("");
  const [selectedCommitSha, setSelectedCommitSha] = useState<string | null>(
    () => initialGraph?.commits[0]?.sha ?? null,
  );
  const [commitDetail, setCommitDetail] = useState<BridgeGitCommitDetail["commit"] | null>(null);
  const [selectedCommitFile, setSelectedCommitFile] = useState<string | null>(null);
  const [bodyExpanded, setBodyExpanded] = useState(false);
  const [selectedStashRef, setSelectedStashRef] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<SelectedFileTarget | null>(null);
  const [diffResult, setDiffResult] = useState<BridgeGitDiffResult | null>(null);
  const [loadedDiffKey, setLoadedDiffKey] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [commitMessage, setCommitMessage] = useState("");
  const [amendCommit, setAmendCommit] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [actionDialog, setActionDialog] = useState<ActionDialog | null>(null);
  const [dialogInput, setDialogInput] = useState("");
  const [dialogInput2, setDialogInput2] = useState("");
  const [dialogFlag, setDialogFlag] = useState(false);
  const [splitPercent, setSplitPercent] = useState(50);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [openSections, setOpenSections] = useState({
    branches: true,
    remotes: false,
    tags: false,
    stashes: true,
    worktrees: false,
  });
  const commitBoxRef = useRef<HTMLTextAreaElement | null>(null);
  const commitRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const commitListScrollRef = useRef<HTMLDivElement | null>(null);
  const historyStackRef = useRef<HTMLDivElement | null>(null);
  const loadedOverviewCwdRef = useRef<string | null>(initialOverview ? cwd : null);

  // oxlint-disable-next-line react/incompatible-library -- @tanstack/react-virtual useVirtualizer is required for virtualized Git Graph rows
  const commitVirtualizer = useVirtualizer({
    count: commits.length,
    getScrollElement: () => commitListScrollRef.current,
    estimateSize: () => ROW_H,
    overscan: 12,
  });

  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);

  const allBranches = branchScope === BRANCH_SCOPE_ALL;
  const scopedBranch =
    branchScope !== BRANCH_SCOPE_ALL && branchScope !== BRANCH_SCOPE_CURRENT
      ? branchScope
      : undefined;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces search input into query state
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === searchQuery) return;
    const timer = setTimeout(() => setSearchQuery(trimmed), 250);
    return () => clearTimeout(timer);
  }, [searchInput, searchQuery]);

  const activeDiffKey = selectedStashRef
    ? `stash:${selectedStashRef}:${refreshNonce}`
    : view === "status"
      ? selectedFile
        ? `file:${selectedFile.mode}:${selectedFile.entry.path}:${refreshNonce}`
        : null
      : selectedCommitSha
        ? `commit:${selectedCommitSha}:${selectedCommitFile ?? ""}:${refreshNonce}`
        : null;
  const diffLoading = activeDiffKey !== null && loadedDiffKey !== activeDiffKey;

  const reload = async (opts?: { readonly skip?: number; readonly append?: boolean }) => {
    setLoadError(null);
    setRefreshing(true);
    const graphInput = {
      cwd,
      limit: 120,
      skip: opts?.skip ?? 0,
      ...(scopedBranch ? { branch: scopedBranch } : { allBranches }),
      includeCheckpoints,
      ...(searchQuery ? { search: searchQuery } : {}),
    };
    try {
      if (opts?.append) {
        const graph = await fetchGitGraph(graphInput);
        setHasMore(graph.hasMore);
        setCommits((prev) => [...prev, ...graph.commits]);
        return;
      }
      const [ovResult, graphResult] = await Promise.allSettled([
        fetchGitOverview(cwd),
        fetchGitGraph(graphInput),
      ]);
      if (ovResult.status === "rejected") {
        if (ovResult.reason instanceof TypeError) {
          onBridgeLost();
          return;
        }
        setLoadError(
          ovResult.reason instanceof Error ? ovResult.reason.message : "Failed to load Git state",
        );
        return;
      }
      const ov = ovResult.value;
      loadedOverviewCwdRef.current = cwd;
      setOverview(ov);
      if (!ov.isRepo) {
        setCommits([]);
        setHasMore(false);
        return;
      }
      setSelectedFile((prev) => reconcileSelectedFile(prev, ov.status));
      if (graphResult.status === "rejected") {
        if (graphResult.reason instanceof TypeError) {
          onBridgeLost();
          return;
        }
        setLoadError(
          graphResult.reason instanceof Error
            ? graphResult.reason.message
            : "Failed to load commit graph",
        );
        return;
      }
      const graph = graphResult.value;
      setHasMore(graph.hasMore);
      setCommits(graph.commits);
      setSelectedCommitSha((prev) =>
        prev && graph.commits.some((c) => c.sha === prev) ? prev : (graph.commits[0]?.sha ?? null),
      );
      setRefreshNonce((n) => n + 1);
    } catch (err) {
      if (err instanceof TypeError) {
        onBridgeLost();
        return;
      }
      setLoadError(err instanceof Error ? err.message : "Failed to load Git state");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const onBridgeLostRef = useRef(onBridgeLost);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep latest callback ref without retriggering fetch effect
  useEffect(() => {
    onBridgeLostRef.current = onBridgeLost;
  }, [onBridgeLost]);

  const graphInputKey = `${cwd}|${scopedBranch ?? ""}|${allBranches ? "1" : "0"}|${includeCheckpoints ? "1" : "0"}|${searchQuery}`;
  const [hydratedGraphKey, setHydratedGraphKey] = useState(graphInputKey);
  if (hydratedGraphKey !== graphInputKey) {
    setHydratedGraphKey(graphInputKey);
    const cachedGraph = getCachedGitGraph({
      cwd,
      limit: 120,
      skip: 0,
      ...(scopedBranch ? { branch: scopedBranch } : { allBranches }),
      includeCheckpoints,
      ...(searchQuery ? { search: searchQuery } : {}),
    });
    if (cachedGraph) {
      setCommits(cachedGraph.commits);
      setHasMore(cachedGraph.hasMore);
      setSelectedCommitSha((prev) =>
        prev && cachedGraph.commits.some((c) => c.sha === prev)
          ? prev
          : (cachedGraph.commits[0]?.sha ?? null),
      );
      setLoading(false);
    } else {
      setLoading(true);
    }
    setRefreshing(true);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches git overview and DAG in parallel from localhost companion bridge
  useEffect(() => {
    let cancelled = false;
    const abortController = new AbortController();
    const graphInput = {
      cwd,
      limit: 120,
      skip: 0,
      ...(scopedBranch ? { branch: scopedBranch } : { allBranches }),
      includeCheckpoints,
      ...(searchQuery ? { search: searchQuery } : {}),
    };
    const needOverview = loadedOverviewCwdRef.current !== cwd;

    void (async () => {
      try {
        if (!needOverview) {
          const graph = await fetchGitGraph(graphInput, abortController.signal);
          if (cancelled) return;
          setLoadError(null);
          setHasMore(graph.hasMore);
          setCommits(graph.commits);
          setSelectedCommitSha((prev) =>
            prev && graph.commits.some((c) => c.sha === prev)
              ? prev
              : (graph.commits[0]?.sha ?? null),
          );
          return;
        }
        const [ovResult, graphResult] = await Promise.allSettled([
          fetchGitOverview(cwd, abortController.signal),
          fetchGitGraph(graphInput, abortController.signal),
        ]);
        if (cancelled || abortController.signal.aborted) return;

        let nextError: string | null = null;
        let isRepo = true;
        if (ovResult.status === "fulfilled") {
          const ov = ovResult.value;
          loadedOverviewCwdRef.current = cwd;
          isRepo = ov.isRepo;
          setOverview(ov);
          if (!ov.isRepo) {
            setCommits([]);
            setHasMore(false);
          } else {
            setSelectedFile((prev) => reconcileSelectedFile(prev, ov.status));
          }
        } else {
          if (ovResult.reason instanceof TypeError) {
            onBridgeLostRef.current();
            return;
          }
          nextError =
            ovResult.reason instanceof Error ? ovResult.reason.message : "Failed to load Git state";
        }

        if (isRepo) {
          if (graphResult.status === "fulfilled") {
            const graph = graphResult.value;
            setHasMore(graph.hasMore);
            setCommits(graph.commits);
            setSelectedCommitSha((prev) =>
              prev && graph.commits.some((c) => c.sha === prev)
                ? prev
                : (graph.commits[0]?.sha ?? null),
            );
          } else {
            if (graphResult.reason instanceof TypeError) {
              onBridgeLostRef.current();
              return;
            }
            nextError =
              nextError ??
              (graphResult.reason instanceof Error
                ? graphResult.reason.message
                : "Failed to load commit graph");
          }
        }

        setLoadError(nextError);
      } catch (err) {
        if (cancelled || abortController.signal.aborted) return;
        if (err instanceof TypeError) {
          onBridgeLostRef.current();
          return;
        }
        setLoadError(err instanceof Error ? err.message : "Failed to load Git state");
      } finally {
        if (!cancelled) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [allBranches, cwd, includeCheckpoints, scopedBranch, searchQuery]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads selected commit metadata and diff from bridge
  useEffect(() => {
    if (!overview?.isRepo || view !== "history" || selectedStashRef || !selectedCommitSha) return;
    let cancelled = false;
    const reqKey = `commit:${selectedCommitSha}:${selectedCommitFile ?? ""}:${refreshNonce}`;
    void (async () => {
      try {
        const detail = await fetchGitCommitDetail(cwd, selectedCommitSha);
        if (cancelled) return;
        setCommitDetail(detail.commit);
        const firstFile = selectedCommitFile ?? detail.commit.files[0]?.path;
        const matched = detail.commit.files.find((f) => f.path === firstFile);
        const diff = await fetchGitDiff({
          cwd,
          mode: "commit",
          sha: selectedCommitSha,
          ...(matched ? { filePath: matched.path, oldPath: matched.oldPath } : {}),
        });
        if (!cancelled) {
          setDiffResult(diff);
          setLoadedDiffKey(reqKey);
        }
      } catch {
        if (!cancelled) {
          setDiffResult(null);
          setLoadedDiffKey(reqKey);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    cwd,
    overview?.isRepo,
    refreshNonce,
    selectedCommitFile,
    selectedCommitSha,
    selectedStashRef,
    view,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads stash patch preview
  useEffect(() => {
    if (!overview?.isRepo || !selectedStashRef) return;
    let cancelled = false;
    const reqKey = `stash:${selectedStashRef}:${refreshNonce}`;
    void fetchGitDiff({ cwd, mode: "stash", stashRef: selectedStashRef })
      .then((res) => {
        if (!cancelled) {
          setDiffResult(res);
          setLoadedDiffKey(reqKey);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDiffResult(null);
          setLoadedDiffKey(reqKey);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [cwd, overview?.isRepo, refreshNonce, selectedStashRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads selected working tree file diff
  useEffect(() => {
    if (!overview?.isRepo || view !== "status" || !selectedFile) return;
    let cancelled = false;
    const reqKey = `file:${selectedFile.mode}:${selectedFile.entry.path}:${refreshNonce}`;
    void fetchGitDiff({
      cwd,
      mode: selectedFile.mode,
      filePath: selectedFile.entry.path,
      oldPath: selectedFile.entry.oldPath,
    })
      .then((res) => {
        if (!cancelled) {
          setDiffResult(res);
          setLoadedDiffKey(reqKey);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDiffResult(null);
          setLoadedDiffKey(reqKey);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [cwd, overview?.isRepo, refreshNonce, selectedFile, view]);

  const startSplitterDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const container = historyStackRef.current;
    if (!container) return;
    setDraggingSplit(true);
    const onMove = (moveEvent: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.height <= 0) return;
      const pct = ((moveEvent.clientY - rect.top) / rect.height) * 100;
      setSplitPercent(Math.min(75, Math.max(25, pct)));
    };
    const onUp = () => {
      setDraggingSplit(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const layout = computeGitGraphLayout(commits);
  const graphColWidth = graphColumnWidth(layout.maxLanes);

  const runAction = async (labelText: string, fn: () => Promise<unknown>) => {
    if (busy) return false;
    setBusy(true);
    try {
      await fn();
      toastManager.add({ type: "success", title: labelText });
      await reload();
      return true;
    } catch (err) {
      toastManager.add({
        type: "error",
        title: err instanceof Error ? err.message : `${labelText} failed`,
      });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const executeConfirm = async () => {
    if (!confirmAction) return;
    const action = confirmAction;
    setConfirmAction(null);
    if (action.kind === "push") {
      if (action.commitAfter && commitMessage.trim()) {
        const ok = await runAction("Committed changes", () =>
          gitCommit({ cwd, message: commitMessage, amend: amendCommit }),
        );
        if (!ok) return;
        setCommitMessage("");
        setAmendCommit(false);
      }
      await runAction("Pushed to remote", () => gitPush({ cwd }));
      return;
    }
    if (action.kind === "discard") {
      await runAction("Discarded changes", () =>
        gitDiscard({ cwd, paths: action.paths, untracked: action.untracked }),
      );
      return;
    }
    if (action.kind === "delete-branch") {
      await runAction(`Deleted branch ${action.name}`, () =>
        gitBranchAction({ cwd, action: "delete", name: action.name, force: action.force }),
      );
      return;
    }
    if (action.kind === "delete-tag") {
      await runAction(`Deleted tag ${action.name}`, () =>
        gitTag({ cwd, action: "delete", name: action.name }),
      );
      return;
    }
    if (action.kind === "drop-stash") {
      const ok = await runAction(`Dropped ${action.ref}`, () =>
        gitStash({ cwd, action: "drop", ref: action.ref }),
      );
      if (ok && selectedStashRef === action.ref) setSelectedStashRef(null);
      return;
    }
    if (action.kind === "reset") {
      await runAction(`Reset (${action.mode}) to ${action.sha.slice(0, 7)}`, () =>
        gitReset({ cwd, sha: action.sha, mode: action.mode }),
      );
    }
  };

  const submitActionDialog = async () => {
    if (!actionDialog) return;
    const dlg = actionDialog;
    if (dlg.kind === "create-branch") {
      const name = dialogInput.trim();
      if (!name) return;
      const ok = await runAction(`Created branch ${name}`, () =>
        gitCheckout({ cwd, target: dlg.startPoint, createBranch: name }),
      );
      if (ok) setActionDialog(null);
      return;
    }
    if (dlg.kind === "create-tag") {
      const name = dialogInput.trim();
      if (!name) return;
      const ok = await runAction(`Created tag ${name}`, () =>
        gitTag({
          cwd,
          action: "create",
          name,
          sha: dlg.sha,
          ...(dialogInput2.trim() ? { message: dialogInput2.trim() } : {}),
        }),
      );
      if (ok) setActionDialog(null);
      return;
    }
    if (dlg.kind === "merge") {
      const target = dialogInput.trim();
      if (!target) return;
      const ok = await runAction(`Merged ${target}`, () =>
        gitMerge({ cwd, ref: target, noFf: dialogFlag }),
      );
      if (ok) setActionDialog(null);
      return;
    }
    if (dlg.kind === "stash") {
      const ok = await runAction("Stashed changes", () =>
        gitStash({
          cwd,
          action: "push",
          includeUntracked: dialogFlag,
          ...(dialogInput.trim() ? { message: dialogInput.trim() } : {}),
        }),
      );
      if (ok) setActionDialog(null);
    }
  };

  const selectCommit = (sha: string) => {
    setSelectedStashRef(null);
    setSelectedCommitSha(sha);
    setSelectedCommitFile(null);
    setBodyExpanded(false);
  };

  const selectBranchInSidebar = (branchName: string, sha: string) => {
    setSelectedStashRef(null);
    setView("history");
    setSelectedCommitFile(null);
    setBodyExpanded(false);
    const matchedIdx = commits.findIndex((c) => c.sha === sha);
    if (matchedIdx >= 0) {
      setSelectedCommitSha(sha);
      commitVirtualizer.scrollToIndex(matchedIdx, { align: "auto" });
      requestAnimationFrame(() => {
        commitRowRefs.current.get(sha)?.scrollIntoView({ block: "nearest" });
      });
    } else {
      setBranchScope(branchName);
      setSelectedCommitSha(sha);
    }
  };

  const handleCommitListKeyDown = (event: React.KeyboardEvent, idx: number) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const nextIdx = idx + 1;
      const next = commits[nextIdx];
      if (next) {
        selectCommit(next.sha);
        commitVirtualizer.scrollToIndex(nextIdx, { align: "auto" });
        const existing = commitRowRefs.current.get(next.sha);
        if (existing) existing.focus();
        else requestAnimationFrame(() => commitRowRefs.current.get(next.sha)?.focus());
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      const prevIdx = idx - 1;
      const prev = commits[prevIdx];
      if (prev) {
        selectCommit(prev.sha);
        commitVirtualizer.scrollToIndex(prevIdx, { align: "auto" });
        const existing = commitRowRefs.current.get(prev.sha);
        if (existing) existing.focus();
        else requestAnimationFrame(() => commitRowRefs.current.get(prev.sha)?.focus());
      }
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const commit = commits[idx];
      if (commit) selectCommit(commit.sha);
    }
  };

  const status = overview?.status;
  const staged = status?.staged ?? [];
  const unstaged = status?.unstaged ?? [];
  const untracked = status?.untracked ?? [];
  const conflicted = status?.conflicted ?? [];
  const dirtyTotal = staged.length + unstaged.length + untracked.length + conflicted.length;
  const localBranches = overview?.branches?.local ?? [];
  const remoteBranches = overview?.branches?.remote ?? [];
  const tags = overview?.tags ?? [];
  const stashes = overview?.stashes ?? [];
  const worktrees = overview?.worktrees ?? [];
  const currentBranch = status?.branch ?? "HEAD";
  const ops = overview?.operations;
  const hasInProgressOp =
    ops?.mergeInProgress || ops?.rebaseInProgress || ops?.cherryPickInProgress;

  const statusQuery = statusFileFilter.trim().toLowerCase();
  const filteredStaged = statusQuery
    ? staged.filter((e) => e.path.toLowerCase().includes(statusQuery))
    : staged;
  const filteredUnstaged = statusQuery
    ? unstaged.filter((e) => e.path.toLowerCase().includes(statusQuery))
    : unstaged;
  const filteredUntracked = statusQuery
    ? untracked.filter((e) => e.path.toLowerCase().includes(statusQuery))
    : untracked;

  const branchScopeLabel =
    branchScope === BRANCH_SCOPE_ALL
      ? "All branches"
      : branchScope === BRANCH_SCOPE_CURRENT
        ? `Current (${currentBranch})`
        : branchScope;

  const copyText = (text: string, what: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      toastManager.add({ type: "success", title: `Copied ${what}` });
    });
  };

  const toggleSection = (key: keyof typeof openSections) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const submitCommit = () => {
    if (busy || !commitMessage.trim() || (staged.length === 0 && !amendCommit)) return;
    void runAction("Committed changes", () =>
      gitCommit({ cwd, message: commitMessage, amend: amendCommit }),
    ).then((ok) => {
      if (ok) {
        setCommitMessage("");
        setAmendCommit(false);
      }
    });
  };

  const topToolbar = (
    <div className="harness-st-toolbar">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <RepoSwitcher options={repoOptions} value={cwd} onChange={onSelectCwd} />
        {overview?.isRepo ? (
          <>
            <span className="harness-git-branch-pill">
              <GitBranchIcon className="size-3.5 shrink-0" />
              <span className="truncate">{currentBranch}</span>
            </span>
            {status && (status.ahead > 0 || status.behind > 0) ? (
              <span className="shrink-0 font-mono text-xs text-muted-foreground">
                {status.ahead > 0 ? `↑${status.ahead}` : ""}
                {status.ahead > 0 && status.behind > 0 ? " " : ""}
                {status.behind > 0 ? `↓${status.behind}` : ""}
              </span>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="ms-auto flex flex-wrap items-center gap-1">
        {overview?.isRepo ? (
          <>
            <span className="harness-st-view-toggle items-center gap-1">
              <ToggleGroup
                aria-label="Git Manager view"
                variant="segmented"
                value={[view]}
                onValueChange={(next) => {
                  const value = next[0];
                  if (value === "history" || value === "status") {
                    setSelectedStashRef(null);
                    setView(value);
                    if (value === "status") {
                      requestAnimationFrame(() => commitBoxRef.current?.focus());
                    }
                  }
                }}
              >
                <Toggle value="history">
                  <HistoryIcon className="size-3.5" />
                  <span>History</span>
                </Toggle>
                <Toggle value="status">
                  <FileDiffIcon className="size-3.5" />
                  <span>Files</span>
                  {dirtyTotal > 0 ? (
                    <span className="harness-count" data-tone="attention">
                      {dirtyTotal}
                    </span>
                  ) : null}
                </Toggle>
              </ToggleGroup>
              <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
            </span>
            <Button
              variant="outline"
              size="xs"
              title="Fetch remotes"
              disabled={busy}
              onClick={() =>
                void runAction("Fetched remotes", () => gitFetch({ cwd, prune: true }))
              }
            >
              <DownloadCloudIcon />
              <span className="harness-st-label-md">Fetch</span>
            </Button>
            <Button
              variant="outline"
              size="xs"
              title="Pull latest"
              disabled={busy}
              onClick={() => void runAction("Pulled latest", () => gitPull({ cwd }))}
            >
              <ArrowDownIcon />
              <span className="harness-st-label-sm">Pull</span>
            </Button>
            <Button
              variant="outline"
              size="xs"
              title="Push to remote"
              disabled={busy}
              onClick={() => setConfirmAction({ kind: "push" })}
            >
              <ArrowUpIcon />
              <span className="harness-st-label-sm">
                Push{status && status.ahead > 0 ? ` (${status.ahead})` : ""}
              </span>
            </Button>
            <span aria-hidden className="harness-st-sep-md mx-0.5 h-4 w-px bg-border" />
            <Button
              variant="outline"
              size="xs"
              title="Create branch"
              disabled={busy}
              onClick={() => {
                setDialogInput("");
                setActionDialog({ kind: "create-branch", startPoint: status?.oid ?? "HEAD" });
              }}
            >
              <GitBranchIcon />
              <span className="harness-st-label-md">Branch</span>
            </Button>
            <Button
              variant="outline"
              size="xs"
              title="Merge branch"
              disabled={busy}
              onClick={() => {
                setDialogInput(localBranches.find((b) => !b.isCurrent)?.name ?? "");
                setDialogFlag(false);
                setActionDialog({ kind: "merge" });
              }}
            >
              <MergeIcon />
              <span className="harness-st-label-md">Merge</span>
            </Button>
            <Button
              variant="outline"
              size="xs"
              title="Stash changes"
              disabled={busy || dirtyTotal === 0}
              onClick={() => {
                setDialogInput("");
                setDialogFlag(true);
                setActionDialog({ kind: "stash" });
              }}
            >
              <ArchiveIcon />
              <span className="harness-st-label-lg">Stash</span>
            </Button>
            <Button
              variant="outline"
              size="xs"
              title="Create tag"
              disabled={busy}
              onClick={() => {
                setDialogInput("");
                setDialogInput2("");
                setActionDialog({
                  kind: "create-tag",
                  sha: selectedCommitSha ?? status?.oid ?? "HEAD",
                });
              }}
            >
              <TagIcon />
              <span className="harness-st-label-lg">Tag</span>
            </Button>
            <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
          </>
        ) : null}
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label="Refresh Git Manager"
          disabled={busy}
          onClick={() => void reload()}
        >
          <RefreshCwIcon className={loading || refreshing || busy ? "animate-spin" : undefined} />
        </Button>
      </div>
    </div>
  );

  if (overview && !overview.isRepo) {
    const isMissing = overview.missingDir === true;
    const otherRepos = repoOptions.filter((opt) => opt.cwd !== cwd).slice(0, 6);
    return (
      <div className="harness-ui harness-panel flex min-h-0 flex-1 flex-col" lang="en">
        {topToolbar}
        <div className="harness-empty">
          {isMissing ? <FolderXIcon className="size-8" /> : <AlertCircleIcon className="size-8" />}
          <div className="space-y-1">
            <p className="text-base font-medium text-foreground">
              {isMissing ? "Workspace folder not found" : "Not a Git repository"}
            </p>
            <p className="font-mono text-xs text-muted-foreground">{overview.path ?? cwd}</p>
            <p className="max-w-md text-xs text-muted-foreground">
              {isMissing
                ? "This folder no longer exists on disk. Switch to another repository using the selector above or below."
                : "This folder does not have a .git repository yet. Initialize Git here or switch to another repository."}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {!isMissing ? (
              <Button
                variant="default"
                size="sm"
                disabled={busy}
                onClick={() => void runAction("Initialized Git repository", () => gitInit({ cwd }))}
              >
                <GitBranchIcon />
                Initialize Git repository
              </Button>
            ) : null}
            <Button variant="outline" size="sm" onClick={() => void reload()}>
              <RefreshCwIcon />
              Check again
            </Button>
          </div>
          {otherRepos.length > 0 ? (
            <div className="mt-2 flex max-w-lg flex-wrap items-center justify-center gap-1.5">
              <span className="w-full text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
                Switch repository
              </span>
              {otherRepos.map((opt) => (
                <Button
                  key={opt.cwd}
                  variant="outline"
                  size="xs"
                  onClick={() => onSelectCwd(opt.cwd)}
                >
                  <FolderGit2Icon />
                  {opt.label}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  if (loadError && !overview) {
    return (
      <div className="harness-ui harness-panel flex min-h-0 flex-1 flex-col" lang="en">
        {topToolbar}
        <div className="harness-empty">
          <AlertCircleIcon className="size-7 text-destructive" />
          <p className="text-sm text-foreground">{loadError}</p>
          <Button variant="outline" size="sm" onClick={() => void reload()}>
            <RefreshCwIcon />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  const allBranchNames = [
    ...localBranches.map((b) => ({ name: b.name, isRemote: false })),
    ...remoteBranches.map((b) => ({ name: b.name, isRemote: true })),
  ];
  const activeCommitFilePath = selectedCommitFile ?? commitDetail?.files[0]?.path ?? null;
  const activeCommitFile = commitDetail?.files.find((f) => f.path === activeCommitFilePath) ?? null;
  const totalCommitAdd = commitDetail?.files.reduce((sum, f) => sum + f.additions, 0) ?? 0;
  const totalCommitDel = commitDetail?.files.reduce((sum, f) => sum + f.deletions, 0) ?? 0;

  return (
    <div className="harness-ui harness-panel flex min-h-0 flex-1 flex-col" lang="en">
      {topToolbar}

      {hasInProgressOp ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-warning-surface px-3 py-2 text-xs text-warning-foreground">
          <AlertCircleIcon className="size-4 shrink-0" />
          <span className="font-medium">
            {ops.mergeInProgress
              ? "Merge in progress"
              : ops.rebaseInProgress
                ? "Rebase in progress"
                : "Cherry-pick in progress"}
          </span>
          <div className="ms-auto flex items-center gap-1.5">
            {ops.rebaseInProgress ? (
              <Button
                variant="outline"
                size="xs"
                onClick={() =>
                  void runAction("Continued rebase", () => gitRebase({ cwd, action: "continue" }))
                }
              >
                Continue
              </Button>
            ) : null}
            <Button
              variant="destructive"
              size="xs"
              onClick={() => {
                if (ops.mergeInProgress) {
                  void runAction("Aborted merge", () => gitMerge({ cwd, abort: true }));
                } else if (ops.rebaseInProgress) {
                  void runAction("Aborted rebase", () => gitRebase({ cwd, action: "abort" }));
                } else {
                  void runAction("Aborted cherry-pick", () => gitCherryPick({ cwd, abort: true }));
                }
              }}
            >
              Abort
            </Button>
          </div>
        </div>
      ) : null}

      <div className="harness-st-body">
        <aside className="harness-st-sidebar harness-scroll">
          <div className="px-2 pt-2 pb-1 text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
            Workspace
          </div>
          <button
            type="button"
            className="harness-st-item"
            aria-pressed={view === "status"}
            onClick={() => {
              setSelectedStashRef(null);
              setView("status");
            }}
          >
            <FileDiffIcon className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">File Status</span>
            {dirtyTotal > 0 ? (
              <span className="harness-count" data-tone="attention">
                {dirtyTotal}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            className="harness-st-item"
            aria-pressed={view === "history" && !selectedStashRef}
            onClick={() => {
              setSelectedStashRef(null);
              setView("history");
            }}
          >
            <HistoryIcon className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">History</span>
            <span className="harness-count">{commits.length}</span>
          </button>

          <SectionHeader
            label={`Branches (${localBranches.length})`}
            open={openSections.branches}
            onToggle={() => toggleSection("branches")}
          />
          {openSections.branches
            ? localBranches.map((branch) => {
                const ahead = branch.ahead ?? 0;
                const behind = branch.behind ?? 0;
                return (
                  <div key={branch.name} className="group flex items-center pr-1">
                    <button
                      type="button"
                      className="harness-st-item flex-1"
                      data-current={branch.isCurrent ? "true" : undefined}
                      onDoubleClick={() => {
                        if (!branch.isCurrent) {
                          void runAction(`Checked out ${branch.name}`, () =>
                            gitCheckout({ cwd, target: branch.name }),
                          );
                        }
                      }}
                      onClick={() => selectBranchInSidebar(branch.name, branch.sha)}
                    >
                      <GitBranchIcon className="size-3.5 shrink-0" />
                      <span className="min-w-0 flex-1 truncate font-mono">{branch.name}</span>
                      {ahead > 0 || behind > 0 ? (
                        <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                          {ahead > 0 ? `↑${ahead}` : ""}
                          {behind > 0 ? `↓${behind}` : ""}
                        </span>
                      ) : null}
                      {branch.worktreePath && !branch.isCurrent ? (
                        <span className="harness-count">wt</span>
                      ) : null}
                      {branch.isCurrent ? (
                        <CheckIcon className="harness-git-live size-3.5" />
                      ) : null}
                    </button>
                    {!branch.isCurrent ? (
                      <Menu>
                        <MenuTrigger
                          render={
                            <Button
                              variant="ghost-muted"
                              size="icon-micro"
                              aria-label={`Actions for ${branch.name}`}
                            />
                          }
                        >
                          <EllipsisIcon />
                        </MenuTrigger>
                        <MenuPopup align="end">
                          <MenuItem
                            onClick={() =>
                              void runAction(`Checked out ${branch.name}`, () =>
                                gitCheckout({ cwd, target: branch.name }),
                              )
                            }
                          >
                            Checkout {branch.name}
                          </MenuItem>
                          <MenuItem
                            onClick={() =>
                              void runAction(`Merged ${branch.name}`, () =>
                                gitMerge({ cwd, ref: branch.name }),
                              )
                            }
                          >
                            Merge into {currentBranch}
                          </MenuItem>
                          <MenuItem
                            onClick={() =>
                              void runAction(`Rebased onto ${branch.name}`, () =>
                                gitRebase({ cwd, onto: branch.name }),
                              )
                            }
                          >
                            Rebase {currentBranch} onto {branch.name}
                          </MenuItem>
                          <MenuSeparator />
                          <MenuItem
                            onClick={() =>
                              setConfirmAction({
                                kind: "delete-branch",
                                name: branch.name,
                                force: false,
                              })
                            }
                          >
                            Delete branch
                          </MenuItem>
                        </MenuPopup>
                      </Menu>
                    ) : null}
                  </div>
                );
              })
            : null}

          <SectionHeader
            label={`Remotes (${remoteBranches.length})`}
            open={openSections.remotes}
            onToggle={() => toggleSection("remotes")}
          />
          {openSections.remotes
            ? remoteBranches.map((branch) => (
                <button
                  key={branch.name}
                  type="button"
                  className="harness-st-item"
                  onClick={() => selectBranchInSidebar(branch.name, branch.sha)}
                  onDoubleClick={() => {
                    const localName = branch.name.includes("/")
                      ? branch.name.slice(branch.name.indexOf("/") + 1)
                      : branch.name;
                    void runAction(`Checked out ${localName}`, () =>
                      gitCheckout({ cwd, target: branch.name, createBranch: localName }),
                    );
                  }}
                >
                  <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate font-mono">{branch.name}</span>
                </button>
              ))
            : null}

          <SectionHeader
            label={`Tags (${tags.length})`}
            open={openSections.tags}
            onToggle={() => toggleSection("tags")}
          />
          {openSections.tags
            ? tags.map((tag) => (
                <div key={tag.name} className="group flex items-center pr-1">
                  <button
                    type="button"
                    className="harness-st-item flex-1"
                    onClick={() => {
                      setSelectedStashRef(null);
                      setView("history");
                      selectCommit(tag.sha);
                    }}
                  >
                    <TagIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate font-mono">{tag.name}</span>
                  </button>
                  <Button
                    variant="ghost-destructive"
                    size="icon-micro"
                    aria-label={`Delete tag ${tag.name}`}
                    onClick={() => setConfirmAction({ kind: "delete-tag", name: tag.name })}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              ))
            : null}

          <SectionHeader
            label={`Stashes (${stashes.length})`}
            open={openSections.stashes}
            onToggle={() => toggleSection("stashes")}
          />
          {openSections.stashes
            ? stashes.map((stash) => (
                <div key={stash.ref} className="group flex items-center pr-1">
                  <button
                    type="button"
                    className="harness-st-item flex-1"
                    aria-pressed={selectedStashRef === stash.ref}
                    onClick={() => setSelectedStashRef(stash.ref)}
                  >
                    <ArchiveIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{stash.message || stash.ref}</span>
                  </button>
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button
                          variant="ghost-muted"
                          size="icon-micro"
                          aria-label={`Actions for ${stash.ref}`}
                        />
                      }
                    >
                      <EllipsisIcon />
                    </MenuTrigger>
                    <MenuPopup align="end">
                      <MenuItem
                        onClick={() =>
                          void runAction(`Applied ${stash.ref}`, () =>
                            gitStash({ cwd, action: "apply", ref: stash.ref }),
                          )
                        }
                      >
                        Apply
                      </MenuItem>
                      <MenuItem
                        onClick={() =>
                          void runAction(`Popped ${stash.ref}`, () =>
                            gitStash({ cwd, action: "pop", ref: stash.ref }),
                          )
                        }
                      >
                        Pop
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem
                        onClick={() => setConfirmAction({ kind: "drop-stash", ref: stash.ref })}
                      >
                        Drop stash
                      </MenuItem>
                    </MenuPopup>
                  </Menu>
                </div>
              ))
            : null}

          <SectionHeader
            label={`Worktrees (${worktrees.length})`}
            open={openSections.worktrees}
            onToggle={() => toggleSection("worktrees")}
          />
          {openSections.worktrees
            ? worktrees.map((wt) => (
                <button
                  key={wt.path}
                  type="button"
                  className="harness-st-item"
                  data-current={wt.path === cwd ? "true" : undefined}
                  onClick={() => onSelectCwd(wt.path)}
                >
                  <FolderGit2Icon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate font-mono">
                    {wt.branch ?? wt.path.split(/[\\/]/).at(-1)}
                  </span>
                  {wt.isMain ? <span className="harness-count">main</span> : null}
                </button>
              ))
            : null}
        </aside>

        <div className="harness-st-main">
          {view === "status" && !selectedStashRef ? (
            <div className="harness-st-status-split">
              <div className="harness-st-status-left">
                {dirtyTotal > 6 ? (
                  <div className="shrink-0 border-b border-border px-3 py-2">
                    <div className="harness-search">
                      <SearchIcon />
                      <Input
                        size="compact"
                        type="search"
                        value={statusFileFilter}
                        onChange={(e) => setStatusFileFilter(e.target.value)}
                        placeholder="Filter changed files…"
                        aria-label="Filter changed files"
                      />
                    </div>
                  </div>
                ) : null}

                {dirtyTotal === 0 ? (
                  <div className="harness-empty">
                    <CheckIcon className="harness-git-live size-6" />
                    <p className="text-foreground">Working tree clean</p>
                    <p className="text-xs text-muted-foreground">No uncommitted changes.</p>
                    <Button variant="outline" size="xs" onClick={() => setView("history")}>
                      <HistoryIcon />
                      View History
                    </Button>
                  </div>
                ) : (
                  <div className="harness-scroll min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                    {conflicted.length > 0 ? (
                      <section className="space-y-1">
                        <h3 className="text-xs font-semibold tracking-wide text-destructive uppercase">
                          Conflicted ({conflicted.length})
                        </h3>
                        <div className="space-y-0.5 rounded-md border border-destructive/40 p-1">
                          {conflicted.map((entry) => {
                            const { name, dir } = splitFilePath(entry.path);
                            return (
                              <button
                                key={`c:${entry.path}`}
                                type="button"
                                className="harness-st-item"
                                onClick={() => setSelectedFile({ mode: "unstaged", entry })}
                              >
                                <span className="harness-git-status-badge" data-status="del">
                                  U
                                </span>
                                <span className="min-w-0 flex-1 truncate">
                                  <span className="font-mono text-xs font-medium text-foreground">
                                    {name}
                                  </span>
                                  {dir ? (
                                    <span className="ms-1.5 font-mono text-2xs text-muted-foreground">
                                      {dir}
                                    </span>
                                  ) : null}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </section>
                    ) : null}

                    <section className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                          Staged ({filteredStaged.length})
                        </h3>
                        {staged.length > 0 ? (
                          <Button
                            variant="ghost-muted"
                            size="xs"
                            disabled={busy}
                            onClick={() =>
                              void runAction("Unstaged all files", () =>
                                gitUnstage({ cwd, all: true }),
                              )
                            }
                          >
                            Unstage all
                          </Button>
                        ) : null}
                      </div>
                      <div className="space-y-0.5 rounded-md border border-border/70 p-1">
                        {filteredStaged.length === 0 ? (
                          <p className="px-2 py-2 text-xs text-muted-foreground">
                            {statusQuery ? "No matching staged files." : "No staged files."}
                          </p>
                        ) : (
                          filteredStaged.map((entry) => {
                            const { name, dir } = splitFilePath(entry.path);
                            return (
                              <div
                                key={`s:${entry.path}`}
                                className="group flex items-center gap-1 pr-1"
                              >
                                <Checkbox
                                  checked
                                  disabled={busy}
                                  aria-label={`Unstage ${entry.path}`}
                                  onCheckedChange={() =>
                                    void runAction(`Unstaged ${entry.path}`, () =>
                                      gitUnstage({ cwd, paths: [entry.path] }),
                                    )
                                  }
                                />
                                <button
                                  type="button"
                                  className="harness-st-item flex-1"
                                  aria-pressed={
                                    selectedFile?.mode === "staged" &&
                                    selectedFile.entry.path === entry.path
                                  }
                                  onClick={() => setSelectedFile({ mode: "staged", entry })}
                                  onDoubleClick={() =>
                                    void runAction(`Unstaged ${entry.path}`, () =>
                                      gitUnstage({ cwd, paths: [entry.path] }),
                                    )
                                  }
                                >
                                  <span
                                    className="harness-git-status-badge"
                                    data-status={statusBadgeTone(entry.indexStatus)}
                                  >
                                    {entry.indexStatus}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate">
                                    <span className="font-mono text-xs font-medium text-foreground">
                                      {name}
                                    </span>
                                    {dir ? (
                                      <span className="ms-1.5 font-mono text-2xs text-muted-foreground">
                                        {dir}
                                      </span>
                                    ) : null}
                                  </span>
                                </button>
                                <span className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
                                  <Button
                                    variant="ghost-muted"
                                    size="icon-tiny"
                                    aria-label={`Unstage ${entry.path} button`}
                                    disabled={busy}
                                    onClick={() =>
                                      void runAction(`Unstaged ${entry.path}`, () =>
                                        gitUnstage({ cwd, paths: [entry.path] }),
                                      )
                                    }
                                  >
                                    <Undo2Icon />
                                  </Button>
                                </span>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </section>

                    <section className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                          Unstaged ({filteredUnstaged.length + filteredUntracked.length})
                        </h3>
                        {unstaged.length + untracked.length > 0 ? (
                          <Button
                            variant="ghost-muted"
                            size="xs"
                            disabled={busy}
                            onClick={() =>
                              void runAction("Staged all files", () => gitStage({ cwd, all: true }))
                            }
                          >
                            Stage all
                          </Button>
                        ) : null}
                      </div>
                      <div className="space-y-0.5 rounded-md border border-border/70 p-1">
                        {filteredUnstaged.length === 0 && filteredUntracked.length === 0 ? (
                          <p className="px-2 py-2 text-xs text-muted-foreground">
                            {statusQuery ? "No matching unstaged files." : "No unstaged files."}
                          </p>
                        ) : (
                          [
                            ...filteredUnstaged.map((entry) => ({
                              mode: "unstaged" as const,
                              entry,
                            })),
                            ...filteredUntracked.map((entry) => ({
                              mode: "untracked" as const,
                              entry,
                            })),
                          ].map((item) => {
                            const letter =
                              item.mode === "untracked" ? "?" : item.entry.worktreeStatus;
                            const { name, dir } = splitFilePath(item.entry.path);
                            return (
                              <div
                                key={`${item.mode}:${item.entry.path}`}
                                className="group flex items-center gap-1 pr-1"
                              >
                                <Checkbox
                                  checked={false}
                                  disabled={busy}
                                  aria-label={`Stage ${item.entry.path}`}
                                  onCheckedChange={() =>
                                    void runAction(`Staged ${item.entry.path}`, () =>
                                      gitStage({ cwd, paths: [item.entry.path] }),
                                    )
                                  }
                                />
                                <button
                                  type="button"
                                  className="harness-st-item flex-1"
                                  aria-pressed={
                                    selectedFile?.mode === item.mode &&
                                    selectedFile.entry.path === item.entry.path
                                  }
                                  onClick={() => setSelectedFile(item)}
                                  onDoubleClick={() =>
                                    void runAction(`Staged ${item.entry.path}`, () =>
                                      gitStage({ cwd, paths: [item.entry.path] }),
                                    )
                                  }
                                >
                                  <span
                                    className="harness-git-status-badge"
                                    data-status={statusBadgeTone(letter)}
                                  >
                                    {letter}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate">
                                    <span className="font-mono text-xs font-medium text-foreground">
                                      {name}
                                    </span>
                                    {dir ? (
                                      <span className="ms-1.5 font-mono text-2xs text-muted-foreground">
                                        {dir}
                                      </span>
                                    ) : null}
                                  </span>
                                </button>
                                <span className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
                                  <Button
                                    variant="ghost-muted"
                                    size="icon-tiny"
                                    aria-label={`Stage ${item.entry.path} button`}
                                    disabled={busy}
                                    onClick={() =>
                                      void runAction(`Staged ${item.entry.path}`, () =>
                                        gitStage({ cwd, paths: [item.entry.path] }),
                                      )
                                    }
                                  >
                                    <PlusIcon />
                                  </Button>
                                  <Button
                                    variant="ghost-destructive"
                                    size="icon-tiny"
                                    aria-label={`Discard ${item.entry.path}`}
                                    disabled={busy}
                                    onClick={() =>
                                      setConfirmAction({
                                        kind: "discard",
                                        paths: [item.entry.path],
                                        untracked: item.mode === "untracked",
                                      })
                                    }
                                  >
                                    <RotateCcwIcon />
                                  </Button>
                                </span>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </section>
                  </div>
                )}

                <div className="harness-composer shrink-0 border-t border-border bg-card p-3">
                  <InputGroup>
                    <Textarea
                      unstyled
                      ref={commitBoxRef}
                      size="sm"
                      placeholder="Commit summary (required)&#10;&#10;Optional description… (Ctrl+Enter to commit)"
                      value={commitMessage}
                      onChange={(e) => setCommitMessage(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                          e.preventDefault();
                          submitCommit();
                        }
                      }}
                    />
                    <InputGroupAddon align="block-end">
                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                        <Checkbox
                          checked={amendCommit}
                          onCheckedChange={(checked) => setAmendCommit(checked === true)}
                        />
                        Amend last commit
                      </label>
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={
                            busy || !commitMessage.trim() || (staged.length === 0 && !amendCommit)
                          }
                          onClick={submitCommit}
                        >
                          Commit
                        </Button>
                        <Button
                          variant="default"
                          size="xs"
                          disabled={
                            busy || !commitMessage.trim() || (staged.length === 0 && !amendCommit)
                          }
                          onClick={() => setConfirmAction({ kind: "push", commitAfter: true })}
                        >
                          Commit & Push
                        </Button>
                      </div>
                    </InputGroupAddon>
                  </InputGroup>
                </div>
              </div>

              <div className="flex min-h-0 flex-col overflow-hidden p-3">
                {!selectedFile ? (
                  <div className="harness-empty">
                    <FileDiffIcon className="size-6" />
                    <p>Select a staged, unstaged, or untracked file to inspect its diff.</p>
                  </div>
                ) : diffLoading ? (
                  <p className="text-xs text-muted-foreground">Loading file diff…</p>
                ) : (
                  <GitGraphDiffView
                    fillHeight
                    fileName={selectedFile.entry.path}
                    diff={diffResult?.diff ?? ""}
                    oldContents={diffResult?.oldContents}
                    newContents={diffResult?.newContents}
                    cacheKey={`${selectedFile.mode}:${selectedFile.entry.path}:${refreshNonce}`}
                    headerLeft={
                      <>
                        <span
                          className="harness-git-status-badge"
                          data-status={statusBadgeTone(
                            selectedFile.mode === "untracked"
                              ? "?"
                              : selectedFile.mode === "staged"
                                ? selectedFile.entry.indexStatus
                                : selectedFile.entry.worktreeStatus,
                          )}
                        >
                          {selectedFile.mode === "untracked"
                            ? "?"
                            : selectedFile.mode === "staged"
                              ? selectedFile.entry.indexStatus
                              : selectedFile.entry.worktreeStatus}
                        </span>
                        <span className="truncate font-mono text-xs font-medium">
                          {selectedFile.entry.path}
                        </span>
                        <Button
                          variant="ghost-muted"
                          size="icon-tiny"
                          aria-label="Copy file path"
                          onClick={() => copyText(selectedFile.entry.path, "file path")}
                        >
                          <CopyIcon />
                        </Button>
                        <span className="harness-count">{selectedFile.mode}</span>
                      </>
                    }
                    headerActions={
                      <>
                        {selectedFile.mode === "staged" ? (
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={busy}
                            onClick={() =>
                              void runAction(`Unstaged ${selectedFile.entry.path}`, () =>
                                gitUnstage({ cwd, paths: [selectedFile.entry.path] }),
                              )
                            }
                          >
                            <Undo2Icon />
                            Unstage
                          </Button>
                        ) : (
                          <>
                            <Button
                              variant="outline"
                              size="xs"
                              disabled={busy}
                              onClick={() =>
                                void runAction(`Staged ${selectedFile.entry.path}`, () =>
                                  gitStage({ cwd, paths: [selectedFile.entry.path] }),
                                )
                              }
                            >
                              <PlusIcon />
                              Stage
                            </Button>
                            <Button
                              variant="destructive-outline"
                              size="xs"
                              disabled={busy}
                              onClick={() =>
                                setConfirmAction({
                                  kind: "discard",
                                  paths: [selectedFile.entry.path],
                                  untracked: selectedFile.mode === "untracked",
                                })
                              }
                            >
                              <RotateCcwIcon />
                              Discard
                            </Button>
                          </>
                        )}
                      </>
                    }
                  />
                )}
              </div>
            </div>
          ) : (
            <div ref={historyStackRef} className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-2.5 py-1.5">
                <div className="harness-search max-w-sm flex-1">
                  <SearchIcon />
                  <Input
                    size="compact"
                    type="search"
                    placeholder="Filter commit message or SHA…"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") setSearchQuery(searchInput.trim());
                    }}
                  />
                </div>
                {searchInput || searchQuery ? (
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearchInput("");
                      setSearchQuery("");
                    }}
                  >
                    <XIcon />
                  </Button>
                ) : null}
                <div className="ms-auto flex items-center gap-1.5">
                  <Button
                    variant={includeCheckpoints ? "secondary" : "ghost-muted"}
                    size="xs"
                    aria-pressed={includeCheckpoints}
                    onClick={() => setIncludeCheckpoints((v) => !v)}
                  >
                    Checkpoints
                  </Button>
                  <div className="min-w-36">
                    <Select
                      value={branchScope}
                      onValueChange={(value) => {
                        if (value) setBranchScope(value);
                      }}
                    >
                      <SelectTrigger size="compact" aria-label="Branch scope">
                        <GitBranchIcon className="size-3.5 shrink-0" />
                        <SelectValue>{branchScopeLabel}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup align="end" alignItemWithTrigger={false}>
                        <SelectItem value={BRANCH_SCOPE_ALL}>All branches</SelectItem>
                        <SelectItem value={BRANCH_SCOPE_CURRENT}>
                          Current ({currentBranch})
                        </SelectItem>
                        {allBranchNames.length > 0 ? (
                          <SelectGroup>
                            <SelectGroupLabel>Branches</SelectGroupLabel>
                            {allBranchNames.map((b) => (
                              <SelectItem key={b.name} value={b.name}>
                                {b.name}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        ) : null}
                      </SelectPopup>
                    </Select>
                  </div>
                </div>
              </div>

              {loadError && overview ? (
                <div className="flex items-center gap-2 border-b border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
                  <AlertCircleIcon className="size-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{loadError}</span>
                  <Button variant="outline" size="xs" onClick={() => void reload()}>
                    Retry
                  </Button>
                </div>
              ) : null}

              <div
                ref={commitListScrollRef}
                className="harness-st-upper harness-scroll"
                style={{ flex: `0 0 ${splitPercent}%` }}
              >
                <div className="min-w-0">
                  <div className="harness-st-header-row">
                    <span className="shrink-0 whitespace-nowrap" style={{ width: graphColWidth }}>
                      Graph
                    </span>
                    <span className="min-w-0 flex-1 truncate">Description</span>
                    <span className="harness-st-col-author w-32 shrink-0 whitespace-nowrap">
                      Author
                    </span>
                    <span className="harness-st-col-date w-16 shrink-0 text-end whitespace-nowrap">
                      Date
                    </span>
                    <span className="harness-st-col-sha w-16 shrink-0 text-end whitespace-nowrap">
                      SHA
                    </span>
                    <span className="w-6 shrink-0" />
                  </div>
                  {dirtyTotal > 0 ? (
                    <button
                      type="button"
                      className="harness-st-row"
                      onClick={() => setView("status")}
                    >
                      <svg
                        className="block shrink-0 overflow-hidden"
                        width={graphColWidth}
                        height={ROW_H}
                        viewBox={`0 0 ${graphColWidth} ${ROW_H}`}
                        aria-hidden
                      >
                        <circle
                          cx={laneX(0)}
                          cy={ROW_H / 2}
                          r={4.5}
                          fill="none"
                          stroke="var(--harness-attention)"
                          strokeWidth={1.75}
                          strokeDasharray="2.5 2"
                        />
                      </svg>
                      <span className="min-w-0 flex-1 truncate font-medium" data-tone="attention">
                        Uncommitted changes ({dirtyTotal} {dirtyTotal === 1 ? "file" : "files"})
                      </span>
                      <span className="harness-st-col-author w-32 shrink-0 truncate text-xs text-muted-foreground">
                        Working tree
                      </span>
                      <span className="harness-st-col-date w-16 shrink-0 text-end text-xs text-muted-foreground">
                        now
                      </span>
                      <span className="harness-st-col-sha w-16 shrink-0" />
                      <span className="w-6 shrink-0" />
                    </button>
                  ) : null}
                  <div
                    style={{
                      height: `${commitVirtualizer.getTotalSize()}px`,
                      position: "relative",
                    }}
                  >
                    {commitVirtualizer.getVirtualItems().map((virtualRow) => {
                      const idx = virtualRow.index;
                      const commit = commits[idx];
                      const node = layout.rows[idx];
                      if (!commit || !node) return null;
                      const active = !selectedStashRef && selectedCommitSha === commit.sha;
                      return (
                        <div
                          key={commit.sha}
                          ref={(el) => {
                            if (el) commitRowRefs.current.set(commit.sha, el);
                            else commitRowRefs.current.delete(commit.sha);
                          }}
                          className="harness-st-row group"
                          style={{
                            position: "absolute",
                            top: 0,
                            left: 0,
                            width: "100%",
                            height: `${ROW_H}px`,
                            transform: `translateY(${virtualRow.start}px)`,
                          }}
                          data-active={active ? "true" : undefined}
                          onClick={() => selectCommit(commit.sha)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => handleCommitListKeyDown(e, idx)}
                        >
                          <GraphCell node={node} maxLanes={layout.maxLanes} active={active} />
                          <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                            {commit.refs.slice(0, 4).map((ref) => (
                              <span
                                key={`${ref.kind}:${ref.name}`}
                                className="harness-st-ref"
                                data-ref-kind={ref.kind}
                              >
                                {ref.name}
                              </span>
                            ))}
                            <span className="min-w-0 flex-1 truncate">{commit.subject}</span>
                          </span>
                          <span className="harness-st-col-author w-32 shrink-0 truncate text-xs text-muted-foreground">
                            {commit.authorName}
                          </span>
                          <span className="harness-st-col-date w-16 shrink-0 text-end text-xs text-muted-foreground">
                            {formatRelativeTime(commit.committedAt, nowMs)}
                          </span>
                          <span className="harness-st-col-sha w-16 shrink-0 text-end font-mono text-xs text-muted-foreground">
                            {commit.sha.slice(0, 7)}
                          </span>
                          <Menu>
                            <MenuTrigger
                              render={
                                <Button
                                  variant="ghost-muted"
                                  size="icon-micro"
                                  aria-label={`Actions for commit ${commit.sha.slice(0, 7)}`}
                                  onClick={(e) => e.stopPropagation()}
                                />
                              }
                            >
                              <EllipsisIcon />
                            </MenuTrigger>
                            <MenuPopup align="end">
                              <MenuItem
                                onClick={() =>
                                  void runAction(`Checked out ${commit.sha.slice(0, 7)}`, () =>
                                    gitCheckout({ cwd, target: commit.sha }),
                                  )
                                }
                              >
                                Checkout commit
                              </MenuItem>
                              <MenuItem
                                onClick={() => {
                                  setDialogInput("");
                                  setActionDialog({
                                    kind: "create-branch",
                                    startPoint: commit.sha,
                                  });
                                }}
                              >
                                Create branch here…
                              </MenuItem>
                              <MenuItem
                                onClick={() => {
                                  setDialogInput("");
                                  setDialogInput2("");
                                  setActionDialog({ kind: "create-tag", sha: commit.sha });
                                }}
                              >
                                Create tag here…
                              </MenuItem>
                              <MenuSeparator />
                              <MenuItem
                                onClick={() =>
                                  void runAction(`Cherry-picked ${commit.sha.slice(0, 7)}`, () =>
                                    gitCherryPick({ cwd, sha: commit.sha }),
                                  )
                                }
                              >
                                Cherry-pick
                              </MenuItem>
                              <MenuItem
                                onClick={() =>
                                  void runAction(`Reverted ${commit.sha.slice(0, 7)}`, () =>
                                    gitRevert({ cwd, sha: commit.sha }),
                                  )
                                }
                              >
                                Revert commit
                              </MenuItem>
                              <MenuSeparator />
                              <MenuItem
                                onClick={() =>
                                  setConfirmAction({ kind: "reset", sha: commit.sha, mode: "soft" })
                                }
                              >
                                Reset {currentBranch} (Soft)
                              </MenuItem>
                              <MenuItem
                                onClick={() =>
                                  setConfirmAction({
                                    kind: "reset",
                                    sha: commit.sha,
                                    mode: "mixed",
                                  })
                                }
                              >
                                Reset {currentBranch} (Mixed)
                              </MenuItem>
                              <MenuItem
                                onClick={() =>
                                  setConfirmAction({ kind: "reset", sha: commit.sha, mode: "hard" })
                                }
                              >
                                Reset {currentBranch} (Hard)
                              </MenuItem>
                              <MenuSeparator />
                              <MenuItem onClick={() => copyText(commit.sha, "commit SHA")}>
                                Copy full SHA
                              </MenuItem>
                            </MenuPopup>
                          </Menu>
                        </div>
                      );
                    })}
                  </div>
                  {loading && commits.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 p-6 text-xs text-muted-foreground">
                      <RefreshCwIcon className="size-3.5 animate-spin" />
                      <span>Loading commit history…</span>
                    </div>
                  ) : null}
                  {commits.length === 0 && !loading ? (
                    <p className="p-4 text-center text-xs text-muted-foreground">
                      No commits found.
                    </p>
                  ) : null}
                  {hasMore ? (
                    <div className="p-2 text-center">
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={busy}
                        onClick={() => void reload({ skip: commits.length, append: true })}
                      >
                        Load more commits
                      </Button>
                    </div>
                  ) : null}
                </div>
              </div>

              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize commit history and inspector"
                data-dragging={draggingSplit ? "true" : undefined}
                className="harness-st-splitter"
                onPointerDown={startSplitterDrag}
              />

              <div className="harness-st-lower">
                {selectedStashRef ? (
                  <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3">
                    {diffLoading ? (
                      <p className="text-xs text-muted-foreground">Loading stash diff…</p>
                    ) : (
                      <GitGraphDiffView
                        fillHeight
                        fileName={selectedStashRef}
                        diff={diffResult?.diff ?? ""}
                        cacheKey={`${selectedStashRef}:${refreshNonce}`}
                        headerLeft={
                          <h3 className="text-sm font-semibold">
                            Stash preview: {selectedStashRef}
                          </h3>
                        }
                        headerActions={
                          <Button
                            variant="ghost-muted"
                            size="xs"
                            onClick={() => setSelectedStashRef(null)}
                          >
                            Close
                          </Button>
                        }
                      />
                    )}
                  </div>
                ) : commitDetail ? (
                  <div className="harness-st-commit-split">
                    <div className="harness-st-commit-left">
                      <div className="shrink-0 space-y-1.5 border-b border-border p-3">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="line-clamp-2 text-sm font-semibold leading-snug">
                            {commitDetail.subject}
                          </h3>
                          <span className="flex shrink-0 items-center gap-1.5 font-mono text-2xs">
                            <span className="harness-git-live">+{totalCommitAdd}</span>
                            <span className="harness-git-critical">-{totalCommitDel}</span>
                          </span>
                        </div>
                        {commitDetail.body ? (
                          <div>
                            <p
                              className={
                                bodyExpanded
                                  ? "whitespace-pre-wrap text-xs text-muted-foreground"
                                  : "line-clamp-2 whitespace-pre-wrap text-xs text-muted-foreground"
                              }
                            >
                              {commitDetail.body}
                            </p>
                            {commitDetail.body.length > 120 || commitDetail.body.includes("\n") ? (
                              <Button
                                variant="ghost-muted"
                                size="micro"
                                onClick={() => setBodyExpanded((v) => !v)}
                              >
                                {bodyExpanded ? "Show less" : "Show more"}
                              </Button>
                            ) : null}
                          </div>
                        ) : null}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                          <span className="truncate font-medium text-foreground/80">
                            {commitDetail.authorName}
                          </span>
                          <span>{formatShortTimestamp(commitDetail.committedAt)}</span>
                          <span className="inline-flex items-center gap-0.5 font-mono">
                            <span>{commitDetail.sha.slice(0, 9)}</span>
                            <Button
                              variant="ghost-muted"
                              size="icon-tiny"
                              aria-label="Copy SHA"
                              onClick={() => copyText(commitDetail.sha, "commit SHA")}
                            >
                              <CopyIcon />
                            </Button>
                          </span>
                        </div>
                        {commitDetail.parents.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                            <span>Parents:</span>
                            {commitDetail.parents.map((p) => (
                              <button
                                key={p}
                                type="button"
                                className="font-mono text-primary hover:underline"
                                onClick={() => selectCommit(p)}
                              >
                                {p.slice(0, 7)}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>

                      <GitFileList
                        key={commitDetail.sha}
                        files={commitDetail.files}
                        selectedPath={activeCommitFilePath}
                        onSelect={(filePath) => setSelectedCommitFile(filePath)}
                      />
                    </div>

                    <div className="flex min-h-0 flex-col overflow-hidden p-3">
                      {diffLoading ? (
                        <p className="text-xs text-muted-foreground">Loading diff…</p>
                      ) : (
                        <GitGraphDiffView
                          fillHeight
                          fileName={activeCommitFilePath ?? "diff"}
                          diff={diffResult?.diff ?? ""}
                          oldContents={diffResult?.oldContents}
                          newContents={diffResult?.newContents}
                          cacheKey={`${commitDetail.sha}:${activeCommitFilePath ?? "all"}:${refreshNonce}`}
                          headerLeft={
                            <>
                              {activeCommitFile ? (
                                <span
                                  className="harness-git-status-badge"
                                  data-status={statusBadgeTone(activeCommitFile.status)}
                                >
                                  {activeCommitFile.status}
                                </span>
                              ) : null}
                              <span className="truncate font-mono text-xs font-medium">
                                {activeCommitFilePath ?? label}
                              </span>
                              {activeCommitFilePath ? (
                                <Button
                                  variant="ghost-muted"
                                  size="icon-tiny"
                                  aria-label="Copy file path"
                                  onClick={() => copyText(activeCommitFilePath, "file path")}
                                >
                                  <CopyIcon />
                                </Button>
                              ) : null}
                              {activeCommitFile ? (
                                <span className="flex shrink-0 items-center gap-1 font-mono text-2xs">
                                  <span className="harness-git-live">
                                    +{activeCommitFile.additions}
                                  </span>
                                  <span className="harness-git-critical">
                                    -{activeCommitFile.deletions}
                                  </span>
                                </span>
                              ) : null}
                            </>
                          }
                        />
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="harness-empty">
                    <p>Select a commit to inspect its changes.</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <Dialog
        open={confirmAction !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null);
        }}
      >
        <DialogPopup bottomStickOnMobile={false}>
          <DialogHeader>
            <DialogTitle>
              {confirmAction?.kind === "push"
                ? confirmAction.commitAfter
                  ? "Commit and push"
                  : "Push to remote"
                : confirmAction?.kind === "discard"
                  ? "Discard changes"
                  : confirmAction?.kind === "delete-branch"
                    ? "Delete branch"
                    : confirmAction?.kind === "delete-tag"
                      ? "Delete tag"
                      : confirmAction?.kind === "drop-stash"
                        ? "Drop stash"
                        : "Reset branch"}
            </DialogTitle>
            <DialogDescription>
              {confirmAction?.kind === "push"
                ? confirmAction.commitAfter
                  ? `Commit staged changes and push ${currentBranch} to the remote repository?`
                  : `Push ${currentBranch} to the remote repository?`
                : confirmAction?.kind === "discard"
                  ? `Discard changes in ${confirmAction.paths.length} ${confirmAction.paths.length === 1 ? "file" : "files"}? This cannot be undone.`
                  : confirmAction?.kind === "delete-branch"
                    ? `Delete local branch "${confirmAction.name}"?`
                    : confirmAction?.kind === "delete-tag"
                      ? `Delete tag "${confirmAction.name}"?`
                      : confirmAction?.kind === "drop-stash"
                        ? `Drop ${confirmAction.ref}? This cannot be undone.`
                        : confirmAction?.kind === "reset"
                          ? `Reset ${currentBranch} (${confirmAction.mode}) to ${confirmAction.sha.slice(0, 7)}?`
                          : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmAction(null)}>
              Cancel
            </Button>
            <Button
              variant={confirmAction?.kind === "push" ? "default" : "destructive"}
              disabled={busy}
              onClick={() => void executeConfirm()}
            >
              Confirm
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      <Dialog
        open={actionDialog !== null}
        onOpenChange={(open) => {
          if (!open) setActionDialog(null);
        }}
      >
        <DialogPopup bottomStickOnMobile={false}>
          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              void submitActionDialog();
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {actionDialog?.kind === "create-branch"
                  ? "Create branch"
                  : actionDialog?.kind === "create-tag"
                    ? "Create tag"
                    : actionDialog?.kind === "merge"
                      ? `Merge into ${currentBranch}`
                      : "Stash changes"}
              </DialogTitle>
              <DialogDescription>
                {actionDialog?.kind === "create-branch"
                  ? `Branch from ${actionDialog.startPoint.slice(0, 7)}.`
                  : actionDialog?.kind === "create-tag"
                    ? `Tag commit ${actionDialog.sha.slice(0, 7)}.`
                    : actionDialog?.kind === "merge"
                      ? "Choose a branch to merge into your current branch."
                      : "Save uncommitted changes to the stash list."}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              {actionDialog?.kind === "create-branch" ? (
                <div>
                  <label htmlFor="git-branch-name" className="mb-1.5 block text-sm font-medium">
                    Branch name
                  </label>
                  <Input
                    id="git-branch-name"
                    autoFocus
                    placeholder="feat/my-branch"
                    value={dialogInput}
                    onChange={(e) => setDialogInput(e.target.value)}
                  />
                </div>
              ) : null}
              {actionDialog?.kind === "create-tag" ? (
                <>
                  <div>
                    <label htmlFor="git-tag-name" className="mb-1.5 block text-sm font-medium">
                      Tag name
                    </label>
                    <Input
                      id="git-tag-name"
                      autoFocus
                      placeholder="v1.0.0"
                      value={dialogInput}
                      onChange={(e) => setDialogInput(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="git-tag-message" className="mb-1.5 block text-sm font-medium">
                      Message (optional)
                    </label>
                    <Input
                      id="git-tag-message"
                      placeholder="Release notes…"
                      value={dialogInput2}
                      onChange={(e) => setDialogInput2(e.target.value)}
                    />
                  </div>
                </>
              ) : null}
              {actionDialog?.kind === "merge" ? (
                <>
                  <div>
                    <span className="mb-1.5 block text-sm font-medium">Source branch</span>
                    <Select
                      value={dialogInput}
                      onValueChange={(value) => {
                        if (value) setDialogInput(value);
                      }}
                    >
                      <SelectTrigger aria-label="Source branch">
                        <SelectValue>{dialogInput || "Select branch"}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup alignItemWithTrigger={false}>
                        {localBranches
                          .filter((b) => !b.isCurrent)
                          .map((b) => (
                            <SelectItem key={b.name} value={b.name}>
                              {b.name}
                            </SelectItem>
                          ))}
                        {remoteBranches.map((b) => (
                          <SelectItem key={b.name} value={b.name}>
                            {b.name}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
                    <Checkbox
                      checked={dialogFlag}
                      onCheckedChange={(checked) => setDialogFlag(checked === true)}
                    />
                    Create a merge commit (--no-ff)
                  </label>
                </>
              ) : null}
              {actionDialog?.kind === "stash" ? (
                <>
                  <div>
                    <label htmlFor="git-stash-message" className="mb-1.5 block text-sm font-medium">
                      Message (optional)
                    </label>
                    <Input
                      id="git-stash-message"
                      autoFocus
                      placeholder="Work in progress…"
                      value={dialogInput}
                      onChange={(e) => setDialogInput(e.target.value)}
                    />
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
                    <Checkbox
                      checked={dialogFlag}
                      onCheckedChange={(checked) => setDialogFlag(checked === true)}
                    />
                    Include untracked files
                  </label>
                </>
              ) : null}
            </DialogPanel>
            <DialogFooter>
              <Button variant="outline" onClick={() => setActionDialog(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="default" disabled={busy}>
                Apply
              </Button>
            </DialogFooter>
          </form>
        </DialogPopup>
      </Dialog>
    </div>
  );
}

function SectionHeader({
  label,
  open,
  onToggle,
}: {
  readonly label: string;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="flex w-full items-center gap-1 px-2 pt-3 pb-1 text-start text-2xs font-semibold tracking-wider text-muted-foreground uppercase hover:text-foreground"
      onClick={onToggle}
    >
      {open ? <ChevronDownIcon className="size-3" /> : <ChevronRightIcon className="size-3" />}
      <span>{label}</span>
    </button>
  );
}

type FallbackSelection =
  | { readonly kind: "working-tree" }
  | { readonly kind: "commit"; readonly sha: string; readonly subject: string };

function FallbackGitGraph({
  threadRef,
  repo,
  repoOptions,
  onSelectCwd,
  mode,
  onRetryBridge,
}: {
  threadRef: ScopedThreadRef;
  repo: { readonly environmentId: EnvironmentId; readonly cwd: string; readonly label: string };
  repoOptions: readonly RepoOption[];
  onSelectCwd: (cwd: string) => void;
  mode: "panel" | "modal";
  onRetryBridge: () => void;
}) {
  const closeOverlay = useHarnessStore((s) => s.closeOverlay);
  const [selectedBaseRef, setSelectedBaseRef] = useState("");
  const [selected, setSelected] = useState<FallbackSelection | null>(null);
  const statusQuery = useEnvironmentQuery(
    vcsEnvironment.status({
      environmentId: repo.environmentId,
      input: { cwd: repo.cwd, includeRemote: true, omitWorkingTreeFiles: false },
    }),
  );
  const refsQuery = useEnvironmentQuery(
    vcsEnvironment.listRefs({
      environmentId: repo.environmentId,
      input: { cwd: repo.cwd, refKind: "all", includeMatchingRemoteRefs: true, limit: 150 },
    }),
  );
  const status = statusQuery.data;
  const refs: readonly VcsRef[] = refsQuery.data?.refs ?? [];
  const defaultBaseRef =
    refs.find((ref) => ref.isDefault && !ref.isRemote)?.name ??
    refs.find((ref) => ref.isDefault)?.name ??
    status?.branchChanges?.baseRef ??
    "";
  const effectiveBaseRef = selectedBaseRef || defaultBaseRef;
  const commitsQuery = useEnvironmentQuery(
    status?.isRepo !== false
      ? reviewEnvironment.branchCommits({
          environmentId: repo.environmentId,
          input: { cwd: repo.cwd, ...(effectiveBaseRef ? { baseRef: effectiveBaseRef } : {}) },
        })
      : null,
  );
  const commits = commitsQuery.data?.commits ?? [];
  const dirtyCount = status?.workingTree.fileCount ?? status?.workingTree.files.length ?? 0;
  const hasWorkingTree = dirtyCount > 0 || status?.hasWorkingTreeChanges === true;
  const activeSelection: FallbackSelection | null =
    selected ??
    (hasWorkingTree
      ? { kind: "working-tree" }
      : commits[0]
        ? { kind: "commit", sha: commits[0].sha, subject: commits[0].subject }
        : null);
  const diffPreviewQuery = useEnvironmentQuery(
    activeSelection
      ? reviewEnvironment.diffPreview({
          environmentId: repo.environmentId,
          input:
            activeSelection.kind === "working-tree"
              ? { cwd: repo.cwd, sourceKind: "working-tree" }
              : { cwd: repo.cwd, commitSha: activeSelection.sha },
        })
      : null,
  );
  const diffSource = diffPreviewQuery.data?.sources.find((source) =>
    activeSelection?.kind === "working-tree"
      ? source.kind === "working-tree"
      : source.kind === "commit",
  );
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);

  const baseCandidates = refs.filter((r) => !r.current);

  return (
    <div className="harness-ui harness-panel flex min-h-0 flex-1 flex-col" lang="en">
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-secondary/50 px-3 py-1.5 text-xs text-muted-foreground">
        <span>Basic mode · Start t3-harness-bridge for full SourceTree features.</span>
        <Button variant="outline" size="xs" onClick={onRetryBridge}>
          Retry local engine
        </Button>
        <Button
          variant="outline"
          size="xs"
          className="ms-auto"
          onClick={() => {
            if (mode === "modal") closeOverlay();
            useRightPanelStore.getState().open(threadRef, "diff");
          }}
        >
          Open Diff
        </Button>
      </div>
      <div className="harness-git-toolbar">
        <RepoSwitcher options={repoOptions} value={repo.cwd} onChange={onSelectCwd} />
        {status?.isRepo ? (
          <>
            <span className="harness-git-branch-pill">
              <GitBranchIcon className="size-3.5" />
              {status.refName ?? "HEAD"}
            </span>
            {baseCandidates.length > 0 ? (
              <div className="ms-auto min-w-32">
                <Select
                  value={effectiveBaseRef}
                  onValueChange={(value) => {
                    if (value) {
                      setSelectedBaseRef(value);
                      setSelected(null);
                    }
                  }}
                >
                  <SelectTrigger size="compact" aria-label="Base branch">
                    <SelectValue>{effectiveBaseRef || "Base branch"}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {baseCandidates.map((r) => (
                      <SelectItem key={r.name} value={r.name}>
                        {r.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            ) : null}
          </>
        ) : null}
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label="Refresh"
          onClick={() => {
            void runAtomCommand(
              appAtomRegistry,
              vcsEnvironment.refreshStatus,
              { environmentId: repo.environmentId, input: { cwd: repo.cwd } },
              { reportFailure: false },
            );
          }}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      {status && !status.isRepo ? (
        <div className="harness-empty">
          <AlertCircleIcon className="size-7" />
          <p className="text-foreground">This workspace is not a Git repository.</p>
          <p className="font-mono text-xs text-muted-foreground">{repo.cwd}</p>
        </div>
      ) : (
        <div className="harness-git-body">
          <div className="harness-git-left harness-scroll overflow-y-auto p-2">
            {hasWorkingTree ? (
              <button
                type="button"
                className="harness-git-row"
                aria-pressed={activeSelection?.kind === "working-tree"}
                onClick={() => setSelected({ kind: "working-tree" })}
              >
                <span className="text-xs font-medium" data-tone="attention">
                  Working tree ({dirtyCount} files)
                </span>
              </button>
            ) : null}
            {commits.map((commit) => (
              <button
                key={commit.sha}
                type="button"
                className="harness-git-row"
                aria-pressed={
                  activeSelection?.kind === "commit" && activeSelection.sha === commit.sha
                }
                onClick={() =>
                  setSelected({ kind: "commit", sha: commit.sha, subject: commit.subject })
                }
              >
                <span className="truncate text-xs font-medium">{commit.subject}</span>
                <span className="font-mono text-2xs text-muted-foreground">
                  {commit.sha.slice(0, 7)} · {formatRelativeTime(commit.committedAt, nowMs)}
                </span>
              </button>
            ))}
          </div>
          <div className="harness-git-inspector harness-scroll p-3">
            {diffSource?.diff ? (
              <GitGraphDiffView
                fileName={repo.label}
                diff={diffSource.diff}
                cacheKey={activeSelection?.kind === "commit" ? activeSelection.sha : "wt"}
              />
            ) : (
              <p className="text-xs text-muted-foreground">No diff preview available.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default HarnessGitGraphPanel;
