import { createFileRoute } from "@tanstack/react-router";
import { SidebarInset } from "../components/ui/sidebar";
import { HarnessSqlWorkspace } from "../harness/sql/HarnessSqlWorkspace";

function SqlRoutePage() {
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <HarnessSqlWorkspace mode="page" />
    </SidebarInset>
  );
}

export const Route = createFileRoute("/_chat/sql")({
  component: SqlRoutePage,
});
