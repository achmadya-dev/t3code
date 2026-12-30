import { createFileRoute } from "@tanstack/react-router";
import { SidebarInset } from "../components/ui/sidebar";
import { HarnessKanbanPanel } from "../harness/components/HarnessKanbanPanel";

function KanbanRoutePage() {
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <HarnessKanbanPanel mode="page" />
    </SidebarInset>
  );
}

export const Route = createFileRoute("/_chat/kanban")({
  component: KanbanRoutePage,
});
