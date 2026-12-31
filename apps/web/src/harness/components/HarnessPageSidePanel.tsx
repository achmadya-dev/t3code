import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { IssueTrackerKind } from "@t3tools/contracts/issue";
import { lazy, Suspense } from "react";

import {
  IssueDetailPanel,
  loadPullRequestDetailPanel,
} from "../../components/chat/rightPanelSurfacePreload";
import { PullRequestMarkdownPanelContext } from "../../components/pullRequest/PullRequestMarkdown";
import { RightPanelTabs } from "../../components/RightPanelTabs";
import { isElectron } from "../../env";
import { trackRequiredChunkLoad } from "../../lib/chunkReloadGuard";
import { isTerminalFocused } from "../../lib/terminalFocus";
import { usePanelAnimationSettings, usePanelPresence } from "../../panelAnimations";
import {
  isRightPanelOpen,
  selectActiveRightPanelSurface,
  selectSelectedRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
  type RightPanelSurface,
} from "../../rightPanelStore";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { readPagePanelRef } from "../../state/pagePanel";
import { primaryServerKeybindingsAtom } from "../../state/server";

const PullRequestDetailPanel = lazy(() => trackRequiredChunkLoad(loadPullRequestDetailPanel));

const EMPTY_SET: ReadonlySet<string> = new Set();
const EMPTY_RECORD = {} as const;
const EMPTY_MAP = new Map<string, string>();

export function HarnessPageSidePanel({
  panelRef,
  pathname,
  widthStorageKey,
}: {
  readonly panelRef: ScopedThreadRef;
  readonly pathname: "/inbox" | "/kanban";
  readonly widthStorageKey: string;
}) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const rightPanelState = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, panelRef),
  );
  const selectedSurface = useRightPanelStore((state) =>
    selectSelectedRightPanelSurface(state.byThreadKey, panelRef),
  );
  const panelSurface =
    selectedSurface?.kind === "pull-request" || selectedSurface?.kind === "issue"
      ? selectedSurface
      : null;
  const { active: panelAnimationsActive, durationMs } = usePanelAnimationSettings();
  const presence = usePanelPresence(
    rightPanelState.isOpen && panelSurface !== null,
    { activeSurface: panelSurface, surfaces: rightPanelState.surfaces },
    panelAnimationsActive,
    panelRef.threadId,
    durationMs,
  );
  const renderedSurface = presence.value?.activeSurface ?? null;
  const panelEnvironmentId =
    (renderedSurface?.environmentId as EnvironmentId | undefined) ?? primaryEnvironmentId ?? null;

  const getShortcutContext = () => ({
    terminalFocus: isTerminalFocused(),
    terminalOpen: false,
    previewFocus: false,
    previewOpen: false,
    rightPanelOpen: isRightPanelOpen(readPagePanelRef(pathname)),
    modelPickerOpen: false,
    isWeb: !isElectron,
    isDesktop: isElectron,
  });

  const closeSurfaces = (surfaces: ReadonlyArray<RightPanelSurface>) => {
    useRightPanelStore.getState().closeSurfaces(
      panelRef,
      surfaces.map((surface) => surface.id),
    );
  };

  if (!presence.present || renderedSurface === null || panelEnvironmentId === null) {
    return null;
  }

  return (
    <RightPanelTabs
      mode="inline"
      open={rightPanelState.isOpen}
      keybindings={keybindings}
      getShortcutContext={getShortcutContext}
      widthStorageKey={widthStorageKey}
      defaultWidth={
        typeof window === "undefined" ? 640 : Math.min(680, Math.floor(window.innerWidth * 0.48))
      }
      surfaces={presence.value?.surfaces ?? []}
      environmentId={panelEnvironmentId}
      activeSurfaceId={renderedSurface.id}
      pendingSurfaceIds={EMPTY_SET}
      previewSessions={EMPTY_RECORD}
      desktopByTabId={EMPTY_RECORD}
      terminalLabelsById={EMPTY_MAP}
      onActivate={(surface) => {
        useRightPanelStore.getState().activateSurface(panelRef, surface.id);
      }}
      onCloseSurface={(surface) => closeSurfaces([surface])}
      onCloseSelectedSurfaces={closeSurfaces}
      onCloseOtherSurfaces={(surface) => {
        useRightPanelStore.getState().closeOtherSurfaces(panelRef, surface.id);
      }}
      onCloseSurfacesToRight={(surface) => {
        useRightPanelStore.getState().closeSurfacesToRight(panelRef, surface.id);
        const next = selectActiveRightPanelSurface(
          useRightPanelStore.getState().byThreadKey,
          panelRef,
        );
        if (next) useRightPanelStore.getState().activateSurface(panelRef, next.id);
      }}
      onCloseAllSurfaces={() => {
        useRightPanelStore.getState().closeAllSurfaces(panelRef);
      }}
      onMoveSurfaces={(surfaceIds, targetId) => {
        useRightPanelStore.getState().moveSurfaces(panelRef, surfaceIds, targetId);
      }}
      onCopyFilePath={() => undefined}
      onAddBrowser={() => undefined}
      onAddBrowserInProfile={() => undefined}
      onAddTerminal={() => undefined}
      onAddDiff={() => undefined}
      onAddFiles={() => undefined}
      onAddPullRequest={() => undefined}
      onAddPullRequests={() => undefined}
      onAddDevice={() => undefined}
      browserAvailable={false}
      terminalAvailable={false}
      diffAvailable={false}
      filesAvailable={false}
      pullRequestAvailable={false}
      pullRequestsAvailable={false}
      deviceAvailable={false}
    >
      <PullRequestMarkdownPanelContext value={panelRef}>
        <Suspense fallback={null}>
          {renderedSurface.kind === "issue" ? (
            <IssueDetailPanel
              key={`${panelEnvironmentId}:${renderedSurface.id}`}
              environmentId={panelEnvironmentId}
              reference={{
                projectId: renderedSurface.projectId as ProjectId,
                tracker: renderedSurface.tracker as IssueTrackerKind,
                ...(renderedSurface.host ? { host: renderedSurface.host } : {}),
                scope: renderedSurface.scope,
                key: renderedSurface.key,
              }}
              url={renderedSurface.url}
              onSelectPullRequest={(reference) => {
                useRightPanelStore.getState().openPullRequest(panelRef, {
                  projectId: reference.projectId,
                  repository: reference.repository,
                  number: reference.number,
                  ...(reference.host ? { host: reference.host } : {}),
                  environmentId: panelEnvironmentId,
                });
              }}
              onSelectIssue={({ host, ...reference }) => {
                useRightPanelStore.getState().openIssue(panelRef, {
                  ...reference,
                  ...(host ? { host } : {}),
                  environmentId: panelEnvironmentId,
                });
              }}
            />
          ) : (
            <PullRequestDetailPanel
              key={renderedSurface.id}
              getShortcutContext={getShortcutContext}
              shortcutsEnabled={panelSurface?.id === renderedSurface.id}
              environmentId={panelEnvironmentId}
              reference={{
                projectId: renderedSurface.projectId as ProjectId,
                ...(renderedSurface.host ? { host: renderedSurface.host } : {}),
                repository: renderedSurface.repository,
                number: renderedSurface.number,
              }}
              initialTab={renderedSurface.detailTab ?? "summary"}
              revealUrl={renderedSurface.revealUrl}
              onRevealSettled={(revealUrl) => {
                useRightPanelStore
                  .getState()
                  .settlePullRequestReveal(panelRef, renderedSurface.id, revealUrl);
              }}
              onTabChange={(tab) => {
                useRightPanelStore
                  .getState()
                  .setPullRequestDetailTab(panelRef, renderedSurface.id, tab);
              }}
              onSelectPullRequest={(reference) => {
                useRightPanelStore.getState().openPullRequest(panelRef, {
                  projectId: reference.projectId,
                  repository: reference.repository,
                  number: reference.number,
                  ...(reference.host ? { host: reference.host } : {}),
                  environmentId: panelEnvironmentId,
                });
              }}
            />
          )}
        </Suspense>
      </PullRequestMarkdownPanelContext>
    </RightPanelTabs>
  );
}
