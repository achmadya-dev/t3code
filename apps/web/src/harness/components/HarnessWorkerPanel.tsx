/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CircleDotIcon,
  ExternalLinkIcon,
  FolderTreeIcon,
  GitBranchIcon,
  GitGraphIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import ChatMarkdown from "../../components/ChatMarkdown";
import { PullRequestGlyph } from "../../components/pullRequest/pullRequestIcons";
import { Button } from "../../components/ui/button";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { useOpenChangeRequestLink } from "../../lib/openPullRequestLink";
import {
  INBOX_PANEL_REF,
  ISSUES_PANEL_REF,
  KANBAN_PANEL_REF,
  PULL_REQUESTS_PANEL_REF,
} from "../../rightPanelStore";
import { useProjects, useQuietThreadShells, useThreadVisibleTurnItems } from "../../state/entities";
import {
  buildHandoffNote,
  buildWorkerQuickActionPrompt,
  buildWorkerReportToCoordinatorPrompt,
  decisionLockIdForMeta,
  sendMessageToCoordinator,
  settleWorkerThread,
  stopWorkerThreadSession,
  syncWorkerStatusTagsForMessage,
  type WorkerQuickAction,
} from "../coordinatorBridge";
import { resolveCoordinatorChildKeys } from "../coordinatorGrouping";
import {
  formatRelativeTime,
  formatShortTimestamp,
  useHarnessUsageSummary,
  useHarnessWorkers,
  WORKER_KIND_LABELS,
  WORKER_PHASE_LABELS,
} from "../harnessData";
import { openHarnessIssue, openHarnessPullRequest } from "../harnessLinks";
import { DEFAULT_COORDINATOR, useHarnessStore } from "../harnessStore";
import type { HarnessWorkerDecisionOption, HarnessWorkerKind, HarnessWorkerPhase } from "../types";
import { CopyValue, HarnessMessage, useMessageDraft } from "./HarnessMessage";

const PullRequestIcon = PullRequestGlyph.pullRequest;

export interface HarnessWorkerPanelProps {
  readonly threadRef: ScopedThreadRef;
  readonly visible: boolean;
  readonly mode?: "panel" | "modal";
  readonly panelThreadRef?: ScopedThreadRef | null | undefined;
  readonly onLinkOpened?: (() => void) | undefined;
  readonly showSwitcher?: boolean;
  readonly onSwitchThreadKey?: ((threadKey: string) => void) | undefined;
}

function isSentinelPanelRef(ref: ScopedThreadRef | null): boolean {
  return (
    ref !== null &&
    (ref.environmentId === INBOX_PANEL_REF.environmentId ||
      ref.environmentId === KANBAN_PANEL_REF.environmentId ||
      ref.environmentId === PULL_REQUESTS_PANEL_REF.environmentId ||
      ref.environmentId === ISSUES_PANEL_REF.environmentId)
  );
}

const tabs = { summary: "Summary", detail: "Details", history: "History" } as const;
const kinds: readonly HarnessWorkerKind[] = ["kode", "konten", "review", "tugas"];
const phases: readonly HarnessWorkerPhase[] = ["bikin", "review", "rilis", "riset"];

function AccountUsage() {
  const usage = useHarnessUsageSummary({ days: 7, enabled: true });
  return (
    <section className="harness-detail-card">
      <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        All threads usage
      </h3>
      {usage.hasUsageData ? (
        <dl className="harness-facts">
          <div>
            <dt>Today</dt>
            <dd>
              {usage.todayCostLabel} · {usage.todayTokensLabel} tokens
            </dd>
          </div>
          <div>
            <dt>7 days</dt>
            <dd>
              {usage.totalCostLabel} · {usage.totalTokensLabel} tokens
            </dd>
          </div>
        </dl>
      ) : (
        <p className="text-xs text-muted-foreground">
          {usage.isPending ? "Loading…" : "No usage data yet."}
        </p>
      )}
    </section>
  );
}

export default function HarnessWorkerPanel({
  threadRef,
  visible,
  mode = "panel",
  panelThreadRef,
  onLinkOpened,
  showSwitcher = false,
  onSwitchThreadKey,
}: HarnessWorkerPanelProps) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<keyof typeof tabs>("summary");
  const [sending, setSending] = useState(false);
  const [confirm, setConfirm] = useState<"done" | "drop" | null>(null);
  const [reportExpanded, setReportExpanded] = useState(false);
  const key = scopedThreadKey(threadRef);
  const message = useMessageDraft(key);
  const coordinator = useHarnessStore((s) => s.coordinator);
  const syncedChildKeys = useHarnessStore((s) => s.coordinatorChildKeys);
  const overrides = useHarnessStore((s) => s.coordinatorGroupOverrides);
  const setGroupOverride = useHarnessStore((s) => s.setCoordinatorGroupOverride);
  const openOverlay = useHarnessStore((s) => s.openOverlay);
  const setMeta = useHarnessStore((s) => s.setWorkerMeta);
  const shells = useQuietThreadShells();
  const projects = useProjects();
  const { allCards, workers, nowMs } = useHarnessWorkers();
  const card = allCards.find((item) => item.threadKey === key);
  const effectivePanelRef =
    mode === "panel" ? (panelThreadRef ?? threadRef) : (panelThreadRef ?? null);
  const markdownThreadRef =
    effectivePanelRef && !isSentinelPanelRef(effectivePanelRef) ? effectivePanelRef : undefined;
  const cardProjectId = card?.projectId ? ProjectId.make(card.projectId) : undefined;
  const openChangeRequestLink = useOpenChangeRequestLink(
    markdownThreadRef,
    effectivePanelRef ?? undefined,
    cardProjectId,
  );
  const items = useThreadVisibleTurnItems(visible && card ? threadRef : null);
  const brief = items.find((entry) => entry.item.type === "user_message")?.item;
  const latest = items.findLast(
    (entry) => entry.item.type === "assistant_message" && !entry.item.streaming,
  )?.item;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- extracts PHASE / DECISION / OPTIONS / NEXT tags from the inspected worker's latest completed reply into persisted harnessStore
  useEffect(() => {
    if (!visible || !card || !latest || latest.type !== "assistant_message") return;
    syncWorkerStatusTagsForMessage(
      key,
      latest.id,
      latest.text,
      DateTime.toEpochMillis(latest.updatedAt),
    );
  }, [card, key, latest, visible]);
  const alias = coordinator?.alias ?? DEFAULT_COORDINATOR;
  const groupedChildKeys = resolveCoordinatorChildKeys({
    coordinator,
    threads: shells,
    syncedChildKeys,
    overrides,
  });
  const isGroupedUnderCoordinator = groupedChildKeys.has(key);

  const project = card
    ? projects.find((p) => p.environmentId === card.ref.environmentId && p.id === card.projectId)
    : undefined;
  const markdownCwd = card?.worktreePath ?? project?.workspaceRoot ?? undefined;
  const reportText =
    latest?.type === "assistant_message" && latest.text.trim()
      ? latest.text
      : (card?.nextStepLine ?? "");
  const isLongReport = reportText.length > 900 || reportText.split("\n").length > 22;
  const statusTone = card?.isFailed
    ? "critical"
    : card?.column === "perlu-dijawab"
      ? "attention"
      : card?.isHandedToCoordinator
        ? "info"
        : card?.column === "dikerjain"
          ? "live"
          : "ink";

  const applyOptimisticHandoff = (summary: string) => {
    if (!card) return;
    const currentMeta = useHarnessStore.getState().workerMetaByThreadKey[card.threadKey];
    const now = new Date().toISOString();
    setMeta(card.threadKey, {
      decisionHandledForMessageId: decisionLockIdForMeta(currentMeta),
      handoffStatus: "applying",
      handoffNote: buildHandoffNote(alias, summary),
      handoffAt: now,
      handoffFromMessageId: currentMeta?.parsedFromMessageId ?? null,
      lastUserActionAt: now,
      dropped: false,
    });
  };

  const clearDecisionMeta = (opts?: { readonly dropped?: boolean }) => {
    if (!card) return;
    const currentMeta = useHarnessStore.getState().workerMetaByThreadKey[card.threadKey];
    const now = new Date().toISOString();
    setMeta(card.threadKey, {
      decisionHandledForMessageId: decisionLockIdForMeta(currentMeta),
      handoffStatus: null,
      handoffNote: null,
      handoffAt: null,
      handoffFromMessageId: null,
      lastUserActionAt: now,
      dropped: opts?.dropped ?? false,
    });
  };

  const send = async () => {
    if (!card || !message.value.trim() || sending) return;
    const outgoing = message.value;
    setSending(true);
    try {
      const result = await sendMessageToCoordinator(
        buildWorkerReportToCoordinatorPrompt(card, outgoing),
      );
      if (result.ok) {
        applyOptimisticHandoff(outgoing);
        message.setValue("");
      }
    } finally {
      setSending(false);
    }
  };

  const sendQuickOption = async (option: HarnessWorkerDecisionOption) => {
    if (!card || sending || !coordinator || card.isCoordinator) return;
    const summary = `${option.key}) ${option.label}`;
    setSending(true);
    try {
      const result = await sendMessageToCoordinator(
        buildWorkerQuickActionPrompt(card, "continue", summary),
      );
      if (result.ok) {
        applyOptimisticHandoff(summary);
        setConfirm(null);
      }
    } finally {
      setSending(false);
    }
  };

  const resolveWorker = async () => {
    if (!card || sending || card.isCoordinator) return;
    setSending(true);
    try {
      clearDecisionMeta({ dropped: false });
      setConfirm(null);
      await settleWorkerThread(card.ref);
    } finally {
      setSending(false);
    }
  };

  const runQuickAction = async (action: WorkerQuickAction) => {
    if (!card || sending || !coordinator || card.isCoordinator) return;
    if ((action === "done" || action === "drop") && confirm !== action) {
      setConfirm(action);
      return;
    }
    const noteText = message.value;
    setSending(true);
    try {
      const result = await sendMessageToCoordinator(
        buildWorkerQuickActionPrompt(card, action, noteText),
      );
      if (result.ok) {
        if (action === "continue") {
          applyOptimisticHandoff(noteText.trim() || card.decisionPrompt || "Continue");
        } else if (action === "done") {
          clearDecisionMeta({ dropped: false });
          await settleWorkerThread(card.ref);
        } else if (action === "drop") {
          clearDecisionMeta({ dropped: true });
          await stopWorkerThreadSession(card.ref);
          await settleWorkerThread(card.ref);
        }
        message.setValue("");
        setConfirm(null);
      }
    } finally {
      setSending(false);
    }
  };

  const historyTurns = items.slice(-24).toReversed();
  const repoCard = card ? (
    <section className="harness-detail-card">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Repository
        </h3>
        <Button
          variant="outline"
          size="xs"
          onClick={() => openOverlay("git-graph", { threadRef: card.ref })}
        >
          <GitGraphIcon />
          Git Graph
        </Button>
      </div>
      <dl className="harness-facts">
        <div>
          <dt>Branch</dt>
          <dd className="flex min-w-0 items-center justify-end gap-1.5 font-mono">
            <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{card.branch ?? "None yet"}</span>
          </dd>
          {card.branch ? <CopyValue label="branch" value={card.branch} /> : null}
        </div>
        {tab === "detail" && card.worktreePath ? (
          <div>
            <dt>Worktree</dt>
            <dd className="truncate font-mono">{card.worktreePath}</dd>
            <CopyValue label="worktree" value={card.worktreePath} />
          </div>
        ) : null}
        <div>
          <dt>Pull request</dt>
          <dd>
            {card.linkedPullRequest ? (
              <span className="inline-flex items-center justify-end gap-1">
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                  onClick={() => {
                    if (mode === "modal") onLinkOpened?.();
                    openHarnessPullRequest(navigate, card.linkedPullRequest!, effectivePanelRef);
                  }}
                >
                  <PullRequestIcon className="size-3.5" />
                  <span>{card.linkedPullRequest.label}</span>
                </button>
                <a
                  href={card.linkedPullRequest.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Open PR in browser"
                  className="inline-flex items-center text-muted-foreground hover:text-foreground"
                >
                  <ExternalLinkIcon className="size-3" />
                </a>
              </span>
            ) : card.linkedPullRequestUrl ? (
              <a
                href={card.linkedPullRequestUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline"
                onClick={(event) => {
                  if (
                    openChangeRequestLink(
                      event,
                      card.linkedPullRequestUrl!,
                      undefined,
                      card.ref.environmentId,
                    ) &&
                    mode === "modal"
                  ) {
                    onLinkOpened?.();
                  }
                }}
              >
                {card.linkedPullRequestLabel || "Open PR"}
                <ExternalLinkIcon className="size-3" />
              </a>
            ) : (
              card.linkedPullRequestLabel || "None yet"
            )}
          </dd>
        </div>
        <div>
          <dt>Linked issues</dt>
          <dd>
            {card.linkedIssues && card.linkedIssues.length > 0 ? (
              <span className="flex flex-wrap justify-end gap-1">
                {card.linkedIssues.map((issue) => (
                  <SharedTooltipTrigger
                    key={`${issue.tracker}:${issue.scope}:${issue.key}`}
                    label={issue.title}
                    disabled={!issue.title}
                    render={
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded border border-border/70 px-1.5 py-0.5 text-2xs text-primary hover:bg-secondary"
                        onClick={() => {
                          if (mode === "modal") onLinkOpened?.();
                          openHarnessIssue(navigate, issue, effectivePanelRef);
                        }}
                      />
                    }
                  >
                    <CircleDotIcon className="size-3" />
                    <span>{issue.displayKey}</span>
                  </SharedTooltipTrigger>
                ))}
              </span>
            ) : (
              "None"
            )}
          </dd>
        </div>
      </dl>
    </section>
  ) : null;
  const groupCard =
    card && coordinator && !card.isCoordinator ? (
      <section className="harness-detail-card flex flex-wrap items-center gap-1.5">
        <Button
          variant="outline"
          size="xs"
          onClick={() => setGroupOverride(key, isGroupedUnderCoordinator ? "ungrouped" : "grouped")}
        >
          <FolderTreeIcon />
          {isGroupedUnderCoordinator ? `Ungroup from ${alias}` : `Group under ${alias}`}
        </Button>
      </section>
    ) : null;

  return (
    <div className="harness-ui harness-panel flex min-h-0 flex-1 flex-col" lang="en">
      <div className="harness-panel-header gap-2" data-stack="true">
        {showSwitcher && card && !card.isCoordinator && workers.length > 1 ? (
          <Select
            value={card.threadKey}
            disabled={sending}
            onValueChange={(nextKey) => {
              if (!nextKey) return;
              onSwitchThreadKey?.(nextKey);
              setConfirm(null);
              setReportExpanded(false);
            }}
          >
            <SelectTrigger size="sm" aria-label="Switch worker thread">
              <SelectValue>
                {card.projectName} · {card.title}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              {workers.map((w) => (
                <SelectItem key={w.threadKey} value={w.threadKey}>
                  {w.projectName} · {w.title}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : null}
        <div className="min-w-0">
          <h2 className="line-clamp-2 text-base font-semibold tracking-tight">
            {card?.title || "Thread detail"}
          </h2>
          {card ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <span className="harness-status-pill" data-tone={statusTone}>
                {card.statusLabel}
              </span>
              <span className="harness-count">{card.projectName}</span>
              <span>{formatRelativeTime(card.updatedAt, nowMs)}</span>
              {card.isCoordinator ? (
                <span className="harness-count" data-tone="ink">
                  Coordinator
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {!card ? (
        <div className="harness-empty">
          <p>Details will appear once this thread connects.</p>
        </div>
      ) : (
        <>
          <div className="harness-filters harness-scroll" aria-label="Thread detail sections">
            <ToggleGroup
              aria-label="Thread detail sections"
              variant="segmented"
              value={[tab]}
              onValueChange={(next) => {
                const value = next[0] as keyof typeof tabs | undefined;
                if (value && value in tabs) setTab(value);
              }}
            >
              {(Object.keys(tabs) as (keyof typeof tabs)[]).map((id) => (
                <Toggle key={id} value={id}>
                  {tabs[id]}
                </Toggle>
              ))}
            </ToggleGroup>
          </div>

          <div
            key={`${key}:${tab}`}
            className="harness-scroll min-h-0 flex-1 space-y-3 overflow-y-auto p-3"
          >
            {tab === "summary" ? (
              <div className="harness-worker-grid">
                <div className="min-w-0 space-y-3">
                  {card.decisionPrompt || card.isFailed ? (
                    <div
                      className="harness-callout"
                      data-tone={card.isFailed ? "critical" : "attention"}
                    >
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <strong className="block text-xs tracking-wide uppercase">
                          {card.isFailed ? "Attention required" : "Decision requested"}
                        </strong>
                        {!card.isFailed && !card.isCoordinator ? (
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={sending}
                            onClick={() => void resolveWorker()}
                          >
                            <CheckIcon />
                            Resolve
                          </Button>
                        ) : null}
                      </div>
                      <p className="text-sm leading-relaxed">
                        {card.decisionPrompt || card.nextStepLine}
                      </p>
                      {!card.isFailed &&
                      !card.isCoordinator &&
                      coordinator &&
                      card.decisionOptions.length > 0 ? (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {card.decisionOptions.map((option) => (
                            <Button
                              key={option.key}
                              variant="outline"
                              size="xs"
                              disabled={sending}
                              onClick={() => void sendQuickOption(option)}
                            >
                              {option.key}) {option.label}
                            </Button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : card.isHandedToCoordinator ? (
                    <div className="harness-callout" data-tone="info" role="status">
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <strong className="block text-xs tracking-wide uppercase">
                          Handed to {alias} · applying your decision
                        </strong>
                        {!card.isCoordinator ? (
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={sending}
                            onClick={() => void resolveWorker()}
                          >
                            <CheckIcon />
                            Mark done
                          </Button>
                        ) : null}
                      </div>
                      <p className="text-sm leading-relaxed">{card.nextStepLine}</p>
                    </div>
                  ) : null}

                  <section className="harness-detail-card">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        Latest report
                      </h3>
                      {latest?.updatedAt ? (
                        <time className="text-xs text-muted-foreground">
                          {formatShortTimestamp(latest.updatedAt)}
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
                        text={reportText}
                        cwd={markdownCwd}
                        environmentId={card.ref.environmentId}
                        projectId={cardProjectId}
                        threadRef={markdownThreadRef}
                        pullRequestPanelRef={effectivePanelRef ?? undefined}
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
                        onClick={() => setReportExpanded((v) => !v)}
                      >
                        {reportExpanded ? <ChevronUpIcon /> : <ChevronDownIcon />}
                        {reportExpanded ? "Show less" : "Show full report"}
                      </Button>
                    ) : null}
                  </section>

                  {brief?.type === "user_message" && brief.text.trim() ? (
                    <section className="harness-detail-card">
                      <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        Initial request
                      </h3>
                      <div className="harness-markdown-body text-muted-foreground">
                        <ChatMarkdown
                          text={brief.text}
                          cwd={markdownCwd}
                          environmentId={card.ref.environmentId}
                          projectId={cardProjectId}
                          threadRef={markdownThreadRef}
                          pullRequestPanelRef={effectivePanelRef ?? undefined}
                          isStreaming={false}
                          headingLevelOffset={3}
                        />
                      </div>
                    </section>
                  ) : null}
                </div>
                <div className="min-w-0 space-y-3">
                  {repoCard}
                  {groupCard}
                </div>
              </div>
            ) : null}

            {tab === "detail" ? (
              <div className="harness-worker-grid">
                <div className="min-w-0 space-y-3">
                  <section className="harness-detail-card">
                    <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Session
                    </h3>
                    <dl className="harness-facts">
                      <div>
                        <dt>Session ID</dt>
                        <dd className="truncate font-mono">{card.ref.threadId}</dd>
                        <CopyValue label="Session ID" value={card.ref.threadId} />
                      </div>
                      <div>
                        <dt>Provider</dt>
                        <dd>{card.providerName}</dd>
                      </div>
                      <div>
                        <dt>Model</dt>
                        <dd>{card.modelName || "Default"}</dd>
                      </div>
                      <div>
                        <dt>Activity</dt>
                        <dd>
                          {card.itemCount} {card.itemCount === 1 ? "item" : "items"}
                        </dd>
                      </div>
                      <div>
                        <dt>Started</dt>
                        <dd>{formatShortTimestamp(card.createdAt)}</dd>
                      </div>
                    </dl>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <div>
                        <span className="mb-1 block text-xs font-medium text-muted-foreground">
                          Kind
                        </span>
                        <Select
                          value={card.kind}
                          onValueChange={(value) => {
                            if (value) setMeta(key, { kind: value as HarnessWorkerKind });
                          }}
                        >
                          <SelectTrigger size="sm" aria-label="Kind">
                            <SelectValue>{WORKER_KIND_LABELS[card.kind]}</SelectValue>
                          </SelectTrigger>
                          <SelectPopup alignItemWithTrigger={false}>
                            {kinds.map((kind) => (
                              <SelectItem key={kind} value={kind}>
                                {WORKER_KIND_LABELS[kind]}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                      </div>
                      <div>
                        <span className="mb-1 block text-xs font-medium text-muted-foreground">
                          Phase
                        </span>
                        <Select
                          value={card.phase}
                          onValueChange={(value) => {
                            if (value) setMeta(key, { phase: value as HarnessWorkerPhase });
                          }}
                        >
                          <SelectTrigger size="sm" aria-label="Phase">
                            <SelectValue>{WORKER_PHASE_LABELS[card.phase]}</SelectValue>
                          </SelectTrigger>
                          <SelectPopup alignItemWithTrigger={false}>
                            {phases.map((phase) => (
                              <SelectItem key={phase} value={phase}>
                                {WORKER_PHASE_LABELS[phase]}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                      </div>
                    </div>
                  </section>
                  {groupCard}
                </div>
                <div className="min-w-0 space-y-3">
                  {repoCard}
                  {visible ? <AccountUsage /> : null}
                </div>
              </div>
            ) : null}

            {tab === "history" ? (
              <div className="space-y-2">
                {historyTurns.length === 0 ? (
                  <p className="harness-detail-card text-sm text-muted-foreground">
                    No history loaded yet. Open the thread to load older messages.
                  </p>
                ) : null}
                {historyTurns.map(({ item }) => {
                  const role =
                    item.type === "user_message"
                      ? "You"
                      : item.type === "assistant_message"
                        ? card.isCoordinator
                          ? alias
                          : "Worker"
                        : item.type.replaceAll("_", " ");
                  const roleTone =
                    item.type === "user_message"
                      ? "ink"
                      : item.type === "assistant_message"
                        ? "live"
                        : undefined;
                  return (
                    <article key={item.id} className="harness-detail-card">
                      <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium capitalize" data-tone={roleTone}>
                          {role}
                        </span>
                        <time className="shrink-0 text-muted-foreground">
                          {formatShortTimestamp(item.updatedAt)}
                        </time>
                      </div>
                      {(item.type === "user_message" || item.type === "assistant_message") &&
                      item.text.trim() ? (
                        <div className="harness-markdown-body">
                          <ChatMarkdown
                            text={item.text}
                            cwd={markdownCwd}
                            environmentId={card.ref.environmentId}
                            projectId={cardProjectId}
                            threadRef={markdownThreadRef}
                            pullRequestPanelRef={effectivePanelRef ?? undefined}
                            isStreaming={false}
                            headingLevelOffset={4}
                          />
                        </div>
                      ) : null}
                    </article>
                  );
                })}
                {groupCard}
              </div>
            ) : null}
          </div>

          {!card.isCoordinator ? (
            <div className="harness-footer">
              {coordinator ? (
                <div className="mb-2 flex flex-wrap items-center gap-1.5">
                  {confirm ? (
                    <>
                      <span className="text-xs">
                        {confirm === "drop" ? "Request stop for" : "Request completion for"} this
                        task via {alias}?
                      </span>
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={sending}
                        onClick={() => setConfirm(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        variant={confirm === "drop" ? "destructive" : "default"}
                        size="xs"
                        disabled={sending}
                        onClick={() => void runQuickAction(confirm)}
                      >
                        Send request
                      </Button>
                    </>
                  ) : (
                    <>
                      <span className="me-1 text-xs text-muted-foreground">Ask {alias}</span>
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={sending}
                        onClick={() => void runQuickAction("continue")}
                      >
                        Continue
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={sending}
                        onClick={() => void runQuickAction("summarize")}
                      >
                        Summarize
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={sending}
                        onClick={() => void runQuickAction("done")}
                      >
                        Complete
                      </Button>
                      <Button
                        variant="destructive-outline"
                        size="xs"
                        disabled={sending}
                        onClick={() => void runQuickAction("drop")}
                      >
                        Stop
                      </Button>
                    </>
                  )}
                </div>
              ) : null}
              {!confirm ? (
                <HarnessMessage
                  {...message}
                  busy={sending}
                  onSend={() => void send()}
                  placeholder={
                    mode === "modal" ? `Write to ${alias} or add a decision…` : `Write to ${alias}…`
                  }
                />
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
