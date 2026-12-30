import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { RegistryContext } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { SharedTooltipProvider } from "../components/ui/shared-tooltip";
import { useComposerDraftStore } from "../composerDraftStore";
import appCss from "../index.css?inline";
import { environmentProjects } from "../state/projects";
import { environmentThreadShells } from "../state/threads";
import { makeThreadFixture } from "../test-fixtures";
import { HarnessInboxPanel } from "./components/HarnessInboxPanel";
import { HarnessKanbanPanel } from "./components/HarnessKanbanPanel";
import { HarnessOverlayHost } from "./components/HarnessOverlayHost";
import { HarnessSidebarStrip } from "./components/HarnessSidebarStrip";
import { ThreadDetailsCoordinatorBoard } from "./components/ThreadDetailsCoordinatorBoard";
import { useHarnessStore } from "./harnessStore";

const environmentId = EnvironmentId.make("local");
const projectId = ProjectId.make("coord");
const threadId = ThreadId.make("coordinator");
const ref = scopeThreadRef(environmentId, threadId);
const coordinator = { ...ref, threadKey: scopedThreadKey(ref), alias: "Karina" };
const ready = makeThreadFixture({
  environmentId,
  projectId,
  id: threadId,
  title: "Team coordination",
});
const worker = makeThreadFixture({
  environmentId,
  projectId,
  id: ThreadId.make("worker"),
  title: "Check billing",
  hasPendingUserInput: true,
});

function prepare() {
  const stack = new DisposableStack();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  const key = useHarnessStore.persist.getOptions().name!;
  const previous = localStorage.getItem(key);
  const initial = useHarnessStore.getState();
  stack.defer(() => {
    useHarnessStore.setState(initial, true);
    if (previous === null) localStorage.removeItem(key);
    else localStorage.setItem(key, previous);
  });
  useHarnessStore.setState(useHarnessStore.getInitialState(), true);
  return stack;
}

const settledWorker = makeThreadFixture({
  environmentId,
  projectId,
  id: ThreadId.make("settled-worker"),
  title: "Old finished task",
  settledAt: ready.updatedAt,
});

function harness(stack: DisposableStack, onSelect = vi.fn(), current = ready, extra?: ReactNode) {
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(environmentThreadShells.quietThreadShellsAtom, [
        worker,
        settledWorker,
        current,
      ]),
      Atom.initialValue(
        environmentThreadShells.quietThreadShellAtom(scopeThreadRef(environmentId, current.id)),
        current,
      ),
      Atom.initialValue(environmentProjects.projectsAtom, [
        {
          id: projectId,
          environmentId,
          title: "t3-coordinator",
          workspaceRoot: "/test/coordinator",
          repositoryIdentity: null,
          defaultModelSelection: null,
          createdAt: ready.createdAt,
          updatedAt: ready.updatedAt,
          scripts: [],
        },
      ]),
    ],
  });
  stack.defer(() => registry.dispose());
  return (
    <RegistryContext value={registry}>
      <SharedTooltipProvider>
        <div className="w-64">
          <HarnessSidebarStrip
            activeKey={null}
            onSelect={onSelect}
            onOpen={vi.fn()}
            onSelectDraft={vi.fn()}
          />
        </div>
        <HarnessOverlayHost />
        {extra}
      </SharedTooltipProvider>
    </RegistryContext>
  );
}

it("keeps existing Inbox entries and custom aliases while migrating the old coordinator default", async () => {
  using _stack = prepare();
  const key = useHarnessStore.persist.getOptions().name!;
  const item = useHarnessStore.getState().addInboxItem({ title: "Local task" });
  for (const alias of ["Rani", "Other coordinator"]) {
    localStorage.setItem(
      key,
      JSON.stringify({
        version: 0,
        state: { coordinator: { ...coordinator, alias }, inboxItems: [item] },
      }),
    );
    await useHarnessStore.persist.rehydrate();
    expect(useHarnessStore.getState().coordinator?.alias).toBe(alias === "Rani" ? "Karina" : alias);
    expect(useHarnessStore.getState().inboxItems).toEqual([item]);
  }
});

it("renders only the coordinator identity card without redundant dock shortcuts", async () => {
  using stack = prepare();
  const navigate = vi.fn();
  await using screen = await render(harness(stack, navigate));
  const avatar = screen.container.querySelector<HTMLImageElement>(".harness-avatar img")!;
  await avatar.decode();
  expect(avatar.naturalWidth).toBeGreaterThan(0);
  expect(screen.container.querySelector(".harness-dock-links")).toBeNull();
  await screen.getByRole("button", { name: "Configure coordinator Karina" }).click();
  await expect.element(page.getByRole("button", { name: "Upload photo" })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: /Old finished task/ }))
    .not.toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: "New thread in t3-coordinator" }))
    .toBeVisible();
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect.element(save).toBeDisabled();
  const searchInput = page.getByRole("searchbox", { name: "Search coordinator thread" });
  await expect.element(searchInput).toBeVisible();
  expect(
    Number.parseFloat(getComputedStyle(searchInput.element()).paddingLeft),
  ).toBeGreaterThanOrEqual(28);
  await searchInput.fill("Team coordination");
  await page.getByRole("button", { name: /Team coordination/ }).click();
  await save.click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(useHarnessStore.getState().coordinator).toEqual(coordinator);
  await expect
    .element(screen.getByRole("button", { name: /Open Karina/ }))
    .toContainHTML("Team coordination");
  await screen.getByRole("button", { name: /Open Karina/ }).click();
  expect(navigate).toHaveBeenCalledExactlyOnceWith(ref);
});

it("opens a draft without sending a message and connects it only when the matching shell exists", async () => {
  using stack = prepare();
  const before = useComposerDraftStore.getState();
  stack.defer(() => useComposerDraftStore.setState(before, true));
  await using screen = await render(harness(stack));
  await screen.getByRole("button", { name: "Configure coordinator Karina" }).click();
  await page.getByRole("button", { name: "New thread in t3-coordinator" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Continue draft for Karina" }))
    .toBeVisible();
  expect(useHarnessStore.getState().coordinator).toBeNull();
  const draft = useHarnessStore.getState().coordinatorDraft!;
  expect(useComposerDraftStore.getState().getComposerDraft(draft.draftId)?.prompt).toContain(
    "Karina",
  );
  const promoted = makeThreadFixture({
    environmentId,
    projectId,
    id: draft.threadId,
    title: "New coordination",
  });
  await screen.rerender(harness(stack, vi.fn(), promoted));
  await expect.element(screen.getByRole("button", { name: /Open Karina/ })).toBeVisible();
  expect(useHarnessStore.getState().coordinator).toEqual({
    environmentId,
    threadId: draft.threadId,
    alias: "Karina",
    threadKey: draft.threadKey,
  });
  expect(useHarnessStore.getState().coordinatorDraft).toBeNull();
});

it("renders Kanban capacity, hides settled threads by default, returns focus on Escape, and persists Coordinator settings", async () => {
  using stack = prepare();
  await using viewport = new AsyncDisposableStack();
  const { innerWidth, innerHeight } = window;
  viewport.defer(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(1060, 720);
  useHarnessStore.getState().setCoordinator(coordinator);
  await using _screen = await render(
    harness(
      stack,
      vi.fn(),
      ready,
      <div className="h-[680px] w-[1060px]">
        <HarnessKanbanPanel mode="panel" />
      </div>,
    ),
  );
  await expect.element(page.getByText("1 / 20")).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: /Old finished task/ }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "Settled (1)" }).click();
  await expect.element(page.getByRole("button", { name: /Old finished task/ })).toBeVisible();
  await page.getByRole("button", { name: "Settled (1)" }).click();
  await expect
    .element(page.getByRole("button", { name: /Old finished task/ }))
    .not.toBeInTheDocument();
  const task = page.getByRole("button", { name: /Check billing/ });
  await task.click();
  await expect.element(page.getByRole("dialog", { name: "Thread detail" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Open in panel" })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: /Configure Karina|Set as coordinator/ }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect.element(page.getByRole("button", { name: "Send request" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(useHarnessStore.getState().workerMetaByThreadKey).toEqual({});
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(task).toHaveFocus();

  await page.getByRole("button", { name: "Worker capacity settings" }).click();
  await expect.element(page.getByRole("dialog", { name: "Coordinator settings" })).toBeVisible();
  await page.getByRole("button", { name: "Identity & Thread" }).click();
  await expect
    .element(page.getByRole("button", { name: "New thread in t3-coordinator" }))
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: /Old finished task/ }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "Workers & Limits" }).click();
  const maxInput = page.getByRole("spinbutton", { name: "Max concurrent workers" });
  await expect.element(maxInput).toBeVisible();
  await maxInput.fill("8");
  await page.getByRole("switch", { name: "Auto-enrich new Inbox tasks" }).click();
  const autoSyncSwitch = page.getByRole("switch", {
    name: "Auto-sync Inbox side chats back to Karina",
  });
  await expect.element(autoSyncSwitch).toBeVisible();
  await autoSyncSwitch.click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(useHarnessStore.getState().maxWorkers).toBe(8);
  expect(useHarnessStore.getState().coordinatorSettings.autoEnrichInbox).toBe(false);
  expect(useHarnessStore.getState().coordinatorSettings.autoSyncInboxSideChats).toBe(false);
  await expect.element(page.getByText("1 / 8")).toBeVisible();
});

it("uses an Add task modal, groups Inbox into Waiting on you + Tasks, removes Overview tab, and exposes global PR/Issue links", async () => {
  using stack = prepare();
  await using viewport = new AsyncDisposableStack();
  const { innerWidth, innerHeight } = window;
  viewport.defer(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(360, 720);
  await using _screen = await render(
    harness(
      stack,
      vi.fn(),
      ready,
      <div className="h-[680px] w-[360px]">
        <HarnessInboxPanel mode="panel" />
      </div>,
    ),
  );
  await expect.element(page.getByRole("button", { name: "Overview" })).not.toBeInTheDocument();
  await expect.element(page.getByText("All repos")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "PRs" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Issues" })).toBeVisible();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect.element(page.getByRole("dialog", { name: "Add task" })).toBeVisible();
  await page.getByRole("textbox", { name: "Title" }).fill("Review PR");
  await page.getByRole("button", { name: "Save to Inbox" }).click();
  await expect.element(page.getByRole("dialog", { name: "Add task" })).not.toBeInTheDocument();
  await expect.element(page.getByRole("heading", { name: "Review PR" })).toBeVisible();
  await page.getByRole("button", { name: "Back to list" }).click();
  await expect.element(page.getByRole("region", { name: "Waiting on you" })).toBeVisible();
  await expect.element(page.getByRole("region", { name: "Tasks" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: /Check billing/ })).toBeVisible();
  await expect.element(page.getByRole("button", { name: /Review PR/ })).toBeVisible();
});

it("keeps separate unsent notes while switching Inbox items", async () => {
  using stack = prepare();
  await using viewport = new AsyncDisposableStack();
  const { innerWidth, innerHeight } = window;
  viewport.defer(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(1060, 720);
  const store = useHarnessStore.getState();
  store.setCoordinator(coordinator);
  store.addInboxItem({ title: "Audit app" });
  store.addInboxItem({ title: "Review docs" });
  await using _screen = await render(
    harness(
      stack,
      vi.fn(),
      ready,
      <div className="h-[680px] w-[1060px]">
        <HarnessInboxPanel mode="panel" />
      </div>,
    ),
  );
  const message = page.getByRole("textbox", { name: "Message for Karina" });
  await message.fill("Start from chapter two");
  expect(getComputedStyle(message.element()).outlineStyle).toBe("none");
  await page.getByRole("button", { name: /Audit app/ }).click();
  await expect.element(message).toHaveValue("");
  await message.fill("Check access");
  await page.getByRole("button", { name: /Review docs/ }).click();
  await expect.element(message).toHaveValue("Start from chapter two");
  expect(useHarnessStore.getState().inboxItems.every((item) => item.lastSentAt === null)).toBe(
    true,
  );
});

it("shows clear chosen/sent state on selected Inbox options", async () => {
  using stack = prepare();
  await using viewport = new AsyncDisposableStack();
  const { innerWidth, innerHeight } = window;
  viewport.defer(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(1060, 720);
  const store = useHarnessStore.getState();
  store.setCoordinator(coordinator);
  const item = store.addInboxItem({
    title: "Push custom frontend",
    ask: "Which repo should be pushed?",
    category: "decision",
    options: [
      { key: "a", label: "Audit & push fork", description: "Push feat/agent-harness-ui" },
      { key: "b", label: "Keep local", description: "Wait until later" },
    ],
  });
  const now = ready.updatedAt;
  store.updateInboxItem(item.id, {
    chosenOptionKey: "a",
    chosenOptionLabel: "Audit & push fork",
    chosenAt: now,
    lastSentAt: now,
    sideChatEnvironmentId: environmentId,
    sideChatThreadId: ThreadId.make("inbox-side-chat"),
  });
  await using _screen = await render(
    harness(
      stack,
      vi.fn(),
      ready,
      <div className="h-[680px] w-[1060px]">
        <HarnessInboxPanel mode="panel" />
      </div>,
    ),
  );
  await expect.element(page.getByText("Choice sent (A)")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Open side chat" })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: /Audit & push fork/ }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(page.getByRole("button", { name: /Audit & push fork/ })).toBeDisabled();
  await expect.element(page.getByRole("button", { name: /Keep local/ })).toBeDisabled();
  await expect
    .element(page.getByRole("button", { name: /Audit & push fork/ }))
    .toContainHTML("Sent");
  await expect.element(page.getByRole("region", { name: "Tasks" })).toBeVisible();
});

it("renders Coordinator board inside Details only when connected and opens Spawn worker modal", async () => {
  using stack = prepare();
  const staleUpdatedAt = "2020-01-01T00:00:00.000Z";
  const runningWorker = makeThreadFixture({
    environmentId,
    projectId,
    id: ThreadId.make("running-worker"),
    title: "Migrate invoice API",
    updatedAt: staleUpdatedAt as typeof ready.updatedAt,
    runtime: {
      status: "running",
      activeRunId: null,
      providerInstanceId: ProviderInstanceId.make("antigravity"),
      providerName: "Antigravity",
      lastError: null,
      updatedAt: staleUpdatedAt as typeof ready.updatedAt,
    },
  });
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(environmentThreadShells.quietThreadShellsAtom, [
        worker,
        runningWorker,
        ready,
      ]),
      Atom.initialValue(environmentThreadShells.quietThreadShellAtom(ref), ready),
      Atom.initialValue(environmentProjects.projectsAtom, [
        {
          id: projectId,
          environmentId,
          title: "t3-coordinator",
          workspaceRoot: "/test/coordinator",
          repositoryIdentity: null,
          defaultModelSelection: null,
          createdAt: ready.createdAt,
          updatedAt: ready.updatedAt,
          scripts: [],
        },
      ]),
    ],
  });
  stack.defer(() => registry.dispose());

  const tree = (
    <RegistryContext value={registry}>
      <SharedTooltipProvider>
        <div className="w-72">
          <ThreadDetailsCoordinatorBoard compact={false} activeThreadRef={ref} />
        </div>
        <HarnessOverlayHost />
      </SharedTooltipProvider>
    </RegistryContext>
  );

  await using screen = await render(tree);
  expect(screen.container.querySelector("section")).toBeNull();

  useHarnessStore.getState().setCoordinator(coordinator);
  useHarnessStore
    .getState()
    .setWorkerMeta(scopedThreadKey(scopeThreadRef(environmentId, runningWorker.id)), {
      parsedPhase: "review",
      parsedNextStep: "Run integration tests",
      parsedFromMessageId: "msg-1",
    });
  await screen.rerender(tree);
  await expect.element(page.getByRole("button", { name: /Check billing/ })).toBeVisible();
  await expect.element(page.getByRole("button", { name: /Migrate invoice API/ })).toBeVisible();
  await expect.element(page.getByText("→ Run integration tests")).toBeVisible();
  await expect.element(page.getByText(/stale/i)).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Spawn worker" }).click();
  await expect.element(page.getByRole("dialog", { name: "Spawn worker" })).toBeVisible();
  await expect.element(page.getByRole("textbox", { name: "Title" })).toBeVisible();
  await expect.element(page.getByRole("textbox", { name: "Task brief" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect.element(page.getByRole("dialog", { name: "Spawn worker" })).not.toBeInTheDocument();
});
