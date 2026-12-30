/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuSource } from "@t3tools/contracts/ipc";
import { ChevronRightIcon, Settings2Icon } from "lucide-react";
import { memo } from "react";

import type { DraftId } from "../../composerDraftStore";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { formatRelativeTime, useCoordinatorDraft, useHarnessWorkers } from "../harnessData";
import { DEFAULT_COORDINATOR, useHarnessStore } from "../harnessStore";
import type { HarnessWorkerCard } from "../types";
import { CoordinatorAvatar } from "./CoordinatorAvatar";

function coordinatorState(card: HarnessWorkerCard) {
  if (card.column === "perlu-dijawab")
    return card.hasPendingApprovals ? "Needs approval" : "Needs reply";
  if (card.isFailed) return "Needs attention";
  if (card.column === "dikerjain") return "Working";
  if (card.column === "antre" && card.runtimeStatus !== "idle") return "Queued";
  return "Ready";
}

export const HarnessSidebarStrip = memo(function HarnessSidebarStrip({
  activeKey,
  onSelect,
  onSelectDraft,
  onContextMenu,
  onOpen,
}: {
  activeKey: string | null;
  onSelect: (ref: ScopedThreadRef) => void;
  onSelectDraft: (id: DraftId) => void;
  onContextMenu?: (
    threadRef: ScopedThreadRef,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  onOpen: () => void;
}) {
  const coordinator = useHarnessStore((s) => s.coordinator);
  const draft = useCoordinatorDraft();
  const openPicker = useHarnessStore((s) => s.openCoordinatorPicker);
  const { coordinatorCard: card, nowMs } = useHarnessWorkers();
  const alias = coordinator?.alias ?? draft?.alias ?? DEFAULT_COORDINATOR;
  const status = card
    ? coordinatorState(card)
    : draft
      ? "Continue draft"
      : coordinator
        ? "Reconnect thread"
        : "Select thread";
  const statusTone =
    card?.isFailed || card?.column === "perlu-dijawab"
      ? "attention"
      : card?.column === "dikerjain"
        ? "live"
        : !card
          ? "ink"
          : undefined;
  const subtitle = card
    ? card.title
      ? card.projectName
        ? `${card.title} · ${card.projectName}`
        : card.title
      : card.projectName
    : status;
  const cardTitle = card
    ? [card.title, card.projectName, card.modelName].filter(Boolean).join(" · ")
    : undefined;
  const configure = () => {
    onOpen();
    openPicker();
  };

  return (
    <section
      className="harness-ui harness-dock"
      data-harness-sidebar-strip
      aria-label="Coordinator"
      lang="en"
    >
      <div
        className="harness-identity"
        data-current={card?.threadKey === activeKey}
        onContextMenu={(event) => {
          if (!card || !onContextMenu) return;
          event.preventDefault();
          onContextMenu(
            card.ref,
            { x: event.clientX, y: event.clientY },
            contextMenuSourceOf(event),
          );
        }}
      >
        <SharedTooltipTrigger
          label={cardTitle ?? ""}
          disabled={!cardTitle}
          render={
            <button
              type="button"
              className="harness-identity-main"
              onClick={() =>
                card ? onSelect(card.ref) : draft ? onSelectDraft(draft.draftId) : configure()
              }
              aria-label={
                card
                  ? `Open ${alias}, ${status}`
                  : draft
                    ? `Continue draft for ${alias}`
                    : `Configure coordinator ${alias}`
              }
            />
          }
        >
          <CoordinatorAvatar alias={alias} />
          <span className="min-w-0 flex-1">
            {card ? (
              <>
                <span className="flex min-w-0 items-center gap-1.5">
                  <strong className="truncate text-sm font-semibold">{alias}</strong>
                  <span
                    className="shrink-0 text-xs text-sidebar-muted-foreground"
                    data-tone={statusTone}
                  >
                    {status}
                  </span>
                  <span className="ms-auto shrink-0 text-2xs tabular-nums text-sidebar-muted-foreground">
                    {formatRelativeTime(card.updatedAt, nowMs)}
                  </span>
                </span>
                <span className="block truncate text-xs text-sidebar-muted-foreground">
                  {subtitle}
                </span>
              </>
            ) : (
              <>
                <strong className="block truncate text-sm font-semibold">{alias}</strong>
                <span className="flex min-w-0 items-center gap-1.5 text-xs text-sidebar-muted-foreground">
                  <span className="truncate" data-tone={statusTone}>
                    {status}
                  </span>
                </span>
              </>
            )}
          </span>
          {!card && !draft && (
            <ChevronRightIcon aria-hidden className="size-4 text-sidebar-muted-foreground" />
          )}
        </SharedTooltipTrigger>
        {card || draft ? (
          <SharedTooltipTrigger
            label="Coordinator settings"
            render={
              <button
                type="button"
                className="harness-icon"
                onClick={configure}
                aria-label="Coordinator settings"
              />
            }
          >
            <Settings2Icon />
          </SharedTooltipTrigger>
        ) : null}
      </div>
    </section>
  );
});
