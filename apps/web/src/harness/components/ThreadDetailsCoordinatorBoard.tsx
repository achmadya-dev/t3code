/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { Columns3Icon, InboxIcon, PlusIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { ThreadDetailsSection } from "../../components/chat/ThreadDetailsSection";
import { cn } from "../../lib/utils";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatRelativeTime, useUnifiedInbox, WORKER_PHASE_LABELS } from "../harnessData";
import { useHarnessStore } from "../harnessStore";
import type { HarnessCoordinatorConfig, HarnessKanbanColumn, UnifiedInboxEntry } from "../types";

const MAX_SHOWN_WORKERS = 8;

function isWaitingInboxEntry(entry: UnifiedInboxEntry): boolean {
  return entry.source !== "custom" || (entry.category === "decision" && !entry.chosenOptionKey);
}

function workerSortRank(column: HarnessKanbanColumn): number {
  switch (column) {
    case "perlu-dijawab":
      return 0;
    case "dikerjain":
      return 1;
    case "antre":
      return 2;
    default:
      return 3;
  }
}

export function ThreadDetailsCoordinatorBoard({
  compact,
  activeThreadRef,
}: {
  readonly compact: boolean;
  readonly activeThreadRef: ScopedThreadRef;
}) {
  const coordinator = useHarnessStore((state) => state.coordinator);
  if (!coordinator) return null;
  return (
    <ThreadDetailsCoordinatorBoardBody
      coordinator={coordinator}
      compact={compact}
      activeThreadRef={activeThreadRef}
    />
  );
}

function ThreadDetailsCoordinatorBoardBody({
  coordinator,
  compact,
  activeThreadRef,
}: {
  readonly coordinator: HarnessCoordinatorConfig;
  readonly compact: boolean;
  readonly activeThreadRef: ScopedThreadRef;
}) {
  const navigate = useNavigate();
  const openCoordinatorPicker = useHarnessStore((state) => state.openCoordinatorPicker);
  const openSpawnWorker = useHarnessStore((state) => state.openSpawnWorker);
  const { entries, workerData } = useUnifiedInbox({ enabled: true });
  const { workers, maxWorkers, nowMs } = workerData;

  const activeWorkers = workers
    .filter((worker) => !worker.isSettled)
    .toSorted((left, right) => {
      const rankDiff = workerSortRank(left.column) - workerSortRank(right.column);
      if (rankDiff !== 0) return rankDiff;
      return Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
    });

  const activeCount = activeWorkers.length;
  const capacityVariant =
    activeCount >= maxWorkers
      ? "ghost-destructive"
      : activeCount >= Math.ceil(maxWorkers * 0.8)
        ? "ghost-warning"
        : "ghost-muted";
  const capacityClass =
    activeCount >= maxWorkers
      ? "text-destructive"
      : activeCount >= Math.ceil(maxWorkers * 0.8)
        ? "text-warning"
        : "text-muted-foreground";

  const waitingInboxCount = entries.filter(isWaitingInboxEntry).length;
  const shownWorkers = activeWorkers.slice(0, MAX_SHOWN_WORKERS);
  const extraWorkers = Math.max(0, activeWorkers.length - shownWorkers.length);
  const activeThreadKey = scopedThreadKey(activeThreadRef);

  if (compact) {
    return (
      <ThreadDetailsSection
        headingId="thread-details-coordinator-board-heading"
        title={coordinator.alias}
        showHeading={false}
        data-thread-details-compact-rows
      >
        <button
          type="button"
          className="flex h-6 w-full min-w-0 items-center gap-2 rounded-md px-2.5 text-left text-xs hover:bg-black/[0.035] dark:hover:bg-white/[0.08]"
          onClick={() => void navigate({ to: "/kanban" })}
        >
          <span className="truncate font-medium text-foreground/85">{coordinator.alias}</span>
          <span className={cn("shrink-0 tabular-nums", capacityClass)}>
            {activeCount}/{maxWorkers}
          </span>
          {waitingInboxCount > 0 ? (
            <span className="ms-auto shrink-0 font-medium text-warning tabular-nums">
              {waitingInboxCount} waiting
            </span>
          ) : (
            <span className="ms-auto shrink-0 text-muted-foreground tabular-nums">
              {activeCount} active
            </span>
          )}
        </button>
      </ThreadDetailsSection>
    );
  }

  return (
    <ThreadDetailsSection
      headingId="thread-details-coordinator-board-heading"
      title={coordinator.alias}
      actions={
        <>
          <Button
            variant={capacityVariant}
            size="micro"
            aria-label="Worker capacity settings"
            onClick={() => openCoordinatorPicker(undefined, "workers")}
          >
            <span className="tabular-nums">
              {activeCount}/{maxWorkers}
            </span>
          </Button>
          <Button
            variant="ghost-muted"
            size="micro"
            aria-label={`Open Inbox${waitingInboxCount > 0 ? `, ${waitingInboxCount} waiting` : ""}`}
            onClick={() => void navigate({ to: "/inbox" })}
          >
            <InboxIcon className="size-3" aria-hidden />
            {waitingInboxCount > 0 ? (
              <span className="font-semibold text-warning tabular-nums">{waitingInboxCount}</span>
            ) : null}
          </Button>
          <Button
            variant="ghost-muted"
            size="icon-micro"
            aria-label="Open Kanban"
            onClick={() => void navigate({ to: "/kanban" })}
          >
            <Columns3Icon className="size-3" aria-hidden />
          </Button>
          <Button
            variant="ghost-muted"
            size="icon-micro"
            aria-label="Spawn worker"
            onClick={() => openSpawnWorker()}
          >
            <PlusIcon className="size-3" aria-hidden />
          </Button>
        </>
      }
    >
      <div className="space-y-0.5 px-1 text-xs">
        {shownWorkers.length > 0 ? (
          <>
            {shownWorkers.map((worker) => {
              const isCurrent = worker.threadKey === activeThreadKey;
              const dotClass =
                worker.column === "perlu-dijawab"
                  ? "bg-warning"
                  : worker.isHandedToCoordinator
                    ? "bg-info"
                    : worker.column === "dikerjain"
                      ? "bg-success"
                      : worker.column === "antre"
                        ? "bg-muted-foreground/60"
                        : "bg-muted-foreground/35";
              const subtitle = worker.isFailed
                ? `Failed · ${worker.nextStepLine}`
                : worker.decisionPrompt
                  ? `${worker.projectName} · ${worker.decisionPrompt}`
                  : worker.isHandedToCoordinator
                    ? `${worker.statusLabel} · ${worker.nextStepLine}`
                    : worker.hasParsedNextStep
                      ? `→ ${worker.nextStepLine}`
                      : `${worker.projectName} · ${WORKER_PHASE_LABELS[worker.phase]}`;
              const subtitleClass = worker.isFailed
                ? "text-destructive"
                : worker.decisionPrompt
                  ? "text-warning"
                  : worker.isHandedToCoordinator
                    ? "text-info-foreground"
                    : "text-muted-foreground";

              return (
                <button
                  key={worker.threadKey}
                  type="button"
                  aria-current={isCurrent ? "true" : undefined}
                  className={cn(
                    "flex w-full min-w-0 items-start gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-black/[0.035] dark:hover:bg-white/[0.08]",
                    isCurrent && "bg-black/[0.035] dark:bg-white/[0.06]",
                  )}
                  onClick={() =>
                    void navigate({
                      to: "/$environmentId/$threadId",
                      params: buildThreadRouteParams(worker.ref),
                    })
                  }
                >
                  <span
                    className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", dotClass)}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate font-medium text-foreground/90">
                        {worker.title}
                      </span>
                      <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">
                        {worker.linkedPullRequestLabel
                          ? `PR ${worker.linkedPullRequestLabel}`
                          : formatRelativeTime(worker.updatedAt, nowMs)}
                      </span>
                    </span>
                    <span className={cn("block truncate text-2xs", subtitleClass)}>{subtitle}</span>
                  </span>
                </button>
              );
            })}
            {extraWorkers > 0 ? (
              <button
                type="button"
                className="px-1.5 py-0.5 text-2xs font-medium text-muted-foreground hover:text-foreground"
                onClick={() => void navigate({ to: "/kanban" })}
              >
                +{extraWorkers} more in Kanban
              </button>
            ) : null}
          </>
        ) : (
          <div className="flex items-center justify-between gap-2 px-1.5 py-1">
            <span className="truncate text-2xs text-muted-foreground">No active workers</span>
            <Button variant="outline" size="micro" onClick={() => openSpawnWorker()}>
              <PlusIcon className="size-3" aria-hidden />
              Spawn worker
            </Button>
          </div>
        )}
      </div>
    </ThreadDetailsSection>
  );
}
