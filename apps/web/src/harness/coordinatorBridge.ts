/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { resolveLatestMergeBackRun } from "@t3tools/client-runtime/state/thread-workflows";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  CommandId,
  type EnvironmentId,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { orchestrationV2WorktreePending } from "@t3tools/shared/orchestrationV2ThreadError";
import { isWebUrl } from "@t3tools/shared/url";
import * as DateTime from "effect/DateTime";
import { createElement, Fragment, useEffect } from "react";

import { toastManager } from "../components/ui/toast";
import { newMessageId, newThreadId, randomUUID } from "../lib/utils";
import { useRightPanelStore } from "../rightPanelStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  readEnvironmentServerConfigLoaded,
  readThreadShell,
  readThreadShells,
  useQuietThreadShell,
  useQuietThreadShells,
  useThreadOutline,
  useThreadVisibleTurnItems,
  waitForThreadShell,
} from "../state/entities";
import { environmentServerConfigsAtom, serverEnvironment } from "../state/server";
import { readEnvironmentScope, readEnvironmentScopeDenied } from "../state/session";
import { environmentThreadDetails, threadEnvironment } from "../state/threads";
import { readWorktreeBaseBranch } from "../worktreeRepositoryChoiceStore";
import { extractReferencedThreadIds, resolveCoordinatorChildKeys } from "./coordinatorGrouping";
import { useHarnessStore } from "./harnessStore";
import type {
  HarnessCoordinatorConfig,
  HarnessCoordinatorSettings,
  HarnessInboxCategory,
  HarnessInboxItem,
  HarnessInboxLink,
  HarnessInboxOption,
  HarnessInboxUrgency,
  HarnessWorkerCard,
  HarnessWorkerDecisionOption,
  HarnessWorkerMeta,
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
    `- Inbox delivery mode: ${settings.inboxDispatchMode === "side-chat" ? "Side chat (/btw, parallel)" : "Main thread"}`,
    `- Auto-sync Inbox side chats back to coordinator: ${settings.autoSyncInboxSideChats ? "On" : "Off"}`,
    `- Auto-group worker threads: ${settings.autoGroupWorkers ? "On" : "Off"}`,
    `- Stale worker alert threshold: ${settings.staleWorkerHours}h`,
  ];
  if (settings.defaultWorkerModelSelection) {
    lines.push(
      `- Default worker model: ${settings.defaultWorkerModelSelection.instanceId} / ${settings.defaultWorkerModelSelection.model}`,
    );
  }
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

export const MANUAL_DECISION_LOCK_ID = "__manual__";

export function decisionLockIdForMeta(
  meta: Pick<HarnessWorkerMeta, "parsedFromMessageId"> | null | undefined,
): string {
  return meta?.parsedFromMessageId ?? MANUAL_DECISION_LOCK_ID;
}

export function isParsedDecisionActive(
  parsedDecision: string | null,
  meta:
    | Pick<HarnessWorkerMeta, "parsedFromMessageId" | "decisionHandledForMessageId">
    | null
    | undefined,
): boolean {
  if (parsedDecision === null) return false;
  return meta?.decisionHandledForMessageId !== decisionLockIdForMeta(meta);
}

export function buildHandoffNote(coordinatorAlias: string, summary: string): string {
  const singleLine = summary.replace(/\s+/g, " ").trim();
  if (!singleLine) return `Decision sent to ${coordinatorAlias} · applying…`;
  const clipped = singleLine.length > 90 ? `${singleLine.slice(0, 87)}…` : singleLine;
  return `Sent to ${coordinatorAlias}: ${clipped}`;
}

export type HarnessWorkerSyncStatus = "applying" | "running" | "needs-decision" | "done";

export interface HarnessWorkerSyncPayload {
  readonly threadKey?: string;
  readonly threadId?: string;
  readonly status?: HarnessWorkerSyncStatus;
  readonly phase?: HarnessWorkerPhase;
  readonly decision?: string | null;
  readonly options?: readonly HarnessWorkerDecisionOption[];
  readonly next?: string | null;
}

export interface ParsedWorkerStatusTags {
  readonly phase: HarnessWorkerPhase | null;
  readonly decision: string | null;
  readonly options: readonly HarnessWorkerDecisionOption[];
  readonly nextStep: string | null;
}

const VALID_CATEGORIES = new Set<HarnessInboxCategory>(["decision", "todo", "review", "info"]);
const VALID_URGENCIES = new Set<HarnessInboxUrgency>(["urgent", "today", "normal"]);
const VALID_WORKER_SYNC_STATUSES = new Set<HarnessWorkerSyncStatus>([
  "applying",
  "running",
  "needs-decision",
  "done",
]);

function normalizeDecisionText(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed.length > 0 && !/^(none|n\/a|tidak ada|-)$/i.test(trimmed) ? trimmed : null;
}

function nextUnusedOptionKey(usedKeys: ReadonlySet<string>, preferredIdx: number): string {
  const preferred = String.fromCharCode(97 + preferredIdx);
  if (!usedKeys.has(preferred)) return preferred;
  for (let code = 97; code <= 122; code += 1) {
    const candidate = String.fromCharCode(code);
    if (!usedKeys.has(candidate)) return candidate;
  }
  return String(preferredIdx + 1);
}

function parseDecisionOptionSegment(
  segment: string,
  idx: number,
  usedKeys: Set<string>,
): HarnessWorkerDecisionOption | null {
  const trimmed = segment.trim();
  if (!trimmed) return null;
  const prefixMatch = trimmed.match(/^\(?([a-z])[).:]\s+(.+)$/i);
  const label = (prefixMatch?.[2] ?? trimmed).trim();
  if (!label) return null;
  const candidateKey = prefixMatch?.[1]?.toLowerCase() ?? String.fromCharCode(97 + idx);
  const key = usedKeys.has(candidateKey) ? nextUnusedOptionKey(usedKeys, idx) : candidateKey;
  usedKeys.add(key);
  return { key, label };
}

function parseDecisionOptionsLine(raw: string): readonly HarnessWorkerDecisionOption[] {
  const trimmed = raw.trim();
  if (!trimmed || /^(none|n\/a|tidak ada|-)$/i.test(trimmed)) return [];
  const usedKeys = new Set<string>();
  const results: HarnessWorkerDecisionOption[] = [];
  const segments = trimmed
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 4);
  for (let idx = 0; idx < segments.length; idx += 1) {
    const segment = segments[idx];
    if (!segment) continue;
    const option = parseDecisionOptionSegment(segment, idx, usedKeys);
    if (option) results.push(option);
  }
  return results;
}

function normalizeWorkerSyncOptions(
  raw: unknown,
): readonly HarnessWorkerDecisionOption[] | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return [];
  if (typeof raw === "string") return parseDecisionOptionsLine(raw);
  if (!Array.isArray(raw)) return undefined;
  const usedKeys = new Set<string>();
  const results: HarnessWorkerDecisionOption[] = [];
  const entries = raw.slice(0, 4);
  for (let idx = 0; idx < entries.length; idx += 1) {
    const entry = entries[idx];
    if (typeof entry === "string") {
      const option = parseDecisionOptionSegment(entry, idx, usedKeys);
      if (option) results.push(option);
      continue;
    }
    if (!isRecord(entry) || typeof entry.label !== "string") continue;
    const label = entry.label.trim();
    if (!label) continue;
    const rawKey =
      typeof entry.key === "string" && entry.key.trim().length > 0
        ? entry.key.trim().toLowerCase()
        : String.fromCharCode(97 + idx);
    const key = usedKeys.has(rawKey) ? nextUnusedOptionKey(usedKeys, idx) : rawKey;
    usedKeys.add(key);
    results.push({ key, label });
  }
  return results;
}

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

export function parseHarnessWorkerBlocks(text: string): readonly HarnessWorkerSyncPayload[] {
  const results: HarnessWorkerSyncPayload[] = [];
  const pattern = /```harness-worker\s*\n([\s\S]*?)```/gi;
  let match: RegExpExecArray | null = pattern.exec(text);
  while (match !== null) {
    const rawJson = match[1]?.trim();
    if (rawJson) {
      try {
        const parsed: unknown = JSON.parse(rawJson);
        if (isRecord(parsed)) {
          const threadKey =
            typeof parsed.threadKey === "string" && parsed.threadKey.trim().length > 0
              ? parsed.threadKey.trim()
              : undefined;
          const threadId =
            typeof parsed.threadId === "string" && parsed.threadId.trim().length > 0
              ? parsed.threadId.trim()
              : undefined;
          if (threadKey || threadId) {
            const status =
              typeof parsed.status === "string" &&
              VALID_WORKER_SYNC_STATUSES.has(parsed.status as HarnessWorkerSyncStatus)
                ? (parsed.status as HarnessWorkerSyncStatus)
                : undefined;
            const phase =
              typeof parsed.phase === "string"
                ? (normalizePhase(parsed.phase) ?? undefined)
                : undefined;
            const decision =
              parsed.decision === null
                ? null
                : typeof parsed.decision === "string"
                  ? normalizeDecisionText(parsed.decision)
                  : undefined;
            const options = normalizeWorkerSyncOptions(parsed.options);
            const rawNext = parsed.next !== undefined ? parsed.next : parsed.nextStep;
            const next =
              rawNext === null
                ? null
                : typeof rawNext === "string"
                  ? rawNext.trim() || null
                  : undefined;

            results.push({
              ...(threadKey ? { threadKey } : {}),
              ...(threadId ? { threadId } : {}),
              ...(status ? { status } : {}),
              ...(phase ? { phase } : {}),
              ...(decision !== undefined ? { decision } : {}),
              ...(options !== undefined ? { options } : {}),
              ...(next !== undefined ? { next } : {}),
            });
          }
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
  const optionsMatch = text.match(/^\s*OPTIONS:[ \t]*(.*)$/im);
  const nextMatch = text.match(/^\s*NEXT:[ \t]*(.*)$/im);

  const phase = phaseMatch?.[1] ? normalizePhase(phaseMatch[1]) : null;
  const decision = normalizeDecisionText(decisionMatch?.[1] ?? "");
  const options = parseDecisionOptionsLine(optionsMatch?.[1] ?? "");
  const rawNext = nextMatch?.[1]?.trim() ?? "";
  const nextStep = rawNext.length > 0 ? rawNext : null;

  return { phase, decision, options, nextStep };
}

export function syncWorkerStatusTagsForMessage(
  threadKey: string,
  messageId: string,
  text: string,
  messageUpdatedAtMs?: number,
): boolean {
  const store = useHarnessStore.getState();
  const current = store.workerMetaByThreadKey[threadKey];
  if (current?.parsedFromMessageId === messageId) return false;

  const parsed = parseWorkerStatusTags(text);
  const hasPriorParsed = Boolean(current?.parsedFromMessageId);
  const latestActionMs = Math.max(
    current?.handoffAt ? Date.parse(current.handoffAt) : Number.NEGATIVE_INFINITY,
    current?.lastUserActionAt ? Date.parse(current.lastUserActionAt) : Number.NEGATIVE_INFINITY,
    current?.coordinatorSyncedAt
      ? Date.parse(current.coordinatorSyncedAt)
      : Number.NEGATIVE_INFINITY,
  );
  const supersededHistoricalFirstParse =
    !hasPriorParsed &&
    messageUpdatedAtMs !== undefined &&
    Number.isFinite(latestActionMs) &&
    latestActionMs >= messageUpdatedAtMs;

  if (supersededHistoricalFirstParse) {
    store.setWorkerMeta(threadKey, {
      parsedFromMessageId: messageId,
      parsedPhase: current?.parsedPhase ?? parsed.phase,
      parsedOptions: current?.parsedOptions ?? (parsed.options.length > 0 ? parsed.options : null),
      ...(current?.decisionHandledForMessageId === MANUAL_DECISION_LOCK_ID
        ? { decisionHandledForMessageId: messageId }
        : {}),
    });
    return true;
  }

  store.setWorkerMeta(threadKey, {
    parsedPhase: parsed.phase,
    parsedDecision: parsed.decision,
    parsedOptions: parsed.options.length > 0 ? parsed.options : null,
    parsedNextStep: parsed.nextStep,
    parsedFromMessageId: messageId,
    decisionHandledForMessageId: null,
    handoffStatus: null,
    handoffNote: null,
    handoffAt: null,
    handoffFromMessageId: null,
  });
  return true;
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

export function buildWorkerSpawnBrief(input: {
  readonly projectName: string;
  readonly workspaceRoot: string;
  readonly coordinatorAlias: string;
  readonly task: string;
  readonly sourceLabel?: string;
  readonly url?: string;
  readonly workspaceStrategy: "worktree" | "project-root";
  readonly settings: HarnessCoordinatorSettings;
}): string {
  const approvals: string[] = [];
  if (input.settings.guardrails.requireApprovalGitPushPr) {
    approvals.push("git push, creating/commenting/merging Pull Requests");
  }
  if (input.settings.guardrails.requireApprovalIssues) {
    approvals.push("creating/commenting/closing GitHub Issues");
  }
  if (input.settings.guardrails.requireApprovalDeploy) {
    approvals.push("deploy, release, publish, or production DB migration");
  }
  if (input.settings.guardrails.requireApprovalDestructive) {
    approvals.push("deleting branches, worktrees, or important files");
  }

  const lines = [
    `You are an independent Worker for project \`${input.projectName}\` (\`${input.workspaceRoot}\`).`,
    `This task was spawned directly by the user via Coordinator ${input.coordinatorAlias}.`,
    "",
    "## Task",
    input.task.trim(),
  ];
  if (input.sourceLabel || input.url) {
    lines.push("");
    if (input.sourceLabel) lines.push(`Source: ${input.sourceLabel}`);
    if (input.url) lines.push(`Link: ${input.url}`);
  }
  lines.push(
    "",
    "## Rules",
    input.workspaceStrategy === "worktree"
      ? "1. Work in your isolated git worktree so the main branch stays clean."
      : "1. Work carefully in the project root without touching unrelated files.",
    "2. Read the repo, make local edits, and run local lint/typecheck/tests autonomously.",
    approvals.length > 0
      ? `3. Do NOT perform these actions without explicit user approval (PUTUSAN): ${approvals.join("; ")}.`
      : "3. Report any risky external action before running it.",
  );
  if (input.settings.customInstructions.trim()) {
    lines.push("", "## Coordinator Instructions", input.settings.customInstructions.trim());
  }
  if (input.settings.requireWorkerStatusTags) {
    lines.push(
      "",
      "## Final Report Format",
      "- Summary of changes & files touched",
      "- Local branch / git status (pushed or not)",
      "- Verification & test results",
      "- Any decision waiting on the user",
      "",
      "End your final reply with these exact status lines:",
      "PHASE: bikin | review | rilis | riset",
      "DECISION: <short question if waiting on user, otherwise empty>",
      "OPTIONS: <optional: a) Option 1 | b) Option 2 | c) Option 3>",
      "NEXT: <1-line next step>",
    );
  }
  return lines.join("\n");
}

export function canDispatchInboxToSideChat(input: {
  readonly inboxDispatchMode: HarnessCoordinatorSettings["inboxDispatchMode"];
  readonly supportsSideChats: boolean;
  readonly coordinatorShell: Pick<
    EnvironmentThreadShell,
    "lineage" | "delegatedFrom" | "worktreePath"
  >;
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
}): boolean {
  return (
    input.inboxDispatchMode === "side-chat" &&
    input.supportsSideChats &&
    input.coordinatorShell.lineage.sideChat !== true &&
    input.coordinatorShell.lineage.relationshipToParent !== "subagent" &&
    input.coordinatorShell.delegatedFrom == null &&
    !orchestrationV2WorktreePending(input.coordinatorShell.worktreePath, input.runs)
  );
}

export function buildWorkerLaunchPrepareWorktree(input: {
  readonly workspaceStrategy: "worktree" | "project-root";
  readonly workspaceRoot: string;
  readonly baseBranch?: string | null;
  readonly fallbackBaseBranch?: string | null;
  readonly startFromOrigin?: boolean;
}):
  | {
      readonly projectCwd: string;
      readonly requireWorktree: true;
      readonly baseBranch?: string;
      readonly startFromOrigin?: true;
    }
  | undefined {
  if (input.workspaceStrategy !== "worktree") return undefined;
  const resolvedBaseBranch = input.baseBranch?.trim() || input.fallbackBaseBranch?.trim() || "";
  return {
    projectCwd: input.workspaceRoot,
    requireWorktree: true,
    ...(resolvedBaseBranch ? { baseBranch: resolvedBaseBranch } : {}),
    ...(input.startFromOrigin ? { startFromOrigin: true as const } : {}),
  };
}

export async function launchWorkerThread(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly projectName: string;
  readonly workspaceRoot: string;
  readonly title: string;
  readonly brief: string;
  readonly modelSelection: ModelSelection;
  readonly workspaceStrategy: "worktree" | "project-root";
  readonly baseBranch?: string | null;
  readonly startFromOrigin?: boolean;
  readonly inboxItemId?: string;
}): Promise<
  | { readonly ok: true; readonly threadRef: ScopedThreadRef; readonly threadKey: string }
  | { readonly ok: false; readonly error: string }
> {
  if (!readEnvironmentScope(input.environmentId, AuthOrchestrationOperateScope)) {
    const error = "This connection does not have permission to launch worker threads.";
    toastManager.add({ type: "error", title: error });
    return { ok: false, error };
  }
  const { coordinator, coordinatorSettings } = useHarnessStore.getState();
  const coordinatorShell = coordinator
    ? readThreadShell({
        environmentId: coordinator.environmentId,
        threadId: coordinator.threadId,
      })
    : null;
  const runtimeMode: RuntimeMode = coordinatorShell?.runtimeMode ?? "auto-accept-edits";
  const interactionMode: ProviderInteractionMode =
    coordinatorSettings.delegationMode === "plan-first" ? "plan" : "default";
  const prepareWorktree = buildWorkerLaunchPrepareWorktree({
    workspaceStrategy: input.workspaceStrategy,
    workspaceRoot: input.workspaceRoot,
    baseBranch: input.baseBranch ?? null,
    fallbackBaseBranch: readWorktreeBaseBranch({
      environmentId: input.environmentId,
      id: input.projectId,
    }),
    ...(input.startFromOrigin !== undefined ? { startFromOrigin: input.startFromOrigin } : {}),
  });
  const threadId = newThreadId();
  const createdAt = new Date().toISOString();
  const title = input.title.trim().slice(0, 80) || "Worker task";
  const result = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.startTurn,
    {
      environmentId: input.environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: input.brief.trim(),
          attachments: [],
        },
        modelSelection: input.modelSelection,
        titleSeed: title,
        runtimeMode,
        interactionMode,
        bootstrap: {
          createThread: {
            projectId: input.projectId,
            title,
            modelSelection: input.modelSelection,
            runtimeMode,
            interactionMode,
            branch: null,
            worktreePath: null,
            createdAt,
          },
          ...(prepareWorktree ? { prepareWorktree } : {}),
          runSetupScript: true,
        },
        createdAt,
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
          : "Failed to launch worker thread.";
    toastManager.add({ type: "error", title: "Could not spawn worker", description: error });
    return { ok: false, error };
  }
  const threadRef = scopeThreadRef(input.environmentId, threadId);
  const threadKey = scopedThreadKey(threadRef);
  useHarnessStore.getState().registerCoordinatorChild(threadKey);
  if (input.inboxItemId) {
    useHarnessStore
      .getState()
      .updateInboxItem(
        input.inboxItemId,
        { relatedThreadKey: threadKey, lastSentAt: createdAt },
        `Spawned worker (${input.modelSelection.model}) in ${input.projectName}`,
      );
  }
  toastManager.add({
    type: "success",
    title: `Worker started in ${input.projectName}`,
    description: `Model: ${input.modelSelection.model}`,
  });
  return { ok: true, threadRef, threadKey };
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

export function buildConnectedInboxContextNote(
  currentItemId: string,
  items: readonly HarnessInboxItem[],
): string {
  const related = items
    .filter(
      (item) =>
        item.id !== currentItemId &&
        item.status !== "done" &&
        (Boolean(item.chosenOptionKey) || Boolean(item.sideChatThreadId)),
    )
    .toSorted((left, right) => {
      const leftUnsynced = left.sideChatSyncedAt ? 1 : 0;
      const rightUnsynced = right.sideChatSyncedAt ? 1 : 0;
      if (leftUnsynced !== rightUnsynced) return leftUnsynced - rightUnsynced;
      return Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
    })
    .slice(0, 4);

  if (related.length === 0) return "";
  const lines = ["[Connected Inbox context (other active items)]"];
  for (const item of related) {
    if (item.chosenOptionKey) {
      const labelPart = item.chosenOptionLabel ? `: ${item.chosenOptionLabel}` : "";
      const sideChatPart = item.sideChatThreadId ? ` (side chat: ${item.sideChatThreadId})` : "";
      lines.push(
        `- [${item.id}] ${item.title} · chose ${item.chosenOptionKey}${labelPart}${sideChatPart}`,
      );
    } else if (item.sideChatThreadId) {
      lines.push(
        `- [${item.id}] ${item.title} · in progress in side chat: ${item.sideChatThreadId}`,
      );
    }
  }
  return lines.join("\n");
}

export async function settleWorkerThread(
  targetRef: ScopedThreadRef,
  options?: { readonly silent?: boolean },
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  if (readEnvironmentScopeDenied(targetRef.environmentId, AuthOrchestrationOperateScope)) {
    const error = "This connection does not have permission to settle threads.";
    if (!options?.silent) {
      toastManager.add({ type: "error", title: error });
    }
    return { ok: false, error };
  }
  if (!readEnvironmentServerConfigLoaded(targetRef.environmentId)) {
    return { ok: false, error: "Environment server config is not loaded yet." };
  }
  const result = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.settle,
    {
      environmentId: targetRef.environmentId,
      input: { threadId: targetRef.threadId },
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
          : "Failed to settle worker thread.";
    if (!options?.silent) {
      toastManager.add({ type: "error", title: "Could not settle worker", description: error });
    }
    return { ok: false, error };
  }
  return { ok: true };
}

export async function stopWorkerThreadSession(
  targetRef: ScopedThreadRef,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  if (!readEnvironmentScope(targetRef.environmentId, AuthOrchestrationOperateScope)) {
    return {
      ok: false,
      error: "This connection does not have permission to stop worker sessions.",
    };
  }
  const shell = readThreadShell(targetRef);
  if (!shell || shell.runtime === null) {
    return { ok: true };
  }
  const result = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.stopSession,
    {
      environmentId: targetRef.environmentId,
      input: { threadId: targetRef.threadId },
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
          : "Failed to stop worker session.";
    return { ok: false, error };
  }
  return { ok: true };
}

export async function sendMessageToThread(
  targetRef: ScopedThreadRef,
  text: string,
  options?: {
    readonly successTitle?: string;
    readonly silentSuccess?: boolean;
    readonly dispatchMode?: "auto" | "steer" | "queue" | "start";
    readonly interactionMode?: "default" | "plan";
    readonly titleSeed?: string;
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
        ...(options?.titleSeed !== undefined ? { titleSeed: options.titleSeed } : {}),
        runtimeMode: shell.runtimeMode,
        interactionMode: options?.interactionMode ?? shell.interactionMode,
        dispatchMode: options?.dispatchMode ?? "auto",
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

export async function sendInboxMessageToCoordinator(
  item: Pick<HarnessInboxItem, "id" | "title" | "sideChatThreadId" | "sideChatEnvironmentId">,
  text: string,
  options?: {
    readonly successTitle?: string;
    readonly silentSuccess?: boolean;
  },
): Promise<
  | { readonly ok: true; readonly mode: "side-chat"; readonly sideChatRef: ScopedThreadRef }
  | { readonly ok: true; readonly mode: "main" }
  | { readonly ok: false; readonly error: string }
> {
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, error: "Message is empty." };
  }
  const { coordinator, coordinatorSettings, inboxItems } = useHarnessStore.getState();
  if (!coordinator) {
    const error = "Select a coordinator thread at the top of the sidebar first.";
    toastManager.add({
      type: "warning",
      title: "Coordinator not connected",
      description: error,
    });
    return { ok: false, error };
  }
  const coordinatorRef: ScopedThreadRef = {
    environmentId: coordinator.environmentId,
    threadId: coordinator.threadId,
  };
  if (!readEnvironmentScope(coordinator.environmentId, AuthOrchestrationOperateScope)) {
    const error = "This connection does not have permission to send messages to threads.";
    toastManager.add({ type: "error", title: error });
    return { ok: false, error };
  }
  const coordinatorShell = readThreadShell(coordinatorRef);
  if (!coordinatorShell || coordinatorShell.archivedAt || coordinatorShell.deletedAt) {
    const error = "Thread is unavailable. Reconnect your coordinator in the sidebar.";
    toastManager.add({ type: "error", title: error });
    return { ok: false, error };
  }

  const serverConfig =
    appAtomRegistry.get(environmentServerConfigsAtom).get(coordinator.environmentId) ??
    appAtomRegistry.get(serverEnvironment.configValueAtom(coordinator.environmentId));
  const supportsSideChats = serverConfig?.environment.capabilities.sideChats === true;
  const coordinatorOutline = appAtomRegistry.get(
    environmentThreadDetails.threadOutlineAtom(coordinatorRef),
  );
  const canUseSideChat = canDispatchInboxToSideChat({
    inboxDispatchMode: coordinatorSettings.inboxDispatchMode,
    supportsSideChats,
    coordinatorShell,
    runs: coordinatorOutline?.projection.runs ?? [],
  });

  if (canUseSideChat) {
    if (item.sideChatThreadId && item.sideChatEnvironmentId === coordinator.environmentId) {
      const existingRef = scopeThreadRef(coordinator.environmentId, item.sideChatThreadId);
      const existingShell = readThreadShell(existingRef);
      if (
        existingShell &&
        existingShell.archivedAt === null &&
        existingShell.deletedAt === null &&
        existingShell.lineage.sideChat === true &&
        existingShell.lineage.parentThreadId === coordinator.threadId
      ) {
        const reusedResult = await sendMessageToThread(existingRef, trimmed, {
          dispatchMode: "auto",
          interactionMode: "default",
          successTitle: options?.successTitle ?? `Sent to ${coordinator.alias} (side chat)`,
          ...(options?.silentSuccess !== undefined ? { silentSuccess: options.silentSuccess } : {}),
        });
        if (reusedResult.ok) {
          return { ok: true, mode: "side-chat", sideChatRef: existingRef };
        }
        return reusedResult;
      }
    }

    const targetThreadId = newThreadId();
    const commandId = CommandId.make(randomUUID());
    const sideChatRef = scopeThreadRef(coordinator.environmentId, targetThreadId);
    const sideChatTitle = `Inbox: ${item.title.trim().slice(0, 60) || item.id}`;
    const forkResult = await runAtomCommand(
      appAtomRegistry,
      threadEnvironment.forkSideChat,
      {
        environmentId: coordinator.environmentId,
        input: {
          commandId,
          sourceThreadId: coordinator.threadId,
          targetThreadId,
          title: sideChatTitle,
        },
      },
      { reportFailure: false },
    );

    if (forkResult._tag === "Failure") {
      const failure = squashAtomCommandFailure(forkResult);
      const error =
        failure instanceof Error
          ? failure.message
          : typeof failure === "string"
            ? failure
            : "Failed to start side chat.";
      toastManager.add({
        type: "error",
        title: "Could not start side chat",
        description: error,
      });
      return { ok: false, error };
    }

    const sideChatReady = await waitForThreadShell(sideChatRef, 8_000);
    const forkedShell = sideChatReady ? readThreadShell(sideChatRef) : null;
    if (
      !sideChatReady ||
      !forkedShell ||
      forkedShell.archivedAt !== null ||
      forkedShell.deletedAt !== null
    ) {
      void runAtomCommand(
        appAtomRegistry,
        threadEnvironment.delete,
        {
          environmentId: coordinator.environmentId,
          input: { threadId: targetThreadId, onlyIfUnused: true },
        },
        { reportFailure: false },
      );
      const error = "The side chat was created, but did not become ready in time.";
      toastManager.add({
        type: "error",
        title: "Could not start side chat",
        description: error,
      });
      return { ok: false, error };
    }

    const contextNote = buildConnectedInboxContextNote(item.id, inboxItems);
    const finalPrompt = contextNote ? `${trimmed}\n\n${contextNote}` : trimmed;
    const startResult = await sendMessageToThread(sideChatRef, finalPrompt, {
      dispatchMode: "start",
      interactionMode: "default",
      titleSeed: sideChatTitle,
      successTitle: options?.successTitle ?? `Running in ${coordinator.alias} side chat`,
      ...(options?.silentSuccess !== undefined ? { silentSuccess: options.silentSuccess } : {}),
    });
    if (!startResult.ok) {
      void runAtomCommand(
        appAtomRegistry,
        threadEnvironment.delete,
        {
          environmentId: coordinator.environmentId,
          input: { threadId: targetThreadId, onlyIfUnused: true },
        },
        { reportFailure: false },
      );
      return startResult;
    }
    useHarnessStore.getState().updateInboxItem(item.id, {
      sideChatThreadId: targetThreadId,
      sideChatEnvironmentId: coordinator.environmentId,
      sideChatMergedRunId: null,
      sideChatSyncedAt: null,
    });
    if (typeof window !== "undefined") {
      useRightPanelStore.getState().openThread(coordinatorRef, targetThreadId);
    }
    return { ok: true, mode: "side-chat", sideChatRef };
  }

  const mainResult = await sendMessageToThread(coordinatorRef, trimmed, {
    dispatchMode: "auto",
    successTitle:
      options?.successTitle ??
      (coordinatorSettings.inboxDispatchMode === "side-chat"
        ? `Sent to ${coordinator.alias} (main thread)`
        : `Sent to ${coordinator.alias}`),
    ...(options?.silentSuccess !== undefined ? { silentSuccess: options.silentSuccess } : {}),
  });
  if (!mainResult.ok) return mainResult;
  return { ok: true, mode: "main" };
}

export async function mergeInboxSideChatToCoordinator(input: {
  readonly itemId: string;
  readonly environmentId: EnvironmentId;
  readonly sideChatThreadId: ThreadId;
  readonly coordinatorThreadId: ThreadId;
  readonly coordinatorAlias: string;
  readonly runId: RunId;
}): Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string; readonly transient: boolean }
> {
  const result = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.mergeBack,
    {
      environmentId: input.environmentId,
      input: {
        sourceThreadId: input.sideChatThreadId,
        targetThreadId: input.coordinatorThreadId,
        runId: input.runId,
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
          : "Failed to sync side chat context back to coordinator.";
    const transient =
      error.includes("Finish or stop") || error.includes("already has pending context");
    return { ok: false, error, transient };
  }
  useHarnessStore.getState().updateInboxItem(
    input.itemId,
    {
      sideChatMergedRunId: input.runId,
      sideChatSyncedAt: new Date().toISOString(),
    },
    `Synced context back to ${input.coordinatorAlias}`,
  );
  return { ok: true };
}

const inFlightMergeKeys = new Set<string>();
const failedMergeKeys = new Set<string>();
const retryCooldownUntil = new Map<string, number>();

type PendingAssistantSyncState = {
  coordinatorThreadKey: string;
  lastSyncedId: string | undefined;
  lastVisibleItems: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  lastShells: ReadonlyArray<EnvironmentThreadShell>;
  unresolvedIds: Set<string>;
};

const appliedInboxMessageKeys = new Set<string>();
const appliedWorkerMessageKeys = new Set<string>();
const pendingAssistantSyncByKey = new Map<string, PendingAssistantSyncState>();
const syncedSnapshotByKey = new Map<
  string,
  {
    coordinatorThreadKey: string;
    lastSyncedId: string | undefined;
    lastVisibleItems: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  }
>();

export function resetCoordinatorSyncState(): void {
  appliedInboxMessageKeys.clear();
  appliedWorkerMessageKeys.clear();
  pendingAssistantSyncByKey.clear();
  syncedSnapshotByKey.clear();
}

export function applyAssistantItemsToCoordinatorState(
  syncKey: string,
  visibleItems: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  coordinator: HarnessCoordinatorConfig,
  shells?: ReadonlyArray<EnvironmentThreadShell>,
): void {
  if (visibleItems.length === 0) return;
  const store = useHarnessStore.getState();
  const latestSyncedId = store.lastSyncedAssistantMessageIds[syncKey];
  const availableShells = shells ?? readThreadShells();

  const pending = pendingAssistantSyncByKey.get(syncKey);
  if (
    pending &&
    pending.coordinatorThreadKey === coordinator.threadKey &&
    pending.lastSyncedId === latestSyncedId &&
    pending.lastVisibleItems === visibleItems
  ) {
    if (pending.lastShells === availableShells) return;
    let hasCandidateShell = false;
    for (const shell of availableShells) {
      if (pending.unresolvedIds.has(shell.id)) {
        hasCandidateShell = true;
        break;
      }
    }
    if (!hasCandidateShell) {
      pending.lastShells = availableShells;
      return;
    }
  } else if (!pending) {
    const syncedSnapshot = syncedSnapshotByKey.get(syncKey);
    if (
      syncedSnapshot &&
      syncedSnapshot.coordinatorThreadKey === coordinator.threadKey &&
      syncedSnapshot.lastSyncedId === latestSyncedId &&
      syncedSnapshot.lastVisibleItems === visibleItems
    ) {
      return;
    }
  }

  const start = latestSyncedId
    ? visibleItems.findLastIndex((entry) => entry.item.id === latestSyncedId) + 1
    : 0;
  const shellsByThreadId = new Map<string, string>();
  const shellByThreadKey = new Map<string, EnvironmentThreadShell>();
  const knownNonChildThreadIds = new Set<string>([coordinator.threadId]);
  for (const shell of availableShells) {
    if (shell.archivedAt !== null || shell.deletedAt !== null) {
      knownNonChildThreadIds.add(shell.id);
      continue;
    }
    const key = scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id));
    if (key === coordinator.threadKey) {
      knownNonChildThreadIds.add(shell.id);
      continue;
    }
    shellsByThreadId.set(shell.id, key);
    shellByThreadKey.set(key, shell);
  }

  let newest: string | undefined;
  let blockedByUnresolved = false;
  const unresolvedIds = new Set<string>();
  const enrichedHistoryText = `Enriched by ${coordinator.alias}`;

  for (let i = start; i < visibleItems.length; i += 1) {
    const item = visibleItems[i]?.item;
    if (!item || item.type !== "assistant_message") continue;
    if (item.streaming) break;

    let itemHasUnresolvedRef = false;
    for (const referencedId of extractReferencedThreadIds(item.text)) {
      const matchedKey = shellsByThreadId.get(referencedId);
      if (matchedKey) {
        store.registerCoordinatorChild(matchedKey);
      } else if (!knownNonChildThreadIds.has(referencedId)) {
        itemHasUnresolvedRef = true;
        unresolvedIds.add(referencedId);
      }
    }

    const messageApplyKey = `${syncKey}:${item.id}`;
    if (!appliedInboxMessageKeys.has(messageApplyKey)) {
      const blocks = parseHarnessInboxBlocks(item.text);
      if (blocks.length > 0) {
        const currentItems = useHarnessStore.getState().inboxItems;
        const itemUpdatedMs = DateTime.toEpochMillis(item.updatedAt);
        for (const patch of blocks) {
          const candidate = currentItems.find(
            (entry) =>
              entry.id === patch.id &&
              entry.status !== "done" &&
              Date.parse(entry.createdAt) <= itemUpdatedMs,
          );
          if (!candidate) continue;
          if (patch.relatedThreadKey && patch.relatedThreadKey !== coordinator.threadKey) {
            store.registerCoordinatorChild(patch.relatedThreadKey);
          }
          const alreadyEnriched =
            Date.parse(candidate.updatedAt) >= itemUpdatedMs &&
            candidate.history.some(
              (entry) =>
                entry.text === enrichedHistoryText && Date.parse(entry.at) >= itemUpdatedMs,
            );
          const hasNewerChoice =
            candidate.chosenAt != null && Date.parse(candidate.chosenAt) >= itemUpdatedMs;
          if (alreadyEnriched || hasNewerChoice) continue;

          store.updateInboxItem(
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
            enrichedHistoryText,
          );
        }
      }
      appliedInboxMessageKeys.add(messageApplyKey);
    }

    if (!appliedWorkerMessageKeys.has(messageApplyKey)) {
      const workerBlocks = parseHarnessWorkerBlocks(item.text);
      if (workerBlocks.length > 0) {
        const itemUpdatedMs = DateTime.toEpochMillis(item.updatedAt);
        const itemUpdatedIso = DateTime.formatIso(item.updatedAt);
        const seenWorkerKeysInMessage = new Set<string>();
        for (const block of workerBlocks) {
          let targetThreadKey: string | null = null;
          let targetShell: EnvironmentThreadShell | null = null;
          let targetRef: ScopedThreadRef | null = null;

          if (block.threadKey) {
            targetThreadKey = block.threadKey;
            targetShell = shellByThreadKey.get(targetThreadKey) ?? null;
            targetRef = targetShell
              ? scopeThreadRef(targetShell.environmentId, targetShell.id)
              : parseScopedThreadKey(targetThreadKey);
          } else if (block.threadId) {
            if (knownNonChildThreadIds.has(block.threadId)) continue;
            const matchedKey = shellsByThreadId.get(block.threadId);
            if (matchedKey) {
              targetThreadKey = matchedKey;
              targetShell = shellByThreadKey.get(matchedKey) ?? null;
              targetRef = targetShell
                ? scopeThreadRef(targetShell.environmentId, targetShell.id)
                : null;
            } else {
              targetRef = scopeThreadRef(coordinator.environmentId, block.threadId as ThreadId);
              targetThreadKey = scopedThreadKey(targetRef);
            }
          }

          if (!targetThreadKey || targetThreadKey === coordinator.threadKey) continue;
          if (targetShell === null && targetRef && knownNonChildThreadIds.has(targetRef.threadId)) {
            continue;
          }

          store.registerCoordinatorChild(targetThreadKey);
          const currentMeta = useHarnessStore.getState().workerMetaByThreadKey[targetThreadKey];
          if (!seenWorkerKeysInMessage.has(targetThreadKey)) {
            const alreadySynced =
              currentMeta?.coordinatorSyncedMessageId === item.id ||
              (currentMeta?.coordinatorSyncedAt != null &&
                Date.parse(currentMeta.coordinatorSyncedAt) > itemUpdatedMs);
            const newerHandoff =
              currentMeta?.handoffAt != null && Date.parse(currentMeta.handoffAt) >= itemUpdatedMs;
            const newerUserAction =
              currentMeta?.lastUserActionAt != null &&
              Date.parse(currentMeta.lastUserActionAt) >= itemUpdatedMs;
            if (alreadySynced || newerHandoff || newerUserAction) continue;
            seenWorkerKeysInMessage.add(targetThreadKey);
          }

          const patch: Partial<HarnessWorkerMeta> = {
            coordinatorSyncedMessageId: item.id,
            coordinatorSyncedAt: itemUpdatedIso,
            ...(block.phase !== undefined ? { parsedPhase: block.phase } : {}),
            ...(block.next !== undefined ? { parsedNextStep: block.next } : {}),
          };

          if (block.status === "applying") {
            Object.assign(patch, {
              handoffStatus: "applying" as const,
              handoffNote:
                block.next ??
                currentMeta?.handoffNote ??
                `Decision sent to ${coordinator.alias} · applying…`,
              handoffAt: itemUpdatedIso,
              handoffFromMessageId: currentMeta?.parsedFromMessageId ?? null,
              decisionHandledForMessageId: decisionLockIdForMeta(currentMeta),
              dropped: false,
              ...(block.decision !== undefined ? { parsedDecision: block.decision } : {}),
              ...(block.options !== undefined
                ? { parsedOptions: block.options.length > 0 ? block.options : null }
                : {}),
            });
          } else if (block.status === "running") {
            Object.assign(patch, {
              handoffStatus: null,
              handoffNote: null,
              handoffAt: null,
              handoffFromMessageId: null,
              decisionHandledForMessageId: decisionLockIdForMeta(currentMeta),
              dropped: false,
              parsedDecision: block.decision !== undefined ? block.decision : null,
              parsedOptions:
                block.options !== undefined
                  ? block.options.length > 0
                    ? block.options
                    : null
                  : null,
            });
          } else if (block.status === "needs-decision") {
            Object.assign(patch, {
              handoffStatus: null,
              handoffNote: null,
              handoffAt: null,
              handoffFromMessageId: null,
              decisionHandledForMessageId: null,
              dropped: false,
              ...(block.decision !== undefined ? { parsedDecision: block.decision } : {}),
              ...(block.options !== undefined
                ? { parsedOptions: block.options.length > 0 ? block.options : null }
                : {}),
            });
          } else if (block.status === "done") {
            Object.assign(patch, {
              handoffStatus: null,
              handoffNote: null,
              handoffAt: null,
              handoffFromMessageId: null,
              decisionHandledForMessageId: decisionLockIdForMeta(currentMeta),
              parsedDecision: block.decision !== undefined ? block.decision : null,
              parsedOptions:
                block.options !== undefined
                  ? block.options.length > 0
                    ? block.options
                    : null
                  : null,
              dropped: false,
            });
          } else {
            if (block.decision !== undefined) {
              Object.assign(patch, {
                parsedDecision: block.decision,
                decisionHandledForMessageId:
                  block.decision === null ? decisionLockIdForMeta(currentMeta) : null,
              });
            }
            if (block.options !== undefined) {
              Object.assign(patch, {
                parsedOptions: block.options.length > 0 ? block.options : null,
              });
            }
          }

          store.setWorkerMeta(targetThreadKey, patch);

          if (block.status === "done" && targetRef && targetShell) {
            const isAlreadySettled =
              targetShell.settledOverride === "settled" ||
              (targetShell.settledAt !== null && targetShell.settledOverride !== "active");
            if (!isAlreadySettled) {
              void settleWorkerThread(targetRef, { silent: true });
            }
          }
        }
      }
      appliedWorkerMessageKeys.add(messageApplyKey);
    }

    if (itemHasUnresolvedRef) {
      blockedByUnresolved = true;
    } else if (!blockedByUnresolved) {
      newest = item.id;
    }
  }

  let nextSyncedId = latestSyncedId;
  if (newest && newest !== latestSyncedId) {
    store.markAssistantMessageSynced(syncKey, newest);
    nextSyncedId = newest;
  }

  if (unresolvedIds.size > 0) {
    syncedSnapshotByKey.delete(syncKey);
    pendingAssistantSyncByKey.set(syncKey, {
      coordinatorThreadKey: coordinator.threadKey,
      lastSyncedId: nextSyncedId,
      lastVisibleItems: visibleItems,
      lastShells: availableShells,
      unresolvedIds,
    });
  } else {
    pendingAssistantSyncByKey.delete(syncKey);
    syncedSnapshotByKey.set(syncKey, {
      coordinatorThreadKey: coordinator.threadKey,
      lastSyncedId: nextSyncedId,
      lastVisibleItems: visibleItems,
    });
  }
}

/**
 * Watches the pinned coordinator's completed assistant messages to:
 * 1) Apply fenced ```harness-inbox``` enrichment payloads to local Inbox items.
 * 2) Auto-register threads launched/referenced by the coordinator for sidebar grouping.
 */
export function useCoordinatorInboxSync(shells?: ReadonlyArray<EnvironmentThreadShell>): void {
  const coordinator = useHarnessStore((state) => state.coordinator);

  const coordinatorRef: ScopedThreadRef | null = coordinator
    ? { environmentId: coordinator.environmentId, threadId: coordinator.threadId }
    : null;
  const coordinatorShell = useQuietThreadShell(coordinatorRef);
  const detailRef =
    coordinatorShell && !coordinatorShell.archivedAt && !coordinatorShell.deletedAt
      ? coordinatorRef
      : null;
  const visibleItems = useThreadVisibleTurnItems(detailRef);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs coordinator fenced harness-inbox blocks and launched thread links into persisted Zustand harnessStore
  useEffect(() => {
    if (!coordinator || !detailRef) return;
    applyAssistantItemsToCoordinatorState(coordinator.threadKey, visibleItems, coordinator, shells);
  }, [coordinator, detailRef, shells, visibleItems]);
}

function InboxSideChatWatcher({
  item,
  coordinator,
  shells,
  autoSync,
  coordinatorBusyOrQueued,
  pendingMergeSourceIds,
}: {
  readonly item: HarnessInboxItem;
  readonly coordinator: HarnessCoordinatorConfig;
  readonly shells: ReadonlyArray<EnvironmentThreadShell>;
  readonly autoSync: boolean;
  readonly coordinatorBusyOrQueued: boolean;
  readonly pendingMergeSourceIds: ReadonlySet<ThreadId>;
}) {
  const sideChatThreadId = item.sideChatThreadId!;
  const sideChatRef: ScopedThreadRef = {
    environmentId: coordinator.environmentId,
    threadId: sideChatThreadId,
  };
  const sideChatShell = useQuietThreadShell(sideChatRef);
  const detailRef =
    sideChatShell && !sideChatShell.archivedAt && !sideChatShell.deletedAt ? sideChatRef : null;
  const visibleItems = useThreadVisibleTurnItems(detailRef);
  const sideChatOutline = useThreadOutline(detailRef);
  const syncKey = scopedThreadKey(sideChatRef);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs Inbox side-chat enrichment blocks and referenced worker thread IDs into persisted Zustand harnessStore
  useEffect(() => {
    if (!detailRef) return;
    applyAssistantItemsToCoordinatorState(syncKey, visibleItems, coordinator, shells);
  }, [coordinator, detailRef, shells, syncKey, visibleItems]);

  const latestMergeBackRun = sideChatOutline
    ? resolveLatestMergeBackRun(sideChatOutline.projection)
    : null;
  const hasOtherPendingMergeBack = [...pendingMergeSourceIds].some(
    (sourceId) => sourceId !== sideChatThreadId,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- merges completed Inbox side chats back into the coordinator context once the coordinator is idle
  useEffect(() => {
    if (!autoSync || !detailRef || !latestMergeBackRun) return;
    if (item.sideChatMergedRunId === latestMergeBackRun.id) return;
    if (coordinatorBusyOrQueued || hasOtherPendingMergeBack) return;

    const mergeKey = `${sideChatThreadId}:${latestMergeBackRun.id}`;
    if (inFlightMergeKeys.has(mergeKey) || failedMergeKeys.has(mergeKey)) return;
    const cooldownUntil = retryCooldownUntil.get(mergeKey) ?? 0;
    if (Date.now() < cooldownUntil) return;

    inFlightMergeKeys.add(mergeKey);
    void mergeInboxSideChatToCoordinator({
      itemId: item.id,
      environmentId: coordinator.environmentId,
      sideChatThreadId,
      coordinatorThreadId: coordinator.threadId,
      coordinatorAlias: coordinator.alias,
      runId: latestMergeBackRun.id,
    }).then((result) => {
      inFlightMergeKeys.delete(mergeKey);
      if (!result.ok) {
        if (result.transient) retryCooldownUntil.set(mergeKey, Date.now() + 5_000);
        else failedMergeKeys.add(mergeKey);
      }
    });
  }, [
    autoSync,
    coordinator.alias,
    coordinator.environmentId,
    coordinator.threadId,
    coordinatorBusyOrQueued,
    detailRef,
    hasOtherPendingMergeBack,
    item.id,
    item.sideChatMergedRunId,
    latestMergeBackRun,
    sideChatThreadId,
  ]);

  return null;
}

function WorkerStatusWatcher({
  threadRef,
  threadKey,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly threadKey: string;
}) {
  const shell = useQuietThreadShell(threadRef);
  const detailRef = shell && !shell.archivedAt && !shell.deletedAt ? threadRef : null;
  const visibleItems = useThreadVisibleTurnItems(detailRef);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- extracts PHASE / DECISION / OPTIONS / NEXT tags from each active worker's latest completed reply into persisted harnessStore
  useEffect(() => {
    if (!detailRef || visibleItems.length === 0) return;
    const latest = visibleItems.findLast(
      (entry) => entry.item.type === "assistant_message" && !entry.item.streaming,
    )?.item;
    if (!latest || latest.type !== "assistant_message") return;
    syncWorkerStatusTagsForMessage(
      threadKey,
      latest.id,
      latest.text,
      DateTime.toEpochMillis(latest.updatedAt),
    );
  }, [detailRef, threadKey, visibleItems]);

  return null;
}

const MAX_WATCHED_WORKERS = 12;

export function CoordinatorInboxSyncHost() {
  const shells = useQuietThreadShells();
  useCoordinatorInboxSync(shells);
  const coordinator = useHarnessStore((state) => state.coordinator);
  const autoSync = useHarnessStore((state) => state.coordinatorSettings.autoSyncInboxSideChats);
  const autoGroupWorkers = useHarnessStore((state) => state.coordinatorSettings.autoGroupWorkers);
  const syncedChildKeys = useHarnessStore((state) => state.coordinatorChildKeys);
  const overrides = useHarnessStore((state) => state.coordinatorGroupOverrides);
  const inboxItems = useHarnessStore((state) => state.inboxItems);

  const coordinatorRef: ScopedThreadRef | null = coordinator
    ? { environmentId: coordinator.environmentId, threadId: coordinator.threadId }
    : null;
  const coordinatorShell = useQuietThreadShell(coordinatorRef);
  const coordinatorDetailRef =
    coordinatorShell && !coordinatorShell.archivedAt && !coordinatorShell.deletedAt
      ? coordinatorRef
      : null;
  const coordinatorOutline = useThreadOutline(coordinatorDetailRef);

  const groupedChildKeys = resolveCoordinatorChildKeys({
    coordinator,
    threads: shells,
    syncedChildKeys,
    overrides,
    autoGroup: autoGroupWorkers,
  });
  const watchedWorkers = coordinator
    ? shells
        .filter((shell) => {
          if (
            shell.archivedAt !== null ||
            shell.deletedAt !== null ||
            shell.lineage.sideChat === true
          ) {
            return false;
          }
          const isSettled =
            shell.settledOverride === "settled" ||
            (shell.settledAt !== null && shell.settledOverride !== "active");
          if (isSettled) return false;
          const ref = scopeThreadRef(shell.environmentId, shell.id);
          return scopedThreadKey(ref) !== coordinator.threadKey;
        })
        .toSorted((left, right) => {
          const leftGrouped = groupedChildKeys.has(
            scopedThreadKey(scopeThreadRef(left.environmentId, left.id)),
          )
            ? 1
            : 0;
          const rightGrouped = groupedChildKeys.has(
            scopedThreadKey(scopeThreadRef(right.environmentId, right.id)),
          )
            ? 1
            : 0;
          if (leftGrouped !== rightGrouped) return rightGrouped - leftGrouped;
          return Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
        })
        .slice(0, MAX_WATCHED_WORKERS)
        .map((shell) => {
          const threadRef = scopeThreadRef(shell.environmentId, shell.id);
          return { threadRef, threadKey: scopedThreadKey(threadRef) };
        })
    : [];

  if (!coordinator || !coordinatorDetailRef) return null;

  const coordinatorBusyOrQueued =
    coordinatorOutline?.projection.runs.some(
      (run) =>
        run.status === "preparing" ||
        run.status === "starting" ||
        run.status === "running" ||
        run.status === "waiting" ||
        run.status === "queued",
    ) ?? false;

  const pendingMergeSourceIds = new Set<ThreadId>();
  for (const transfer of coordinatorOutline?.projection.contextTransfers ?? []) {
    if (
      transfer.type === "merge_back" &&
      transfer.status === "pending" &&
      transfer.targetThreadId === coordinator.threadId
    ) {
      pendingMergeSourceIds.add(transfer.sourceThreadId);
    }
  }

  const sideChatItems = inboxItems.filter(
    (item) =>
      item.status !== "done" &&
      item.sideChatThreadId &&
      item.sideChatEnvironmentId === coordinator.environmentId,
  );

  return createElement(
    Fragment,
    null,
    ...sideChatItems.map((item) =>
      createElement(InboxSideChatWatcher, {
        key: `${item.id}:${item.sideChatThreadId}`,
        item,
        coordinator,
        shells,
        autoSync,
        coordinatorBusyOrQueued,
        pendingMergeSourceIds,
      }),
    ),
    ...watchedWorkers.map((worker) =>
      createElement(WorkerStatusWatcher, {
        key: `worker:${worker.threadKey}`,
        threadRef: worker.threadRef,
        threadKey: worker.threadKey,
      }),
    ),
  );
}
