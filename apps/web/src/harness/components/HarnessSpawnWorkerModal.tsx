/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import { resolveCheckoutBranch } from "@t3tools/client-runtime/checkout-branch";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, GitBranchIcon, PlayIcon } from "lucide-react";
import { useState } from "react";

import { BranchPicker, BranchPickerRefItem } from "../../components/BranchPicker";
import {
  resolveDefaultWorktreeBaseBranch,
  sanitizeNewRefName,
  shouldIncludeBranchPickerItem,
} from "../../components/BranchToolbar.logic";
import { ProviderModelPicker } from "../../components/chat/ProviderModelPicker";
import { TraitsPicker } from "../../components/chat/TraitsPicker";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { ComboboxTrigger } from "../../components/ui/combobox";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Textarea } from "../../components/ui/textarea";
import { mergeEnvironmentSettings, useClientSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useProjects, useQuietThreadShell, useServerConfigs } from "../../state/entities";
import { useEnvironmentProvidersIgnoringCheckedAt } from "../../state/environments";
import { usePaginatedBranches } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { vcsEnvironment } from "../../state/vcs";
import { buildThreadRouteParams } from "../../threadRoutes";
import { setWorktreeBaseBranch, useWorktreeBaseBranch } from "../../worktreeRepositoryChoiceStore";
import { buildWorkerSpawnBrief, launchWorkerThread } from "../coordinatorBridge";
import { useHarnessWorkers } from "../harnessData";
import { DEFAULT_COORDINATOR, useHarnessStore } from "../harnessStore";
import type { HarnessSpawnWorkerDraft } from "../types";
import { HarnessDialog } from "./HarnessDialog";

type SpawnWorkspaceStrategy = "worktree" | "project-root";

function projectMatchesHint(
  project: { readonly title: string; readonly workspaceRoot: string },
  hint: string,
): boolean {
  const normalizedHint = hint.trim().toLowerCase();
  if (!normalizedHint) return false;
  const title = project.title.toLowerCase();
  const base = project.workspaceRoot.split(/[\\/]/).at(-1)?.toLowerCase() ?? "";
  return (
    title === normalizedHint ||
    base === normalizedHint ||
    normalizedHint.includes(title) ||
    (base.length > 0 && normalizedHint.includes(base))
  );
}

export function HarnessSpawnWorkerModal({ draft }: { readonly draft: HarnessSpawnWorkerDraft }) {
  const navigate = useNavigate();
  const close = useHarnessStore((state) => state.closeSpawnWorker);
  const coordinator = useHarnessStore((state) => state.coordinator);
  const coordinatorSettings = useHarnessStore((state) => state.coordinatorSettings);
  const maxWorkers = useHarnessStore((state) => state.maxWorkers);
  const { workers } = useHarnessWorkers();
  const projects = useProjects();
  const serverConfigs = useServerConfigs();
  const clientSettings = useClientSettings();
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const coordinatorShell = useQuietThreadShell(
    coordinator
      ? { environmentId: coordinator.environmentId, threadId: coordinator.threadId }
      : null,
  );

  const activeProjects = projects.filter((project) => !project.archivedAt);
  const defaultProject =
    (draft.projectName
      ? activeProjects.find((project) => projectMatchesHint(project, draft.projectName!))
      : undefined) ??
    (coordinatorShell?.projectId
      ? activeProjects.find(
          (project) =>
            project.environmentId === coordinatorShell.environmentId &&
            project.id === coordinatorShell.projectId,
        )
      : undefined) ??
    activeProjects[0] ??
    null;

  const [selectedProjectKey, setSelectedProjectKey] = useState(
    defaultProject ? `${defaultProject.environmentId}:${defaultProject.id}` : "",
  );
  const [title, setTitle] = useState(draft.title ?? "");
  const [task, setTask] = useState(draft.brief ?? "");
  const [workspaceStrategy, setWorkspaceStrategy] = useState<SpawnWorkspaceStrategy>(
    coordinatorSettings.defaultWorkspaceStrategy === "project-root" ? "project-root" : "worktree",
  );
  const [modelOverride, setModelOverride] = useState<ModelSelection | null>(null);
  const [branchPickerOpen, setBranchPickerOpen] = useState(false);
  const [branchQuery, setBranchQuery] = useState("");
  const [baseBranchOverride, setBaseBranchOverride] = useState<string | null>(null);
  const [startFromOriginOverride, setStartFromOriginOverride] = useState<boolean | null>(null);
  const [openAfterLaunch, setOpenAfterLaunch] = useState(false);
  const [busy, setBusy] = useState(false);

  const targetProject =
    activeProjects.find(
      (project) => `${project.environmentId}:${project.id}` === selectedProjectKey,
    ) ?? defaultProject;

  const envId = targetProject?.environmentId ?? null;
  const providers =
    (envId ? providersByEnvironment.get(envId) : undefined) ?? EMPTY_SERVER_PROVIDERS;
  const serverSettings =
    (envId ? serverConfigs.get(envId)?.settings : undefined) ?? DEFAULT_SERVER_SETTINGS;
  const unifiedSettings = mergeEnvironmentSettings(serverSettings, clientSettings);
  const defaultStartFromOrigin = targetProject
    ? resolveProjectSettings(serverSettings, targetProject.id, targetProject, null).settings
        .newWorktreesStartFromOrigin
    : false;
  const projectStatusQuery = useEnvironmentQuery(
    workspaceStrategy === "worktree" && envId && targetProject?.workspaceRoot
      ? vcsEnvironment.status({
          environmentId: envId,
          input: { cwd: targetProject.workspaceRoot },
        })
      : null,
  );
  const branchRefState = usePaginatedBranches({
    environmentId: envId,
    cwd: workspaceStrategy === "worktree" ? (targetProject?.workspaceRoot ?? null) : null,
    query: sanitizeNewRefName(branchQuery.trim()),
  });
  const rememberedBaseBranch = useWorktreeBaseBranch(targetProject ?? null);
  const isGitRepo = projectStatusQuery.data?.isRepo ?? branchRefState.data?.isRepo ?? true;
  const currentCheckoutBranch = resolveCheckoutBranch(
    projectStatusQuery.data,
    branchRefState.refs.find((item) => item.current)?.name ?? null,
  );
  const defaultBaseBranch =
    resolveDefaultWorktreeBaseBranch(branchRefState.refs) ??
    currentCheckoutBranch ??
    (rememberedBaseBranch.trim() || null);
  const activeBaseBranch = baseBranchOverride ?? defaultBaseBranch;
  const startFromOrigin = startFromOriginOverride ?? defaultStartFromOrigin;
  const needsBaseBranch = workspaceStrategy === "worktree" && isGitRepo;
  const branchByName = new Map(branchRefState.refs.map((item) => [item.name, item] as const));
  const branchPickerItems = branchRefState.refs.map((item) => item.name);
  const normalizedBranchQuery = branchQuery.trim().toLowerCase();
  const filteredBranchPickerItems =
    normalizedBranchQuery.length === 0
      ? branchPickerItems
      : branchPickerItems.filter((itemValue) =>
          shouldIncludeBranchPickerItem({
            itemValue,
            normalizedQuery: normalizedBranchQuery,
            createBranchItemValue: null,
            checkoutPullRequestItemValue: null,
          }),
        );
  const hasNextBranchPage =
    branchRefState.data?.nextCursor !== null && branchRefState.data?.nextCursor !== undefined;
  const selectBaseBranch = (refName: string) => {
    setBaseBranchOverride(refName);
    setBranchPickerOpen(false);
    setBranchQuery("");
    if (targetProject) setWorktreeBaseBranch(targetProject, refName);
  };
  const entries = envId
    ? providerInstanceEntriesFor(providers, serverSettings, targetProject?.id ?? null)
    : [];
  const firstAvailableEntry =
    entries.find((entry) => entry.enabled && entry.isAvailable) ?? entries[0];
  const firstModel = firstAvailableEntry?.models[0]?.slug;
  const fallbackSelection: ModelSelection | null =
    coordinatorSettings.defaultWorkerModelSelection ??
    targetProject?.defaultModelSelection ??
    (coordinatorShell && coordinatorShell.environmentId === envId
      ? coordinatorShell.modelSelection
      : null) ??
    (firstAvailableEntry && firstModel
      ? createModelSelection(firstAvailableEntry.instanceId, firstModel)
      : null);
  const activeSelection = modelOverride ?? fallbackSelection;
  const activeEntry = activeSelection
    ? entries.find((entry) => entry.instanceId === activeSelection.instanceId)
    : undefined;
  const modelOptions = getCustomModelOptionsByInstance(
    unifiedSettings,
    providers,
    activeSelection?.instanceId,
    activeSelection?.model,
  );

  const activeWorkerCount = workers.filter((worker) => !worker.isSettled).length;
  const capacityTone =
    activeWorkerCount >= maxWorkers
      ? "critical"
      : activeWorkerCount >= Math.ceil(maxWorkers * 0.8)
        ? "attention"
        : undefined;
  const canLaunch = Boolean(
    targetProject &&
    activeSelection &&
    task.trim() &&
    !busy &&
    (!needsBaseBranch || activeBaseBranch),
  );
  const alias = coordinator?.alias ?? DEFAULT_COORDINATOR;

  const handleLaunch = async () => {
    if (!canLaunch || !targetProject || !activeSelection || !task.trim() || busy) return;
    setBusy(true);
    try {
      const brief = buildWorkerSpawnBrief({
        projectName: targetProject.title,
        workspaceRoot: targetProject.workspaceRoot,
        coordinatorAlias: alias,
        task,
        ...(draft.sourceLabel ? { sourceLabel: draft.sourceLabel } : {}),
        ...(draft.url ? { url: draft.url } : {}),
        workspaceStrategy,
        settings: coordinatorSettings,
      });
      const result = await launchWorkerThread({
        environmentId: targetProject.environmentId,
        projectId: targetProject.id,
        projectName: targetProject.title,
        workspaceRoot: targetProject.workspaceRoot,
        title: title.trim() || task.trim().split("\n")[0] || "Worker task",
        brief,
        modelSelection: activeSelection,
        workspaceStrategy,
        ...(workspaceStrategy === "worktree"
          ? { baseBranch: activeBaseBranch, startFromOrigin }
          : {}),
        ...(draft.inboxItemId ? { inboxItemId: draft.inboxItemId } : {}),
      });
      if (!result.ok) return;
      close();
      if (openAfterLaunch) {
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(result.threadRef),
        });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <HarnessDialog
      title="Spawn worker"
      icon={<PlayIcon />}
      size="picker"
      onClose={close}
      actions={
        <span className="harness-count" data-tone={capacityTone}>
          {activeWorkerCount} / {maxWorkers}
        </span>
      }
    >
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          void handleLaunch();
        }}
      >
        <div className="harness-scroll min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <span className="mb-1 block text-xs font-medium text-muted-foreground">Project</span>
              {targetProject ? (
                <Select
                  value={`${targetProject.environmentId}:${targetProject.id}`}
                  onValueChange={(value) => {
                    if (value) {
                      setSelectedProjectKey(value);
                      setModelOverride(null);
                      setBaseBranchOverride(null);
                      setBranchQuery("");
                      setStartFromOriginOverride(null);
                    }
                  }}
                >
                  <SelectTrigger size="sm" aria-label="Worker project">
                    <SelectValue>{targetProject.title}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup alignItemWithTrigger={false}>
                    {activeProjects.map((project) => (
                      <SelectItem
                        key={`${project.environmentId}:${project.id}`}
                        value={`${project.environmentId}:${project.id}`}
                      >
                        {project.title}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              ) : (
                <p className="text-xs text-muted-foreground">No active projects available.</p>
              )}
            </div>
            <div>
              <span className="mb-1 block text-xs font-medium text-muted-foreground">
                Workspace
              </span>
              <Select
                value={workspaceStrategy}
                onValueChange={(value) => {
                  if (value === "worktree" || value === "project-root") {
                    setWorkspaceStrategy(value);
                  }
                }}
              >
                <SelectTrigger size="sm" aria-label="Worker workspace strategy">
                  <SelectValue>
                    {workspaceStrategy === "worktree" ? "Isolated worktree" : "Project root"}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  <SelectItem value="worktree">Isolated worktree</SelectItem>
                  <SelectItem value="project-root">Project root</SelectItem>
                </SelectPopup>
              </Select>
            </div>
          </div>

          {workspaceStrategy === "worktree" ? (
            <div>
              <span className="mb-1 block text-xs font-medium text-muted-foreground">
                Base branch
              </span>
              {!isGitRepo ? (
                <p className="text-xs text-muted-foreground">
                  This project is not a Git repository; worker will start in the project root.
                </p>
              ) : (
                <BranchPicker
                  items={branchPickerItems}
                  filteredItems={filteredBranchPickerItems}
                  value={activeBaseBranch}
                  query={branchQuery}
                  onQueryChange={setBranchQuery}
                  open={branchPickerOpen}
                  onOpenChange={setBranchPickerOpen}
                  onSelectItem={selectBaseBranch}
                  hasNextPage={hasNextBranchPage}
                  isFetchingNextPage={branchRefState.isFetchingNextPage}
                  onLoadNext={branchRefState.loadNext}
                  statusText={branchRefState.error ?? null}
                  isLoadingRefs={branchRefState.isLoadingFirstPage}
                  originControl={{
                    checked: startFromOrigin,
                    onCheckedChange: setStartFromOriginOverride,
                  }}
                  popupProps={{
                    align: "start",
                    side: "bottom",
                    className: "flex w-(--anchor-width) flex-col",
                  }}
                  renderItem={(itemValue, index) => {
                    const branchItem = branchByName.get(itemValue);
                    if (!branchItem) return null;
                    return (
                      <BranchPickerRefItem
                        branch={branchItem}
                        projectCwd={targetProject?.workspaceRoot ?? null}
                        index={index}
                        value={itemValue}
                        onClick={() => selectBaseBranch(itemValue)}
                      />
                    );
                  }}
                >
                  <div className="flex w-full">
                    <ComboboxTrigger
                      render={
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="w-full justify-between"
                        />
                      }
                      aria-label="Worker base branch"
                      disabled={!targetProject}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate">
                          {activeBaseBranch
                            ? startFromOrigin
                              ? `${activeBaseBranch} (remote)`
                              : activeBaseBranch
                            : branchRefState.isLoadingFirstPage
                              ? "Loading branches…"
                              : "Select base branch"}
                        </span>
                      </span>
                      <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    </ComboboxTrigger>
                  </div>
                </BranchPicker>
              )}
            </div>
          ) : null}

          <div>
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Model</span>
            {activeSelection && entries.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <ProviderModelPicker
                  environmentId={envId}
                  activeInstanceId={activeSelection.instanceId}
                  model={activeSelection.model}
                  lockedProvider={null}
                  instanceEntries={entries}
                  modelOptionsByInstance={modelOptions}
                  triggerAriaLabel="Worker model"
                  onInstanceModelChange={(instanceId, model) =>
                    setModelOverride(pickModelSelection(activeSelection, instanceId, model))
                  }
                />
                {activeEntry ? (
                  <TraitsPicker
                    provider={activeEntry.driverKind}
                    models={activeEntry.models}
                    model={activeSelection.model}
                    modelOptions={activeSelection.options ?? []}
                    closeOnClick={false}
                    allowPromptInjectedEffort={false}
                    onModelOptionsChange={(options) =>
                      setModelOverride(
                        createModelSelection(
                          activeSelection.instanceId,
                          activeSelection.model,
                          options,
                        ),
                      )
                    }
                  />
                ) : null}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                No provider models available for this project yet.
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="harness-spawn-title"
              className="mb-1 block text-xs font-medium text-muted-foreground"
            >
              Title
            </label>
            <Input
              id="harness-spawn-title"
              size="sm"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Short worker thread title"
            />
          </div>

          <div>
            <label
              htmlFor="harness-spawn-brief"
              className="mb-1 block text-xs font-medium text-muted-foreground"
            >
              Task brief
            </label>
            <Textarea
              id="harness-spawn-brief"
              rows={5}
              value={task}
              onChange={(event) => setTask(event.target.value)}
              placeholder="Describe the task, scope, and expected result…"
              required
            />
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <Checkbox
              checked={openAfterLaunch}
              onCheckedChange={(checked) => setOpenAfterLaunch(checked)}
            />
            <span>Open worker thread immediately after launch</span>
          </label>
        </div>

        <footer className="harness-footer flex items-center justify-end gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button type="submit" variant="default" size="sm" disabled={!canLaunch}>
            <PlayIcon />
            {busy ? "Launching…" : "Launch worker"}
          </Button>
        </footer>
      </form>
    </HarnessDialog>
  );
}
