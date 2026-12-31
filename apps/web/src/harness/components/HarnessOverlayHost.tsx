/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { ArrowUpRightIcon, PanelRightIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef } from "react";

import { Button } from "../../components/ui/button";
import { useShownThreadRouteTarget } from "../../hooks/useShownThreadRouteTarget";
import { INBOX_PANEL_REF, KANBAN_PANEL_REF, useRightPanelStore } from "../../rightPanelStore";
import { useQuietThreadShell } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { CoordinatorInboxSyncHost } from "../coordinatorBridge";
import { useHarnessWorkers } from "../harnessData";
import { useHarnessStore } from "../harnessStore";
import { HarnessCoordinatorPicker } from "./HarnessCoordinatorPicker";
import { HarnessDialog } from "./HarnessDialog";
import { HarnessGitGraphModal } from "./HarnessGitGraphModal";
import { HarnessSpawnWorkerModal } from "./HarnessSpawnWorkerModal";
import HarnessWorkerPanel from "./HarnessWorkerPanel";

export function HarnessOverlayHost() {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { shownTarget } = useShownThreadRouteTarget();
  const activeOverlay = useHarnessStore((s) => s.activeOverlay);
  const overlayThreadRef = useHarnessStore((s) => s.overlayThreadRef);
  const selectedWorkerSessionKey = useHarnessStore((s) => s.selectedWorkerSessionKey);
  const spawnWorkerDraft = useHarnessStore((s) => s.spawnWorkerDraft);
  const picker = useHarnessStore((s) => s.coordinatorPicker);
  const draft = useHarnessStore((s) => s.coordinatorDraft);
  const coordinator = useHarnessStore((s) => s.coordinator);
  const shell = useQuietThreadShell(draft);
  const setCoordinator = useHarnessStore((s) => s.setCoordinator);
  const openWorkerSession = useHarnessStore((s) => s.openWorkerSession);
  const closeWorkerSession = useHarnessStore((s) => s.closeWorkerSession);
  const closeOverlay = useHarnessStore((s) => s.closeOverlay);
  const { allCards } = useHarnessWorkers();

  const activeRef =
    overlayThreadRef ??
    (shownTarget?.kind === "server" ? shownTarget.threadRef : null) ??
    (coordinator
      ? { environmentId: coordinator.environmentId, threadId: coordinator.threadId }
      : null);

  const selectedWorkerCard = selectedWorkerSessionKey
    ? allCards.find((item) => item.threadKey === selectedWorkerSessionKey)
    : undefined;
  const showDetailModal = selectedWorkerSessionKey !== null || activeOverlay === "worker";
  const detailRef =
    selectedWorkerSessionKey !== null ? (selectedWorkerCard?.ref ?? null) : activeRef;
  const visiblePanelRef =
    shownTarget?.kind === "server"
      ? shownTarget.threadRef
      : pathname === "/inbox"
        ? INBOX_PANEL_REF
        : pathname === "/kanban"
          ? KANBAN_PANEL_REF
          : null;
  const visiblePanelKey = visiblePanelRef ? scopedThreadKey(visiblePanelRef) : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- bind only the draft the user chose after the server creates its thread
  useEffect(() => {
    if (!draft || !shell || shell.archivedAt || shell.deletedAt) return;
    setCoordinator({
      environmentId: draft.environmentId,
      threadId: draft.threadId,
      threadKey: draft.threadKey,
      alias: draft.alias,
    });
  }, [draft, shell, setCoordinator]);

  const closeDetailModal = () => {
    if (selectedWorkerSessionKey !== null) closeWorkerSession();
    else closeOverlay();
  };

  const dismissModalOnNavigation = useEffectEvent(() => {
    closeDetailModal();
  });
  const modalStartPathnameRef = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the worker modal once a link inside it opens in the visible side panel or navigates away
  useEffect(() => {
    if (!showDetailModal) {
      modalStartPathnameRef.current = null;
      return;
    }
    if (modalStartPathnameRef.current === null) {
      modalStartPathnameRef.current = pathname;
    } else if (modalStartPathnameRef.current !== pathname) {
      dismissModalOnNavigation();
      return;
    }
    if (!visiblePanelRef || !visiblePanelKey) return;
    const initialRev = useRightPanelStore.getState().getUserActionRevision(visiblePanelRef);
    return useRightPanelStore.subscribe((state) => {
      const nextRev = state.userActionRevisionByThreadKey[visiblePanelKey] ?? 0;
      if (nextRev > initialRev) {
        dismissModalOnNavigation();
      }
    });
  }, [showDetailModal, visiblePanelKey, visiblePanelRef, pathname]);

  const dockDetail = () => {
    if (!detailRef) return;
    const openedFromKanban = selectedWorkerSessionKey !== null;
    closeOverlay();
    if (openedFromKanban) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(detailRef),
      });
    }
    useRightPanelStore.getState().open(detailRef, "harness-worker");
  };

  const openDetailThread = () => {
    if (!detailRef) return;
    closeOverlay();
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(detailRef),
    });
  };

  return (
    <>
      <CoordinatorInboxSyncHost />
      {activeOverlay === "git-graph" ? <HarnessGitGraphModal threadRef={activeRef} /> : null}
      {showDetailModal ? (
        <HarnessDialog
          title="Thread detail"
          icon={<PanelRightIcon />}
          size="session"
          onClose={closeDetailModal}
          actions={
            detailRef ? (
              <div className="flex items-center gap-1.5">
                <Button variant="outline" size="xs" onClick={dockDetail}>
                  <PanelRightIcon /> Open in panel
                </Button>
                {selectedWorkerSessionKey !== null ? (
                  <Button variant="outline" size="xs" onClick={openDetailThread}>
                    Open thread <ArrowUpRightIcon />
                  </Button>
                ) : null}
              </div>
            ) : null
          }
        >
          {detailRef ? (
            <HarnessWorkerPanel
              threadRef={detailRef}
              panelThreadRef={visiblePanelRef}
              onLinkOpened={closeDetailModal}
              visible
              mode="modal"
              showSwitcher={selectedWorkerSessionKey !== null}
              onSwitchThreadKey={(nextKey) => openWorkerSession(nextKey)}
            />
          ) : (
            <div className="harness-empty">
              <p>This thread is no longer available.</p>
            </div>
          )}
        </HarnessDialog>
      ) : null}
      {picker ? (
        <HarnessCoordinatorPicker
          preferredKey={picker.preferredKey}
          initialTab={picker.initialTab}
        />
      ) : null}
      {spawnWorkerDraft ? <HarnessSpawnWorkerModal draft={spawnWorkerDraft} /> : null}
    </>
  );
}
