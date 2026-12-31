/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { resolveLatestMergeBackRun } from "@t3tools/client-runtime/state/thread-workflows";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { isWebUrl } from "@t3tools/shared/url";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronRightIcon,
  CircleDotIcon,
  InboxIcon,
  MessageSquareIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useRef, useState } from "react";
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
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { isElectron } from "../../env";
import { Input } from "../../components/ui/input";
import { Kbd } from "../../components/ui/kbd";
import { Spinner } from "../../components/ui/spinner";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { useRightPanelStore } from "../../rightPanelStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useProjects, useQuietThreadShell, useThreadOutline } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { buildThreadRouteParams } from "../../threadRoutes";
import {
  buildHandoffNote,
  buildInboxEnrichPrompt,
  buildInboxOptionPrompt,
  decisionLockIdForMeta,
  mergeInboxSideChatToCoordinator,
  sendInboxMessageToCoordinator,
  sendMessageToCoordinator,
} from "../coordinatorBridge";
import {
  formatRelativeTime,
  formatShortTimestamp,
  useHarnessSourceControlSummary,
  useUnifiedInbox,
} from "../harnessData";
import { openHarnessIssue, openHarnessPullRequest } from "../harnessLinks";
import { DEFAULT_COORDINATOR, useHarnessStore } from "../harnessStore";
import type { HarnessInboxItem, HarnessInboxOption, UnifiedInboxEntry } from "../types";
import { HarnessMessage, useMessageDraft } from "./HarnessMessage";

const PullRequestIcon = PullRequestGlyph.pullRequest;
const NO_PROJECT_SENTINEL = "__none__";

function isWaitingEntry(entry: UnifiedInboxEntry): boolean {
  return entry.source !== "custom" || (entry.category === "decision" && !entry.chosenOptionKey);
}

function badgeLabel(entry: UnifiedInboxEntry): string {
  if (entry.status === "enriching") return "Enriching…";
  if (entry.source === "approval") return "Approval";
  if (entry.source === "workflow") return "Workflow";
  if (entry.source === "custom" && entry.chosenOptionKey) return "Sent";
  if (entry.category === "decision" || entry.source !== "custom") return "Decision";
  return "Task";
}

export interface HarnessInboxPanelProps {
  readonly mode?: "panel" | "page" | undefined;
}

export function HarnessInboxPanel({ mode = "panel" }: HarnessInboxPanelProps) {
  const navigate = useNavigate();
  const selectedKey = useHarnessStore((s) => s.selectedInboxKey);
  const select = useHarnessStore((s) => s.setSelectedInboxKey);
  const add = useHarnessStore((s) => s.addInboxItem);
  const update = useHarnessStore((s) => s.updateInboxItem);
  const done = useHarnessStore((s) => s.markInboxDone);
  const openSpawnWorker = useHarnessStore((s) => s.openSpawnWorker);
  const coordinator = useHarnessStore((s) => s.coordinator);
  const coordinatorSettings = useHarnessStore((s) => s.coordinatorSettings);
  const maxWorkers = useHarnessStore((s) => s.maxWorkers);
  const projects = useProjects();
  const {
    entries,
    workerData: { nowMs },
  } = useUnifiedInbox({ enabled: true });
  const source = useHarnessSourceControlSummary({ enabled: true });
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
  const inFlightChoiceIdsRef = useRef<Set<string>>(new Set());
  const inFlightEnrichIdsRef = useRef<Set<string>>(new Set());

  const waitingEntries = entries.filter(isWaitingEntry);
  const taskEntries = entries.filter((entry) => !isWaitingEntry(entry));
  const orderedEntries = [...waitingEntries, ...taskEntries];
  const active = orderedEntries.find((e) => e.key === selectedKey) ?? orderedEntries[0];
  const message = useMessageDraft(active?.key ?? "");
  const reason = useMessageDraft(active?.key ?? "");
  const selectedItem = useHarnessStore((s) =>
    active?.source === "custom" ? s.inboxItems.find((item) => item.id === active.id) : undefined,
  );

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

  const enrich = async (item: HarnessInboxItem) => {
    if (!coordinator || busy || inFlightEnrichIdsRef.current.has(item.id)) return;
    inFlightEnrichIdsRef.current.add(item.id);
    setBusy(true);
    update(item.id, { status: "enriching" });
    try {
      const result = await sendInboxMessageToCoordinator(item, buildInboxEnrichPrompt(item), {
        successTitle: `Sent to ${coordinator.alias}`,
      });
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
          setShowDetail(false);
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
          select(null);
          setShowDetail(false);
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
          select(null);
          setShowDetail(false);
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

  const renderEntryRow = (entry: UnifiedInboxEntry) => {
    const waiting = isWaitingEntry(entry);
    const isSent = entry.source === "custom" && Boolean(entry.chosenOptionKey);
    const tone =
      entry.status === "enriching"
        ? undefined
        : isSent
          ? "live"
          : entry.urgency === "urgent" || waiting
            ? "attention"
            : undefined;
    return (
      <button
        key={entry.key}
        type="button"
        className="harness-choice"
        aria-pressed={active?.key === entry.key}
        onClick={() => {
          select(entry.key);
          setShowDetail(true);
        }}
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-1 text-xs text-muted-foreground">
            <span data-tone={tone}>{badgeLabel(entry)}</span>
            <span>{formatRelativeTime(entry.updatedAt, nowMs)}</span>
          </span>
          <span className="my-1 line-clamp-2 font-medium">{entry.title}</span>
          <span className="block truncate text-xs text-muted-foreground">{entry.originLabel}</span>
        </span>
      </button>
    );
  };

  return (
    <div className="harness-ui harness-panel flex min-h-0 flex-1 flex-col" lang="en">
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
          <div className="flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
            <Button variant="default" size="xs" onClick={() => setComposeOpen(true)}>
              <PlusIcon />
              New
            </Button>
          </div>
        </WorkspacePageHeader>
      ) : (
        <div className="harness-panel-header justify-between">
          <div className="flex min-w-0 items-center gap-2">
            <InboxIcon className="harness-ink size-4 shrink-0" />
            <h2 className="truncate text-sm font-semibold">Inbox</h2>
            {entries.length > 0 ? <span className="harness-count">{entries.length}</span> : null}
          </div>
          <Button variant="default" size="xs" onClick={() => setComposeOpen(true)}>
            <PlusIcon />
            New
          </Button>
        </div>
      )}

      <div className="harness-inbox-global-bar" aria-label="All repositories">
        <span className="text-xs font-medium text-muted-foreground">All repos</span>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="xs"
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
          >
            <PullRequestIcon />
            <span>PRs</span>
            {source.reviewPrCount > 0 ? (
              <span className="harness-count">{source.reviewPrCount}</span>
            ) : null}
            {source.stalePrCount > 0 ? (
              <span className="harness-count" data-tone="attention">
                {source.stalePrCount} 30d+
              </span>
            ) : null}
          </Button>
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              void navigate({
                to: "/issues",
                search: {
                  ...readIssueListPreferences(),
                  hideProjects: undefined,
                },
              });
            }}
          >
            <CircleDotIcon />
            <span>Issues</span>
            {source.openIssueCount > 0 ? (
              <span className="harness-count">{source.openIssueCount}</span>
            ) : null}
            {source.staleIssueCount > 0 ? (
              <span className="harness-count" data-tone="attention">
                {source.staleIssueCount} 30d+
              </span>
            ) : null}
          </Button>
        </div>
      </div>

      {active ? (
        <div className="harness-inbox" data-detail={showDetail && active.key === selectedKey}>
          <div className="harness-inbox-list harness-scroll space-y-3">
            {waitingEntries.length > 0 ? (
              <section className="space-y-1" aria-label="Waiting on you">
                <div className="flex items-center justify-between px-2 pt-1 text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
                  <span>Waiting on you</span>
                  <span className="harness-count" data-tone="attention">
                    {waitingEntries.length}
                  </span>
                </div>
                {waitingEntries.map(renderEntryRow)}
              </section>
            ) : null}
            {taskEntries.length > 0 ? (
              <section className="space-y-1" aria-label="Tasks">
                <div className="flex items-center justify-between px-2 pt-1 text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
                  <span>Tasks</span>
                  <span className="harness-count">{taskEntries.length}</span>
                </div>
                {taskEntries.map(renderEntryRow)}
              </section>
            ) : null}
          </div>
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
              <div>
                <h3 className="text-lg font-semibold tracking-tight">{active.title}</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  {active.originLabel} · {formatShortTimestamp(active.updatedAt)}
                </p>
              </div>
              {active.ask && active.ask !== active.title && (
                <p className="harness-callout">{active.ask}</p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {active.threadRef && (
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
                    Open thread{active.source !== "custom" ? " & respond" : ""}
                    <ArrowUpRightIcon />
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const briefParts = [
                      active.ask && active.ask !== active.title ? active.ask : "",
                      active.context && active.context !== active.ask ? active.context : "",
                    ].filter(Boolean);
                    openSpawnWorker({
                      title: active.title,
                      brief: briefParts.join("\n\n") || active.title,
                      ...(selectedItem?.projectName
                        ? { projectName: selectedItem.projectName }
                        : {}),
                      ...(selectedItem ? { inboxItemId: selectedItem.id } : {}),
                      sourceLabel: `Inbox · ${active.originLabel}`,
                      ...(active.links[0]?.url ? { url: active.links[0].url } : {}),
                    });
                  }}
                >
                  <PlayIcon />
                  Spawn worker
                </Button>
              </div>
              {active.context && active.context !== active.ask && (
                <p className="whitespace-pre-wrap leading-relaxed">{active.context}</p>
              )}
              {active.status === "enriching" && (
                <p className="text-xs text-muted-foreground" role="status">
                  Waiting for suggestions from coordinator…
                </p>
              )}
              {selectedItem && coordinator && !selectedItem.options.length && (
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
              )}
              {active.linkedPullRequest || (active.linkedIssues?.length ?? 0) > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  {active.linkedPullRequest ? (
                    <div className="inline-flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => openHarnessPullRequest(navigate, active.linkedPullRequest!)}
                      >
                        <PullRequestIcon />
                        <span>PR {active.linkedPullRequest.label}</span>
                      </Button>
                      {isWebUrl(active.linkedPullRequest.url) ? (
                        <a
                          href={active.linkedPullRequest.url}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Open PR ${active.linkedPullRequest.label} in browser`}
                          className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
                        >
                          <ArrowUpRightIcon className="size-3.5" />
                        </a>
                      ) : null}
                    </div>
                  ) : null}
                  {active.linkedIssues?.map((issue) => (
                    <Button
                      key={`${issue.tracker}:${issue.scope}:${issue.key}`}
                      variant="outline"
                      size="xs"
                      onClick={() => openHarnessIssue(navigate, issue)}
                    >
                      <CircleDotIcon />
                      <span className="max-w-64 truncate">
                        {issue.displayKey} · {issue.title}
                      </span>
                    </Button>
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
              {active.options.length > 0 && (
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
                  {active.options.some((option) => option.requireReason) && (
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
                  )}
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
                          {opt.requireReason && (
                            <span className="block text-xs" data-tone="attention">
                              Reason required
                            </span>
                          )}
                          {opt.description && (
                            <span className="mt-1 block text-xs text-muted-foreground">
                              {opt.description}
                            </span>
                          )}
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
              )}
              {active.history.length > 0 && (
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
              )}
            </div>
            <div className="harness-footer">
              <HarnessMessage
                {...message}
                busy={busy}
                onSend={() => void reply()}
                leadingActions={
                  selectedItem ? (
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={busy}
                      onClick={() => {
                        done(active.id);
                        select(null);
                        setShowDetail(false);
                      }}
                    >
                      <CheckIcon />
                      Mark done
                    </Button>
                  ) : undefined
                }
              />
            </div>
          </div>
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
}

export default HarnessInboxPanel;
