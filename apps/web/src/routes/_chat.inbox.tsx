import { createFileRoute } from "@tanstack/react-router";
import { SidebarInset } from "../components/ui/sidebar";
import { HarnessInboxPanel } from "../harness/components/HarnessInboxPanel";

function InboxRoutePage() {
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <HarnessInboxPanel mode="page" />
    </SidebarInset>
  );
}

export const Route = createFileRoute("/_chat/inbox")({
  component: InboxRoutePage,
});
