/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { readWorkflowQuestion } from "@t3tools/client-runtime/workflows";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { IssueListEntry } from "@t3tools/contracts/issue";
import type { PullRequestListEntry } from "@t3tools/contracts/pullRequest";
import type { UsageSummaryInput } from "@t3tools/contracts/usage";
import type { WorkflowRunsSnapshot } from "@t3tools/contracts/workflow";
import { formatCount, formatTokens, formatUsd, makeWindow } from "@t3tools/shared/usageFormat";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { useComposerDraftStore } from "../composerDraftStore";
import { useNowMinute } from "../hooks/useNowMinute";
import {
  useDelegatedUnderParent,
  useProjects,
  useQuietThreadShells,
  useServerConfigs,
} from "../state/entities";
import { useIssueList, type IssueListTarget } from "../state/issues";
import { environmentPresentations } from "../state/presentation";
import { linkedThreadPullRequestReference, usePullRequestList } from "../state/pullRequests";
import { serverEnvironment } from "../state/server";
import { useUsage } from "../state/usage";
import { isParsedDecisionActive, parseWorkerStatusTags } from "./coordinatorBridge";
import { DEFAULT_COORDINATOR, useHarnessStore } from "./harnessStore";
import type {
  HarnessInboxItem,
  HarnessIssueRef,
  HarnessKanbanColumn,
  HarnessPullRequestRef,
  HarnessSummaryDailyPoint,
  HarnessSummaryData,
  HarnessSummaryRankItem,
  HarnessWorkerCard,
  HarnessWorkerKind,
  HarnessWorkerMeta,
  HarnessWorkerPhase,
  UnifiedInboxBucket,
  UnifiedInboxEntry,
  UnifiedInboxFilter,
} from "./types";

const dayFormatter = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

export const WORKER_KIND_LABELS: Record<HarnessWorkerKind, string> = {
  kode: "Code",
  konten: "Content",
  review: "Review",
  tugas: "Task",
};

export const WORKER_PHASE_LABELS: Record<HarnessWorkerPhase, string> = {
  bikin: "Build",
  review: "Review",
  rilis: "Release",
  riset: "Research",
};

// minuteTick returns UTC without the suffix. Restore it before converting to local dates.
function useHarnessNow() {
  return Date.parse(`${useNowMinute()}:00.000Z`);
}

/** A discarded draft must never leave a dead link in the sidebar. */
export function useCoordinatorDraft() {
  const draft = useHarnessStore((state) => state.coordinatorDraft);
  return useComposerDraftStore((state) => {
    if (!draft) return null;
    const session = state.getDraftSession(draft.draftId);
    return session?.threadId === draft.threadId && session.environmentId === draft.environmentId
      ? draft
      : null;
  });
}

export function getGreeting(hour: number): string {
  if (hour >= 4 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 17) return "Good afternoon";
  if (hour >= 17 && hour < 22) return "Good evening";
  return "Late night";
}

export function formatRelativeTime(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return "-";
  const timeMs = Date.parse(iso);
  if (!Number.isFinite(timeMs)) return "-";
  const diffSec = Math.max(0, Math.floor((nowMs - timeMs) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}h`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay}d`;
  const diffMonth = Math.floor(diffDay / 30);
  return `${diffMonth}mo`;
}

export function formatShortTimestamp(value: string | DateTime.Utc | null | undefined): string {
  if (!value) return "-";
  const iso = typeof value === "string" ? value : DateTime.formatIso(value);
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "-";
  const day = dayFormatter.format(date);
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${day} · ${hour}:${minute}`;
}

export function isHarnessThreadSettled(shell: {
  readonly settledOverride?: "active" | "settled" | null;
  readonly settledAt: string | null;
}): boolean {
  return (
    shell.settledOverride === "settled" ||
    (shell.settledAt !== null && shell.settledOverride !== "active")
  );
}

export function isActionableProposedPlan(shell: {
  readonly hasActionableProposedPlan: boolean;
  readonly interactionMode?: string | null;
  readonly settledOverride?: "active" | "settled" | null;
  readonly settledAt: string | null;
}): boolean {
  return (
    shell.hasActionableProposedPlan &&
    shell.interactionMode === "plan" &&
    !isHarnessThreadSettled(shell)
  );
}

export interface ClassifyWorkerInput {
  readonly runtimeStatus: string;
  readonly hasPendingApprovals: boolean;
  readonly hasPendingUserInput: boolean;
  readonly hasActionableProposedPlan: boolean;
  readonly isSettled: boolean;
  readonly hasDecisionTag: boolean;
  readonly isHandedToCoordinator?: boolean | undefined;
  readonly dropped?: boolean | undefined;
  readonly hasRun: boolean;
}

export function classifyWorkerColumn(input: ClassifyWorkerInput): HarnessKanbanColumn {
  if (
    input.hasPendingApprovals ||
    input.hasPendingUserInput ||
    (!input.isSettled &&
      (input.hasActionableProposedPlan ||
        input.hasDecisionTag ||
        (input.runtimeStatus === "waiting" && !input.isHandedToCoordinator)))
  ) {
    return "perlu-dijawab";
  }
  if (
    input.runtimeStatus === "queued" ||
    input.runtimeStatus === "preparing" ||
    input.runtimeStatus === "starting"
  ) {
    return "antre";
  }
  if (
    input.runtimeStatus === "running" ||
    (input.isHandedToCoordinator && !input.isSettled && input.runtimeStatus !== "failed")
  ) {
    return "dikerjain";
  }
  if (input.dropped || input.isSettled || input.runtimeStatus === "completed") {
    return "selesai";
  }
  return input.hasRun ? "selesai" : "antre";
}

export function inferWorkerKindAndPhase(
  title: string,
  branch: string | null,
  override?: HarnessWorkerMeta,
  parsedPhase?: HarnessWorkerPhase | null,
): { readonly kind: HarnessWorkerKind; readonly phase: HarnessWorkerPhase } {
  const haystack = `${title} ${branch ?? ""}`.toLowerCase();
  const inferredKind: HarnessWorkerKind = /\b(review|pr|audit|check)\b/.test(haystack)
    ? "review"
    : /\b(konten|content|video|script|blog|slide|doc|docs|readme)\b/.test(haystack)
      ? "konten"
      : /\b(feat|fix|bug|refactor|api|backend|frontend|ui|db|test|chore|build|migrat)\b/.test(
            haystack,
          )
        ? "kode"
        : "tugas";
  const inferredPhase: HarnessWorkerPhase = /\b(release|deploy|ship|merge|publish)\b/.test(haystack)
    ? "rilis"
    : /\b(review|pr|audit|check)\b/.test(haystack)
      ? "review"
      : /\b(research|explore|learn|analyze|investigate|study)\b/.test(haystack)
        ? "riset"
        : "bikin";
  return {
    kind: override?.kind ?? inferredKind,
    phase: override?.phase ?? parsedPhase ?? inferredPhase,
  };
}

function statusLabelForColumn(
  column: HarnessKanbanColumn,
  runtimeStatus: string,
  hasPendingApprovals: boolean,
  hasPendingUserInput: boolean,
  isFailed: boolean,
  isHandedToCoordinator: boolean,
): string {
  if (hasPendingApprovals) return "Needs approval";
  if (hasPendingUserInput) return "Needs reply";
  if (isFailed) return "Failed";
  if (column === "perlu-dijawab") return "Needs review";
  if (isHandedToCoordinator) return "Applying";
  if (runtimeStatus === "running") return "Running";
  if (column === "antre") return "Queued";
  if (runtimeStatus === "interrupted" || runtimeStatus === "cancelled") return "Stopped";
  return "Done";
}

export function resolveHarnessPullRequestRef(input: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly environmentId: EnvironmentId;
  readonly threadProjectId: ProjectId | null;
  readonly linkedPr: {
    readonly projectId?: ProjectId | undefined;
    readonly repository: string;
    readonly number: number;
    readonly url: string;
  };
  readonly hostHint?: string | undefined;
}): HarnessPullRequestRef | null {
  const parsedLink = sourceControlClients.parseChangeRequestUrl(input.linkedPr.url)?.link;
  const resolvedHost = input.hostHint ?? parsedLink?.authority ?? parsedLink?.host;
  const fallbackProjectId = input.linkedPr.projectId ?? input.threadProjectId;
  const matchedRef =
    resolvedHost !== undefined
      ? linkedThreadPullRequestReference(input.projects, input.environmentId, fallbackProjectId, {
          host: resolvedHost,
          repository: input.linkedPr.repository,
          number: input.linkedPr.number,
        })
      : null;
  const resolvedProjectId = matchedRef?.projectId ?? fallbackProjectId;
  if (resolvedProjectId === null) return null;
  return {
    environmentId: input.environmentId,
    projectId: resolvedProjectId,
    ...(resolvedHost ? { host: resolvedHost } : {}),
    repository: input.linkedPr.repository,
    number: input.linkedPr.number,
    url: input.linkedPr.url,
    label: `#${input.linkedPr.number}`,
  };
}

export function useHarnessWorkers() {
  const nowMs = useHarnessNow();
  const shells = filterVisibleThreadListThreads(useQuietThreadShells(), {
    delegatedUnderParent: useDelegatedUnderParent(),
  });
  const projects = useProjects();
  const coordinator = useHarnessStore((state) => state.coordinator);
  const workerMetaByThreadKey = useHarnessStore((state) => state.workerMetaByThreadKey);
  const maxWorkers = useHarnessStore((state) => state.maxWorkers);
  const staleWorkerHours = useHarnessStore((state) => state.coordinatorSettings.staleWorkerHours);

  const projectNameByKey = new Map<string, string>();
  for (const project of projects) {
    projectNameByKey.set(`${project.environmentId}:${project.id}`, project.title);
  }

  const coordinatorAlias = coordinator?.alias ?? DEFAULT_COORDINATOR;
  const allCards: HarnessWorkerCard[] = [];
  for (const shell of shells) {
    if (shell.archivedAt !== null || shell.deletedAt !== null) continue;
    const ref = { environmentId: shell.environmentId, threadId: shell.id };
    const key = scopedThreadKey(ref);
    const isCoordinator = coordinator?.threadKey === key;
    const meta = workerMetaByThreadKey[key];
    const runtimeStatus =
      shell.remoteWorking ||
      (isThreadWorking(shell) &&
        (shell.runtime?.status === "idle" || shell.runtime?.status === "waiting"))
        ? "running"
        : (shell.runtime?.status ?? shell.latestRun?.status ?? "idle");
    const isSettled = isHarnessThreadSettled(shell);
    const isFailed = runtimeStatus === "failed";
    const pendingSubagentRequest = shell.pendingSubagentRequest ?? null;
    const hasPendingApprovals = shell.hasPendingApprovals || pendingSubagentRequest === "approval";
    const hasPendingUserInput =
      shell.hasPendingUserInput || pendingSubagentRequest === "user_input";
    const hasActionableProposedPlan = isActionableProposedPlan(shell);
    const noteParsed = meta?.note ? parseWorkerStatusTags(meta.note) : null;
    const parsedPhase = meta?.parsedPhase ?? noteParsed?.phase ?? null;
    const parsedDecision = meta?.parsedDecision ?? noteParsed?.decision ?? null;
    const hasActiveDecision = isParsedDecisionActive(parsedDecision, meta);
    const activeParsedDecision = hasActiveDecision ? parsedDecision : null;
    const parsedOptions = meta?.parsedOptions ?? noteParsed?.options ?? [];
    const decisionOptions = hasActiveDecision ? parsedOptions : [];
    const parsedNextStep = meta?.parsedNextStep ?? noteParsed?.nextStep ?? null;
    const isHandedToCoordinator =
      meta?.handoffStatus === "applying" &&
      !isSettled &&
      runtimeStatus !== "running" &&
      !hasActiveDecision &&
      !hasPendingApprovals &&
      !hasPendingUserInput &&
      !hasActionableProposedPlan &&
      !isFailed;

    const column = classifyWorkerColumn({
      runtimeStatus,
      hasPendingApprovals,
      hasPendingUserInput,
      hasActionableProposedPlan,
      isSettled,
      hasDecisionTag: hasActiveDecision,
      isHandedToCoordinator,
      dropped: meta?.dropped,
      hasRun: shell.latestRun !== null,
    });

    const { kind, phase } = inferWorkerKindAndPhase(shell.title, shell.branch, meta, parsedPhase);

    const linkedPr = shell.linkedPullRequest ?? shell.branchPullRequest ?? shell.pullRequests[0];
    const matchedPrLink = linkedPr
      ? shell.pullRequests.find(
          (p) => p.number === linkedPr.number && p.repository === linkedPr.repository,
        )
      : undefined;
    const linkedPullRequestLabel = linkedPr ? `#${linkedPr.number}` : null;
    const linkedPullRequestUrl = linkedPr?.url ?? null;
    const linkedPullRequest = linkedPr
      ? resolveHarnessPullRequestRef({
          projects,
          environmentId: shell.environmentId,
          threadProjectId: shell.projectId,
          linkedPr: {
            ...("projectId" in linkedPr ? { projectId: linkedPr.projectId } : {}),
            repository: linkedPr.repository,
            number: linkedPr.number,
            url: linkedPr.url,
          },
          hostHint: matchedPrLink?.host,
        })
      : null;
    const linkedIssues: HarnessIssueRef[] = (shell.issues ?? []).map((issue) => ({
      environmentId: shell.environmentId,
      projectId: issue.projectId,
      tracker: issue.tracker,
      host: issue.host,
      scope: issue.scope,
      key: issue.key,
      displayKey: issue.displayKey,
      title: issue.title,
      url: issue.url,
    }));
    const updatedMs = Date.parse(shell.updatedAt);
    const ageHours = Number.isFinite(updatedMs) ? Math.max(0, (nowMs - updatedMs) / 3600000) : 0;
    const isStale = !isSettled && column !== "selesai" && ageHours >= staleWorkerHours;
    const hasParsedNextStep = Boolean(parsedNextStep);

    const decisionPrompt = hasPendingApprovals
      ? "Approve or reject the pending request in this thread."
      : hasPendingUserInput
        ? "Open this thread to answer the pending question."
        : hasActionableProposedPlan
          ? "Plan is ready for review before execution."
          : activeParsedDecision;

    const nextStepLine = isFailed
      ? (shell.runtime?.lastError?.slice(0, 90) ?? "Latest run failed and needs attention.")
      : decisionPrompt
        ? decisionPrompt
        : isHandedToCoordinator
          ? meta?.handoffNote?.trim() || `Decision sent to ${coordinatorAlias} · applying…`
          : parsedNextStep
            ? parsedNextStep
            : runtimeStatus === "running"
              ? "Work is currently running."
              : meta?.dropped
                ? "Stop requested"
                : isSettled
                  ? "Completed and ready for review"
                  : "Idle and waiting for the next task";

    const projectName = shell.projectId
      ? (projectNameByKey.get(`${shell.environmentId}:${shell.projectId}`) ?? "Project")
      : "No project";

    allCards.push({
      threadKey: key,
      ref,
      title: shell.title,
      projectId: shell.projectId,
      projectName,
      branch: shell.branch,
      worktreePath: shell.worktreePath,
      providerName: shell.runtime?.providerName ?? shell.source.providerInstanceId,
      modelName: shell.modelSelection?.model ?? null,
      runtimeStatus,
      column,
      isCoordinator,
      isSettled,
      isFailed,
      isStale,
      isHandedToCoordinator,
      hasParsedNextStep,
      hasPendingApprovals,
      hasPendingUserInput,
      hasActionableProposedPlan,
      pendingApprovalCount: hasPendingApprovals ? 1 : 0,
      pendingQuestionCount: hasPendingUserInput || hasActionableProposedPlan ? 1 : 0,
      runningSubagentCount: shell.runningSubagentCount ?? 0,
      itemCount: shell.visibleItemCount,
      linkedPullRequestLabel,
      linkedPullRequestUrl,
      linkedPullRequest,
      linkedIssues,
      linkedIssueCount: linkedIssues.length,
      createdAt: shell.createdAt,
      updatedAt: shell.updatedAt,
      ageHours,
      kind,
      phase,
      statusLabel: statusLabelForColumn(
        column,
        runtimeStatus,
        hasPendingApprovals,
        hasPendingUserInput,
        isFailed,
        isHandedToCoordinator,
      ),
      decisionPrompt,
      decisionOptions,
      nextStepLine,
    });
  }

  const coordinatorCard = allCards.find((card) => card.isCoordinator) ?? null;
  const workers = allCards.filter((card) => !card.isCoordinator);
  const activeWorkers = workers.filter((card) => card.column !== "selesai");
  const columnCounts: Record<HarnessKanbanColumn, number> = {
    antre: 0,
    dikerjain: 0,
    "perlu-dijawab": 0,
    selesai: 0,
  };
  let approvalCount = 0;
  let questionCount = 0;
  for (const card of allCards) {
    if (card.hasPendingApprovals) approvalCount += 1;
    if (card.hasPendingUserInput || card.hasActionableProposedPlan) questionCount += 1;
  }
  for (const worker of workers) {
    columnCounts[worker.column] += 1;
  }

  const staleCount = workers.filter((worker) => worker.isStale).length;

  return {
    nowMs,
    coordinatorCard,
    workers,
    allCards,
    activeCount: activeWorkers.length,
    runningCount: columnCounts.dikerjain,
    waitingCount: columnCounts["perlu-dijawab"],
    staleCount,
    approvalCount,
    questionCount,
    maxWorkers,
    columnCounts,
  };
}

export function workflowInboxEntries(
  environmentId: EnvironmentId,
  value: Pick<WorkflowRunsSnapshot, "questions" | "runs">,
): UnifiedInboxEntry[] {
  const runs = new Map(value.runs.map((run) => [run.runId, run]));
  return value.questions.map((question) => {
    const view = readWorkflowQuestion(question);
    const run = runs.get(question.runId);
    return {
      key: `workflow:${environmentId}:${question.runId}:${question.name}:${question.askedAt}`,
      source: "workflow",
      id: `${question.runId}:${question.name}`,
      title: run?.title || view.title,
      ask: view.title,
      category: question.kind === "review" ? "review" : "decision",
      urgency: "today",
      status: "open",
      originLabel: run ? `Workflow · ${run.workflow}` : "Workflow",
      context: view.body ?? "",
      links: view.links,
      options: view.choices.map((choice, index) => ({
        key: String.fromCharCode(97 + index),
        label: choice.value,
        requireReason: choice.requireReason,
        ...(choice.description ? { description: choice.description } : {}),
      })),
      history: [{ at: question.askedAt, text: "Workflow requested input" }],
      createdAt: question.askedAt,
      updatedAt: question.askedAt,
      lastSentAt: null,
      workflowRun: { environmentId, runId: question.runId, waitName: question.name },
    };
  });
}

function useWorkflowNeedsYouEntries(enabled: boolean): readonly UnifiedInboxEntry[] {
  const serverConfigs = useServerConfigs();
  const envIds: EnvironmentId[] = [];
  if (enabled) {
    for (const [id, cfg] of serverConfigs) {
      if (cfg.settings?.workflowsEnabled) envIds.push(id);
    }
  }
  const snapshots = useAtomValue(
    serverEnvironment.workflowsLiveAcross(JSON.stringify(envIds.sort())),
  );
  return snapshots.flatMap(({ environmentId, result }) =>
    AsyncResult.isSuccess(result) ? workflowInboxEntries(environmentId, result.value) : [],
  );
}

function localDay(input: string | Date): string {
  const date = new Date(input);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

const URGENCY_RANK = { urgent: 0, today: 1, normal: 2 } as const;
const STALE_SOURCE_CONTROL_MS = 30 * 24 * 3600 * 1000;

export function classifyInboxBucket(
  entry: Pick<UnifiedInboxEntry, "source" | "category" | "chosenOptionKey">,
): UnifiedInboxBucket {
  if (entry.source === "approval" || entry.source === "failed") return "urgent";
  if (
    entry.source === "question" ||
    entry.source === "workflow" ||
    (entry.source === "custom" && entry.category === "decision" && !entry.chosenOptionKey)
  ) {
    return "decisions";
  }
  if (entry.source === "review" || entry.source === "pr-review") return "review";
  return "tasks";
}

export function filterInboxEntries(
  entries: readonly UnifiedInboxEntry[],
  options: {
    readonly filter?: UnifiedInboxFilter;
    readonly project?: string;
    readonly query?: string;
  },
): UnifiedInboxEntry[] {
  const filter = options.filter ?? "all";
  const project = options.project?.trim() ?? "";
  const query = options.query?.trim().toLowerCase() ?? "";

  return entries.filter((entry) => {
    if (filter === "pr-review") {
      if (entry.source !== "pr-review") return false;
    } else if (filter !== "all") {
      if (classifyInboxBucket(entry) !== filter) return false;
    }

    if (project && entry.projectName !== project) return false;

    if (query) {
      const haystacks: Array<string | null | undefined> = [
        entry.title,
        entry.projectName,
        entry.originLabel,
        entry.branch,
        entry.context,
        entry.linkedPullRequest?.label,
        entry.linkedPullRequest?.repository,
        entry.prMeta ? `${entry.prMeta.repository}#${entry.prMeta.number}` : undefined,
        entry.prMeta?.authorLogin,
        ...(entry.linkedIssues ?? []).flatMap((issue) => [
          issue.displayKey,
          issue.title,
          issue.key,
        ]),
      ];
      if (!haystacks.some((value) => value?.toLowerCase().includes(query))) return false;
    }

    return true;
  });
}

export function useUnifiedInbox(options: { readonly enabled: boolean }) {
  const workerData = useHarnessWorkers();
  const { allCards } = workerData;
  const customItems = useHarnessStore((state) => state.inboxItems);
  const workflowEntries = useWorkflowNeedsYouEntries(options.enabled);
  const sourceControl = useHarnessSourceControlSummary({ enabled: options.enabled });

  const entries: UnifiedInboxEntry[] = [];
  const seenKeys = new Set<string>();
  const pushEntry = (entry: UnifiedInboxEntry) => {
    if (seenKeys.has(entry.key)) return;
    seenKeys.add(entry.key);
    entries.push(entry);
  };

  for (const card of allCards) {
    const links = card.linkedPullRequestUrl
      ? [
          {
            label: `PR ${card.linkedPullRequestLabel ?? ""}`.trim(),
            url: card.linkedPullRequestUrl,
          },
        ]
      : [];

    if (card.hasPendingApprovals) {
      pushEntry({
        key: `approval:${card.threadKey}`,
        source: "approval",
        id: `APPR-${card.ref.threadId.slice(0, 6)}`,
        title: card.title,
        ask: "This thread is waiting for your approval before continuing.",
        category: "decision",
        urgency: "urgent",
        status: "open",
        originLabel: `${card.projectName} · Approval`,
        projectName: card.projectName,
        branch: card.branch,
        isStale: card.isStale,
        isCoordinator: card.isCoordinator,
        statusLabel: card.statusLabel,
        context: card.nextStepLine,
        links,
        linkedPullRequest: card.linkedPullRequest ?? null,
        linkedIssues: card.linkedIssues ?? [],
        options: [],
        history: [{ at: card.updatedAt, text: "Requested execution approval" }],
        createdAt: card.updatedAt,
        updatedAt: card.updatedAt,
        lastSentAt: null,
        threadRef: card.ref,
        threadTitle: card.title,
      });
    }
    if (!card.isCoordinator && !card.isSettled && card.isFailed) {
      pushEntry({
        key: `failed:${card.threadKey}`,
        source: "failed",
        id: `FAIL-${card.ref.threadId.slice(0, 6)}`,
        title: card.title,
        ask: "Worker run failed: inspect the latest report, send instructions, or stop & settle.",
        category: "review",
        urgency: "urgent",
        status: "open",
        originLabel: `${card.projectName} · Failed`,
        projectName: card.projectName,
        branch: card.branch,
        isStale: card.isStale,
        isCoordinator: card.isCoordinator,
        statusLabel: card.statusLabel,
        context: card.nextStepLine,
        links,
        linkedPullRequest: card.linkedPullRequest ?? null,
        linkedIssues: card.linkedIssues ?? [],
        options: [],
        history: [{ at: card.updatedAt, text: "Latest run failed" }],
        createdAt: card.createdAt,
        updatedAt: card.updatedAt,
        lastSentAt: null,
        threadRef: card.ref,
        threadTitle: card.title,
      });
    }
    if (
      !card.isHandedToCoordinator &&
      (card.hasPendingUserInput ||
        (!card.isSettled && card.hasActionableProposedPlan) ||
        (card.column === "perlu-dijawab" && !card.hasPendingApprovals))
    ) {
      pushEntry({
        key: `question:${card.threadKey}`,
        source: "question",
        id: `Q-${card.ref.threadId.slice(0, 6)}`,
        title: card.title,
        ask: card.hasActionableProposedPlan
          ? "Plan is ready: review and confirm execution."
          : (card.decisionPrompt ?? "Open this thread to review the next step."),
        category: "decision",
        urgency: "today",
        status: "open",
        originLabel: `${card.projectName} · Decision`,
        projectName: card.projectName,
        branch: card.branch,
        isStale: card.isStale,
        isCoordinator: card.isCoordinator,
        statusLabel: card.statusLabel,
        context: card.nextStepLine,
        links,
        linkedPullRequest: card.linkedPullRequest ?? null,
        linkedIssues: card.linkedIssues ?? [],
        options: card.decisionOptions.map((option) => ({
          key: option.key,
          label: option.label,
        })),
        history: [{ at: card.updatedAt, text: "Waiting for your reply" }],
        createdAt: card.updatedAt,
        updatedAt: card.updatedAt,
        lastSentAt: null,
        threadRef: card.ref,
        threadTitle: card.title,
      });
    }
    if (
      !card.isCoordinator &&
      !card.isSettled &&
      card.column === "selesai" &&
      !card.isFailed &&
      !card.hasPendingApprovals &&
      !card.hasPendingUserInput &&
      !card.hasActionableProposedPlan
    ) {
      pushEntry({
        key: `review:${card.threadKey}`,
        source: "review",
        id: `REV-${card.ref.threadId.slice(0, 6)}`,
        title: card.title,
        ask: "Worker finished: review the report, settle, or request changes.",
        category: "review",
        urgency: "today",
        status: "open",
        originLabel: `${card.projectName} · Ready for review`,
        projectName: card.projectName,
        branch: card.branch,
        isStale: card.isStale,
        isCoordinator: card.isCoordinator,
        statusLabel: card.statusLabel,
        context: card.nextStepLine,
        links,
        linkedPullRequest: card.linkedPullRequest ?? null,
        linkedIssues: card.linkedIssues ?? [],
        options: [],
        history: [{ at: card.updatedAt, text: "Worker completed and awaits review" }],
        createdAt: card.createdAt,
        updatedAt: card.updatedAt,
        lastSentAt: null,
        threadRef: card.ref,
        threadTitle: card.title,
      });
    }
  }

  for (const wf of workflowEntries) {
    pushEntry(wf);
  }

  for (const pr of sourceControl.reviewPrs) {
    const projectName = pr.projectTitle || pr.repository.split("/").at(-1) || pr.repository;
    const updatedMs = Date.parse(pr.updatedAt);
    const isStale =
      Number.isFinite(updatedMs) && workerData.nowMs - updatedMs > STALE_SOURCE_CONTROL_MS;
    const authorPart = pr.author?.login ? `by @${pr.author.login}` : "";
    const branchPart = `${pr.headBranch} → ${pr.baseBranch}`;
    pushEntry({
      key: `pr-review:${pr.environmentId}:${pr.projectId}:${pr.repository}#${pr.number}`,
      source: "pr-review",
      id: `PR-${pr.number}`,
      title: pr.title,
      ask: pr.isDraft
        ? "Draft pull request awaiting your review."
        : "Pull request is requesting your review.",
      category: "review",
      urgency: "today",
      status: "open",
      originLabel: `${pr.repository}#${pr.number}`,
      projectName,
      branch: branchPart,
      isStale,
      statusLabel: pr.isDraft ? "Draft PR" : "Review requested",
      prMeta: {
        repository: pr.repository,
        number: pr.number,
        headBranch: pr.headBranch,
        baseBranch: pr.baseBranch,
        authorLogin: pr.author?.login ?? null,
        state: pr.state,
        isDraft: pr.isDraft,
      },
      context: [authorPart, branchPart].filter(Boolean).join(" · "),
      links: [{ label: `PR #${pr.number}`, url: pr.url }],
      linkedPullRequest: {
        environmentId: pr.environmentId,
        projectId: pr.projectId,
        ...(pr.host ? { host: pr.host } : {}),
        repository: pr.repository,
        number: pr.number,
        url: pr.url,
        label: `#${pr.number}`,
      },
      linkedIssues: [],
      options: [],
      history: [{ at: pr.updatedAt, text: "Review requested" }],
      createdAt: pr.createdAt,
      updatedAt: pr.updatedAt,
      lastSentAt: null,
    });
  }

  for (const item of customItems) {
    if (item.status === "done") continue;
    const relatedCard = item.relatedThreadKey
      ? allCards.find((card) => card.threadKey === item.relatedThreadKey)
      : undefined;
    const resolvedProjectName = item.projectName ?? relatedCard?.projectName;
    pushEntry({
      key: `custom:${item.id}`,
      source: "custom",
      id: item.id,
      title: item.title,
      ask: item.ask,
      category: item.category,
      urgency: item.urgency,
      status: item.status,
      originLabel: item.projectName ? `${item.source} · ${item.projectName}` : item.source,
      ...(resolvedProjectName ? { projectName: resolvedProjectName } : {}),
      context: item.context,
      links: item.links,
      options: item.options,
      history: item.history,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      lastSentAt: item.lastSentAt,
      ...(item.chosenOptionKey !== undefined ? { chosenOptionKey: item.chosenOptionKey } : {}),
      ...(item.chosenOptionLabel !== undefined
        ? { chosenOptionLabel: item.chosenOptionLabel }
        : {}),
      ...(item.chosenAt !== undefined ? { chosenAt: item.chosenAt } : {}),
      ...(item.sideChatThreadId !== undefined ? { sideChatThreadId: item.sideChatThreadId } : {}),
      ...(item.sideChatEnvironmentId !== undefined
        ? { sideChatEnvironmentId: item.sideChatEnvironmentId }
        : {}),
      ...(item.sideChatMergedRunId !== undefined
        ? { sideChatMergedRunId: item.sideChatMergedRunId }
        : {}),
      ...(item.sideChatSyncedAt !== undefined ? { sideChatSyncedAt: item.sideChatSyncedAt } : {}),
      ...(relatedCard
        ? {
            threadRef: relatedCard.ref,
            threadTitle: relatedCard.title,
            branch: relatedCard.branch,
            isStale: relatedCard.isStale,
            isCoordinator: relatedCard.isCoordinator,
            statusLabel: relatedCard.statusLabel,
            linkedPullRequest: item.linkedPullRequest ?? relatedCard.linkedPullRequest ?? null,
            linkedIssues: item.linkedIssues ?? relatedCard.linkedIssues ?? [],
          }
        : {
            ...(item.linkedPullRequest !== undefined
              ? { linkedPullRequest: item.linkedPullRequest }
              : {}),
            ...(item.linkedIssues !== undefined ? { linkedIssues: item.linkedIssues } : {}),
          }),
    });
  }

  entries.sort((left, right) => {
    const urg = URGENCY_RANK[left.urgency] - URGENCY_RANK[right.urgency];
    if (urg !== 0) return urg;
    return Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
  });

  const todayKey = localDay(new Date(workerData.nowMs));
  const todayCount = entries.filter((entry) => localDay(entry.updatedAt) === todayKey).length;
  const approvalCount = entries.filter((entry) => entry.source === "approval").length;
  const decisionCount = entries.filter(
    (entry) => classifyInboxBucket(entry) === "decisions",
  ).length;

  return {
    workerData,
    sourceControl,
    entries,
    openCount: entries.length,
    todayCount,
    approvalCount,
    decisionCount,
  };
}

function useHarnessSourceControlSummary(options: { readonly enabled: boolean }) {
  const nowMs = useHarnessNow();
  const serverConfigs = useServerConfigs();
  const prTargets: Array<{
    readonly environmentId: EnvironmentId;
    readonly input: {
      readonly state: "open";
      readonly involvement: "reviewing";
      readonly limit: 50;
    };
  }> = [];
  const issueTargets: IssueListTarget[] = [];
  if (options.enabled) {
    for (const [environmentId, cfg] of serverConfigs) {
      if (cfg.environment.capabilities.pullRequests === true) {
        prTargets.push({
          environmentId,
          input: { state: "open", involvement: "reviewing", limit: 50 },
        });
      }
      if (cfg.environment.capabilities.issues === true) {
        issueTargets.push({
          environmentId,
          input: { state: "open", involvement: "assigned", limit: 100 },
        });
      }
    }
  }

  const prList = usePullRequestList(prTargets);
  const issueList = useIssueList(issueTargets);

  const reviewPrs = prList.data?.entries ?? [];
  const openIssues: IssueListEntry[] = [];
  for (const [, answer] of issueList.answers) {
    for (const issue of answer.entries) {
      openIssues.push(issue);
    }
  }
  const staleThresholdMs = 30 * 24 * 3600 * 1000;
  const stalePrCount = reviewPrs.filter((pr) => {
    const updated = Date.parse(pr.updatedAt);
    return Number.isFinite(updated) && nowMs - updated > staleThresholdMs;
  }).length;
  const staleIssueCount = openIssues.filter((issue) => {
    const updated = Date.parse(issue.updatedAt);
    return Number.isFinite(updated) && nowMs - updated > staleThresholdMs;
  }).length;
  const repoCounts = new Map<string, number>();
  for (const issue of openIssues) {
    const name = issue.scope.split("/").at(-1) ?? issue.scope;
    repoCounts.set(name, (repoCounts.get(name) ?? 0) + 1);
  }
  const topIssueRepos = [...repoCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);

  return {
    reviewPrs,
    reviewPrCount: reviewPrs.length,
    stalePrCount,
    openIssues,
    openIssueCount: openIssues.length,
    staleIssueCount,
    topIssueRepos,
    isPending: prList.isPending || issueList.isPending,
    refresh: () => {
      prList.refresh();
      issueList.refresh();
    },
  };
}

export interface ProviderQuotaBar {
  readonly id: string;
  readonly label: string;
  readonly windowLabel: string;
  readonly usedPercent: number;
}

export function useHarnessUsageSummary(options: {
  readonly days: 7 | 14 | 30;
  readonly enabled: boolean;
}) {
  const nowMs = useHarnessNow();
  const window: UsageSummaryInput = makeWindow(options.days, new Date(nowMs), "day");
  const todayIso = window.untilDay;
  const usage = useUsage(window);
  const presentationsWithProviders = useAtomValue(
    environmentPresentations.presentationsWithProvidersAtom,
  );

  const todayBucket = usage.merged.daily.find((day) => day.day === todayIso);
  const todayCostUsd = todayBucket?.costUsd ?? 0;
  const todayTokens = todayBucket?.totalTokens ?? 0;
  const hasUsageData = usage.merged.records > 0;

  const quotas: ProviderQuotaBar[] = [];
  for (const [environmentId, presentation] of presentationsWithProviders) {
    for (const provider of presentation.serverConfig?.providers ?? []) {
      for (const entry of provider.usageLimits?.windows ?? []) {
        quotas.push({
          id: `${environmentId}:${provider.instanceId}:${entry.id}`,
          label: provider.displayName ?? provider.driver,
          windowLabel: entry.label,
          usedPercent: Math.round(entry.usedPercent),
        });
      }
    }
  }

  return {
    hasUsageData,
    isPending: usage.isPending,
    todayCostUsd,
    todayCostLabel: hasUsageData ? formatUsd(todayCostUsd) : "-",
    todayTokensLabel: hasUsageData ? formatTokens(todayTokens) : "-",
    totalCostLabel: hasUsageData ? formatUsd(usage.merged.costUsd) : "-",
    totalTokensLabel: hasUsageData ? formatTokens(usage.merged.totalTokens) : "-",
    daily: usage.merged.daily,
    providers: usage.merged.providers,
    quotas: quotas.slice(0, 6),
    refresh: () => void usage.refresh(window),
  };
}

export function buildSummaryData(input: {
  readonly days: 7 | 14 | 30;
  readonly workers: readonly HarnessWorkerCard[];
  readonly customInbox: readonly HarnessInboxItem[];
  readonly pullRequests: readonly PullRequestListEntry[];
  readonly now?: Date;
}): HarnessSummaryData {
  const now = input.now ?? new Date();
  const dayKeys: string[] = [];
  for (let offset = input.days - 1; offset >= 0; offset -= 1) {
    const d = new Date(now);
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - offset);
    dayKeys.push(localDay(d));
  }

  const bucketByDay = new Map<
    string,
    {
      opened: number;
      completed: number;
      approvals: number;
      healthy: number;
      failed: number;
      kode: number;
      konten: number;
      review: number;
      tugas: number;
    }
  >();
  for (const key of dayKeys) {
    bucketByDay.set(key, {
      opened: 0,
      completed: 0,
      approvals: 0,
      healthy: 0,
      failed: 0,
      kode: 0,
      konten: 0,
      review: 0,
      tugas: 0,
    });
  }

  for (const item of input.customInbox) {
    const createdDay = localDay(item.createdAt);
    const createdBucket = bucketByDay.get(createdDay);
    if (createdBucket) createdBucket.opened += 1;
    if (item.status === "done") {
      const doneDay = localDay(item.updatedAt);
      const doneBucket = bucketByDay.get(doneDay);
      if (doneBucket) doneBucket.completed += 1;
    }
  }

  for (const worker of input.workers) {
    const createdDay = localDay(worker.createdAt);
    const updatedDay = localDay(worker.updatedAt);
    const createdBucket = bucketByDay.get(createdDay);
    if (createdBucket) {
      createdBucket.opened += 1;
      createdBucket[worker.kind] += 1;
    }
    const updatedBucket = bucketByDay.get(updatedDay);
    if (updatedBucket) {
      if (worker.hasPendingApprovals || worker.hasPendingUserInput) {
        updatedBucket.approvals += 1;
      }
      if (worker.isFailed) {
        updatedBucket.failed += 1;
      } else if (worker.column === "selesai" || worker.column === "dikerjain") {
        updatedBucket.healthy += 1;
      }
    }
  }

  const daily: HarnessSummaryDailyPoint[] = dayKeys.map((day) => {
    const b = bucketByDay.get(day)!;
    return {
      day,
      label: dayFormatter.format(new Date(`${day}T12:00:00`)),
      opened: b.opened,
      completed: b.completed,
      approvals: b.approvals,
      healthy: b.healthy,
      failed: b.failed,
      byKind: { kode: b.kode, konten: b.konten, review: b.review, tugas: b.tugas },
    };
  });

  const totals = daily.reduce(
    (acc, point) => ({
      opened: acc.opened + point.opened,
      completed: acc.completed + point.completed,
      approvals: acc.approvals + point.approvals,
      healthy: acc.healthy + point.healthy,
      failed: acc.failed + point.failed,
    }),
    { opened: 0, completed: 0, approvals: 0, healthy: 0, failed: 0 },
  );

  const urgencyNormal = input.customInbox.filter((i) => i.urgency === "normal").length;
  const urgencyToday = input.customInbox.filter((i) => i.urgency === "today").length;
  const urgencyUrgent = input.customInbox.filter((i) => i.urgency === "urgent").length;

  const topActiveThreads: HarnessSummaryRankItem[] = [...input.workers]
    .sort((a, b) => b.itemCount - a.itemCount)
    .slice(0, 6)
    .map((worker) => ({
      id: worker.threadKey,
      title: worker.title,
      subtitle: worker.projectName,
      metricLabel: `${formatCount(worker.itemCount)} items`,
      value: worker.itemCount,
      threadRef: worker.ref,
    }));

  const oldestOpen: HarnessSummaryRankItem[] = [...input.workers]
    .filter((worker) => !worker.isSettled && worker.column !== "selesai")
    .sort((a, b) => b.ageHours - a.ageHours)
    .slice(0, 6)
    .map((worker) => ({
      id: worker.threadKey,
      title: worker.title,
      subtitle: worker.projectName,
      metricLabel: formatRelativeTime(worker.updatedAt, now.getTime()),
      value: worker.ageHours,
      threadRef: worker.ref,
    }));

  const nowMs = now.getTime();
  const oldestReviewPrs: HarnessSummaryRankItem[] = [...input.pullRequests]
    .sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt))
    .slice(0, 6)
    .map((pr) => {
      const ageDays = Math.max(0, (nowMs - Date.parse(pr.updatedAt)) / (24 * 3600 * 1000));
      return {
        id: `${pr.repository}#${pr.number}`,
        title: `${pr.repository}#${pr.number}`,
        subtitle: pr.title,
        metricLabel: `${ageDays.toFixed(1)}d`,
        value: ageDays,
        prEntry: pr,
      };
    });

  const projectActivity = new Map<string, { items: number; count: number }>();
  for (const worker of input.workers) {
    const prev = projectActivity.get(worker.projectName) ?? { items: 0, count: 0 };
    projectActivity.set(worker.projectName, {
      items: prev.items + worker.itemCount,
      count: prev.count + 1,
    });
  }
  const busiestProjects: HarnessSummaryRankItem[] = [...projectActivity.entries()]
    .sort((a, b) => b[1].items - a[1].items || b[1].count - a[1].count)
    .slice(0, 6)
    .map(([name, stats]) => ({
      id: name,
      title: name,
      subtitle: `${stats.count} ${stats.count === 1 ? "thread" : "threads"}`,
      metricLabel: `${formatCount(stats.items)} items`,
      value: stats.items,
      projectName: name,
    }));

  return {
    days: input.days,
    daily,
    totals: {
      ...totals,
      urgencyNormal,
      urgencyToday,
      urgencyUrgent,
    },
    topActiveThreads,
    oldestOpen,
    oldestReviewPrs,
    busiestProjects,
  };
}

type HarnessFooterCountShell = Pick<
  EnvironmentThreadShell,
  | "archivedAt"
  | "deletedAt"
  | "environmentId"
  | "handoff"
  | "hasActionableProposedPlan"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "id"
  | "interactionMode"
  | "latestRun"
  | "lineage"
  | "pendingGuestMessageCount"
  | "pendingSubagentRequest"
  | "projectId"
  | "remoteWorking"
  | "runtime"
  | "settledAt"
  | "settledOverride"
>;

export function computeHarnessFooterCounts(input: {
  readonly shells: readonly HarnessFooterCountShell[];
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly coordinatorKey: string | null;
  readonly customItems: ReadonlyArray<
    Pick<HarnessInboxItem, "status" | "category" | "chosenOptionKey">
  >;
  readonly workflowCount: number;
}): { readonly activeCount: number; readonly pendingInboxCount: number } {
  const visibleShells = filterVisibleThreadListThreads(input.shells, {
    delegatedUnderParent: input.delegatedUnderParent,
  });
  let activeCount = 0;
  let pendingInboxCount = input.workflowCount;
  for (const shell of visibleShells) {
    if (shell.archivedAt !== null || shell.deletedAt !== null) continue;
    const key = scopedThreadKey({ environmentId: shell.environmentId, threadId: shell.id });
    const isCoordinator = key === input.coordinatorKey;
    const hasPendingApprovals =
      shell.hasPendingApprovals || shell.pendingSubagentRequest === "approval";
    const hasPendingUserInput =
      shell.hasPendingUserInput || shell.pendingSubagentRequest === "user_input";
    const runtimeStatus =
      shell.remoteWorking ||
      (isThreadWorking(shell) &&
        (shell.runtime?.status === "idle" || shell.runtime?.status === "waiting"))
        ? "running"
        : (shell.runtime?.status ?? shell.latestRun?.status ?? "idle");
    if (hasPendingApprovals) pendingInboxCount += 1;
    if (hasPendingUserInput || isActionableProposedPlan(shell)) pendingInboxCount += 1;
    if (!isCoordinator && !isHarnessThreadSettled(shell) && runtimeStatus === "failed") {
      pendingInboxCount += 1;
    }
    if (!isCoordinator && isThreadWorking(shell)) {
      activeCount += 1;
    }
  }
  for (const item of input.customItems) {
    if (item.status !== "done" && item.category === "decision" && !item.chosenOptionKey) {
      pendingInboxCount += 1;
    }
  }
  return { activeCount, pendingInboxCount };
}

/** Lightweight counts for global sidebar footer badges (no PR/Issues network queries). */
export function useHarnessFooterCounts() {
  const shells = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const coordinatorKey = useHarnessStore((state) => state.coordinator?.threadKey ?? null);
  const customItems = useHarnessStore((state) => state.inboxItems);
  const workflowEntries = useWorkflowNeedsYouEntries(true);
  return computeHarnessFooterCounts({
    shells,
    delegatedUnderParent,
    coordinatorKey,
    customItems,
    workflowCount: workflowEntries.length,
  });
}
