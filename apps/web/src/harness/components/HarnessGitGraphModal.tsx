/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { GitGraphIcon, PanelRightIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { useRightPanelStore } from "../../rightPanelStore";
import { useHarnessStore } from "../harnessStore";
import { HarnessDialog } from "./HarnessDialog";
import { HarnessGitGraphPanel } from "./HarnessGitGraphPanel";

export function HarnessGitGraphModal({
  threadRef,
}: {
  readonly threadRef: ScopedThreadRef | null;
}) {
  const close = useHarnessStore((s) => s.closeOverlay);
  const openInPanel = () => {
    if (!threadRef) return;
    close();
    useRightPanelStore.getState().open(threadRef, "harness-git-graph");
  };

  return (
    <HarnessDialog
      title="Git Graph"
      icon={<GitGraphIcon />}
      size="board"
      onClose={close}
      actions={
        threadRef ? (
          <Button variant="outline" size="xs" onClick={openInPanel}>
            <PanelRightIcon /> Open in panel
          </Button>
        ) : null
      }
    >
      {threadRef ? (
        <HarnessGitGraphPanel threadRef={threadRef} visible mode="modal" />
      ) : (
        <div className="harness-empty">
          <p>Open a thread first to inspect its Git graph.</p>
        </div>
      )}
    </HarnessDialog>
  );
}
