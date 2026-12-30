/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import { scopedThreadKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import {
  CheckIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  Settings2Icon,
  UploadIcon,
} from "lucide-react";
import { type ChangeEvent, useRef, useState } from "react";
import { ProviderModelPicker } from "../../components/chat/ProviderModelPicker";
import { TraitsPicker } from "../../components/chat/TraitsPicker";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { mergeEnvironmentSettings, useClientSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useProjects, useServerConfigs } from "../../state/entities";
import { useEnvironmentProvidersIgnoringCheckedAt } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { buildCoordinatorPolicySyncPrompt, sendMessageToCoordinator } from "../coordinatorBridge";
import { useCoordinatorDraft, useHarnessWorkers } from "../harnessData";
import {
  DEFAULT_COORDINATOR,
  DEFAULT_COORDINATOR_SETTINGS,
  useHarnessStore,
} from "../harnessStore";
import type {
  CoordinatorDelegationMode,
  CoordinatorInboxDispatchMode,
  CoordinatorResponseLanguage,
  CoordinatorSettingsTab,
  CoordinatorWorkspaceStrategy,
  HarnessCoordinatorSettings,
} from "../types";
import { CoordinatorAvatar } from "./CoordinatorAvatar";
import { HarnessDialog } from "./HarnessDialog";

const COORDINATOR_PROJECT = "t3-coordinator";
const MAX_AVATAR_BYTES = 10 * 1024 * 1024;
const AVATAR_SIZE = 256;
const WORKER_PRESETS = [5, 10, 20, 40] as const;

const LANGUAGE_OPTIONS: readonly {
  readonly value: CoordinatorResponseLanguage;
  readonly label: string;
}[] = [
  { value: "id", label: "Bahasa Indonesia" },
  { value: "en", label: "English" },
  { value: "auto", label: "Follow user's language" },
];

const WORKSPACE_OPTIONS: readonly {
  readonly value: CoordinatorWorkspaceStrategy;
  readonly label: string;
}[] = [
  { value: "worktree", label: "Isolated git worktree" },
  { value: "project-root", label: "Shared project root" },
  { value: "ask", label: "Ask before launching" },
];

const DELEGATION_OPTIONS: readonly {
  readonly value: CoordinatorDelegationMode;
  readonly label: string;
}[] = [
  { value: "autonomous-local", label: "Autonomous local edits & tests" },
  { value: "plan-first", label: "Plan first, wait for approval" },
  { value: "research-only", label: "Research & review only" },
];

const INBOX_DISPATCH_OPTIONS: readonly {
  readonly value: CoordinatorInboxDispatchMode;
  readonly label: string;
}[] = [
  { value: "side-chat", label: "Side chat (/btw): parallel, never queues" },
  { value: "main", label: "Main thread: send directly to coordinator" },
];

const STALE_OPTIONS = [
  { value: "6", label: "6 hours" },
  { value: "12", label: "12 hours" },
  { value: "24", label: "24 hours" },
  { value: "72", label: "72 hours" },
] as const;

const SETTINGS_TABS: readonly { readonly id: CoordinatorSettingsTab; readonly label: string }[] = [
  { id: "identity", label: "Identity & Thread" },
  { id: "workers", label: "Workers & Limits" },
  { id: "guardrails", label: "Guardrails & Instructions" },
];

async function resizeAvatarFileToDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Please select an image file.");
  }
  if (file.size > MAX_AVATAR_BYTES) {
    throw new Error("Image must be 10 MB or smaller.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable.");

  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file);
    try {
      const side = Math.min(bitmap.width, bitmap.height);
      const sx = (bitmap.width - side) / 2;
      const sy = (bitmap.height - side) / 2;
      ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
    } finally {
      bitmap.close();
    }
  } else {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Could not decode image."));
        el.src = url;
      });
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - side) / 2;
      const sy = (img.naturalHeight - side) / 2;
      ctx.drawImage(img, sx, sy, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const webp = canvas.toDataURL("image/webp", 0.88);
  return webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", 0.88);
}

function clampWorkers(raw: string, fallback: number): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(100, Math.max(1, parsed));
}

export function HarnessCoordinatorPicker({
  preferredKey,
  initialTab = "identity",
}: {
  preferredKey: string | null;
  initialTab?: CoordinatorSettingsTab;
}) {
  const coordinator = useHarnessStore((s) => s.coordinator);
  const storedAvatar = useHarnessStore((s) => s.coordinatorAvatarDataUrl);
  const storedMaxWorkers = useHarnessStore((s) => s.maxWorkers);
  const storedSettings = useHarnessStore((s) => s.coordinatorSettings);
  const setCoordinatorAvatar = useHarnessStore((s) => s.setCoordinatorAvatar);
  const setMaxWorkers = useHarnessStore((s) => s.setMaxWorkers);
  const setCoordinatorSettings = useHarnessStore((s) => s.setCoordinatorSettings);
  const draft = useCoordinatorDraft();
  const save = useHarnessStore((s) => s.setCoordinator);
  const prepare = useHarnessStore((s) => s.prepareCoordinatorDraft);
  const close = useHarnessStore((s) => s.closeCoordinatorPicker);
  const clear = useHarnessStore((s) => s.clearCoordinator);
  const closeOverlay = useHarnessStore((s) => s.closeOverlay);

  const [activeTab, setActiveTab] = useState<CoordinatorSettingsTab>(initialTab);
  const [name, setName] = useState(coordinator?.alias ?? draft?.alias ?? DEFAULT_COORDINATOR);
  const [draftAvatar, setDraftAvatar] = useState<string | null>(() => storedAvatar);
  const [maxWorkersInput, setMaxWorkersInput] = useState(() => String(storedMaxWorkers));
  const [draftSettings, setDraftSettings] = useState<HarnessCoordinatorSettings>(
    () => storedSettings,
  );
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState(preferredKey ?? coordinator?.threadKey);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const { allCards, workers } = useHarnessWorkers();
  const projects = useProjects();
  const serverConfigs = useServerConfigs();
  const clientSettings = useClientSettings();
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const createDraft = useNewThreadHandler();
  const activeProjects = projects.filter((p) => !p.archivedAt);
  const defaultProject =
    activeProjects.find((p) => p.title === COORDINATOR_PROJECT) ?? activeProjects[0] ?? null;
  const [selectedProjectKey, setSelectedProjectKey] = useState("");
  const targetProject =
    activeProjects.find((p) => `${p.environmentId}:${p.id}` === selectedProjectKey) ??
    defaultProject;

  const modelEnvId = coordinator?.environmentId ?? targetProject?.environmentId ?? null;
  const modelProviders =
    (modelEnvId ? providersByEnvironment.get(modelEnvId) : undefined) ?? EMPTY_SERVER_PROVIDERS;
  const modelServerSettings =
    (modelEnvId ? serverConfigs.get(modelEnvId)?.settings : undefined) ?? DEFAULT_SERVER_SETTINGS;
  const modelUnifiedSettings = mergeEnvironmentSettings(modelServerSettings, clientSettings);
  const modelEntries = modelEnvId
    ? providerInstanceEntriesFor(modelProviders, modelServerSettings, null)
    : [];
  const firstModelEntry =
    modelEntries.find((entry) => entry.enabled && entry.isAvailable) ?? modelEntries[0];
  const firstModelSlug = firstModelEntry?.models[0]?.slug;
  const displayWorkerModel: ModelSelection | null =
    draftSettings.defaultWorkerModelSelection ??
    (firstModelEntry && firstModelSlug
      ? createModelSelection(firstModelEntry.instanceId, firstModelSlug)
      : null);
  const activeModelEntry = displayWorkerModel
    ? modelEntries.find((entry) => entry.instanceId === displayWorkerModel.instanceId)
    : undefined;
  const workerModelOptions = getCustomModelOptionsByInstance(
    modelUnifiedSettings,
    modelProviders,
    displayWorkerModel?.instanceId,
    displayWorkerModel?.model,
  );

  const alias = name.trim() || DEFAULT_COORDINATOR;
  const parsedMaxWorkers = clampWorkers(maxWorkersInput, storedMaxWorkers);
  const activeWorkerCount = workers.filter((w) => !w.isSettled).length;
  const capacityPct = Math.min(100, Math.round((activeWorkerCount / parsedMaxWorkers) * 100));

  const search = query.toLocaleLowerCase().trim();
  const activeCards = allCards.filter((card) => !card.isSettled);
  const matches = activeCards
    .filter((card) =>
      `${card.title} ${card.projectName} ${card.branch ?? ""}`.toLocaleLowerCase().includes(search),
    )
    .toSorted(
      (a, b) =>
        Number(b.threadKey === (preferredKey ?? coordinator?.threadKey)) -
          Number(a.threadKey === (preferredKey ?? coordinator?.threadKey)) ||
        Number(b.projectName === COORDINATOR_PROJECT) -
          Number(a.projectName === COORDINATOR_PROJECT) ||
        Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
    );
  const selected = matches.find((card) => card.threadKey === chosen);

  const avatarChanged = draftAvatar !== storedAvatar;
  const threadChanged = Boolean(selected && selected.threadKey !== coordinator?.threadKey);
  const aliasChanged = Boolean(coordinator && alias !== coordinator.alias);
  const maxWorkersChanged = parsedMaxWorkers !== storedMaxWorkers;
  const settingsChanged = JSON.stringify(draftSettings) !== JSON.stringify(storedSettings);
  const hasPolicyChange = maxWorkersChanged || settingsChanged || aliasChanged;
  const hasAnyChange =
    avatarChanged || threadChanged || aliasChanged || maxWorkersChanged || settingsChanged;

  const updateSettings = (patch: Partial<HarnessCoordinatorSettings>) => {
    setDraftSettings((prev) => ({
      ...prev,
      ...patch,
      guardrails: {
        ...prev.guardrails,
        ...patch.guardrails,
      },
    }));
  };

  const handleAvatarFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      const dataUrl = await resizeAvatarFileToDataUrl(file);
      setDraftAvatar(dataUrl);
    } catch (err) {
      toastManager.add({
        type: "error",
        title: err instanceof Error ? err.message : "Could not process image",
      });
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    if (!targetProject || busy) return;
    setBusy(true);
    try {
      const langLabel =
        LANGUAGE_OPTIONS.find((opt) => opt.value === draftSettings.responseLanguage)?.label ??
        "Bahasa Indonesia";
      const result = await createDraft(
        scopeProjectRef(targetProject.environmentId, targetProject.id),
        {
          prompt: `Hi ${alias}, you are my main coordinator. Respond in ${langLabel}, keep at most ${parsedMaxWorkers} active workers, and summarize active work and anything waiting on my reply.`,
        },
      );
      if (!result) throw new Error("Draft is unavailable.");
      if (avatarChanged) setCoordinatorAvatar(draftAvatar);
      if (maxWorkersChanged) setMaxWorkers(parsedMaxWorkers);
      if (settingsChanged) setCoordinatorSettings(draftSettings);
      const ref = { environmentId: targetProject.environmentId, threadId: result.threadId };
      prepare({ ...ref, threadKey: scopedThreadKey(ref), alias, draftId: result.draftId });
      if (coordinator) {
        toastManager.add({
          type: "info",
          title: `New thread ready for ${alias}`,
          description: "Send the first message to switch your coordinator to this thread.",
        });
      }
      closeOverlay();
    } catch {
      toastManager.add({
        type: "error",
        title: "Could not open draft",
        description: "Check the project connection or pick an existing thread.",
      });
    } finally {
      setBusy(false);
    }
  };

  const commitSave = async (notifyCoordinator: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      if (avatarChanged) setCoordinatorAvatar(draftAvatar);
      if (maxWorkersChanged) setMaxWorkers(parsedMaxWorkers);
      if (settingsChanged) setCoordinatorSettings(draftSettings);
      if (selected && (threadChanged || aliasChanged || !coordinator)) {
        save({ ...selected.ref, threadKey: selected.threadKey, alias });
      }
      if (notifyCoordinator) {
        const res = await sendMessageToCoordinator(
          buildCoordinatorPolicySyncPrompt({
            alias,
            maxWorkers: parsedMaxWorkers,
            settings: draftSettings,
          }),
          { successTitle: `Saved & notified ${alias}` },
        );
        if (res.ok) close();
        return;
      }
      toastManager.add({
        type: "success",
        title: threadChanged ? `${alias} connected` : "Coordinator settings saved",
        ...(threadChanged && selected ? { description: selected.title } : {}),
      });
      close();
    } finally {
      setBusy(false);
    }
  };

  const staleSelectValue = STALE_OPTIONS.some(
    (opt) => opt.value === String(draftSettings.staleWorkerHours),
  )
    ? String(draftSettings.staleWorkerHours)
    : "24";

  return (
    <HarnessDialog
      title="Coordinator settings"
      icon={<Settings2Icon />}
      size="session"
      onClose={close}
    >
      <div className="harness-filters harness-scroll" aria-label="Coordinator settings sections">
        <ToggleGroup
          aria-label="Coordinator settings sections"
          variant="segmented"
          value={[activeTab]}
          onValueChange={(next) => {
            const value = next[0] as CoordinatorSettingsTab | undefined;
            if (value) setActiveTab(value);
          }}
        >
          {SETTINGS_TABS.map((tab) => (
            <Toggle key={tab.id} value={tab.id}>
              {tab.label}
            </Toggle>
          ))}
        </ToggleGroup>
      </div>

      <div className="harness-scroll min-h-0 flex-1 overflow-y-auto p-4">
        {activeTab === "identity" ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex shrink-0 flex-col items-center gap-1.5">
                <button
                  type="button"
                  className="rounded-full focus-visible:outline-2 focus-visible:outline-ring"
                  aria-label="Upload coordinator photo"
                  disabled={busy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <CoordinatorAvatar alias={alias} previewSrc={draftAvatar} />
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleAvatarFile(e)}
                />
              </div>
              <div className="min-w-0 flex-1 space-y-2.5">
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="coord-name"
                      className="mb-1 block text-xs font-medium text-muted-foreground"
                    >
                      Coordinator name
                    </label>
                    <Input
                      id="coord-name"
                      size="sm"
                      placeholder={DEFAULT_COORDINATOR}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      maxLength={32}
                    />
                  </div>
                  <div>
                    <span className="mb-1 block text-xs font-medium text-muted-foreground">
                      Response language
                    </span>
                    <Select
                      value={draftSettings.responseLanguage}
                      onValueChange={(value) => {
                        if (value) {
                          updateSettings({
                            responseLanguage: value as CoordinatorResponseLanguage,
                          });
                        }
                      }}
                    >
                      <SelectTrigger size="sm" aria-label="Response language">
                        <SelectValue>
                          {LANGUAGE_OPTIONS.find(
                            (opt) => opt.value === draftSettings.responseLanguage,
                          )?.label ?? "Bahasa Indonesia"}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup alignItemWithTrigger={false}>
                        {LANGUAGE_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={busy}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <UploadIcon />
                    Upload photo
                  </Button>
                  {draftAvatar !== null ? (
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={busy}
                      onClick={() => setDraftAvatar(null)}
                    >
                      <RotateCcwIcon />
                      Reset
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>

            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium">Coordinator thread</h3>
                {targetProject ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeProjects.length > 1 ? (
                      <>
                        <div className="w-40">
                          <Select
                            value={`${targetProject.environmentId}:${targetProject.id}`}
                            onValueChange={(value) => {
                              if (value) setSelectedProjectKey(value);
                            }}
                          >
                            <SelectTrigger
                              size="sm"
                              aria-label="Project for new coordinator thread"
                            >
                              <SelectValue>{targetProject.title}</SelectValue>
                            </SelectTrigger>
                            <SelectPopup alignItemWithTrigger={false}>
                              {activeProjects.map((p) => (
                                <SelectItem
                                  key={`${p.environmentId}:${p.id}`}
                                  value={`${p.environmentId}:${p.id}`}
                                >
                                  {p.title}
                                </SelectItem>
                              ))}
                            </SelectPopup>
                          </Select>
                        </div>
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={busy}
                          onClick={() => void start()}
                        >
                          <PlusIcon /> New thread
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={busy}
                        onClick={() => void start()}
                      >
                        <PlusIcon /> New thread in {targetProject.title}
                      </Button>
                    )}
                  </div>
                ) : null}
              </div>
              <div className="harness-search">
                <SearchIcon />
                <Input
                  size="sm"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search threads or projects…"
                  aria-label="Search coordinator thread"
                />
              </div>
              <div className="harness-scroll mt-2 max-h-[30dvh] overflow-y-auto">
                {matches.length === 0 ? (
                  <p className="p-3 text-sm text-muted-foreground">
                    {search ? "No matching active threads." : "No active threads available yet."}
                  </p>
                ) : (
                  matches.map((card) => (
                    <button
                      type="button"
                      className="harness-choice"
                      key={card.threadKey}
                      aria-pressed={card.threadKey === chosen}
                      onClick={() => setChosen(card.threadKey)}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{card.title}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {card.projectName}
                          {card.branch ? ` · ${card.branch}` : ""}
                        </span>
                      </span>
                      {card.threadKey === chosen ? (
                        <CheckIcon className="harness-ink size-4" />
                      ) : null}
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : null}

        {activeTab === "workers" ? (
          <div className="space-y-4">
            <section className="harness-detail-card space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-medium">Worker capacity</h3>
                  <p className="text-xs text-muted-foreground">
                    Limit concurrent active workers delegated across projects.
                  </p>
                </div>
                <span
                  className="harness-count"
                  data-tone={
                    activeWorkerCount >= parsedMaxWorkers
                      ? "critical"
                      : activeWorkerCount >= Math.ceil(parsedMaxWorkers * 0.8)
                        ? "attention"
                        : undefined
                  }
                >
                  Active now: {activeWorkerCount} / {parsedMaxWorkers}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                <div
                  className="h-full rounded-full bg-primary transition-[width]"
                  style={{ width: `${capacityPct}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-28">
                  <Input
                    id="coord-max-workers"
                    size="sm"
                    type="number"
                    min={1}
                    max={100}
                    aria-label="Max concurrent workers"
                    value={maxWorkersInput}
                    onChange={(e) => setMaxWorkersInput(e.target.value)}
                    onBlur={() => setMaxWorkersInput(String(parsedMaxWorkers))}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {WORKER_PRESETS.map((preset) => (
                    <Button
                      key={preset}
                      variant={parsedMaxWorkers === preset ? "secondary" : "outline"}
                      size="xs"
                      onClick={() => setMaxWorkersInput(String(preset))}
                    >
                      {preset}
                    </Button>
                  ))}
                </div>
              </div>
            </section>

            <section className="harness-detail-card space-y-3">
              <h3 className="text-sm font-medium">Delegation defaults</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <span className="mb-1 block text-xs font-medium text-muted-foreground">
                    Default workspace strategy
                  </span>
                  <Select
                    value={draftSettings.defaultWorkspaceStrategy}
                    onValueChange={(value) => {
                      if (value) {
                        updateSettings({
                          defaultWorkspaceStrategy: value as CoordinatorWorkspaceStrategy,
                        });
                      }
                    }}
                  >
                    <SelectTrigger size="sm" aria-label="Default workspace strategy">
                      <SelectValue>
                        {WORKSPACE_OPTIONS.find(
                          (opt) => opt.value === draftSettings.defaultWorkspaceStrategy,
                        )?.label ?? "Isolated git worktree"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup alignItemWithTrigger={false}>
                      {WORKSPACE_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
                <div>
                  <span className="mb-1 block text-xs font-medium text-muted-foreground">
                    Default delegation mode
                  </span>
                  <Select
                    value={draftSettings.delegationMode}
                    onValueChange={(value) => {
                      if (value) {
                        updateSettings({
                          delegationMode: value as CoordinatorDelegationMode,
                        });
                      }
                    }}
                  >
                    <SelectTrigger size="sm" aria-label="Default delegation mode">
                      <SelectValue>
                        {DELEGATION_OPTIONS.find(
                          (opt) => opt.value === draftSettings.delegationMode,
                        )?.label ?? "Autonomous local edits & tests"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup alignItemWithTrigger={false}>
                      {DELEGATION_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
                <div>
                  <span className="mb-1 block text-xs font-medium text-muted-foreground">
                    Stale worker threshold
                  </span>
                  <Select
                    value={staleSelectValue}
                    onValueChange={(value) => {
                      if (value) updateSettings({ staleWorkerHours: Number.parseInt(value, 10) });
                    }}
                  >
                    <SelectTrigger size="sm" aria-label="Stale worker threshold">
                      <SelectValue>
                        {STALE_OPTIONS.find((opt) => opt.value === staleSelectValue)?.label ??
                          "24 hours"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup alignItemWithTrigger={false}>
                      {STALE_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
                <div>
                  <span className="mb-1 block text-xs font-medium text-muted-foreground">
                    Inbox delivery mode
                  </span>
                  <Select
                    value={draftSettings.inboxDispatchMode}
                    onValueChange={(value) => {
                      if (value) {
                        updateSettings({
                          inboxDispatchMode: value as CoordinatorInboxDispatchMode,
                        });
                      }
                    }}
                  >
                    <SelectTrigger size="sm" aria-label="Inbox delivery mode">
                      <SelectValue>
                        {INBOX_DISPATCH_OPTIONS.find(
                          (opt) => opt.value === draftSettings.inboxDispatchMode,
                        )?.label ?? "Side chat (/btw): parallel, never queues"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup alignItemWithTrigger={false}>
                      {INBOX_DISPATCH_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
                <div className="sm:col-span-2">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      Default worker model
                    </span>
                    {draftSettings.defaultWorkerModelSelection ? (
                      <Button
                        variant="ghost-muted"
                        size="xs"
                        onClick={() => updateSettings({ defaultWorkerModelSelection: null })}
                      >
                        <RotateCcwIcon />
                        Auto
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        Auto (project / coordinator default)
                      </span>
                    )}
                  </div>
                  {displayWorkerModel && modelEntries.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <ProviderModelPicker
                        environmentId={modelEnvId}
                        activeInstanceId={displayWorkerModel.instanceId}
                        model={displayWorkerModel.model}
                        lockedProvider={null}
                        instanceEntries={modelEntries}
                        modelOptionsByInstance={workerModelOptions}
                        triggerAriaLabel="Default worker model"
                        onInstanceModelChange={(instanceId, model) =>
                          updateSettings({
                            defaultWorkerModelSelection: pickModelSelection(
                              displayWorkerModel,
                              instanceId,
                              model,
                            ),
                          })
                        }
                      />
                      {activeModelEntry ? (
                        <TraitsPicker
                          provider={activeModelEntry.driverKind}
                          models={activeModelEntry.models}
                          model={displayWorkerModel.model}
                          modelOptions={displayWorkerModel.options ?? []}
                          closeOnClick={false}
                          allowPromptInjectedEffort={false}
                          onModelOptionsChange={(options) =>
                            updateSettings({
                              defaultWorkerModelSelection: createModelSelection(
                                displayWorkerModel.instanceId,
                                displayWorkerModel.model,
                                options,
                              ),
                            })
                          }
                        />
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      No provider models available yet.
                    </p>
                  )}
                </div>
              </div>
            </section>

            <section className="harness-detail-card divide-y divide-border/70">
              <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <div className="text-sm font-medium">Auto-enrich new Inbox tasks</div>
                  <p className="text-xs text-muted-foreground">
                    Send new tasks to {alias} automatically to gather context and A/B/C options.
                  </p>
                </div>
                <Switch
                  size="sm"
                  checked={draftSettings.autoEnrichInbox}
                  aria-label="Auto-enrich new Inbox tasks"
                  onCheckedChange={(checked) => updateSettings({ autoEnrichInbox: checked })}
                />
              </div>
              <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <div className="text-sm font-medium">
                    Auto-sync Inbox side chats back to {alias}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Merge completed Inbox side chats back into {alias}&apos;s main context once
                    idle.
                  </p>
                </div>
                <Switch
                  size="sm"
                  checked={draftSettings.autoSyncInboxSideChats}
                  aria-label={`Auto-sync Inbox side chats back to ${alias}`}
                  onCheckedChange={(checked) => updateSettings({ autoSyncInboxSideChats: checked })}
                />
              </div>
              <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <div className="text-sm font-medium">Auto-group worker threads</div>
                  <p className="text-xs text-muted-foreground">
                    Nest delegated and referenced threads beneath {alias} in the sidebar.
                  </p>
                </div>
                <Switch
                  size="sm"
                  checked={draftSettings.autoGroupWorkers}
                  aria-label="Auto-group worker threads"
                  onCheckedChange={(checked) => updateSettings({ autoGroupWorkers: checked })}
                />
              </div>
              <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <div className="text-sm font-medium">Show settled threads in Kanban</div>
                  <p className="text-xs text-muted-foreground">
                    Include archived/settled threads in the Done column when Kanban opens.
                  </p>
                </div>
                <Switch
                  size="sm"
                  checked={draftSettings.showSettledInKanban}
                  aria-label="Show settled threads in Kanban"
                  onCheckedChange={(checked) => updateSettings({ showSettledInKanban: checked })}
                />
              </div>
            </section>
          </div>
        ) : null}

        {activeTab === "guardrails" ? (
          <div className="space-y-4">
            <section className="harness-detail-card space-y-2.5">
              <div>
                <h3 className="text-sm font-medium">Require explicit approval (PUTUSAN)</h3>
                <p className="text-xs text-muted-foreground">
                  Actions below pause for your approval before {alias} or workers execute them.
                </p>
              </div>
              <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                <Checkbox
                  checked={draftSettings.guardrails.requireApprovalGitPushPr}
                  onCheckedChange={(checked) =>
                    updateSettings({
                      guardrails: {
                        ...draftSettings.guardrails,
                        requireApprovalGitPushPr: checked,
                      },
                    })
                  }
                />
                <span>Git push, create / comment / merge Pull Requests</span>
              </label>
              <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                <Checkbox
                  checked={draftSettings.guardrails.requireApprovalIssues}
                  onCheckedChange={(checked) =>
                    updateSettings({
                      guardrails: {
                        ...draftSettings.guardrails,
                        requireApprovalIssues: checked,
                      },
                    })
                  }
                />
                <span>Create / comment / close GitHub Issues</span>
              </label>
              <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                <Checkbox
                  checked={draftSettings.guardrails.requireApprovalDeploy}
                  onCheckedChange={(checked) =>
                    updateSettings({
                      guardrails: {
                        ...draftSettings.guardrails,
                        requireApprovalDeploy: checked,
                      },
                    })
                  }
                />
                <span>Deploy, release, publish, or production DB migration</span>
              </label>
              <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                <Checkbox
                  checked={draftSettings.guardrails.requireApprovalDestructive}
                  onCheckedChange={(checked) =>
                    updateSettings({
                      guardrails: {
                        ...draftSettings.guardrails,
                        requireApprovalDestructive: checked,
                      },
                    })
                  }
                />
                <span>Delete branches, worktrees, or important files</span>
              </label>
            </section>

            <section className="harness-detail-card flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium">Require PHASE / DECISION / NEXT tags</div>
                <p className="text-xs text-muted-foreground">
                  Ask workers to end each report with structured status tags for Kanban parsing.
                </p>
              </div>
              <Switch
                size="sm"
                checked={draftSettings.requireWorkerStatusTags}
                aria-label="Require PHASE / DECISION / NEXT tags"
                onCheckedChange={(checked) => updateSettings({ requireWorkerStatusTags: checked })}
              />
            </section>

            <section className="harness-detail-card space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="coord-custom-instructions" className="text-sm font-medium">
                  Custom coordinator instructions
                </label>
                <Button
                  variant="ghost-muted"
                  size="xs"
                  onClick={() => {
                    setMaxWorkersInput("20");
                    setDraftSettings(DEFAULT_COORDINATOR_SETTINGS);
                  }}
                >
                  <RotateCcwIcon />
                  Reset defaults
                </Button>
              </div>
              <Textarea
                id="coord-custom-instructions"
                className="resize-none"
                rows={4}
                aria-label="Custom coordinator instructions"
                placeholder="Additional rules, coding standards, or escalation preferences for your coordinator…"
                value={draftSettings.customInstructions}
                onChange={(e) => updateSettings({ customInstructions: e.target.value })}
              />
            </section>
          </div>
        ) : null}
      </div>

      <footer className="harness-footer flex flex-wrap items-center justify-between gap-2">
        {coordinator || draft ? (
          <Button variant="ghost-destructive" size="sm" onClick={() => clear()}>
            Disconnect coordinator
          </Button>
        ) : null}
        <div className="ms-auto flex flex-wrap items-center gap-2">
          {coordinator && hasPolicyChange ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void commitSave(true)}
            >
              Save & notify {alias}
            </Button>
          ) : null}
          <Button
            variant="default"
            size="sm"
            disabled={!hasAnyChange || busy}
            onClick={() => void commitSave(false)}
          >
            Save
          </Button>
        </div>
      </footer>
    </HarnessDialog>
  );
}
