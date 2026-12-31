import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { PullRequestListEntry } from "@t3tools/contracts/pullRequest";
import type { DraftId } from "../composerDraftStore";

export type HarnessOverlayKind = "worker" | "git-graph" | null;

export type CoordinatorSettingsTab = "identity" | "workers" | "guardrails";
export type CoordinatorResponseLanguage = "id" | "en" | "auto";
export type CoordinatorWorkspaceStrategy = "worktree" | "project-root" | "ask";
export type CoordinatorDelegationMode = "autonomous-local" | "plan-first" | "research-only";
export type CoordinatorInboxDispatchMode = "side-chat" | "main";

export interface HarnessCoordinatorGuardrails {
  readonly requireApprovalGitPushPr: boolean;
  readonly requireApprovalIssues: boolean;
  readonly requireApprovalDeploy: boolean;
  readonly requireApprovalDestructive: boolean;
}

export interface HarnessCoordinatorSettings {
  readonly responseLanguage: CoordinatorResponseLanguage;
  readonly defaultWorkspaceStrategy: CoordinatorWorkspaceStrategy;
  readonly delegationMode: CoordinatorDelegationMode;
  readonly autoEnrichInbox: boolean;
  readonly inboxDispatchMode: CoordinatorInboxDispatchMode;
  readonly autoSyncInboxSideChats: boolean;
  readonly autoGroupWorkers: boolean;
  readonly showSettledInKanban: boolean;
  readonly staleWorkerHours: number;
  readonly requireWorkerStatusTags: boolean;
  readonly defaultWorkerModelSelection: ModelSelection | null;
  readonly guardrails: HarnessCoordinatorGuardrails;
  readonly customInstructions: string;
}

export type HarnessInboxCategory = "decision" | "todo" | "review" | "info";
export type HarnessInboxUrgency = "urgent" | "today" | "normal";
export type HarnessInboxStatus = "enriching" | "open" | "done";

export type HarnessWorkerKind = "kode" | "konten" | "review" | "tugas";
export type HarnessWorkerPhase = "bikin" | "review" | "rilis" | "riset";
export type HarnessKanbanColumn = "antre" | "dikerjain" | "perlu-dijawab" | "selesai";

export interface HarnessCoordinatorConfig {
  readonly threadKey: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly alias: string;
}

export interface HarnessCoordinatorDraft extends HarnessCoordinatorConfig {
  readonly draftId: DraftId;
}

export interface HarnessInboxLink {
  readonly label: string;
  readonly url: string;
}

export interface HarnessInboxOption {
  readonly key: string;
  readonly label: string;
  readonly description?: string;
  readonly requireReason?: boolean;
}

export interface HarnessInboxHistoryEntry {
  readonly at: string;
  readonly text: string;
}

export interface HarnessInboxItem {
  readonly id: string;
  readonly title: string;
  readonly ask: string;
  readonly category: HarnessInboxCategory;
  readonly urgency: HarnessInboxUrgency;
  readonly status: HarnessInboxStatus;
  readonly source: string;
  readonly context: string;
  readonly links: readonly HarnessInboxLink[];
  readonly linkedPullRequest?: HarnessPullRequestRef | null | undefined;
  readonly linkedIssues?: readonly HarnessIssueRef[] | undefined;
  readonly options: readonly HarnessInboxOption[];
  readonly relatedThreadKey: string | null;
  readonly history: readonly HarnessInboxHistoryEntry[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly lastSentAt: string | null;
  readonly chosenOptionKey?: string | null | undefined;
  readonly chosenOptionLabel?: string | null | undefined;
  readonly chosenAt?: string | null | undefined;
  readonly sideChatThreadId?: ThreadId | null | undefined;
  readonly sideChatEnvironmentId?: EnvironmentId | null | undefined;
  readonly sideChatMergedRunId?: string | null | undefined;
  readonly sideChatSyncedAt?: string | null | undefined;
  readonly projectName?: string;
}

export interface HarnessWorkerDecisionOption {
  readonly key: string;
  readonly label: string;
}

export interface HarnessWorkerMeta {
  readonly kind?: HarnessWorkerKind;
  readonly phase?: HarnessWorkerPhase;
  readonly note?: string;
  readonly dropped?: boolean;
  readonly parsedPhase?: HarnessWorkerPhase | null | undefined;
  readonly parsedDecision?: string | null | undefined;
  readonly parsedOptions?: readonly HarnessWorkerDecisionOption[] | null | undefined;
  readonly parsedNextStep?: string | null | undefined;
  readonly parsedFromMessageId?: string | null | undefined;
  readonly decisionHandledForMessageId?: string | null | undefined;
  readonly handoffStatus?: "applying" | null | undefined;
  readonly handoffNote?: string | null | undefined;
  readonly handoffAt?: string | null | undefined;
  readonly handoffFromMessageId?: string | null | undefined;
  readonly lastUserActionAt?: string | null | undefined;
  readonly coordinatorSyncedMessageId?: string | null | undefined;
  readonly coordinatorSyncedAt?: string | null | undefined;
}

export interface HarnessSpawnWorkerDraft {
  readonly title?: string;
  readonly brief?: string;
  readonly projectName?: string;
  readonly inboxItemId?: string;
  readonly sourceLabel?: string;
  readonly url?: string;
}

export interface HarnessPullRequestRef {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly host?: string | undefined;
  readonly repository: string;
  readonly number: number;
  readonly url: string;
  readonly label: string;
}

export interface HarnessIssueRef {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly tracker: string;
  readonly host: string;
  readonly scope: string;
  readonly key: string;
  readonly displayKey: string;
  readonly title: string;
  readonly url: string;
}

export interface HarnessWorkerCard {
  readonly threadKey: string;
  readonly ref: ScopedThreadRef;
  readonly title: string;
  readonly projectId: string | null;
  readonly projectName: string;
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly providerName: string;
  readonly modelName: string | null;
  readonly runtimeStatus: string;
  readonly column: HarnessKanbanColumn;
  readonly isCoordinator: boolean;
  readonly isSettled: boolean;
  readonly isFailed: boolean;
  readonly isStale: boolean;
  readonly isHandedToCoordinator: boolean;
  readonly hasParsedNextStep: boolean;
  readonly hasPendingApprovals: boolean;
  readonly hasPendingUserInput: boolean;
  readonly hasActionableProposedPlan: boolean;
  readonly pendingApprovalCount: number;
  readonly pendingQuestionCount: number;
  readonly runningSubagentCount: number;
  readonly itemCount: number;
  readonly linkedPullRequestLabel: string | null;
  readonly linkedPullRequestUrl: string | null;
  readonly linkedPullRequest?: HarnessPullRequestRef | null | undefined;
  readonly linkedIssues?: readonly HarnessIssueRef[] | undefined;
  readonly linkedIssueCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly ageHours: number;
  readonly kind: HarnessWorkerKind;
  readonly phase: HarnessWorkerPhase;
  readonly statusLabel: string;
  readonly decisionPrompt: string | null;
  readonly decisionOptions: readonly HarnessWorkerDecisionOption[];
  readonly nextStepLine: string;
}

export type UnifiedInboxSource =
  | "approval"
  | "question"
  | "failed"
  | "review"
  | "pr-review"
  | "workflow"
  | "custom";

export type UnifiedInboxBucket = "urgent" | "decisions" | "review" | "tasks";

export type UnifiedInboxFilter = "all" | "urgent" | "decisions" | "review" | "pr-review" | "tasks";

export interface UnifiedInboxPrMeta {
  readonly repository: string;
  readonly number: number;
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly authorLogin?: string | null;
  readonly state: string;
  readonly isDraft?: boolean;
}

export interface UnifiedInboxEntry {
  readonly key: string;
  readonly source: UnifiedInboxSource;
  readonly id: string;
  readonly title: string;
  readonly ask: string;
  readonly category: HarnessInboxCategory;
  readonly urgency: HarnessInboxUrgency;
  readonly status: HarnessInboxStatus;
  readonly originLabel: string;
  readonly projectName?: string;
  readonly branch?: string | null;
  readonly isStale?: boolean;
  readonly isCoordinator?: boolean;
  readonly statusLabel?: string;
  readonly prMeta?: UnifiedInboxPrMeta;
  readonly context: string;
  readonly links: readonly HarnessInboxLink[];
  readonly linkedPullRequest?: HarnessPullRequestRef | null | undefined;
  readonly linkedIssues?: readonly HarnessIssueRef[] | undefined;
  readonly options: readonly HarnessInboxOption[];
  readonly history: readonly HarnessInboxHistoryEntry[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly lastSentAt: string | null;
  readonly chosenOptionKey?: string | null | undefined;
  readonly chosenOptionLabel?: string | null | undefined;
  readonly chosenAt?: string | null | undefined;
  readonly sideChatThreadId?: ThreadId | null | undefined;
  readonly sideChatEnvironmentId?: EnvironmentId | null | undefined;
  readonly sideChatMergedRunId?: string | null | undefined;
  readonly sideChatSyncedAt?: string | null | undefined;
  readonly threadRef?: ScopedThreadRef;
  readonly threadTitle?: string;
  readonly workflowRun?: {
    readonly environmentId: EnvironmentId;
    readonly runId: string;
    readonly waitName: string;
  };
}

export interface HarnessSummaryDailyPoint {
  readonly day: string;
  readonly label: string;
  readonly opened: number;
  readonly completed: number;
  readonly approvals: number;
  readonly healthy: number;
  readonly failed: number;
  readonly byKind: {
    readonly kode: number;
    readonly konten: number;
    readonly review: number;
    readonly tugas: number;
  };
}

export interface HarnessSummaryRankItem {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly metricLabel: string;
  readonly value: number;
  readonly threadRef?: ScopedThreadRef;
  readonly prEntry?: PullRequestListEntry;
  readonly projectName?: string;
}

export interface HarnessSummaryData {
  readonly days: 7 | 14 | 30;
  readonly daily: readonly HarnessSummaryDailyPoint[];
  readonly totals: {
    readonly opened: number;
    readonly completed: number;
    readonly approvals: number;
    readonly healthy: number;
    readonly failed: number;
    readonly urgencyNormal: number;
    readonly urgencyToday: number;
    readonly urgencyUrgent: number;
  };
  readonly topActiveThreads: readonly HarnessSummaryRankItem[];
  readonly oldestOpen: readonly HarnessSummaryRankItem[];
  readonly oldestReviewPrs: readonly HarnessSummaryRankItem[];
  readonly busiestProjects: readonly HarnessSummaryRankItem[];
}
