import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthSessionState } from "@t3tools/contracts/auth";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { RegistryContext } from "@effect/atom-react";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { SharedTooltipProvider } from "../components/ui/shared-tooltip";
import { useComposerDraftStore } from "../composerDraftStore";
import appCss from "../index.css?inline";
import { INBOX_PANEL_REF, useRightPanelStore } from "../rightPanelStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentProjects } from "../state/projects";
import { environmentServerConfigsAtom, serverEnvironment } from "../state/server";
import { environmentSession } from "../state/session";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../state/threads";
import { makeThreadFixture } from "../test-fixtures";
import { syncWorkerStatusTagsForMessage } from "./coordinatorBridge";
import { GitGraphDiffView } from "./components/GitGraphDiffView";
import HarnessInboxPanel from "./components/HarnessInboxPanel";
import HarnessKanbanPanel from "./components/HarnessKanbanPanel";
import { HarnessOverlayHost } from "./components/HarnessOverlayHost";
import { HarnessSidebarStrip } from "./components/HarnessSidebarStrip";
import { ThreadDetailsCoordinatorBoard } from "./components/ThreadDetailsCoordinatorBoard";
import { useHarnessStore } from "./harnessStore";

const decodeSessionState = Schema.decodeUnknownSync(AuthSessionState);
const operateSession = decodeSessionState({
  authenticated: true,
  scopes: ["orchestration:read", "orchestration:operate"],
  auth: {
    policy: "loopback-browser",
    bootstrapMethods: ["one-time-token"],
    sessionMethods: ["bearer-access-token"],
    sessionCookieName: "t3_session",
  },
});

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
  await expect.element(page.getByRole("group", { name: "Filter inbox" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "All PRs" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Issues" })).toBeVisible();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect.element(page.getByRole("dialog", { name: "Add task" })).toBeVisible();
  await page.getByRole("textbox", { name: "Title" }).fill("Review PR");
  await page.getByRole("button", { name: "Save to Inbox" }).click();
  await expect.element(page.getByRole("dialog", { name: "Add task" })).not.toBeInTheDocument();
  await expect.element(page.getByRole("heading", { name: "Review PR" })).toBeVisible();
  await page.getByRole("button", { name: "Back to list" }).click();
  await expect.element(page.getByRole("region", { name: "Decisions & Plans" })).toBeVisible();
  await expect.element(page.getByRole("region", { name: "Tracked Tasks" })).toBeVisible();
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
  await expect.element(page.getByRole("region", { name: "Tracked Tasks" })).toBeVisible();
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

function installBridgeCommandSpies(stack: DisposableStack, shells: ReadonlyArray<typeof ready>) {
  const sessionAtom = environmentSession.sessionStateAtom(environmentId);
  const shellsById = new Map(shells.map((s) => [s.id, s]));
  const originalGet = appAtomRegistry.get.bind(appAtomRegistry);
  const getSpy = vi.spyOn(appAtomRegistry, "get").mockImplementation((atom) => {
    if (atom === sessionAtom) return AsyncResult.success(operateSession) as never;
    if (atom === environmentServerConfigsAtom) return new Map([[environmentId, {}]]) as never;
    for (const [id, shell] of shellsById) {
      if (atom === environmentThreadShells.threadShellAtom(scopeThreadRef(environmentId, id))) {
        return shell as never;
      }
    }
    return originalGet(atom);
  });
  const startTurnSpy = vi
    .spyOn(threadEnvironment.startTurn, "run")
    .mockReturnValue(Effect.succeed(undefined as never));
  const settleSpy = vi
    .spyOn(threadEnvironment.settle, "run")
    .mockReturnValue(Effect.succeed(undefined as never));
  const stopSessionSpy = vi
    .spyOn(threadEnvironment.stopSession, "run")
    .mockReturnValue(Effect.succeed(undefined as never));

  stack.defer(() => {
    getSpy.mockRestore();
    startTurnSpy.mockRestore();
    settleSpy.mockRestore();
    stopSessionSpy.mockRestore();
  });

  return { startTurnSpy, settleSpy, stopSessionSpy };
}

it("locks a decision optimistically across Kanban, Inbox, Details board, and modal on quick option click, then re-raises on a new worker message", async () => {
  using stack = prepare();
  await using viewport = new AsyncDisposableStack();
  const { innerWidth, innerHeight } = window;
  viewport.defer(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(1160, 760);

  const decisionWorker = makeThreadFixture({
    environmentId,
    projectId,
    id: ThreadId.make("decision-worker"),
    title: "Release checklist",
  });
  const decisionWorkerKey = scopedThreadKey(scopeThreadRef(environmentId, decisionWorker.id));
  const { startTurnSpy } = installBridgeCommandSpies(stack, [ready, decisionWorker]);

  useHarnessStore.getState().setCoordinator(coordinator);
  useHarnessStore.getState().setWorkerMeta(decisionWorkerKey, {
    parsedPhase: "review",
    parsedDecision: "Merge PR #42?",
    parsedOptions: [
      { key: "a", label: "Merge now" },
      { key: "b", label: "Wait for QA" },
    ],
    parsedNextStep: "Waiting on decision",
    parsedFromMessageId: "msg-1",
  });

  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(environmentThreadShells.quietThreadShellsAtom, [decisionWorker, ready]),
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

  await using _screen = await render(
    <RegistryContext value={registry}>
      <SharedTooltipProvider>
        <div className="grid grid-cols-[1fr_280px] gap-4">
          <div className="h-[460px]">
            <HarnessKanbanPanel mode="panel" />
          </div>
          <ThreadDetailsCoordinatorBoard compact={false} activeThreadRef={ref} />
        </div>
        <div className="h-[320px]">
          <HarnessInboxPanel mode="panel" />
        </div>
        <HarnessOverlayHost />
      </SharedTooltipProvider>
    </RegistryContext>,
  );

  // Initially in Needs reply lane and Inbox Decisions & Plans
  const needsReplyLane = page.getByRole("region", { name: "Needs reply" });
  await expect
    .element(needsReplyLane.getByRole("button", { name: /Release checklist/ }))
    .toBeVisible();
  await expect
    .element(
      page
        .getByRole("region", { name: "Decisions & Plans" })
        .getByRole("button", { name: /Release checklist/ }),
    )
    .toBeVisible();

  await needsReplyLane.getByRole("button", { name: /Release checklist/ }).click();
  await expect.element(page.getByRole("dialog", { name: "Thread detail" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Resolve" })).toBeVisible();
  await page.getByRole("button", { name: "a) Merge now" }).click();

  expect(startTurnSpy).toHaveBeenCalledTimes(1);
  expect(useHarnessStore.getState().workerMetaByThreadKey[decisionWorkerKey]).toMatchObject({
    decisionHandledForMessageId: "msg-1",
    handoffStatus: "applying",
  });
  await expect.element(page.getByText(/Handed to Karina/i)).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Mark done" })).toBeVisible();

  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

  // Optimistically moved out of Needs reply & Inbox into Running (Applying)
  await expect
    .element(needsReplyLane.getByRole("button", { name: /Release checklist/ }))
    .not.toBeInTheDocument();
  await expect
    .element(
      page
        .getByRole("region", { name: "Running" })
        .getByRole("button", { name: /Release checklist/ }),
    )
    .toBeVisible();
  await expect
    .element(page.getByRole("region", { name: "Running" }).getByText("Applying", { exact: true }))
    .toBeVisible();
  await expect
    .element(page.getByRole("region", { name: "Decisions & Plans" }))
    .not.toBeInTheDocument();

  // A new worker message id raises the new DECISION back into Needs reply & Inbox
  syncWorkerStatusTagsForMessage(
    decisionWorkerKey,
    "msg-2",
    "PHASE: rilis\nDECISION: Deploy to prod?\nOPTIONS: Deploy | Hold\nNEXT: Ready",
    Date.parse("2026-12-31T00:00:00.000Z"),
  );
  await expect
    .element(needsReplyLane.getByRole("button", { name: /Release checklist/ }))
    .toBeVisible();
  await expect
    .element(
      page
        .getByRole("region", { name: "Decisions & Plans" })
        .getByRole("button", { name: /Release checklist/ }),
    )
    .toBeVisible();
});

it("calls settle on Resolve, Complete, and Stop (plus stopSession for active worker)", async () => {
  using stack = prepare();
  await using viewport = new AsyncDisposableStack();
  const { innerWidth, innerHeight } = window;
  viewport.defer(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(1060, 720);

  const runningWorker = makeThreadFixture({
    environmentId,
    projectId,
    id: ThreadId.make("action-worker"),
    title: "Actionable worker",
    runtime: {
      status: "running",
      activeRunId: null,
      providerInstanceId: ProviderInstanceId.make("antigravity"),
      providerName: "Antigravity",
      lastError: null,
      updatedAt: ready.updatedAt,
    },
  });
  const workerKey = scopedThreadKey(scopeThreadRef(environmentId, runningWorker.id));
  const { startTurnSpy, settleSpy, stopSessionSpy } = installBridgeCommandSpies(stack, [
    ready,
    runningWorker,
  ]);

  useHarnessStore.getState().setCoordinator(coordinator);
  useHarnessStore.getState().setWorkerMeta(workerKey, {
    parsedDecision: "Proceed?",
    parsedFromMessageId: "msg-1",
  });

  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(environmentThreadShells.quietThreadShellsAtom, [runningWorker, ready]),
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

  await using _screen = await render(
    <RegistryContext value={registry}>
      <SharedTooltipProvider>
        <div className="h-[680px] w-[1060px]">
          <HarnessKanbanPanel mode="panel" />
        </div>
        <HarnessOverlayHost />
      </SharedTooltipProvider>
    </RegistryContext>,
  );

  await page.getByRole("button", { name: /Actionable worker/ }).click();
  await expect.element(page.getByRole("dialog", { name: "Thread detail" })).toBeVisible();

  // Resolve settles immediately without needing confirmation
  await page.getByRole("button", { name: "Resolve" }).click();
  expect(settleSpy).toHaveBeenCalledTimes(1);
  expect(useHarnessStore.getState().workerMetaByThreadKey[workerKey]).toMatchObject({
    decisionHandledForMessageId: "msg-1",
    handoffStatus: null,
  });

  // Complete sends to Karina and settles
  await page.getByRole("button", { name: "Complete" }).click();
  await page.getByRole("button", { name: "Send request" }).click();
  expect(startTurnSpy).toHaveBeenCalledTimes(1);
  expect(settleSpy).toHaveBeenCalledTimes(2);

  // Stop sends to Karina, marks dropped, stops session, and settles
  await page.getByRole("button", { name: "Stop" }).click();
  await page.getByRole("button", { name: "Send request" }).click();
  expect(startTurnSpy).toHaveBeenCalledTimes(2);
  expect(stopSessionSpy).toHaveBeenCalledTimes(1);
  expect(settleSpy).toHaveBeenCalledTimes(3);
  expect(useHarnessStore.getState().workerMetaByThreadKey[workerKey]?.dropped).toBe(true);
});

it("includes Thread key and applies optimistic Applying lock when replying to a question entry in Inbox", async () => {
  using stack = prepare();
  await using viewport = new AsyncDisposableStack();
  const { innerWidth, innerHeight } = window;
  viewport.defer(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(1060, 720);

  const qWorker = makeThreadFixture({
    environmentId,
    projectId,
    id: ThreadId.make("inbox-q-worker"),
    title: "Check schema migration",
  });
  const qWorkerKey = scopedThreadKey(scopeThreadRef(environmentId, qWorker.id));
  const { startTurnSpy } = installBridgeCommandSpies(stack, [ready, qWorker]);

  useHarnessStore.getState().setCoordinator(coordinator);
  useHarnessStore.getState().setWorkerMeta(qWorkerKey, {
    parsedDecision: "Run migration now?",
    parsedFromMessageId: "msg-q-1",
  });

  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(environmentThreadShells.quietThreadShellsAtom, [qWorker, ready]),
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

  await using _screen = await render(
    <RegistryContext value={registry}>
      <SharedTooltipProvider>
        <div className="h-[680px] w-[1060px]">
          <HarnessInboxPanel mode="panel" />
        </div>
      </SharedTooltipProvider>
    </RegistryContext>,
  );

  await expect.element(page.getByRole("button", { name: /Check schema migration/ })).toBeVisible();
  const box = page.getByRole("textbox", { name: "Message for Karina" });
  await box.fill("Go ahead after backup");
  await page.getByRole("button", { name: "Send to Karina" }).click();

  expect(startTurnSpy).toHaveBeenCalledTimes(1);
  const sentTarget = startTurnSpy.mock.calls[0]?.[1] as {
    input: { message: { text: string } };
  };
  expect(sentTarget.input.message.text).toContain(`Thread key: ${qWorkerKey}`);
  expect(useHarnessStore.getState().workerMetaByThreadKey[qWorkerKey]).toMatchObject({
    decisionHandledForMessageId: "msg-q-1",
    handoffStatus: "applying",
  });
  await expect
    .element(page.getByRole("button", { name: /Check schema migration/ }))
    .not.toBeInTheDocument();
});

function setupLinkRoutingFixture(stack: DisposableStack, reportText: string) {
  const initialRightPanel = useRightPanelStore.getState();
  stack.defer(() => useRightPanelStore.setState(initialRightPanel, true));
  useRightPanelStore.setState({ byThreadKey: {}, userActionRevisionByThreadKey: {} });

  const workerId = ThreadId.make("link-worker");
  const workerRef = scopeThreadRef(environmentId, workerId);
  const repoProject = {
    id: projectId,
    environmentId,
    title: "kat-backend-inhouse",
    workspaceRoot: "/test/kat-backend-inhouse",
    repositoryIdentity: {
      provider: SourceControlProviderKind.make("github"),
      canonicalKey: "github.com/knittotextile/kat-backend-inhouse",
      displayName: "knittotextile/kat-backend-inhouse",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/knittotextile/kat-backend-inhouse.git",
      },
    },
    defaultModelSelection: null,
    createdAt: ready.createdAt,
    updatedAt: ready.updatedAt,
    scripts: [],
  };
  const prUrl = "https://github.com/knittotextile/kat-backend-inhouse/pull/155";
  const linkWorker = makeThreadFixture({
    environmentId,
    projectId,
    id: workerId,
    title: "Cek issue Asana",
    runtime: {
      status: "completed",
      activeRunId: null,
      providerInstanceId: ProviderInstanceId.make("antigravity"),
      providerName: "Antigravity",
      lastError: null,
      updatedAt: ready.updatedAt,
    },
    linkedPullRequest: {
      projectId,
      repository: "knittotextile/kat-backend-inhouse",
      number: 155,
      url: prUrl,
    },
    pullRequests: [
      {
        host: "github.com",
        repository: "knittotextile/kat-backend-inhouse",
        number: 155,
        url: prUrl,
        source: "created",
        linkedAt: ready.updatedAt,
        snapshot: null,
        stack: null,
      },
    ],
  });
  const serverConfig = {
    environment: {
      capabilities: { issues: true, pullRequests: true },
      platform: { os: "linux" },
    },
    availableEditors: [],
    keybindings: [],
  };
  const serverConfigsMap = new Map([[environmentId, serverConfig]]);
  const originalGet = appAtomRegistry.get.bind(appAtomRegistry);
  const getSpy = vi.spyOn(appAtomRegistry, "get").mockImplementation((atom) => {
    if (atom === environmentServerConfigsAtom) return serverConfigsMap as never;
    if (atom === environmentProjects.projectsAtom) return [repoProject] as never;
    if (atom === serverEnvironment.configValueAtom(environmentId)) return serverConfig as never;
    return originalGet(atom);
  });
  stack.defer(() => getSpy.mockRestore());

  const turnItem = {
    item: {
      id: "assistant-1",
      type: "assistant_message" as const,
      text: reportText,
      streaming: false,
      updatedAt: DateTime.makeUnsafe("2026-12-31T03:38:00.000Z"),
    },
  };
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(environmentThreadShells.quietThreadShellsAtom, [linkWorker, ready]),
      Atom.initialValue(environmentThreadShells.quietThreadShellAtom(workerRef), linkWorker),
      Atom.initialValue(environmentThreadShells.quietThreadShellAtom(ref), ready),
      Atom.initialValue(environmentProjects.projectsAtom, [repoProject]),
      Atom.initialValue(environmentServerConfigsAtom, serverConfigsMap as never),
      Atom.initialValue(serverEnvironment.configValueAtom(environmentId), serverConfig as never),
      Atom.initialValue(environmentThreadDetails.visibleTurnItemsAtom(workerRef), [
        turnItem,
      ] as never),
    ],
  });
  stack.defer(() => registry.dispose());

  return { registry, workerRef, linkWorker, prUrl };
}

it("routes PR and Issue links inside Inbox LATEST REPORT and toolbar to the visible Inbox page panel", async () => {
  using stack = prepare();
  await using viewport = new AsyncDisposableStack();
  const { innerWidth, innerHeight } = window;
  viewport.defer(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(1280, 760);

  const prUrl = "https://github.com/knittotextile/kat-backend-inhouse/pull/155";
  const issueUrl = "https://github.com/knittotextile/kat-backend-inhouse/issues/42";
  const { registry, workerRef } = setupLinkRoutingFixture(
    stack,
    `Review [PR #155](${prUrl}) and [Issue #42](${issueUrl}).`,
  );

  await using _screen = await render(
    <RegistryContext value={registry}>
      <SharedTooltipProvider>
        <div className="flex h-[700px] w-[1240px]">
          <HarnessInboxPanel mode="page" />
        </div>
      </SharedTooltipProvider>
    </RegistryContext>,
    { router: "/inbox" },
  );

  await page.getByRole("button", { name: /Cek issue Asana/ }).click();
  await page.getByRole("link", { name: "PR #155", exact: true }).click();
  expect(useRightPanelStore.getState().byThreadKey[scopedThreadKey(INBOX_PANEL_REF)]).toMatchObject(
    {
      isOpen: true,
      surfaces: [
        expect.objectContaining({
          kind: "pull-request",
          repository: "knittotextile/kat-backend-inhouse",
          number: 155,
        }),
      ],
    },
  );
  expect(useRightPanelStore.getState().byThreadKey[scopedThreadKey(workerRef)]).toBeUndefined();

  await page.getByRole("link", { name: "Issue #42", exact: true }).click();
  expect(
    useRightPanelStore.getState().byThreadKey[scopedThreadKey(INBOX_PANEL_REF)]?.surfaces,
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "issue",
        scope: "knittotextile/kat-backend-inhouse",
        key: "42",
      }),
    ]),
  );
  expect(useRightPanelStore.getState().byThreadKey[scopedThreadKey(workerRef)]).toBeUndefined();

  useRightPanelStore.setState({ byThreadKey: {}, userActionRevisionByThreadKey: {} });
  await page.getByRole("button", { name: "Open PR #155" }).click();
  expect(useRightPanelStore.getState().byThreadKey[scopedThreadKey(INBOX_PANEL_REF)]).toMatchObject(
    {
      isOpen: true,
      surfaces: [
        expect.objectContaining({
          kind: "pull-request",
          repository: "knittotextile/kat-backend-inhouse",
          number: 155,
        }),
      ],
    },
  );
});

it("routes PR links inside Inbox panel mode to panelThreadRef rather than the worker thread", async () => {
  using stack = prepare();
  await using viewport = new AsyncDisposableStack();
  const { innerWidth, innerHeight } = window;
  viewport.defer(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(1200, 760);

  const prUrl = "https://github.com/knittotextile/kat-backend-inhouse/pull/155";
  const { registry, workerRef } = setupLinkRoutingFixture(stack, `Review [PR #155](${prUrl}).`);

  await using _screen = await render(
    <RegistryContext value={registry}>
      <SharedTooltipProvider>
        <div className="flex h-[680px] w-[1080px]">
          <HarnessInboxPanel mode="panel" panelThreadRef={ref} />
        </div>
      </SharedTooltipProvider>
    </RegistryContext>,
    { router: "/local/coordinator" },
  );

  await page.getByRole("button", { name: /Cek issue Asana/ }).click();
  await page.getByRole("link", { name: "PR #155", exact: true }).click();
  expect(useRightPanelStore.getState().byThreadKey[scopedThreadKey(ref)]).toMatchObject({
    isOpen: true,
    surfaces: [
      expect.objectContaining({
        kind: "pull-request",
        repository: "knittotextile/kat-backend-inhouse",
        number: 155,
      }),
    ],
  });
  expect(useRightPanelStore.getState().byThreadKey[scopedThreadKey(workerRef)]).toBeUndefined();
});

it("opens PR links from the worker detail modal into the visible panel and closes the modal", async () => {
  using stack = prepare();
  await using viewport = new AsyncDisposableStack();
  const { innerWidth, innerHeight } = window;
  viewport.defer(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(1200, 760);

  const prUrl = "https://github.com/knittotextile/kat-backend-inhouse/pull/155";
  const { registry, workerRef } = setupLinkRoutingFixture(stack, `Review [PR #155](${prUrl}).`);
  useHarnessStore.getState().openWorkerSession(scopedThreadKey(workerRef));

  await using _screen = await render(
    <RegistryContext value={registry}>
      <SharedTooltipProvider>
        <HarnessOverlayHost />
      </SharedTooltipProvider>
    </RegistryContext>,
    { router: "/inbox" },
  );

  await expect.element(page.getByRole("dialog", { name: "Thread detail" })).toBeVisible();
  await page.getByRole("link", { name: "PR #155", exact: true }).click();
  await expect.element(page.getByRole("dialog", { name: "Thread detail" })).not.toBeInTheDocument();
  expect(useRightPanelStore.getState().byThreadKey[scopedThreadKey(INBOX_PANEL_REF)]).toMatchObject(
    {
      isOpen: true,
      surfaces: [
        expect.objectContaining({
          kind: "pull-request",
          repository: "knittotextile/kat-backend-inhouse",
          number: 155,
        }),
      ],
    },
  );
  expect(useRightPanelStore.getState().byThreadKey[scopedThreadKey(workerRef)]).toBeUndefined();
});

it("persists Git Graph diff Wrap and Unified/Split toggles across remounts", async () => {
  using _stack = prepare();
  const patch = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-old\n+new\n";
  await using first = await render(
    <GitGraphDiffView fileName="a.ts" diff={patch} cacheKey="diff-test-1" />,
  );
  const wrapBtn = first.getByRole("button", { name: "Wrap" });
  const splitBtn = first.getByRole("button", { name: "Split" });
  await expect.element(wrapBtn).toHaveAttribute("aria-pressed", "true");
  await expect
    .element(first.getByRole("button", { name: "Unified" }))
    .toHaveAttribute("aria-pressed", "true");
  await wrapBtn.click();
  await splitBtn.click();
  expect(useHarnessStore.getState().gitGraphDiffWrap).toBe(false);
  expect(useHarnessStore.getState().gitGraphDiffStyle).toBe("split");
  await first.unmount();

  await using second = await render(
    <GitGraphDiffView fileName="a.ts" diff={patch} cacheKey="diff-test-2" />,
  );
  await expect
    .element(second.getByRole("button", { name: "Wrap" }))
    .toHaveAttribute("aria-pressed", "false");
  await expect
    .element(second.getByRole("button", { name: "Split" }))
    .toHaveAttribute("aria-pressed", "true");
});
