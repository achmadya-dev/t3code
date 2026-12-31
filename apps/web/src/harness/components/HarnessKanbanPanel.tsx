/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  CircleHelpIcon,
  Columns3Icon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  Settings2Icon,
} from "lucide-react";
import { useState } from "react";
import { PullRequestGlyph } from "../../components/pullRequest/pullRequestIcons";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { isElectron } from "../../env";
import { KANBAN_PANEL_REF } from "../../rightPanelStore";
import {
  formatRelativeTime,
  useHarnessWorkers,
  WORKER_KIND_LABELS,
  WORKER_PHASE_LABELS,
} from "../harnessData";
import { openHarnessIssue, openHarnessPullRequest } from "../harnessLinks";
import { useHarnessStore } from "../harnessStore";
import type { HarnessKanbanColumn, HarnessWorkerCard } from "../types";
import { HarnessPageSidePanel } from "./HarnessPageSidePanel";

const PullRequestIcon = PullRequestGlyph.pullRequest;
const ALL_PROJECTS_SENTINEL = "__all__";

const COLUMNS = [
  { id: "antre", label: "Queued", Icon: CircleDashedIcon, tone: "ink", empty: "Nothing queued." },
  {
    id: "dikerjain",
    label: "Running",
    Icon: PlayIcon,
    tone: "live",
    empty: "No active workers.",
  },
  {
    id: "perlu-dijawab",
    label: "Needs reply",
    Icon: CircleHelpIcon,
    tone: "attention",
    empty: "No pending requests.",
  },
  {
    id: "selesai",
    label: "Done",
    Icon: CircleCheckIcon,
    tone: "quiet",
    empty: "No completed work yet.",
  },
] as const;

export interface HarnessKanbanPanelProps {
  readonly mode?: "panel" | "page" | undefined;
  readonly panelThreadRef?: ScopedThreadRef | undefined;
}

export default function HarnessKanbanPanel({
  mode = "panel",
  panelThreadRef,
}: HarnessKanbanPanelProps) {
  const navigate = useNavigate();
  const activePanelRef: ScopedThreadRef | null =
    mode === "panel" ? (panelThreadRef ?? null) : KANBAN_PANEL_REF;
  const openSession = useHarnessStore((s) => s.openWorkerSession);
  const openCoordinatorPicker = useHarnessStore((s) => s.openCoordinatorPicker);
  const openSpawnWorker = useHarnessStore((s) => s.openSpawnWorker);
  const initialProject = useHarnessStore((s) => s.kanbanProjectFilter);
  const setStoredProject = useHarnessStore((s) => s.setKanbanProjectFilter);
  const maxWorkers = useHarnessStore((s) => s.maxWorkers);
  const coordinatorSettings = useHarnessStore((s) => s.coordinatorSettings);
  const { workers, nowMs, staleCount } = useHarnessWorkers();
  const [query, setQuery] = useState("");
  const [project, setProject] = useState(initialProject);
  const [column, setColumn] = useState<HarnessKanbanColumn | null>(null);
  const [showSettled, setShowSettled] = useState(coordinatorSettings.showSettledInKanban);
  const [staleOnly, setStaleOnly] = useState(false);
  const activeWorkerCount = workers.filter((w) => !w.isSettled).length;
  const capacityTone =
    activeWorkerCount >= maxWorkers
      ? "critical"
      : activeWorkerCount >= Math.ceil(maxWorkers * 0.8)
        ? "attention"
        : undefined;
  const settledCount = workers.filter((w) => w.isSettled).length;
  const visibleWorkers = showSettled ? workers : workers.filter((w) => !w.isSettled);
  const projects = [...new Set(visibleWorkers.map((w) => w.projectName))].sort();
  const q = query.trim().toLowerCase();
  const cards = visibleWorkers
    .filter(
      (w) =>
        (!staleOnly || w.isStale) &&
        (!project || w.projectName === project) &&
        (!q ||
          [w.title, w.projectName, w.branch, w.linkedPullRequestLabel].some((value) =>
            value?.toLowerCase().includes(q),
          )),
    )
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const grouped: Record<HarnessKanbanColumn, HarnessWorkerCard[]> = {
    antre: [],
    dikerjain: [],
    "perlu-dijawab": [],
    selesai: [],
  };
  for (const card of cards) grouped[card.column].push(card);
  const selected =
    column ??
    (grouped["perlu-dijawab"].length
      ? "perlu-dijawab"
      : grouped.dikerjain.length
        ? "dikerjain"
        : grouped.antre.length
          ? "antre"
          : "selesai");
  const reset = () => {
    setQuery("");
    setProject("");
    setStoredProject("");
    setStaleOnly(false);
    setColumn(null);
  };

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
            <Columns3Icon className="harness-ink size-4 shrink-0" />
            <h1 className="truncate text-sm font-semibold">Kanban</h1>
            <span className="harness-count" data-tone={capacityTone}>
              {activeWorkerCount} / {maxWorkers}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
            <span className="hidden text-xs text-muted-foreground sm:inline">
              {cards.length} {cards.length === 1 ? "worker" : "workers"}
            </span>
            <Button
              variant="outline"
              size="xs"
              aria-label="Spawn worker"
              onClick={() => openSpawnWorker(project ? { projectName: project } : {})}
            >
              <PlusIcon />
              Worker
            </Button>
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label="Worker capacity settings"
              onClick={() => openCoordinatorPicker(undefined, "workers")}
            >
              <Settings2Icon />
            </Button>
          </div>
        </WorkspacePageHeader>
      ) : (
        <div className="harness-panel-header justify-between">
          <div className="flex min-w-0 items-center gap-2">
            <Columns3Icon className="harness-ink size-4 shrink-0" />
            <h2 className="truncate text-sm font-semibold">Kanban</h2>
            <span className="harness-count" data-tone={capacityTone}>
              {activeWorkerCount} / {maxWorkers}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="hidden text-xs text-muted-foreground sm:inline">
              {cards.length} {cards.length === 1 ? "worker" : "workers"}
            </span>
            <Button
              variant="outline"
              size="xs"
              aria-label="Spawn worker"
              onClick={() => openSpawnWorker(project ? { projectName: project } : {})}
            >
              <PlusIcon />
              Worker
            </Button>
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label="Worker capacity settings"
              onClick={() => openCoordinatorPicker(undefined, "workers")}
            >
              <Settings2Icon />
            </Button>
          </div>
        </div>
      )}

      <div className="harness-kanban-filters">
        <div className="harness-search">
          <SearchIcon />
          <Input
            size="sm"
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setColumn(null);
            }}
            aria-label="Search workers"
            placeholder="Search threads, branches, or PRs…"
          />
        </div>
        <Select
          value={project || ALL_PROJECTS_SENTINEL}
          onValueChange={(value) => {
            const next = !value || value === ALL_PROJECTS_SENTINEL ? "" : value;
            setProject(next);
            setStoredProject(next);
            setColumn(null);
          }}
        >
          <SelectTrigger size="sm" aria-label="Filter project">
            <SelectValue>{project || "All projects"}</SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            <SelectItem value={ALL_PROJECTS_SENTINEL}>All projects</SelectItem>
            {projects.map((name) => (
              <SelectItem key={name} value={name}>
                {name}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        {staleCount > 0 ? (
          <Button
            variant={staleOnly ? "secondary" : "outline"}
            size="sm"
            aria-pressed={staleOnly}
            onClick={() => {
              setStaleOnly((v) => !v);
              setColumn(null);
            }}
          >
            Stale ({staleCount})
          </Button>
        ) : null}
        {settledCount > 0 ? (
          <Button
            variant={showSettled ? "secondary" : "outline"}
            size="sm"
            aria-pressed={showSettled}
            onClick={() => {
              setShowSettled((v) => !v);
              setColumn(null);
            }}
          >
            Settled ({settledCount})
          </Button>
        ) : null}
      </div>

      {cards.length === 0 && (q || project || staleOnly) ? (
        <div className="harness-empty">
          <p>No matching workers.</p>
          <Button variant="outline" size="xs" onClick={reset}>
            Clear filters
          </Button>
        </div>
      ) : (
        <>
          <div className="harness-kanban-nav harness-scroll" aria-label="Kanban columns">
            <ToggleGroup
              aria-label="Kanban columns"
              variant="segmented"
              value={[selected]}
              onValueChange={(next) => {
                const value = next[0] as HarnessKanbanColumn | undefined;
                if (value) setColumn(value);
              }}
            >
              {COLUMNS.map(({ id, label }) => (
                <Toggle key={id} value={id}>
                  {label} {grouped[id].length}
                </Toggle>
              ))}
            </ToggleGroup>
          </div>
          <div className="harness-kanban">
            {COLUMNS.map(({ id, label, Icon, tone, empty }) => (
              <section
                key={id}
                data-shown={id === selected}
                className="harness-lane"
                aria-label={label}
              >
                <div className="flex items-center gap-2 px-3 py-3">
                  <span data-tone={tone} className="text-muted-foreground">
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <h3 className="min-w-0 flex-1 font-semibold">{label}</h3>
                  <span className="harness-count">{grouped[id].length}</span>
                </div>
                <div className="harness-scroll min-h-0 flex-1 space-y-2 overflow-y-auto px-2 pb-3">
                  {grouped[id].length === 0 ? (
                    <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                      {id === "selesai" && !showSettled && settledCount > 0
                        ? `No unsettled completed work. Turn on Settled (${settledCount}) to view older threads.`
                        : empty}
                    </p>
                  ) : null}
                  {grouped[id].map((card) => {
                    const cardIssues = card.linkedIssues ?? [];
                    const hasLinks = Boolean(card.linkedPullRequest) || cardIssues.length > 0;
                    const visibleIssues = cardIssues.slice(0, 3);
                    const hiddenIssueCount = Math.max(0, cardIssues.length - visibleIssues.length);
                    return (
                      <article key={card.threadKey} className="harness-task">
                        <button
                          type="button"
                          onClick={() => openSession(card.threadKey)}
                          className="block w-full text-start"
                        >
                          <span className="flex items-center gap-2 text-xs text-muted-foreground">
                            <span className="min-w-0 flex-1 truncate">{card.projectName}</span>
                            {card.isHandedToCoordinator ? (
                              <span className="harness-status-pill shrink-0" data-tone="info">
                                {card.statusLabel}
                              </span>
                            ) : null}
                            {card.isStale ? (
                              <span className="harness-count shrink-0" data-tone="attention">
                                Stale
                              </span>
                            ) : null}
                            <span className="shrink-0">
                              {formatRelativeTime(card.updatedAt, nowMs)}
                            </span>
                          </span>
                          <span className="mt-1 line-clamp-2 font-medium">{card.title}</span>
                          {card.branch && (
                            <span className="mt-1 block truncate font-mono text-xs text-muted-foreground">
                              {card.branch}
                            </span>
                          )}
                          {(card.decisionPrompt || card.isFailed) && (
                            <span
                              className="mt-2 line-clamp-3 text-xs"
                              data-tone={card.isFailed ? "critical" : "attention"}
                            >
                              {card.isFailed
                                ? `Failed · ${card.nextStepLine}`
                                : card.decisionPrompt}
                            </span>
                          )}
                          {!card.decisionPrompt && !card.isFailed && card.isHandedToCoordinator && (
                            <span className="mt-2 line-clamp-2 text-xs" data-tone="info">
                              {card.nextStepLine}
                            </span>
                          )}
                          {!card.decisionPrompt &&
                            !card.isFailed &&
                            !card.isHandedToCoordinator &&
                            card.hasParsedNextStep && (
                              <span className="mt-2 line-clamp-2 text-xs text-muted-foreground">
                                → {card.nextStepLine}
                              </span>
                            )}
                          <span className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                            <span>{WORKER_KIND_LABELS[card.kind]}</span>
                            {WORKER_KIND_LABELS[card.kind] !== WORKER_PHASE_LABELS[card.phase] && (
                              <>
                                <span aria-hidden>·</span>
                                <span>{WORKER_PHASE_LABELS[card.phase]}</span>
                              </>
                            )}
                          </span>
                        </button>
                        {hasLinks ? (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-border/50 pt-2">
                            {card.linkedPullRequest ? (
                              <Button
                                variant="outline"
                                size="micro"
                                onClick={() =>
                                  openHarnessPullRequest(
                                    navigate,
                                    card.linkedPullRequest!,
                                    activePanelRef,
                                  )
                                }
                              >
                                <PullRequestIcon className="size-3" />
                                <span>PR {card.linkedPullRequest.label}</span>
                              </Button>
                            ) : null}
                            {visibleIssues.map((issue) => (
                              <Button
                                key={`${issue.tracker}:${issue.scope}:${issue.key}`}
                                variant="outline"
                                size="micro"
                                title={issue.title}
                                onClick={() => openHarnessIssue(navigate, issue, activePanelRef)}
                              >
                                <CircleDotIcon className="size-3" />
                                <span>{issue.displayKey}</span>
                              </Button>
                            ))}
                            {hiddenIssueCount > 0 ? (
                              <span className="text-2xs text-muted-foreground">
                                +{hiddenIssueCount}
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );

  if (mode === "page") {
    return (
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {panelContent}
        <HarnessPageSidePanel
          panelRef={KANBAN_PANEL_REF}
          pathname="/kanban"
          widthStorageKey="t3code:kanban-panel-width"
        />
      </div>
    );
  }
  return panelContent;
}
