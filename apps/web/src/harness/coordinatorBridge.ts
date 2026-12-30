/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { isWebUrl } from "@t3tools/shared/url";
import * as DateTime from "effect/DateTime";
import { useEffect } from "react";

import { toastManager } from "../components/ui/toast";
import { newMessageId } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell, readThreadShells, useThreadVisibleTurnItems } from "../state/entities";
import { readEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { extractReferencedThreadIds } from "./coordinatorGrouping";
import { useHarnessStore } from "./harnessStore";
import type {
  HarnessCoordinatorSettings,
  HarnessInboxCategory,
  HarnessInboxItem,
  HarnessInboxLink,
  HarnessInboxOption,
  HarnessInboxUrgency,
  HarnessWorkerCard,
  HarnessWorkerPhase,
} from "./types";

export interface HarnessCoordinatorPolicyRef {
  readonly maxWorkers: number;
  readonly settings: HarnessCoordinatorSettings;
}

const LANGUAGE_LABELS: Record<HarnessCoordinatorSettings["responseLanguage"], string> = {
  id: "Bahasa Indonesia",
  en: "English",
  auto: "Match user's language",
};

const WORKSPACE_LABELS: Record<HarnessCoordinatorSettings["defaultWorkspaceStrategy"], string> = {
  worktree: "Isolated git worktree",
  "project-root": "Project root",
  ask: "Ask before launching",
};

const DELEGATION_LABELS: Record<HarnessCoordinatorSettings["delegationMode"], string> = {
  "autonomous-local": "Autonomous local edits & tests",
  "plan-first": "Plan first, wait for approval before edits",
  "research-only": "Research/review only, no edits",
};

export function buildCoordinatorPolicyInlineSummary(
  maxWorkers: number,
  settings: HarnessCoordinatorSettings,
): string {
  return `Policy: max ${maxWorkers} active workers · workspace=${settings.defaultWorkspaceStrategy} · mode=${settings.delegationMode}`;
}

export function buildCoordinatorPolicySyncPrompt(input: {
  readonly alias: string;
  readonly maxWorkers: number;
  readonly settings: HarnessCoordinatorSettings;
}): string {
  const { alias, maxWorkers, settings } = input;
  const approvals: string[] = [];
  if (settings.guardrails.requireApprovalGitPushPr) {
    approvals.push("git push / create, comment, or merge PR");
  }
  if (settings.guardrails.requireApprovalIssues) {
    approvals.push("create / comment / close GitHub Issues");
  }
  if (settings.guardrails.requireApprovalDeploy) {
    approvals.push("deploy, release, publish, or production DB migration");
  }
  if (settings.guardrails.requireApprovalDestructive) {
    approvals.push("delete branches, worktrees, or important files");
  }

  const lines = [
    `[HARNESS_COORDINATOR_POLICY] Updated settings for ${alias}:`,
    `- Response language: ${LANGUAGE_LABELS[settings.responseLanguage]}`,
    `- Max concurrent workers: ${maxWorkers}`,
    `- Default workspace strategy: ${WORKSPACE_LABELS[settings.defaultWorkspaceStrategy]}`,
    `- Delegation mode: ${DELEGATION_LABELS[settings.delegationMode]}`,
    `- Require explicit approval (PUTUSAN) before: ${approvals.length > 0 ? approvals.join("; ") : "None (autonomous)"}`,
    `- Worker status tags (PHASE / DECISION / NEXT): ${settings.requireWorkerStatusTags ? "Required" : "Optional"}`,
    `- Auto-enrich Inbox tasks: ${settings.autoEnrichInbox ? "On" : "Off"}`,
    `- Auto-group worker threads: ${settings.autoGroupWorkers ? "On" : "Off"}`,
    `- Stale worker alert threshold: ${settings.staleWorkerHours}h`,
  ];
  const custom = settings.customInstructions.trim();
  if (custom) {
    lines.push("", "Custom instructions:", custom);
  }
  lines.push("", "Acknowledge briefly and apply these settings to future delegations.");
  return lines.join("\n");
}

export interface HarnessInboxEnrichPayload {
  readonly id: string;
  readonly title?: string;
  readonly ask?: string;
  readonly category?: HarnessInboxCategory;
  readonly urgency?: HarnessInboxUrgency;
  readonly context?: string;
  readonly links?: readonly HarnessInboxLink[];
  readonly options?: readonly HarnessInboxOption[];
  readonly relatedThreadKey?: string | null;
}

export interface ParsedWorkerStatusTags {
  readonly phase: HarnessWorkerPhase | null;
  readonly decision: string | null;
  readonly nextStep: string | null;
}

const VALID_CATEGORIES = new Set<HarnessInboxCategory>(["decision", "todo", "review", "info"]);
const VALID_URGENCIES = new Set<HarnessInboxUrgency>(["urgent", "today", "normal"]);

function normalizePhase(raw: string): HarnessWorkerPhase | null {
  switch (raw.toLowerCase()) {
    case "build":
    case "bikin":
      return "bikin";
    case "review":
      return "review";
    case "release":
    case "rilis":
      return "rilis";
    case "research":
    case "riset":
      return "riset";
    default:
      return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseHarnessInboxBlocks(text: string): readonly HarnessInboxEnrichPayload[] {
  const results: HarnessInboxEnrichPayload[] = [];
  const pattern = /```harness-inbox\s*\n([\s\S]*?)```/gi;
  let match: RegExpExecArray | null = pattern.exec(text);
  while (match !== null) {
    const rawJson = match[1]?.trim();
    if (rawJson) {
      try {
        const parsed: unknown = JSON.parse(rawJson);
        if (isRecord(parsed) && typeof parsed.id === "string" && parsed.id.trim().length > 0) {
          const links: HarnessInboxLink[] = Array.isArray(parsed.links)
            ? parsed.links.flatMap((entry) =>
                isRecord(entry) &&
                typeof entry.label === "string" &&
                typeof entry.url === "string" &&
                entry.label.trim().length > 0 &&
                isWebUrl(entry.url.trim())
                  ? [{ label: entry.label.trim(), url: entry.url.trim() }]
                  : [],
              )
            : [];
          const options: HarnessInboxOption[] = Array.isArray(parsed.options)
            ? parsed.options.slice(0, 6).flatMap((entry, idx) => {
                if (!isRecord(entry) || typeof entry.label !== "string" || !entry.label.trim()) {
                  return [];
                }
                const key =
                  typeof entry.key === "string" && entry.key.trim().length > 0
                    ? entry.key.trim().toLowerCase()
                    : String.fromCharCode(97 + idx);
                return [
                  {
                    key,
                    label: entry.label.trim(),
                    ...(typeof entry.description === "string" && entry.description.trim()
                      ? { description: entry.description.trim() }
                      : {}),
                  },
                ];
              })
            : [];
          const category =
            typeof parsed.category === "string" &&
            VALID_CATEGORIES.has(parsed.category as HarnessInboxCategory)
              ? (parsed.category as HarnessInboxCategory)
              : undefined;
          const urgency =
            typeof parsed.urgency === "string" &&
            VALID_URGENCIES.has(parsed.urgency as HarnessInboxUrgency)
              ? (parsed.urgency as HarnessInboxUrgency)
              : undefined;

          results.push({
            id: parsed.id.trim(),
            ...(typeof parsed.title === "string" && parsed.title.trim()
              ? { title: parsed.title.trim() }
              : {}),
            ...(typeof parsed.ask === "string" && parsed.ask.trim()
              ? { ask: parsed.ask.trim() }
              : {}),
            ...(category ? { category } : {}),
            ...(urgency ? { urgency } : {}),
            ...(typeof parsed.context === "string" && parsed.context.trim()
              ? { context: parsed.context.trim() }
              : {}),
            ...(links.length > 0 ? { links } : {}),
            ...(options.length > 0 ? { options } : {}),
            ...(typeof parsed.relatedThreadKey === "string"
              ? { relatedThreadKey: parsed.relatedThreadKey.trim() || null }
              : typeof parsed.relatedThread === "string"
                ? { relatedThreadKey: parsed.relatedThread.trim() || null }
                : {}),
          });
        }
      } catch {
        // Ignore incomplete or invalid JSON blocks while streaming.
      }
    }
    match = pattern.exec(text);
  }
  return results;
}

export function parseWorkerStatusTags(text: string): ParsedWorkerStatusTags {
  const phaseMatch = text.match(
    /^\s*PHASE:\s*(build|review|release|research|bikin|rilis|riset)\b/im,
  );
  const decisionMatch = text.match(/^\s*DECISION:[ \t]*(.*)$/im);
  const nextMatch = text.match(/^\s*NEXT:[ \t]*(.*)$/im);

  const phase = phaseMatch?.[1] ? normalizePhase(phaseMatch[1]) : null;
  const rawDecision = decisionMatch?.[1]?.trim() ?? "";
  const decision =
    rawDecision.length > 0 && !/^(none|n\/a|tidak ada|-)$/i.test(rawDecision) ? rawDecision : null;
  const rawNext = nextMatch?.[1]?.trim() ?? "";
  const nextStep = rawNext.length > 0 ? rawNext : null;

  return { phase, decision, nextStep };
}

export function buildInboxEnrichPrompt(
  item: Pick<HarnessInboxItem, "id" | "title" | "projectName" | "source" | "context">,
): string {
  const lines = [`[HARNESS_INBOX_ENRICH id=${item.id}]`, `New task/idea from Inbox: ${item.title}`];
  if (item.projectName) lines.push(`Project/repo: ${item.projectName}`);
  if (item.context) lines.push(`Initial notes: ${item.context}`);
  lines.push(
    "",
    "Please gather relevant context, related links, and provide 2-4 clickable decision options (a/b/c).",
    "Include exactly one fenced JSON ```harness-inbox block using the exact same id.",
  );
  return lines.join("\n");
}

export function buildInboxOptionPrompt(
  item: Pick<HarnessInboxItem, "id" | "title" | "ask" | "source" | "links" | "relatedThreadKey">,
  option: HarnessInboxOption,
  policy?: HarnessCoordinatorPolicyRef,
): string {
  const lines = [
    `[Inbox ${item.id}] choose: ${option.key}: ${option.label}`,
    `Item: ${item.title} | source ${item.source}`,
  ];
  if (item.ask && item.ask !== item.title) lines.push(`Requested: ${item.ask}`);
  if (option.description) lines.push(`Option notes: ${option.description}`);
  if (item.links.length > 0) {
    lines.push("Links:");
    for (const link of item.links.slice(0, 5)) {
      lines.push(`- ${link.label}: ${link.url}`);
    }
  }
  if (item.relatedThreadKey) lines.push(`Related thread: ${item.relatedThreadKey}`);
  if (policy) {
    lines.push(buildCoordinatorPolicyInlineSummary(policy.maxWorkers, policy.settings));
  }
  return lines.join("\n");
}

export function buildIssueDelegatePrompt(
  issue: {
    readonly repository?: string;
    readonly key: string;
    readonly title: string;
    readonly url?: string;
    readonly projectTitle?: string;
  },
  userMessage: string,
  policy?: HarnessCoordinatorPolicyRef,
): string {
  const label = issue.repository ? `${issue.repository}#${issue.key}` : `#${issue.key}`;
  const lines = [`[ISSUE ${label}] ${userMessage.trim()}`];
  lines.push(`Title: ${issue.title}`);
  if (issue.projectTitle) lines.push(`Project: ${issue.projectTitle}`);
  if (issue.url) lines.push(`Link: ${issue.url}`);
  if (policy) {
    lines.push(buildCoordinatorPolicyInlineSummary(policy.maxWorkers, policy.settings));
  }
  return lines.join("\n");
}

export function buildPrDelegatePrompt(
  pr: {
    readonly repository: string;
    readonly number: number;
    readonly title: string;
    readonly headBranch?: string;
    readonly baseBranch?: string;
    readonly url?: string;
  },
  userMessage: string,
  policy?: HarnessCoordinatorPolicyRef,
): string {
  const lines = [`[PR ${pr.repository}#${pr.number}] ${userMessage.trim()}`];
  lines.push(`Title: ${pr.title}`);
  if (pr.headBranch || pr.baseBranch) {
    lines.push(`Branch: ${pr.headBranch ?? "?"} -> ${pr.baseBranch ?? "?"}`);
  }
  if (pr.url) lines.push(`Link: ${pr.url}`);
  if (policy) {
    lines.push(buildCoordinatorPolicyInlineSummary(policy.maxWorkers, policy.settings));
  }
  return lines.join("\n");
}

export type WorkerQuickAction = "continue" | "summarize" | "done" | "drop";

export function buildWorkerQuickActionPrompt(
  worker: Pick<
    HarnessWorkerCard,
    "title" | "projectName" | "branch" | "threadKey" | "decisionPrompt"
  >,
  action: WorkerQuickAction,
  customMessage?: string,
): string {
  const header = `[WORKER ${worker.title} · ${worker.projectName}${worker.branch ? ` (${worker.branch})` : ""}]`;
  const trimmed = customMessage?.trim() ?? "";
  switch (action) {
    case "continue":
      return [
        `${header} Continue with the following decision:`,
        trimmed || worker.decisionPrompt || "Continue with your best recommendation.",
        `Thread key: ${worker.threadKey}`,
      ].join("\n");
    case "summarize":
      return [
        `${header} Please summarize the latest status of this worker: completed work, current branch/files, tests run, and any decision waiting on me.`,
        trimmed ? `Additional note: ${trimmed}` : "",
        `Thread key: ${worker.threadKey}`,
      ]
        .filter(Boolean)
        .join("\n");
    case "done":
      return [
        `${header} Mark this worker task as DONE and record a brief summary of the outcome.`,
        trimmed ? `Notes: ${trimmed}` : "",
        `Thread key: ${worker.threadKey}`,
      ]
        .filter(Boolean)
        .join("\n");
    case "drop":
      return [
        `${header} Stop following up on (DROP) this worker task.`,
        trimmed ? `Reason: ${trimmed}` : "",
        `Thread key: ${worker.threadKey}`,
      ]
        .filter(Boolean)
        .join("\n");
  }
}

export function buildWorkerReportToCoordinatorPrompt(
  worker: Pick<HarnessWorkerCard, "title" | "projectName" | "branch" | "threadKey">,
  message: string,
): string {
  return [
    `[FROM WORKER ${worker.title} · ${worker.projectName}] ${message.trim()}`,
    worker.branch ? `Branch: ${worker.branch}` : null,
    `Thread key: ${worker.threadKey}`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

export async function sendMessageToThread(
  targetRef: ScopedThreadRef,
  text: string,
  options?: {
    readonly successTitle?: string;
    readonly silentSuccess?: boolean;
  },
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, error: "Message is empty." };
  }
  if (!readEnvironmentScope(targetRef.environmentId, AuthOrchestrationOperateScope)) {
    const error = "This connection does not have permission to send messages to threads.";
    toastManager.add({ type: "error", title: error });
    return { ok: false, error };
  }
  const shell = readThreadShell(targetRef);
  if (!shell || shell.archivedAt || shell.deletedAt) {
    const error = "Thread is unavailable. Reconnect your coordinator in the sidebar.";
    toastManager.add({ type: "error", title: error });
    return { ok: false, error };
  }
  const result = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.startTurn,
    {
      environmentId: targetRef.environmentId,
      input: {
        threadId: targetRef.threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: trimmed,
          attachments: [],
        },
        runtimeMode: shell.runtimeMode,
        interactionMode: shell.interactionMode,
        dispatchMode: "queue",
      },
    },
    { reportFailure: false },
  );
  if (result._tag === "Failure") {
    const failure = squashAtomCommandFailure(result);
    const error =
      failure instanceof Error
        ? failure.message
        : typeof failure === "string"
          ? failure
          : "Failed to send message to thread.";
    toastManager.add({ type: "error", title: "Failed to send message", description: error });
    return { ok: false, error };
  }
  if (!options?.silentSuccess) {
    toastManager.add({
      type: "success",
      title: options?.successTitle ?? "Sent to coordinator",
    });
  }
  return { ok: true };
}

export async function sendMessageToCoordinator(
  text: string,
  options?: {
    readonly successTitle?: string;
    readonly silentSuccess?: boolean;
  },
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  const coordinator = useHarnessStore.getState().coordinator;
  if (!coordinator) {
    const error = "Select a coordinator thread at the top of the sidebar first.";
    toastManager.add({
      type: "warning",
      title: "Coordinator not connected",
      description: error,
    });
    return { ok: false, error };
  }
  return sendMessageToThread(
    { environmentId: coordinator.environmentId, threadId: coordinator.threadId },
    text,
    {
      successTitle: options?.successTitle ?? `Sent to ${coordinator.alias}`,
      ...(options?.silentSuccess !== undefined ? { silentSuccess: options.silentSuccess } : {}),
    },
  );
}

/**
 * Watches the pinned coordinator's completed assistant messages to:
 * 1) Apply fenced ```harness-inbox``` enrichment payloads to local Inbox items.
 * 2) Auto-register threads launched/referenced by the coordinator for sidebar grouping.
 */
export function useCoordinatorInboxSync(): void {
  const coordinator = useHarnessStore((state) => state.coordinator);
  const lastSyncedMap = useHarnessStore((state) => state.lastSyncedAssistantMessageIds);
  const updateInboxItem = useHarnessStore((state) => state.updateInboxItem);
  const registerCoordinatorChild = useHarnessStore((state) => state.registerCoordinatorChild);
  const markAssistantMessageSynced = useHarnessStore((state) => state.markAssistantMessageSynced);

  const coordinatorRef: ScopedThreadRef | null = coordinator
    ? { environmentId: coordinator.environmentId, threadId: coordinator.threadId }
    : null;
  const visibleItems = useThreadVisibleTurnItems(coordinatorRef);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs coordinator fenced harness-inbox blocks and launched thread links into persisted Zustand harnessStore
  useEffect(() => {
    if (!coordinator || visibleItems.length === 0) return;
    const latestSyncedId = lastSyncedMap[coordinator.threadKey];
    const start = latestSyncedId
      ? visibleItems.findLastIndex((entry) => entry.item.id === latestSyncedId) + 1
      : 0;
    let newest: string | undefined;
    const shellsByThreadId = new Map<string, string>();
    for (const shell of readThreadShells()) {
      if (shell.archivedAt !== null || shell.deletedAt !== null) continue;
      const key = scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id));
      if (key !== coordinator.threadKey) shellsByThreadId.set(shell.id, key);
    }

    for (let i = start; i < visibleItems.length; i += 1) {
      const item = visibleItems[i]?.item;
      if (!item || item.type !== "assistant_message") continue;
      if (item.streaming) break;
      newest = item.id;

      for (const referencedId of extractReferencedThreadIds(item.text)) {
        const matchedKey = shellsByThreadId.get(referencedId);
        if (matchedKey) registerCoordinatorChild(matchedKey);
      }

      const blocks = parseHarnessInboxBlocks(item.text);
      if (blocks.length > 0) {
        const currentItems = useHarnessStore.getState().inboxItems;
        for (const patch of blocks) {
          const exists = currentItems.some(
            (candidate) =>
              candidate.id === patch.id &&
              candidate.status !== "done" &&
              Date.parse(candidate.createdAt) <= DateTime.toEpochMillis(item.updatedAt),
          );
          if (!exists) continue;
          if (patch.relatedThreadKey && patch.relatedThreadKey !== coordinator.threadKey) {
            registerCoordinatorChild(patch.relatedThreadKey);
          }
          updateInboxItem(
            patch.id,
            {
              status: "open",
              ...(patch.title !== undefined ? { title: patch.title } : {}),
              ...(patch.ask !== undefined ? { ask: patch.ask } : {}),
              ...(patch.category !== undefined ? { category: patch.category } : {}),
              ...(patch.urgency !== undefined ? { urgency: patch.urgency } : {}),
              ...(patch.context !== undefined ? { context: patch.context } : {}),
              ...(patch.links !== undefined ? { links: patch.links } : {}),
              ...(patch.options !== undefined
                ? {
                    options: patch.options,
                    chosenOptionKey: null,
                    chosenOptionLabel: null,
                    chosenAt: null,
                  }
                : {}),
              ...(patch.relatedThreadKey !== undefined
                ? { relatedThreadKey: patch.relatedThreadKey }
                : {}),
            },
            `Enriched by ${coordinator.alias}`,
          );
        }
      }
    }
    if (newest) markAssistantMessageSynced(coordinator.threadKey, newest);
  }, [
    coordinator,
    lastSyncedMap,
    markAssistantMessageSynced,
    registerCoordinatorChild,
    updateInboxItem,
    visibleItems,
  ]);
}
