import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type {
  CoordinatorDelegationMode,
  CoordinatorInboxDispatchMode,
  CoordinatorResponseLanguage,
  CoordinatorSettingsTab,
  CoordinatorWorkspaceStrategy,
  HarnessCoordinatorConfig,
  HarnessCoordinatorDraft,
  HarnessCoordinatorSettings,
  HarnessInboxCategory,
  HarnessInboxHistoryEntry,
  HarnessInboxItem,
  HarnessInboxLink,
  HarnessInboxOption,
  HarnessInboxUrgency,
  HarnessOverlayKind,
  HarnessSpawnWorkerDraft,
  HarnessWorkerMeta,
} from "./types";

export const DEFAULT_COORDINATOR = "Karina";

export const DEFAULT_COORDINATOR_SETTINGS: HarnessCoordinatorSettings = {
  responseLanguage: "id",
  defaultWorkspaceStrategy: "worktree",
  delegationMode: "autonomous-local",
  autoEnrichInbox: true,
  inboxDispatchMode: "side-chat",
  autoSyncInboxSideChats: true,
  autoGroupWorkers: true,
  showSettledInKanban: false,
  staleWorkerHours: 24,
  requireWorkerStatusTags: true,
  defaultWorkerModelSelection: null,
  guardrails: {
    requireApprovalGitPushPr: true,
    requireApprovalIssues: true,
    requireApprovalDeploy: true,
    requireApprovalDestructive: true,
  },
  customInstructions: "",
};

const VALID_LANGUAGES = new Set<CoordinatorResponseLanguage>(["id", "en", "auto"]);
const VALID_WORKSPACE_STRATEGIES = new Set<CoordinatorWorkspaceStrategy>([
  "worktree",
  "project-root",
  "ask",
]);
const VALID_DELEGATION_MODES = new Set<CoordinatorDelegationMode>([
  "autonomous-local",
  "plan-first",
  "research-only",
]);
const VALID_INBOX_DISPATCH_MODES = new Set<CoordinatorInboxDispatchMode>(["side-chat", "main"]);

function normalizeModelSelection(value: unknown): ModelSelection | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const candidate = value as Partial<ModelSelection>;
  if (
    typeof candidate.instanceId === "string" &&
    candidate.instanceId.trim().length > 0 &&
    typeof candidate.model === "string" &&
    candidate.model.trim().length > 0
  ) {
    return value as ModelSelection;
  }
  return null;
}

function normalizeCoordinatorSettings(
  partial?: Partial<HarnessCoordinatorSettings> | null,
): HarnessCoordinatorSettings {
  const rawGuardrails = partial?.guardrails;
  const staleRaw = partial?.staleWorkerHours;
  const staleWorkerHours =
    typeof staleRaw === "number" && Number.isFinite(staleRaw)
      ? Math.min(720, Math.max(1, Math.trunc(staleRaw)))
      : DEFAULT_COORDINATOR_SETTINGS.staleWorkerHours;
  return {
    responseLanguage:
      partial?.responseLanguage && VALID_LANGUAGES.has(partial.responseLanguage)
        ? partial.responseLanguage
        : DEFAULT_COORDINATOR_SETTINGS.responseLanguage,
    defaultWorkspaceStrategy:
      partial?.defaultWorkspaceStrategy &&
      VALID_WORKSPACE_STRATEGIES.has(partial.defaultWorkspaceStrategy)
        ? partial.defaultWorkspaceStrategy
        : DEFAULT_COORDINATOR_SETTINGS.defaultWorkspaceStrategy,
    delegationMode:
      partial?.delegationMode && VALID_DELEGATION_MODES.has(partial.delegationMode)
        ? partial.delegationMode
        : DEFAULT_COORDINATOR_SETTINGS.delegationMode,
    autoEnrichInbox:
      typeof partial?.autoEnrichInbox === "boolean"
        ? partial.autoEnrichInbox
        : DEFAULT_COORDINATOR_SETTINGS.autoEnrichInbox,
    inboxDispatchMode:
      partial?.inboxDispatchMode && VALID_INBOX_DISPATCH_MODES.has(partial.inboxDispatchMode)
        ? partial.inboxDispatchMode
        : DEFAULT_COORDINATOR_SETTINGS.inboxDispatchMode,
    autoSyncInboxSideChats:
      typeof partial?.autoSyncInboxSideChats === "boolean"
        ? partial.autoSyncInboxSideChats
        : DEFAULT_COORDINATOR_SETTINGS.autoSyncInboxSideChats,
    autoGroupWorkers:
      typeof partial?.autoGroupWorkers === "boolean"
        ? partial.autoGroupWorkers
        : DEFAULT_COORDINATOR_SETTINGS.autoGroupWorkers,
    showSettledInKanban:
      typeof partial?.showSettledInKanban === "boolean"
        ? partial.showSettledInKanban
        : DEFAULT_COORDINATOR_SETTINGS.showSettledInKanban,
    staleWorkerHours,
    requireWorkerStatusTags:
      typeof partial?.requireWorkerStatusTags === "boolean"
        ? partial.requireWorkerStatusTags
        : DEFAULT_COORDINATOR_SETTINGS.requireWorkerStatusTags,
    defaultWorkerModelSelection: normalizeModelSelection(partial?.defaultWorkerModelSelection),
    guardrails: {
      requireApprovalGitPushPr:
        typeof rawGuardrails?.requireApprovalGitPushPr === "boolean"
          ? rawGuardrails.requireApprovalGitPushPr
          : DEFAULT_COORDINATOR_SETTINGS.guardrails.requireApprovalGitPushPr,
      requireApprovalIssues:
        typeof rawGuardrails?.requireApprovalIssues === "boolean"
          ? rawGuardrails.requireApprovalIssues
          : DEFAULT_COORDINATOR_SETTINGS.guardrails.requireApprovalIssues,
      requireApprovalDeploy:
        typeof rawGuardrails?.requireApprovalDeploy === "boolean"
          ? rawGuardrails.requireApprovalDeploy
          : DEFAULT_COORDINATOR_SETTINGS.guardrails.requireApprovalDeploy,
      requireApprovalDestructive:
        typeof rawGuardrails?.requireApprovalDestructive === "boolean"
          ? rawGuardrails.requireApprovalDestructive
          : DEFAULT_COORDINATOR_SETTINGS.guardrails.requireApprovalDestructive,
    },
    customInstructions:
      typeof partial?.customInstructions === "string"
        ? partial.customInstructions
        : DEFAULT_COORDINATOR_SETTINGS.customInstructions,
  };
}

const STORAGE_KEY = "t3code:agent-harness:v1";

export interface AddInboxItemInput {
  readonly title: string;
  readonly ask?: string;
  readonly category?: HarnessInboxCategory;
  readonly urgency?: HarnessInboxUrgency;
  readonly source?: string;
  readonly context?: string;
  readonly links?: readonly HarnessInboxLink[];
  readonly options?: readonly HarnessInboxOption[];
  readonly relatedThreadKey?: string | null;
  readonly projectName?: string;
  readonly status?: HarnessInboxItem["status"];
}

export interface OpenOverlayOptions {
  readonly threadRef?: ScopedThreadRef | null;
  readonly projectFilter?: string;
}

export interface HarnessStoreState {
  coordinator: HarnessCoordinatorConfig | null;
  coordinatorDraft: HarnessCoordinatorDraft | null;
  coordinatorAvatarDataUrl: string | null;
  coordinatorPicker: { preferredKey: string | null; initialTab: CoordinatorSettingsTab } | null;
  openCoordinatorPicker: (preferredKey?: string, initialTab?: CoordinatorSettingsTab) => void;
  closeCoordinatorPicker: () => void;
  prepareCoordinatorDraft: (draft: HarnessCoordinatorDraft) => void;
  setCoordinatorAvatar: (dataUrl: string | null) => void;
  coordinatorSettings: HarnessCoordinatorSettings;
  setCoordinatorSettings: (patch: Partial<HarnessCoordinatorSettings>) => void;
  resetCoordinatorSettings: () => void;
  maxWorkers: number;
  activeOverlay: HarnessOverlayKind;
  overlayThreadRef: ScopedThreadRef | null;
  kanbanProjectFilter: string;
  selectedWorkerSessionKey: string | null;
  selectedInboxKey: string | null;
  spawnWorkerDraft: HarnessSpawnWorkerDraft | null;
  openSpawnWorker: (draft?: HarnessSpawnWorkerDraft) => void;
  closeSpawnWorker: () => void;
  inboxItems: HarnessInboxItem[];
  nextInboxSeq: number;
  workerMetaByThreadKey: Record<string, HarnessWorkerMeta>;
  lastSyncedAssistantMessageIds: Record<string, string>;
  coordinatorChildKeys: Record<string, true>;
  coordinatorGroupOverrides: Record<string, "grouped" | "ungrouped">;
  coordinatorGroupExpanded: boolean;
  gitGraphDiffStyle: "unified" | "split";
  gitGraphDiffWrap: boolean;

  setCoordinator: (config: HarnessCoordinatorConfig) => void;
  clearCoordinator: () => void;
  setCoordinatorAlias: (alias: string) => void;
  setMaxWorkers: (max: number) => void;
  setGitGraphDiffStyle: (style: "unified" | "split") => void;
  setGitGraphDiffWrap: (wrap: boolean) => void;

  openOverlay: (overlay: Exclude<HarnessOverlayKind, null>, options?: OpenOverlayOptions) => void;
  closeOverlay: () => void;
  setKanbanProjectFilter: (projectName: string) => void;
  openWorkerSession: (threadKey: string) => void;
  closeWorkerSession: () => void;
  setSelectedInboxKey: (key: string | null) => void;

  registerCoordinatorChild: (threadKey: string) => void;
  setCoordinatorGroupOverride: (threadKey: string, mode: "grouped" | "ungrouped" | null) => void;
  toggleCoordinatorGroupExpanded: () => void;

  addInboxItem: (input: AddInboxItemInput) => HarnessInboxItem;
  updateInboxItem: (
    id: string,
    patch: Partial<
      Pick<
        HarnessInboxItem,
        | "title"
        | "ask"
        | "category"
        | "urgency"
        | "status"
        | "context"
        | "links"
        | "options"
        | "relatedThreadKey"
        | "lastSentAt"
        | "chosenOptionKey"
        | "chosenOptionLabel"
        | "chosenAt"
        | "sideChatThreadId"
        | "sideChatEnvironmentId"
        | "sideChatMergedRunId"
        | "sideChatSyncedAt"
        | "projectName"
      >
    >,
    historyText?: string,
  ) => void;
  markInboxDone: (id: string, note?: string) => void;
  dismissInboxItem: (id: string) => void;
  appendInboxHistory: (id: string, text: string) => void;

  setWorkerMeta: (threadKey: string, patch: Partial<HarnessWorkerMeta>) => void;
  markAssistantMessageSynced: (threadKey: string, messageId: string) => void;
}

function nowIso(): string {
  return new Date().toISOString();
}

function createHistoryEntry(text: string): HarnessInboxHistoryEntry {
  return { at: nowIso(), text };
}

export const useHarnessStore = create<HarnessStoreState>()(
  persist(
    (set, get) => ({
      coordinator: null,
      coordinatorDraft: null,
      coordinatorAvatarDataUrl: null,
      coordinatorPicker: null,
      openCoordinatorPicker: (preferredKey, initialTab = "identity") =>
        set({ coordinatorPicker: { preferredKey: preferredKey ?? null, initialTab } }),
      closeCoordinatorPicker: () => set({ coordinatorPicker: null }),
      prepareCoordinatorDraft: (draft) => set({ coordinatorDraft: draft, coordinatorPicker: null }),
      setCoordinatorAvatar: (dataUrl) => set({ coordinatorAvatarDataUrl: dataUrl }),
      coordinatorSettings: DEFAULT_COORDINATOR_SETTINGS,
      setCoordinatorSettings: (patch) =>
        set((state) => ({
          coordinatorSettings: normalizeCoordinatorSettings({
            ...state.coordinatorSettings,
            ...patch,
            guardrails: {
              ...state.coordinatorSettings.guardrails,
              ...patch.guardrails,
            },
          }),
        })),
      resetCoordinatorSettings: () =>
        set({ maxWorkers: 20, coordinatorSettings: DEFAULT_COORDINATOR_SETTINGS }),
      maxWorkers: 20,
      activeOverlay: null,
      overlayThreadRef: null,
      kanbanProjectFilter: "",
      selectedWorkerSessionKey: null,
      selectedInboxKey: null,
      spawnWorkerDraft: null,
      openSpawnWorker: (draft) => set({ spawnWorkerDraft: draft ?? {} }),
      closeSpawnWorker: () => set({ spawnWorkerDraft: null }),
      inboxItems: [],
      nextInboxSeq: 1,
      workerMetaByThreadKey: {},
      lastSyncedAssistantMessageIds: {},
      coordinatorChildKeys: {},
      coordinatorGroupOverrides: {},
      coordinatorGroupExpanded: true,
      gitGraphDiffStyle: "unified",
      gitGraphDiffWrap: true,

      setCoordinator: (config) =>
        set({
          coordinator: { ...config, alias: config.alias.trim() || DEFAULT_COORDINATOR },
          coordinatorDraft: null,
          coordinatorPicker: null,
        }),
      clearCoordinator: () =>
        set({ coordinator: null, coordinatorDraft: null, coordinatorPicker: null }),
      setCoordinatorAlias: (alias) =>
        set((state) => {
          if (!state.coordinator) return state;
          const trimmed = alias.trim();
          return {
            coordinator: {
              ...state.coordinator,
              alias: trimmed || DEFAULT_COORDINATOR,
            },
          };
        }),
      setGitGraphDiffStyle: (style) => set({ gitGraphDiffStyle: style }),
      setGitGraphDiffWrap: (wrap) => set({ gitGraphDiffWrap: wrap }),
      setMaxWorkers: (max) =>
        set({
          maxWorkers: Number.isFinite(max) ? Math.min(100, Math.max(1, Math.trunc(max))) : 20,
        }),

      openOverlay: (overlay, options) =>
        set((state) => ({
          activeOverlay: overlay,
          overlayThreadRef:
            options?.threadRef !== undefined ? options.threadRef : state.overlayThreadRef,
          kanbanProjectFilter:
            options?.projectFilter !== undefined
              ? options.projectFilter
              : state.kanbanProjectFilter,
        })),
      closeOverlay: () =>
        set({ activeOverlay: null, overlayThreadRef: null, selectedWorkerSessionKey: null }),
      setKanbanProjectFilter: (projectName) => set({ kanbanProjectFilter: projectName }),
      openWorkerSession: (threadKey) => set({ selectedWorkerSessionKey: threadKey }),
      closeWorkerSession: () => set({ selectedWorkerSessionKey: null }),
      setSelectedInboxKey: (key) => set({ selectedInboxKey: key }),

      registerCoordinatorChild: (threadKey) =>
        set((state) => {
          if (!threadKey || state.coordinatorChildKeys[threadKey]) return state;
          return {
            coordinatorChildKeys: { ...state.coordinatorChildKeys, [threadKey]: true },
          };
        }),
      setCoordinatorGroupOverride: (threadKey, mode) =>
        set((state) => {
          const next = { ...state.coordinatorGroupOverrides };
          if (mode === null) delete next[threadKey];
          else next[threadKey] = mode;
          return { coordinatorGroupOverrides: next };
        }),
      toggleCoordinatorGroupExpanded: () =>
        set((state) => ({ coordinatorGroupExpanded: !state.coordinatorGroupExpanded })),

      addInboxItem: (input) => {
        const seq = get().nextInboxSeq;
        const id = `i${seq}`;
        const timestamp = nowIso();
        const item: HarnessInboxItem = {
          id,
          title: input.title.trim(),
          ask: input.ask?.trim() ?? input.title.trim(),
          category: input.category ?? "todo",
          urgency: input.urgency ?? "today",
          status: input.status ?? "open",
          source: input.source?.trim() ?? "Inbox",
          context: input.context?.trim() ?? "",
          links: input.links ?? [],
          options: input.options ?? [],
          relatedThreadKey: input.relatedThreadKey ?? null,
          history: [createHistoryEntry("Added to Inbox")],
          createdAt: timestamp,
          updatedAt: timestamp,
          lastSentAt: null,
          ...(input.projectName ? { projectName: input.projectName } : {}),
        };
        set((state) => ({
          inboxItems: [item, ...state.inboxItems],
          nextInboxSeq: seq + 1,
          selectedInboxKey: `custom:${item.id}`,
        }));
        return item;
      },

      updateInboxItem: (id, patch, historyText) =>
        set((state) => ({
          inboxItems: state.inboxItems.map((item) => {
            if (item.id !== id) return item;
            const timestamp = nowIso();
            return {
              ...item,
              ...patch,
              updatedAt: timestamp,
              history: historyText
                ? [createHistoryEntry(historyText), ...item.history].slice(0, 30)
                : item.history,
            };
          }),
        })),

      markInboxDone: (id, note) =>
        set((state) => ({
          inboxItems: state.inboxItems.map((item) => {
            if (item.id !== id) return item;
            const timestamp = nowIso();
            return {
              ...item,
              status: "done",
              updatedAt: timestamp,
              history: [createHistoryEntry(note ?? "Marked done"), ...item.history].slice(0, 30),
            };
          }),
        })),

      dismissInboxItem: (id) =>
        set((state) => ({
          inboxItems: state.inboxItems.filter((item) => item.id !== id),
          selectedInboxKey:
            state.selectedInboxKey === `custom:${id}` ? null : state.selectedInboxKey,
        })),

      appendInboxHistory: (id, text) =>
        set((state) => ({
          inboxItems: state.inboxItems.map((item) =>
            item.id === id
              ? {
                  ...item,
                  updatedAt: nowIso(),
                  history: [createHistoryEntry(text), ...item.history].slice(0, 30),
                }
              : item,
          ),
        })),

      setWorkerMeta: (threadKey, patch) =>
        set((state) => ({
          workerMetaByThreadKey: {
            ...state.workerMetaByThreadKey,
            [threadKey]: {
              ...state.workerMetaByThreadKey[threadKey],
              ...patch,
            },
          },
        })),

      markAssistantMessageSynced: (threadKey, messageId) =>
        set((state) => ({
          lastSyncedAssistantMessageIds: {
            ...state.lastSyncedAssistantMessageIds,
            [threadKey]: messageId,
          },
        })),
    }),
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      version: 4,
      migrate: (stored) => {
        const saved = stored as Partial<HarnessStoreState>;
        const coordinator = saved?.coordinator;
        const normalizedCoordinator =
          coordinator && (!coordinator.alias?.trim() || coordinator.alias.trim() === "Rani")
            ? { ...coordinator, alias: DEFAULT_COORDINATOR }
            : coordinator;
        return {
          ...saved,
          ...(normalizedCoordinator !== undefined ? { coordinator: normalizedCoordinator } : {}),
          coordinatorAvatarDataUrl: saved?.coordinatorAvatarDataUrl ?? null,
          coordinatorSettings: normalizeCoordinatorSettings(saved?.coordinatorSettings),
          coordinatorChildKeys: saved?.coordinatorChildKeys ?? {},
          coordinatorGroupOverrides: saved?.coordinatorGroupOverrides ?? {},
          coordinatorGroupExpanded: saved?.coordinatorGroupExpanded ?? true,
          gitGraphDiffStyle: saved?.gitGraphDiffStyle === "split" ? "split" : "unified",
          gitGraphDiffWrap:
            typeof saved?.gitGraphDiffWrap === "boolean" ? saved.gitGraphDiffWrap : true,
        };
      },
      partialize: (state) => ({
        coordinator: state.coordinator,
        coordinatorDraft: state.coordinatorDraft,
        coordinatorAvatarDataUrl: state.coordinatorAvatarDataUrl,
        coordinatorSettings: state.coordinatorSettings,
        maxWorkers: state.maxWorkers,
        inboxItems: state.inboxItems,
        nextInboxSeq: state.nextInboxSeq,
        workerMetaByThreadKey: state.workerMetaByThreadKey,
        lastSyncedAssistantMessageIds: state.lastSyncedAssistantMessageIds,
        coordinatorChildKeys: state.coordinatorChildKeys,
        coordinatorGroupOverrides: state.coordinatorGroupOverrides,
        coordinatorGroupExpanded: state.coordinatorGroupExpanded,
        gitGraphDiffStyle: state.gitGraphDiffStyle,
        gitGraphDiffWrap: state.gitGraphDiffWrap,
      }),
    },
  ),
);
