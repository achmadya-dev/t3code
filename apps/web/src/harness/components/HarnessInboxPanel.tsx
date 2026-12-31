/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { resolveLatestMergeBackRun } from "@t3tools/client-runtime/state/thread-workflows";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { isWebUrl } from "@t3tools/shared/url";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CircleDotIcon,
  Columns3Icon,
  ExternalLinkIcon,
  GitBranchIcon,
  GitGraphIcon,
  InboxIcon,
  MessageSquareIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SquareIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import ChatMarkdown from "../../components/ChatMarkdown";
import { readIssueListPreferences } from "../../components/issue/issueListPreferences";
import { PullRequestGlyph } from "../../components/pullRequest/pullRequestIcons";
import { readPullRequestListPreferences } from "../../components/pullRequest/pullRequestListPreferences";
import { Button } from "../../components/ui/button";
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
import { Kbd } from "../../components/ui/kbd";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { isElectron } from "../../env";
import { canOpenLinksInApp, resolveLinkTarget } from "../../browser/browserLinkTarget";
import { useOpenLink } from "../../browser/useOpenLink";
import { useClientSettings } from "../../hooks/useSettings";
import { useOpenIssueLink } from "../../lib/openIssueLink";
import { useOpenChangeRequestLink } from "../../lib/openPullRequestLink";
import { INBOX_PANEL_REF, useRightPanelStore } from "../../rightPanelStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  useProjects,
  useQuietThreadShell,
  useThreadOutline,
  useThreadVisibleTurnItems,
} from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { buildThreadRouteParams } from "../../threadRoutes";
import {
  buildHandoffNote,
  buildInboxEnrichPrompt,
  buildInboxOptionPrompt,
  buildPrDelegatePrompt,
  buildWorkerReportToCoordinatorPrompt,
  decisionLockIdForMeta,
  mergeInboxSideChatToCoordinator,
  sendInboxMessageToCoordinator,
  sendMessageToCoordinator,
  settleWorkerThread,
  stopWorkerThreadSession,
} from "../coordinatorBridge";
import {
  classifyInboxBucket,
  filterInboxEntries,
  formatRelativeTime,
  formatShortTimestamp,
  useUnifiedInbox,
} from "../harnessData";
import { openHarnessIssue, openHarnessPullRequest } from "../harnessLinks";
import { DEFAULT_COORDINATOR, useHarnessStore } from "../harnessStore";
import type {
  HarnessInboxItem,
  HarnessInboxOption,
  UnifiedInboxBucket,
  UnifiedInboxEntry,
  UnifiedInboxFilter,
} from "../types";
import { HarnessMessage, useMessageDraft } from "./HarnessMessage";
import { HarnessPageSidePanel } from "./HarnessPageSidePanel";

const PullRequestIcon = PullRequestGlyph.pullRequest;
const NO_PROJECT_SENTINEL = "__none__";
const ALL_PROJECTS_SENTINEL = "__all__";

const BUCKET_SECTIONS: ReadonlyArray<{
  readonly id: UnifiedInboxBucket;
  readonly label: string;
  readonly tone?: "critical" | "attention" | "ink";
}> = [
  { id: "urgent", label: "Urgent & Blocking", tone: "critical" },
  { id: "decisions", label: "Decisions & Plans", tone: "attention" },
  { id: "review", label: "Ready for Review", tone: "ink" },
  { id: "tasks", label: "Tracked Tasks" },
];

type EntryTone = "critical" | "attention" | "ink" | "info" | "live" | undefined;

function entryBadge(entry: UnifiedInboxEntry): {
  readonly label: string;
  readonly tone: EntryTone;
} {
  if (entry.status === "enriching") return { label: "Enriching…", tone: undefined };
  switch (entry.source) {
    case "approval":
      return { label: "Approval", tone: "critical" };
    case "failed":
      return { label: "Failed", tone: "critical" };
    case "question":
      return { label: "Decision", tone: "attention" };
    case "workflow":
      return { label: "Workflow", tone: "attention" };
    case "review":
      return { label: "Review", tone: "ink" };
    case "pr-review":
      return { label: "PR Review", tone: "info" };
    case "custom":
      if (entry.chosenOptionKey) return { label: "Sent", tone: "live" };
      if (entry.category === "decision") return { label: "Decision", tone: "attention" };
      return { label: "Task", tone: undefined };
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(
    target.closest("input, textarea, select, [contenteditable='true'], [role='dialog']"),
  );
}

export interface HarnessInboxPanelProps {
  readonly mode?: "panel" | "page" | undefined;
  readonly panelThreadRef?: ScopedThreadRef | undefined;
}

export default function HarnessInboxPanel({
  mode = "panel",
  panelThreadRef,
}: HarnessInboxPanelProps) {
  const navigate = useNavigate();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const linkTargetPreference = useClientSettings((settings) => settings.browserLinkTarget);
  const selectedKey = useHarnessStore((s) => s.selectedInboxKey);
  const select = useHarnessStore((s) => s.setSelectedInboxKey);
  const add = useHarnessStore((s) => s.addInboxItem);
  const update = useHarnessStore((s) => s.updateInboxItem);
  const done = useHarnessStore((s) => s.markInboxDone);
  const openSpawnWorker = useHarnessStore((s) => s.openSpawnWorker);
  const openOverlay = useHarnessStore((s) => s.openOverlay);
  const coordinator = useHarnessStore((s) => s.coordinator);
  const coordinatorSettings = useHarnessStore((s) => s.coordinatorSettings);
  const maxWorkers = useHarnessStore((s) => s.maxWorkers);
  const projects = useProjects();
  const { entries, workerData, sourceControl } = useUnifiedInbox({ enabled: true });
  const { nowMs, workers, allCards } = workerData;

  const [filter, setFilter] = useState<UnifiedInboxFilter>("all");
  const [projectFilter, setProjectFilter] = useState("");
  const [query, setQuery] = useState("");
  const [showDetail, setShowDetail] = useState(
    () => selectedKey !== null && entries.some((e) => e.key === selectedKey),
  );
  const [composeOpen, setComposeOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [project, setProject] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [choosingKey, setChoosingKey] = useState<string | null>(null);
  const [syncingSideChat, setSyncingSideChat] = useState(false);
  const [expandedReportKey, setExpandedReportKey] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    readonly key: string;
    readonly action: "settle" | "stop-settle";
  } | null>(null);
  const inFlightChoiceIdsRef = useRef<Set<string>>(new Set());
  const inFlightEnrichIdsRef = useRef<Set<string>>(new Set());

  const activeWorkerCount = workers.filter((worker) => !worker.isSettled).length;
  const capacityTone =
    activeWorkerCount >= maxWorkers
      ? "critical"
      : activeWorkerCount >= Math.ceil(maxWorkers * 0.8)
        ? "attention"
        : undefined;

  const projectNames = [
    ...new Set(
      entries
        .map((entry) => entry.projectName)
        .filter((name): name is string => Boolean(name && name.trim())),
    ),
  ].sort();
  const effectiveProjectFilter = projectNames.includes(projectFilter) ? projectFilter : "";

  const scopedEntries = filterInboxEntries(entries, {
    filter: "all",
    project: effectiveProjectFilter,
    query,
  });
  const counts = {
    all: scopedEntries.length,
    urgent: 0,
    decisions: 0,
    review: 0,
    "pr-review": 0,
    tasks: 0,
  };
  for (const entry of scopedEntries) {
    counts[classifyInboxBucket(entry)] += 1;
    if (entry.source === "pr-review") counts["pr-review"] += 1;
  }

  const filteredEntries = filterInboxEntries(entries, {
    filter,
    project: effectiveProjectFilter,
    query,
  });
  const groupedBuckets: Record<UnifiedInboxBucket, UnifiedInboxEntry[]> = {
    urgent: [],
    decisions: [],
    review: [],
    tasks: [],
  };
  for (const entry of filteredEntries) {
    groupedBuckets[classifyInboxBucket(entry)].push(entry);
  }
  const orderedEntries =
    filter === "all"
      ? [
          ...groupedBuckets.urgent,
          ...groupedBuckets.decisions,
          ...groupedBuckets.review,
          ...groupedBuckets.tasks,
        ]
      : filteredEntries;

  const active = orderedEntries.find((e) => e.key === selectedKey) ?? orderedEntries[0];
  const message = useMessageDraft(active?.key ?? "");
  const reason = useMessageDraft(active?.key ?? "");
  const selectedItem = useHarnessStore((s) =>
    active?.source === "custom" ? s.inboxItems.find((item) => item.id === active.id) : undefined,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to window keydown for j/k/ArrowDown/ArrowUp inbox triage navigation while mounted
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (composeOpen || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableElement(event.target)) return;
      if (orderedEntries.length === 0) return;

      const isNext = event.key === "j" || event.key === "ArrowDown";
      const isPrev = event.key === "k" || event.key === "ArrowUp";
      if (!isNext && !isPrev) return;

      event.preventDefault();
      const currentIndex = active ? orderedEntries.findIndex((e) => e.key === active.key) : -1;
      const nextIndex = isNext
        ? currentIndex < 0
          ? 0
          : Math.min(orderedEntries.length - 1, currentIndex + 1)
        : currentIndex <= 0
          ? 0
          : currentIndex - 1;
      const nextEntry = orderedEntries[nextIndex];
      if (nextEntry) {
        select(nextEntry.key);
        setShowDetail(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, composeOpen, orderedEntries, select]);

  // Fetch visible turn items ONLY for the single selected entry.
  const activeThreadItems = useThreadVisibleTurnItems(active?.threadRef ?? null);
  const activeThreadKey = active?.threadRef ? scopedThreadKey(active.threadRef) : null;
  const activeWorkerCard = activeThreadKey
    ? allCards.find((card) => card.threadKey === activeThreadKey)
    : undefined;
  const activeProject = activeWorkerCard
    ? projects.find(
        (p) =>
          p.environmentId === activeWorkerCard.ref.environmentId &&
          p.id === activeWorkerCard.projectId,
      )
    : undefined;
  const markdownCwd = activeWorkerCard?.worktreePath ?? activeProject?.workspaceRoot ?? undefined;
  const activePanelRef: ScopedThreadRef | null =
    mode === "panel" ? (panelThreadRef ?? null) : INBOX_PANEL_REF;
  const markdownThreadRef: ScopedThreadRef | undefined =
    mode === "panel" ? panelThreadRef : undefined;
  const activeEnvironmentId =
    active?.threadRef?.environmentId ??
    coordinator?.environmentId ??
    primaryEnvironmentId ??
    undefined;
  const activeProjectId = activeWorkerCard?.projectId
    ? ProjectId.make(activeWorkerCard.projectId)
    : undefined;
  const openChangeRequestLink = useOpenChangeRequestLink(
    markdownThreadRef,
    activePanelRef ?? undefined,
    activeProjectId,
  );
  const openIssueLink = useOpenIssueLink(markdownThreadRef, activePanelRef ?? undefined);
  const openWebLink = useOpenLink(markdownThreadRef);
  const latestAssistant = active?.threadRef
    ? activeThreadItems.findLast(
        (entry) => entry.item.type === "assistant_message" && !entry.item.streaming,
      )?.item
    : undefined;
  const latestReportText =
    latestAssistant?.type === "assistant_message" && latestAssistant.text.trim()
      ? latestAssistant.text
      : "";
  const isLongReport = latestReportText.length > 900 || latestReportText.split("\n").length > 22;
  const reportExpanded = Boolean(active && expandedReportKey === active.key);

  const sideChatRef: ScopedThreadRef | null =
    active?.sideChatThreadId && active.sideChatEnvironmentId
      ? { environmentId: active.sideChatEnvironmentId, threadId: active.sideChatThreadId }
      : null;
  const sideChatShell = useQuietThreadShell(sideChatRef);
  const sideChatDetailRef =
    sideChatShell && !sideChatShell.archivedAt && !sideChatShell.deletedAt ? sideChatRef : null;
  const sideChatOutline = useThreadOutline(sideChatDetailRef);

  const coordinatorRef: ScopedThreadRef | null =
    coordinator && sideChatRef && sideChatRef.environmentId === coordinator.environmentId
      ? { environmentId: coordinator.environmentId, threadId: coordinator.threadId }
      : null;
  const coordinatorShell = useQuietThreadShell(coordinatorRef);
  const coordinatorDetailRef =
    coordinatorShell && !coordinatorShell.archivedAt && !coordinatorShell.deletedAt
      ? coordinatorRef
      : null;
  const coordinatorOutline = useThreadOutline(coordinatorDetailRef);

  const sideChatWorking = sideChatShell ? isThreadWorking(sideChatShell) : false;
  const sideChatNeedsAttention = Boolean(
    sideChatShell?.hasPendingApprovals || sideChatShell?.hasPendingUserInput,
  );
  const latestSideChatMergeRun = sideChatOutline
    ? resolveLatestMergeBackRun(sideChatOutline.projection)
    : null;
  const isSideChatSynced = Boolean(
    latestSideChatMergeRun && active?.sideChatMergedRunId === latestSideChatMergeRun.id,
  );
  const coordinatorBusyOrQueued =
    coordinatorOutline?.projection.runs.some(
      (run) =>
        run.status === "preparing" ||
        run.status === "starting" ||
        run.status === "running" ||
        run.status === "waiting" ||
        run.status === "queued",
    ) ?? false;
  const hasOtherPendingMergeBack =
    coordinatorOutline?.projection.contextTransfers.some(
      (transfer) =>
        transfer.type === "merge_back" &&
        transfer.status === "pending" &&
        transfer.targetThreadId === coordinator?.threadId &&
        transfer.sourceThreadId !== sideChatRef?.threadId,
    ) ?? false;
  const canManualSyncSideChat = Boolean(
    coordinator &&
    sideChatDetailRef &&
    coordinatorDetailRef &&
    latestSideChatMergeRun &&
    !isSideChatSynced &&
    !coordinatorBusyOrQueued &&
    !hasOtherPendingMergeBack,
  );

  const advanceSelection = (currentKey: string) => {
    const idx = orderedEntries.findIndex((entry) => entry.key === currentKey);
    const nextEntry =
      orderedEntries[idx + 1] ?? (idx > 0 ? orderedEntries[idx - 1] : undefined) ?? null;
    select(nextEntry?.key ?? null);
    setShowDetail(Boolean(nextEntry));
  };

  const resetFilters = () => {
    setFilter("all");
    setProjectFilter("");
    setQuery("");
  };

  const enrich = async (item: HarnessInboxItem) => {
    if (!coordinator || busy || inFlightEnrichIdsRef.current.has(item.id)) return;
    inFlightEnrichIdsRef.current.add(item.id);
    setBusy(true);
    update(item.id, { status: "enriching" });
    try {
      const result = await sendInboxMessageToCoordinator(item, buildInboxEnrichPrompt(item));
      if (result.ok) {
        update(
          item.id,
          { lastSentAt: new Date().toISOString() },
          result.mode === "side-chat"
            ? `Sent to ${coordinator.alias} (side chat)`
            : `Sent to ${coordinator.alias} for enrichment`,
        );
      } else {
        update(item.id, { status: "open" }, "Not sent. Try again.");
      }
    } catch {
      update(item.id, { status: "open" }, "Failed to send. Try again.");
      toastManager.add({ type: "error", title: "Task saved, but could not be sent." });
    } finally {
      inFlightEnrichIdsRef.current.delete(item.id);
      setBusy(false);
    }
  };

  const createItem = () => {
    if (busy || !title.trim()) return;
    const created = add({ title, context: note, ...(project ? { projectName: project } : {}) });
    setTitle("");
    setNote("");
    setProject("");
    setComposeOpen(false);
    setFilter("all");
    setShowDetail(true);
    if (coordinator && coordinatorSettings.autoEnrichInbox) void enrich(created);
    else toastManager.add({ type: "success", title: "Saved to Inbox" });
  };

  const lockQuestionWorkerHandoff = (threadRef: ScopedThreadRef, summary: string) => {
    const threadKey = scopedThreadKey(threadRef);
    const store = useHarnessStore.getState();
    const currentMeta = store.workerMetaByThreadKey[threadKey];
    const now = new Date().toISOString();
    store.setWorkerMeta(threadKey, {
      decisionHandledForMessageId: decisionLockIdForMeta(currentMeta),
      handoffStatus: "applying",
      handoffNote: buildHandoffNote(coordinator?.alias ?? DEFAULT_COORDINATOR, summary),
      handoffAt: now,
      handoffFromMessageId: currentMeta?.parsedFromMessageId ?? null,
      lastUserActionAt: now,
      dropped: false,
    });
  };

  const clearWorkerDecisionMeta = (threadRef: ScopedThreadRef, dropped: boolean) => {
    const threadKey = scopedThreadKey(threadRef);
    const store = useHarnessStore.getState();
    const currentMeta = store.workerMetaByThreadKey[threadKey];
    const now = new Date().toISOString();
    store.setWorkerMeta(threadKey, {
      decisionHandledForMessageId: decisionLockIdForMeta(currentMeta),
      handoffStatus: null,
      handoffNote: null,
      handoffAt: null,
      handoffFromMessageId: null,
      lastUserActionAt: now,
      dropped,
    });
  };

  const settleActiveWorker = async (entry: UnifiedInboxEntry, stopFirst: boolean) => {
    if (!entry.threadRef || busy || entry.isCoordinator || entry.source === "pr-review") return;
    const targetAction = stopFirst ? "stop-settle" : "settle";
    if (confirmAction?.key !== entry.key || confirmAction.action !== targetAction) {
      setConfirmAction({ key: entry.key, action: targetAction });
      return;
    }
    setBusy(true);
    try {
      if (stopFirst) {
        const stopRes = await stopWorkerThreadSession(entry.threadRef);
        if (!stopRes.ok) {
          toastManager.add({
            type: "error",
            title: "Could not stop worker session",
            description: stopRes.error,
          });
          return;
        }
      }
      clearWorkerDecisionMeta(entry.threadRef, stopFirst);
      const settleRes = await settleWorkerThread(entry.threadRef);
      if (settleRes.ok) {
        setConfirmAction(null);
        toastManager.add({
          type: "success",
          title: stopFirst ? "Worker stopped & settled" : "Worker settled",
        });
        advanceSelection(entry.key);
      }
    } finally {
      setBusy(false);
    }
  };

  const spawnWorkerForEntry = (entry: UnifiedInboxEntry) => {
    if (entry.source === "pr-review" && entry.prMeta) {
      const pr = entry.prMeta;
      const brief = [
        `Review Pull Request ${pr.repository}#${pr.number}: ${entry.title}`,
        `Branches: ${pr.headBranch} → ${pr.baseBranch}`,
        pr.authorLogin ? `Author: @${pr.authorLogin}` : "",
        entry.linkedPullRequest?.url ? `Link: ${entry.linkedPullRequest.url}` : "",
        "",
        "Provide a concise code review summary, risks, and recommended actions.",
      ]
        .filter(Boolean)
        .join("\n");
      openSpawnWorker({
        title: `Review ${pr.repository}#${pr.number}: ${entry.title}`.slice(0, 80),
        brief,
        ...(entry.projectName ? { projectName: entry.projectName } : {}),
        sourceLabel: `PR Review · ${pr.repository}#${pr.number}`,
        ...(entry.linkedPullRequest?.url ? { url: entry.linkedPullRequest.url } : {}),
      });
      return;
    }

    const briefParts = [
      entry.ask && entry.ask !== entry.title ? entry.ask : "",
      entry.context && entry.context !== entry.ask ? entry.context : "",
    ].filter(Boolean);
    const projectHint = selectedItem?.projectName ?? entry.projectName;
    openSpawnWorker({
      title: entry.title,
      brief: briefParts.join("\n\n") || entry.title,
      ...(projectHint ? { projectName: projectHint } : {}),
      ...(selectedItem ? { inboxItemId: selectedItem.id } : {}),
      sourceLabel: `Inbox · ${entry.originLabel}`,
      ...(entry.links[0]?.url ? { url: entry.links[0].url } : {}),
    });
  };

  const choose = async (entry: UnifiedInboxEntry, option: HarnessInboxOption) => {
    if (
      busy ||
      (selectedItem &&
        (selectedItem.chosenOptionKey || inFlightChoiceIdsRef.current.has(selectedItem.id))) ||
      (option.requireReason && !reason.value.trim())
    ) {
      return;
    }
    if (selectedItem) inFlightChoiceIdsRef.current.add(selectedItem.id);
    setBusy(true);
    setChoosingKey(option.key);
    try {
      if (entry.workflowRun) {
        const { environmentId, runId, waitName } = entry.workflowRun;
        const result = await runAtomCommand(
          appAtomRegistry,
          serverEnvironment.answerWorkflowQuestion,
          {
            environmentId,
            input: {
              runId,
              name: waitName,
              choice: option.label,
              ...(reason.value.trim() ? { reason: reason.value.trim() } : {}),
            },
          },
          { reportFailure: false },
        );
        if (result._tag === "Failure")
          toastManager.add({ type: "error", title: "Failed to submit workflow answer" });
        else {
          reason.setValue("");
          advanceSelection(entry.key);
          toastManager.add({ type: "success", title: "Workflow answer submitted" });
        }
      } else if (entry.source === "question" && entry.threadRef) {
        const threadKey = scopedThreadKey(entry.threadRef);
        const body = [
          `[Inbox ${entry.id}] choose: ${option.key}: ${option.label}`,
          `Item: ${entry.title}`,
          `Thread key: ${threadKey}`,
        ].join("\n");
        const res = await sendMessageToCoordinator(body);
        if (res.ok) {
          lockQuestionWorkerHandoff(entry.threadRef, `${option.key}) ${option.label}`);
          advanceSelection(entry.key);
        }
      } else if (selectedItem) {
        const res = await sendInboxMessageToCoordinator(
          selectedItem,
          buildInboxOptionPrompt(selectedItem, option, {
            maxWorkers,
            settings: coordinatorSettings,
          }),
        );
        if (res.ok) {
          const now = new Date().toISOString();
          update(
            selectedItem.id,
            {
              lastSentAt: now,
              chosenOptionKey: option.key,
              chosenOptionLabel: option.label,
              chosenAt: now,
            },
            res.mode === "side-chat"
              ? `Choice sent via side chat · ${option.key.toUpperCase()}: ${option.label}`
              : `Choice sent · ${option.key.toUpperCase()}: ${option.label}`,
          );
        }
      }
    } finally {
      if (selectedItem) inFlightChoiceIdsRef.current.delete(selectedItem.id);
      setChoosingKey(null);
      setBusy(false);
    }
  };

  const reply = async () => {
    if (!active || busy || !message.value.trim()) return;
    const outgoing = message.value.trim();
    const questionThreadRef = active.source === "question" ? (active.threadRef ?? null) : null;
    const questionThreadKey = questionThreadRef ? scopedThreadKey(questionThreadRef) : null;
    setBusy(true);
    try {
      if (
        (active.source === "review" || active.source === "failed") &&
        active.threadRef &&
        activeWorkerCard
      ) {
        const result = await sendMessageToCoordinator(
          buildWorkerReportToCoordinatorPrompt(activeWorkerCard, outgoing),
        );
        if (result.ok) {
          lockQuestionWorkerHandoff(active.threadRef, outgoing);
          message.setValue("");
          if (active.source === "review") advanceSelection(active.key);
        }
        return;
      }

      if (active.source === "pr-review" && active.prMeta) {
        const result = await sendMessageToCoordinator(
          buildPrDelegatePrompt(
            {
              repository: active.prMeta.repository,
              number: active.prMeta.number,
              title: active.title,
              headBranch: active.prMeta.headBranch,
              baseBranch: active.prMeta.baseBranch,
              ...(active.linkedPullRequest?.url ? { url: active.linkedPullRequest.url } : {}),
            },
            outgoing,
            { maxWorkers, settings: coordinatorSettings },
          ),
        );
        if (result.ok) message.setValue("");
        return;
      }

      const body = [
        `[Inbox ${active.id}] ${outgoing}`,
        `Item: ${active.title}`,
        questionThreadKey ? `Thread key: ${questionThreadKey}` : "",
        active.links[0] ? `Link: ${active.links[0].url}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      const result = selectedItem
        ? await sendInboxMessageToCoordinator(selectedItem, body)
        : await sendMessageToCoordinator(body);
      if (result.ok) {
        if (active.source === "custom") {
          update(
            active.id,
            { lastSentAt: new Date().toISOString() },
            `Message sent · ${outgoing.slice(0, 80)}`,
          );
        } else if (questionThreadRef) {
          lockQuestionWorkerHandoff(questionThreadRef, outgoing);
          advanceSelection(active.key);
        }
        message.setValue("");
      }
    } finally {
      setBusy(false);
    }
  };

  const syncSideChatNow = async () => {
    if (!coordinator || !sideChatDetailRef || !latestSideChatMergeRun || syncingSideChat) return;
    setSyncingSideChat(true);
    try {
      const res = await mergeInboxSideChatToCoordinator({
        itemId: active!.id,
        environmentId: coordinator.environmentId,
        sideChatThreadId: sideChatDetailRef.threadId,
        coordinatorThreadId: coordinator.threadId,
        coordinatorAlias: coordinator.alias,
        runId: latestSideChatMergeRun.id,
      });
      if (res.ok) {
        toastManager.add({
          type: "success",
          title: `Synced to ${coordinator.alias}`,
          description: "Context will be included on your next coordinator message.",
        });
      } else {
        toastManager.add({
          type: "error",
          title: "Could not sync side chat",
          description: res.error,
        });
      }
    } finally {
      setSyncingSideChat(false);
    }
  };

  const openSideChat = () => {
    if (!sideChatRef || !coordinatorRef) return;
    useRightPanelStore.getState().openThread(coordinatorRef, sideChatRef.threadId);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(coordinatorRef),
    });
  };

  const filterPills: ReadonlyArray<{
    readonly id: UnifiedInboxFilter;
    readonly label: string;
    readonly count: number;
    readonly tone?: "critical" | "attention" | "ink" | "info";
  }> = [
    { id: "all", label: "All", count: counts.all },
    {
      id: "urgent",
      label: "Urgent",
      count: counts.urgent,
      ...(counts.urgent > 0 ? { tone: "critical" as const } : {}),
    },
    {
      id: "decisions",
      label: "Decisions",
      count: counts.decisions,
      ...(counts.decisions > 0 ? { tone: "attention" as const } : {}),
    },
    {
      id: "review",
      label: "Review",
      count: counts.review,
      ...(counts.review > 0 ? { tone: "ink" as const } : {}),
    },
    {
      id: "pr-review",
      label: "PRs",
      count: counts["pr-review"],
      ...(counts["pr-review"] > 0 ? { tone: "info" as const } : {}),
    },
    { id: "tasks", label: "Tasks", count: counts.tasks },
  ];

  const renderEntryRow = (entry: UnifiedInboxEntry) => {
    const badge = entryBadge(entry);
    const issueCount = entry.linkedIssues?.length ?? 0;
    return (
      <button
        key={entry.key}
        type="button"
        className="harness-choice harness-inbox-row"
        aria-pressed={active?.key === entry.key}
        onClick={() => {
          select(entry.key);
          setShowDetail(true);
        }}
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-1.5 text-2xs">
            <span className="harness-inbox-type-badge" data-tone={badge.tone}>
              {badge.label}
            </span>
            <span className="shrink-0 text-muted-foreground">
              {formatRelativeTime(entry.updatedAt, nowMs)}
            </span>
          </span>
          <span className="my-1 line-clamp-2 text-sm font-medium leading-snug">{entry.title}</span>
          <span className="flex flex-wrap items-center gap-1 text-2xs text-muted-foreground">
            <span className="truncate">{entry.projectName ?? entry.originLabel}</span>
            {entry.linkedPullRequest ? (
              <span className="harness-inbox-chip">PR {entry.linkedPullRequest.label}</span>
            ) : null}
            {issueCount > 0 ? (
              <span className="harness-inbox-chip">
                {issueCount} {issueCount === 1 ? "issue" : "issues"}
              </span>
            ) : null}
            {entry.isStale ? (
              <span className="harness-inbox-chip" data-tone="attention">
                Stale
              </span>
            ) : null}
          </span>
        </span>
      </button>
    );
  };

  const activeBadge = active ? entryBadge(active) : null;
  const activeConfirm = active && confirmAction?.key === active.key ? confirmAction.action : null;
  const canSettleActive = Boolean(
    active?.threadRef && !active.isCoordinator && active.source !== "pr-review",
  );
  const headerActions = (
    <div className="flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
      <SharedTooltipTrigger
        label="Open Kanban board"
        render={
          <Button variant="outline" size="xs" onClick={() => void navigate({ to: "/kanban" })} />
        }
      >
        <Columns3Icon />
        <span data-tone={capacityTone}>
          {activeWorkerCount} / {maxWorkers}
        </span>
      </SharedTooltipTrigger>
      <Button
        variant="outline"
        size="xs"
        onClick={() =>
          openSpawnWorker(effectiveProjectFilter ? { projectName: effectiveProjectFilter } : {})
        }
      >
        <PlusIcon />
        Worker
      </Button>
      <Button variant="default" size="xs" onClick={() => setComposeOpen(true)}>
        <PlusIcon />
        New
      </Button>
    </div>
  );

  const panelContent = (
    <div
      className={
        mode === "page"
          ? "harness-ui harness-panel flex min-h-0 min-w-0 flex-1 flex-col"
          : "harness-ui harness-panel flex min-h-0 flex-1 flex-col"
      }
      lang="en"
    >
      {mode === "page" ? (
        <WorkspacePageHeader
          electron={isElectron}
          className="justify-between border-b border-border"
        >
          <div className="flex min-w-0 items-center gap-2">
            <InboxIcon className="harness-ink size-4 shrink-0" />
            <h1 className="truncate text-sm font-semibold">Inbox</h1>
            {entries.length > 0 ? <span className="harness-count">{entries.length}</span> : null}
          </div>
          {headerActions}
        </WorkspacePageHeader>
      ) : (
        <div className="harness-panel-header justify-between">
          <div className="flex min-w-0 items-center gap-2">
            <InboxIcon className="harness-ink size-4 shrink-0" />
            <h2 className="truncate text-sm font-semibold">Inbox</h2>
            {entries.length > 0 ? <span className="harness-count">{entries.length}</span> : null}
          </div>
          {headerActions}
        </div>
      )}

      {/* Zone 1: Action Strip / Triage Bar */}
      <div className="harness-inbox-triage-bar" aria-label="Inbox triage controls">
        <div className="harness-inbox-pills harness-scroll" role="group" aria-label="Filter inbox">
          {filterPills.map((pill) => (
            <button
              key={pill.id}
              type="button"
              className="harness-inbox-pill"
              aria-pressed={filter === pill.id}
              onClick={() => setFilter(pill.id)}
            >
              <span>{pill.label}</span>
              <span className="harness-count" data-tone={pill.tone}>
                {pill.count}
              </span>
            </button>
          ))}
        </div>
        <div className="harness-inbox-controls">
          <div className="harness-inbox-project-select">
            <Select
              value={effectiveProjectFilter || ALL_PROJECTS_SENTINEL}
              onValueChange={(value) => {
                setProjectFilter(!value || value === ALL_PROJECTS_SENTINEL ? "" : value);
              }}
            >
              <SelectTrigger size="compact" aria-label="Filter project">
                <SelectValue>{effectiveProjectFilter || "All projects"}</SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                <SelectItem value={ALL_PROJECTS_SENTINEL}>All projects</SelectItem>
                {projectNames.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          <div className="harness-search harness-inbox-search">
            <SearchIcon />
            <Input
              size="compact"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search inbox"
              placeholder="Search inbox…"
            />
          </div>
          <div className="harness-inbox-repo-links">
            <SharedTooltipTrigger
              label="Open all pull requests"
              render={
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label="All PRs"
                  onClick={() => {
                    void navigate({
                      to: "/pull-requests",
                      search: {
                        ...readPullRequestListPreferences(),
                        environmentId: undefined,
                        projectId: undefined,
                      },
                    });
                  }}
                />
              }
            >
              <PullRequestIcon />
              <span>All PRs</span>
              {sourceControl.reviewPrCount > 0 ? (
                <span className="harness-count">{sourceControl.reviewPrCount}</span>
              ) : null}
              {sourceControl.stalePrCount > 0 ? (
                <span className="harness-count" data-tone="attention">
                  {sourceControl.stalePrCount} 30d+
                </span>
              ) : null}
            </SharedTooltipTrigger>
            <SharedTooltipTrigger
              label="Open issues assigned to you"
              render={
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label="Issues"
                  onClick={() => {
                    void navigate({
                      to: "/issues",
                      search: {
                        ...readIssueListPreferences(),
                        status: "open",
                        who: "assigned",
                        hideProjects: undefined,
                      },
                    });
                  }}
                />
              }
            >
              <CircleDotIcon />
              <span>Issues</span>
              {sourceControl.openIssueCount > 0 ? (
                <span className="harness-count">{sourceControl.openIssueCount}</span>
              ) : null}
              {sourceControl.staleIssueCount > 0 ? (
                <span className="harness-count" data-tone="attention">
                  {sourceControl.staleIssueCount} 30d+
                </span>
              ) : null}
            </SharedTooltipTrigger>
          </div>
        </div>
      </div>

      {active ? (
        <div className="harness-inbox" data-detail={showDetail && active.key === selectedKey}>
          {/* Zone 2: Prioritized Action Queue */}
          <div className="harness-inbox-list harness-scroll space-y-3" aria-label="Action queue">
            {filter === "all"
              ? BUCKET_SECTIONS.map((section) => {
                  const sectionItems = groupedBuckets[section.id];
                  if (sectionItems.length === 0) return null;
                  return (
                    <section key={section.id} className="space-y-1" aria-label={section.label}>
                      <div className="flex items-center justify-between px-2 pt-1 text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
                        <span>{section.label}</span>
                        <span className="harness-count" data-tone={section.tone}>
                          {sectionItems.length}
                        </span>
                      </div>
                      {sectionItems.map(renderEntryRow)}
                    </section>
                  );
                })
              : orderedEntries.map(renderEntryRow)}
          </div>

          {/* Zone 3: Decision & Review Workbench */}
          <div className="harness-inbox-detail">
            <div
              key={active.key}
              className="harness-scroll min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5"
            >
              <div className="harness-back">
                <Button
                  variant="ghost-muted"
                  size="xs"
                  onClick={() => {
                    setShowDetail(false);
                    select(null);
                  }}
                >
                  <ArrowLeftIcon />
                  Back to list
                </Button>
              </div>

              <header className="space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="min-w-0 flex-1 text-lg font-semibold tracking-tight">
                    {active.title}
                  </h3>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <span className="harness-status-pill" data-tone={activeBadge?.tone}>
                      {active.statusLabel ?? activeBadge?.label}
                    </span>
                    {active.isStale ? (
                      <span className="harness-status-pill" data-tone="attention">
                        Stale
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <span>{active.originLabel}</span>
                  {active.projectName ? (
                    <span className="harness-count">{active.projectName}</span>
                  ) : null}
                  {active.branch ? (
                    <span className="inline-flex max-w-full items-center gap-1 rounded border border-border/70 bg-secondary/60 px-1.5 py-0.5 font-mono text-2xs text-foreground">
                      <GitBranchIcon className="size-3 shrink-0 text-muted-foreground" />
                      <span className="truncate">{active.branch}</span>
                    </span>
                  ) : null}
                  <span>
                    {formatShortTimestamp(active.updatedAt)} ·{" "}
                    {formatRelativeTime(active.updatedAt, nowMs)}
                  </span>
                </div>
              </header>

              {active.ask && active.ask !== active.title ? (
                <p
                  className="harness-callout"
                  data-tone={
                    active.source === "approval" || active.source === "failed"
                      ? "critical"
                      : active.source === "question" || active.source === "workflow"
                        ? "attention"
                        : active.source === "pr-review"
                          ? "info"
                          : undefined
                  }
                >
                  {active.ask}
                </p>
              ) : null}

              {/* 1-Click Action Toolbar */}
              <div className="harness-inbox-toolbar">
                {active.threadRef ? (
                  <>
                    <Button
                      variant="default"
                      size="sm"
                      onClick={() => {
                        if (!active.threadRef) return;
                        void navigate({
                          to: "/$environmentId/$threadId",
                          params: buildThreadRouteParams(active.threadRef),
                        });
                      }}
                    >
                      Open thread
                      {active.source === "approval" || active.source === "question"
                        ? " & respond"
                        : ""}
                      <ArrowUpRightIcon />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        if (!active.threadRef) return;
                        openOverlay("git-graph", { threadRef: active.threadRef });
                      }}
                    >
                      <GitGraphIcon />
                      Git Graph
                    </Button>
                  </>
                ) : null}

                {canSettleActive ? (
                  activeConfirm ? (
                    <div className="inline-flex flex-wrap items-center gap-1.5 rounded-md border border-border bg-secondary/60 px-2 py-1 text-xs">
                      <span>
                        {activeConfirm === "stop-settle"
                          ? "Stop session & settle?"
                          : "Settle this worker?"}
                      </span>
                      <Button
                        variant="ghost-muted"
                        size="xs"
                        disabled={busy}
                        onClick={() => setConfirmAction(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        variant={activeConfirm === "stop-settle" ? "destructive" : "default"}
                        size="xs"
                        disabled={busy}
                        onClick={() =>
                          void settleActiveWorker(active, activeConfirm === "stop-settle")
                        }
                      >
                        Confirm
                      </Button>
                    </div>
                  ) : (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void settleActiveWorker(active, false)}
                      >
                        <CheckIcon />
                        Settle / Done
                      </Button>
                      {active.source === "failed" ? (
                        <Button
                          variant="destructive-outline"
                          size="sm"
                          disabled={busy}
                          onClick={() => void settleActiveWorker(active, true)}
                        >
                          <SquareIcon />
                          Stop & settle
                        </Button>
                      ) : null}
                    </>
                  )
                ) : null}

                {active.linkedPullRequest ? (
                  <div className="inline-flex items-center gap-1">
                    <Button
                      variant={active.source === "pr-review" ? "default" : "outline"}
                      size="sm"
                      onClick={() =>
                        openHarnessPullRequest(navigate, active.linkedPullRequest!, activePanelRef)
                      }
                    >
                      <PullRequestIcon />
                      Open PR {active.linkedPullRequest.label}
                    </Button>
                    {isWebUrl(active.linkedPullRequest.url) ? (
                      <SharedTooltipTrigger
                        label={`Open PR ${active.linkedPullRequest.label} in browser`}
                        render={
                          <a
                            href={active.linkedPullRequest.url}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Open PR ${active.linkedPullRequest.label} in browser`}
                            className="inline-flex size-8 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-secondary hover:text-foreground sm:size-7"
                          />
                        }
                      >
                        <ExternalLinkIcon className="size-3.5" />
                      </SharedTooltipTrigger>
                    ) : null}
                  </div>
                ) : null}

                <Button variant="outline" size="sm" onClick={() => spawnWorkerForEntry(active)}>
                  <PlayIcon />
                  {active.source === "pr-review" ? "Spawn review worker" : "Spawn worker"}
                </Button>
              </div>

              {/* PR Review Summary Card */}
              {active.source === "pr-review" && active.prMeta ? (
                <section
                  className="harness-detail-card space-y-3"
                  aria-label="Pull request summary"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <PullRequestIcon className="harness-ink size-4 shrink-0" />
                      <span className="truncate font-mono text-xs font-semibold">
                        {active.prMeta.repository}#{active.prMeta.number}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        className="harness-status-pill"
                        data-tone={active.prMeta.isDraft ? "attention" : "live"}
                      >
                        {active.prMeta.isDraft ? "Draft" : active.prMeta.state}
                      </span>
                    </div>
                  </div>
                  <dl className="harness-facts">
                    <div>
                      <dt>Branches</dt>
                      <dd className="truncate font-mono">
                        {active.prMeta.headBranch} → {active.prMeta.baseBranch}
                      </dd>
                    </div>
                    {active.prMeta.authorLogin ? (
                      <div>
                        <dt>Author</dt>
                        <dd>@{active.prMeta.authorLogin}</dd>
                      </div>
                    ) : null}
                    <div>
                      <dt>Updated</dt>
                      <dd>{formatShortTimestamp(active.updatedAt)}</dd>
                    </div>
                  </dl>
                  <div className="flex flex-wrap items-center gap-2">
                    {active.linkedPullRequest ? (
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() =>
                          openHarnessPullRequest(
                            navigate,
                            active.linkedPullRequest!,
                            activePanelRef,
                          )
                        }
                      >
                        <PullRequestIcon />
                        Review in T3 Code
                      </Button>
                    ) : null}
                    {active.linkedPullRequest && isWebUrl(active.linkedPullRequest.url) ? (
                      <a
                        href={active.linkedPullRequest.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                      >
                        Open in browser
                        <ExternalLinkIcon className="size-3" />
                      </a>
                    ) : null}
                  </div>
                </section>
              ) : null}

              {/* Latest Report Markdown Preview (only for selected entry) */}
              {active.threadRef && latestReportText ? (
                <section className="harness-detail-card">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Latest report
                    </h4>
                    {latestAssistant?.updatedAt ? (
                      <time className="text-xs text-muted-foreground">
                        {formatShortTimestamp(latestAssistant.updatedAt)}
                      </time>
                    ) : null}
                  </div>
                  <div
                    className={
                      !reportExpanded && isLongReport
                        ? "harness-markdown-body relative max-h-80 overflow-hidden"
                        : "harness-markdown-body"
                    }
                  >
                    <ChatMarkdown
                      text={latestReportText}
                      cwd={markdownCwd}
                      environmentId={active.threadRef.environmentId}
                      projectId={activeProjectId}
                      threadRef={markdownThreadRef}
                      pullRequestPanelRef={activePanelRef ?? undefined}
                      isStreaming={false}
                      headingLevelOffset={3}
                    />
                    {!reportExpanded && isLongReport ? (
                      <div className="harness-markdown-fade" aria-hidden />
                    ) : null}
                  </div>
                  {isLongReport ? (
                    <Button
                      variant="ghost-muted"
                      size="xs"
                      className="mt-2"
                      onClick={() => setExpandedReportKey(reportExpanded ? null : active.key)}
                    >
                      {reportExpanded ? <ChevronUpIcon /> : <ChevronDownIcon />}
                      {reportExpanded ? "Show less" : "Show full report"}
                    </Button>
                  ) : null}
                </section>
              ) : null}

              {active.context && active.context !== active.ask && active.source !== "pr-review" ? (
                <div className="harness-markdown-body">
                  <ChatMarkdown
                    text={active.context}
                    cwd={markdownCwd}
                    environmentId={activeEnvironmentId}
                    projectId={activeProjectId}
                    threadRef={markdownThreadRef}
                    pullRequestPanelRef={activePanelRef ?? undefined}
                    lineBreaks
                    isStreaming={false}
                    headingLevelOffset={4}
                  />
                </div>
              ) : null}

              {active.status === "enriching" ? (
                <p className="text-xs text-muted-foreground" role="status">
                  Waiting for suggestions from coordinator…
                </p>
              ) : null}

              {selectedItem && coordinator && !selectedItem.options.length ? (
                <Button
                  variant="outline"
                  size="xs"
                  disabled={
                    busy ||
                    (active.status === "enriching" && nowMs - Date.parse(active.updatedAt) < 120000)
                  }
                  onClick={() => void enrich(selectedItem)}
                >
                  {active.status === "enriching"
                    ? "Resend"
                    : `Ask ${coordinator.alias} for options`}
                </Button>
              ) : null}

              {(active.linkedIssues?.length ?? 0) > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  {active.linkedIssues?.map((issue) => (
                    <div
                      key={`${issue.tracker}:${issue.scope}:${issue.key}`}
                      className="inline-flex items-center gap-1"
                    >
                      <SharedTooltipTrigger
                        label={issue.title}
                        disabled={!issue.title}
                        render={
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => openHarnessIssue(navigate, issue, activePanelRef)}
                          />
                        }
                      >
                        <CircleDotIcon />
                        <span className="max-w-64 truncate">
                          {issue.displayKey} · {issue.title}
                        </span>
                      </SharedTooltipTrigger>
                      {isWebUrl(issue.url) ? (
                        <SharedTooltipTrigger
                          label={`Open ${issue.displayKey} in browser`}
                          render={
                            <a
                              href={issue.url}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`Open ${issue.displayKey} in browser`}
                              className="inline-flex size-7 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-secondary hover:text-foreground sm:size-6"
                            />
                          }
                        >
                          <ExternalLinkIcon className="size-3" />
                        </SharedTooltipTrigger>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}

              {active.links
                .filter((link) => {
                  if (!isWebUrl(link.url)) return false;
                  if (active.linkedPullRequest?.url === link.url) return false;
                  if (active.linkedIssues?.some((issue) => issue.url === link.url)) return false;
                  return true;
                })
                .map((link) => (
                  <a
                    className="flex items-center gap-2 text-sm underline underline-offset-4"
                    data-tone="ink"
                    key={link.url}
                    href={link.url}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(event) => {
                      if (
                        openChangeRequestLink(event, link.url, undefined, activeEnvironmentId) ||
                        openIssueLink(event, link.url, activeEnvironmentId)
                      ) {
                        return;
                      }
                      if (
                        markdownThreadRef !== undefined &&
                        resolveLinkTarget({
                          url: link.url,
                          event,
                          preference: linkTargetPreference,
                          canOpenInApp: canOpenLinksInApp(markdownThreadRef),
                        }) === "app"
                      ) {
                        event.preventDefault();
                        event.stopPropagation();
                        void openWebLink(link.url, { event });
                      }
                    }}
                  >
                    {link.label}
                    <ArrowUpRightIcon />
                  </a>
                ))}

              {sideChatRef && coordinatorRef ? (
                <div className="harness-detail-card flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span
                      className="harness-status-pill"
                      data-tone={
                        sideChatNeedsAttention
                          ? "attention"
                          : sideChatWorking
                            ? "ink"
                            : isSideChatSynced
                              ? "live"
                              : undefined
                      }
                    >
                      {sideChatNeedsAttention
                        ? "Side chat needs attention"
                        : sideChatWorking
                          ? "Running in side chat…"
                          : isSideChatSynced
                            ? `Synced to ${coordinator?.alias ?? "coordinator"}`
                            : latestSideChatMergeRun
                              ? "Done in side chat · waiting to sync"
                              : "Side chat"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canManualSyncSideChat ? (
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={syncingSideChat}
                        onClick={() => void syncSideChatNow()}
                      >
                        <RefreshCwIcon />
                        {syncingSideChat
                          ? "Syncing…"
                          : `Sync to ${coordinator?.alias ?? "coordinator"}`}
                      </Button>
                    ) : null}
                    <Button variant="outline" size="xs" onClick={openSideChat}>
                      <MessageSquareIcon />
                      Open side chat
                    </Button>
                  </div>
                </div>
              ) : null}

              {active.options.length > 0 ? (
                <section className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-medium">
                      {active.workflowRun
                        ? "Answer workflow"
                        : `Send choice to ${coordinator?.alias ?? "coordinator"}`}
                    </h4>
                    {active.chosenOptionKey && coordinator ? (
                      <Button
                        variant="ghost-muted"
                        size="xs"
                        onClick={() => {
                          void navigate({
                            to: "/$environmentId/$threadId",
                            params: buildThreadRouteParams({
                              environmentId: coordinator.environmentId,
                              threadId: coordinator.threadId,
                            }),
                          });
                        }}
                      >
                        Open {coordinator.alias}
                        <ArrowUpRightIcon />
                      </Button>
                    ) : null}
                  </div>
                  {active.chosenOptionKey ? (
                    <div
                      role="status"
                      className="flex flex-wrap items-center gap-1.5 text-xs font-medium"
                      data-tone="live"
                    >
                      <CheckCircle2Icon className="size-3.5 shrink-0" />
                      <span>Choice sent ({active.chosenOptionKey.toUpperCase()})</span>
                      {active.sideChatThreadId ? (
                        <span className="font-normal text-muted-foreground">
                          · {isSideChatSynced ? "Synced" : "Side chat"}
                        </span>
                      ) : null}
                      {active.chosenAt ? (
                        <span className="font-normal text-muted-foreground">
                          · {formatRelativeTime(active.chosenAt, nowMs)}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                  {active.options.some((option) => option.requireReason) ? (
                    <div>
                      <span className="mb-1 block text-xs text-muted-foreground">
                        Reason for choices that require one
                      </span>
                      <Input
                        size="sm"
                        value={reason.value}
                        onChange={(e) => reason.setValue(e.target.value)}
                      />
                    </div>
                  ) : null}
                  {active.options.map((opt) => {
                    const isChosen = active.chosenOptionKey === opt.key;
                    const isSending = choosingKey === opt.key;
                    const hasChoice = Boolean(active.chosenOptionKey);
                    return (
                      <button
                        key={opt.key}
                        className="harness-choice harness-option"
                        type="button"
                        aria-pressed={isChosen}
                        data-chosen={isChosen ? "true" : undefined}
                        data-dimmed={hasChoice && !isChosen ? "true" : undefined}
                        disabled={
                          busy ||
                          hasChoice ||
                          (!active.workflowRun && !coordinator) ||
                          (opt.requireReason && !reason.value.trim())
                        }
                        onClick={() => void choose(active, opt)}
                      >
                        <Kbd variant="outline">{opt.key.toUpperCase()}</Kbd>
                        <span className="min-w-0 flex-1">
                          <span className="font-medium">{opt.label}</span>
                          {opt.requireReason ? (
                            <span className="block text-xs" data-tone="attention">
                              Reason required
                            </span>
                          ) : null}
                          {opt.description ? (
                            <span className="mt-1 block text-xs text-muted-foreground">
                              {opt.description}
                            </span>
                          ) : null}
                        </span>
                        {isSending ? (
                          <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                            <Spinner className="size-3" />
                            Sending…
                          </span>
                        ) : isChosen ? (
                          <span
                            className="flex shrink-0 items-center gap-1 text-xs font-medium"
                            data-tone="live"
                          >
                            <CheckIcon className="size-3.5" />
                            Sent
                          </span>
                        ) : (
                          <ChevronRightIcon />
                        )}
                      </button>
                    );
                  })}
                </section>
              ) : null}

              {active.history.length > 0 ? (
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer py-2 font-medium">
                    History ({active.history.length})
                  </summary>
                  {active.history.map((h) => (
                    <p key={`${h.at}-${h.text}`} className="mb-1">
                      {formatShortTimestamp(h.at)} · {h.text}
                    </p>
                  ))}
                </details>
              ) : null}
            </div>

            <div className="harness-footer">
              <HarnessMessage
                {...message}
                busy={busy}
                onSend={() => void reply()}
                {...(active.source === "review"
                  ? {
                      placeholder: `Ask ${coordinator?.alias ?? DEFAULT_COORDINATOR} for changes or follow-up…`,
                    }
                  : active.source === "failed"
                    ? {
                        placeholder: `Send retry or fix instructions to ${coordinator?.alias ?? DEFAULT_COORDINATOR}…`,
                      }
                    : {})}
                {...(selectedItem
                  ? {
                      leadingActions: (
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={busy}
                          onClick={() => {
                            done(active.id);
                            advanceSelection(active.key);
                          }}
                        >
                          <CheckIcon />
                          Mark done
                        </Button>
                      ),
                    }
                  : {})}
              />
            </div>
          </div>
        </div>
      ) : entries.length > 0 ? (
        <div className="harness-empty">
          <SearchIcon className="size-6" />
          <p className="text-foreground">No items match the current filters</p>
          <Button variant="outline" size="sm" onClick={resetFilters}>
            Clear filters
          </Button>
        </div>
      ) : (
        <div className="harness-empty">
          <InboxIcon className="size-6" />
          <p className="text-foreground">Inbox is empty</p>
          <Button variant="outline" size="sm" onClick={() => setComposeOpen(true)}>
            <PlusIcon />
            Add task
          </Button>
        </div>
      )}

      <Dialog
        open={composeOpen}
        onOpenChange={(open) => {
          setComposeOpen(open);
        }}
      >
        <DialogPopup bottomStickOnMobile={false}>
          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              createItem();
            }}
          >
            <DialogHeader>
              <DialogTitle>Add task</DialogTitle>
              <DialogDescription>
                {coordinator
                  ? coordinatorSettings.autoEnrichInbox
                    ? `${coordinator.alias} will enrich this task with context and clickable options.`
                    : "Saved locally (auto-enrich is off in Coordinator settings)."
                  : "Saved locally on this device. Connect a coordinator to request suggestions."}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <div>
                <label htmlFor="harness-inbox-title" className="mb-1.5 block text-sm font-medium">
                  Title
                </label>
                <Input
                  id="harness-inbox-title"
                  autoFocus
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="What needs to be done?"
                  required
                />
              </div>
              <div>
                <span className="mb-1.5 block text-sm font-medium">Project</span>
                <Select
                  value={project || NO_PROJECT_SENTINEL}
                  onValueChange={(value) => {
                    if (!value || value === NO_PROJECT_SENTINEL) setProject("");
                    else setProject(value);
                  }}
                >
                  <SelectTrigger aria-label="Project">
                    <SelectValue>{project || "No project"}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup alignItemWithTrigger={false}>
                    <SelectItem value={NO_PROJECT_SENTINEL}>No project</SelectItem>
                    {projects.map((p) => (
                      <SelectItem key={`${p.environmentId}:${p.id}`} value={p.title}>
                        {p.title}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
              <div>
                <label htmlFor="harness-inbox-notes" className="mb-1.5 block text-sm font-medium">
                  Notes
                </label>
                <Textarea
                  id="harness-inbox-notes"
                  rows={4}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Context or supporting links (optional)"
                />
              </div>
            </DialogPanel>
            <DialogFooter>
              <Button variant="outline" onClick={() => setComposeOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="default" disabled={busy || !title.trim()}>
                {coordinator && coordinatorSettings.autoEnrichInbox
                  ? `Save & send to ${coordinator.alias}`
                  : "Save to Inbox"}
              </Button>
            </DialogFooter>
          </form>
        </DialogPopup>
      </Dialog>
    </div>
  );

  if (mode === "page") {
    return (
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {panelContent}
        <HarnessPageSidePanel
          panelRef={INBOX_PANEL_REF}
          pathname="/inbox"
          widthStorageKey="t3code:inbox-panel-width"
        />
      </div>
    );
  }
  return panelContent;
}
