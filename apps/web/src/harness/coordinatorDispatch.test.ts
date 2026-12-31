import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it } from "vite-plus/test";

import { buildWorkerLaunchPrepareWorktree, canDispatchInboxToSideChat } from "./coordinatorBridge";

function makeShell(
  overrides: Partial<{
    sideChat: boolean;
    relationshipToParent: "fork" | "subagent" | null;
    delegatedFrom:
      | {
          readonly environmentId: EnvironmentId;
          readonly threadId: ThreadId;
          readonly title: string;
        }
      | null
      | undefined;
    worktreePath: string | null;
  }> = {},
) {
  return {
    lineage: {
      parentThreadId: null,
      rootThreadId: ThreadId.make("root-1"),
      relationshipToParent: overrides.relationshipToParent ?? null,
      ...(overrides.sideChat !== undefined ? { sideChat: overrides.sideChat } : {}),
    },
    delegatedFrom: overrides.delegatedFrom as never,
    worktreePath: overrides.worktreePath ?? null,
  };
}

describe("canDispatchInboxToSideChat", () => {
  it("allows side chat when delegatedFrom is null (runtime shape from presentThreadShell)", () => {
    expect(
      canDispatchInboxToSideChat({
        inboxDispatchMode: "side-chat",
        supportsSideChats: true,
        coordinatorShell: makeShell({ delegatedFrom: null }),
        runs: [],
      }),
    ).toBe(true);
  });

  it("allows side chat when delegatedFrom is undefined", () => {
    expect(
      canDispatchInboxToSideChat({
        inboxDispatchMode: "side-chat",
        supportsSideChats: true,
        coordinatorShell: makeShell({ delegatedFrom: undefined }),
        runs: [],
      }),
    ).toBe(true);
  });

  it("disables side chat when delegatedFrom is populated", () => {
    expect(
      canDispatchInboxToSideChat({
        inboxDispatchMode: "side-chat",
        supportsSideChats: true,
        coordinatorShell: makeShell({
          delegatedFrom: {
            environmentId: EnvironmentId.make("env-1"),
            threadId: ThreadId.make("parent-1"),
            title: "Parent",
          },
        }),
        runs: [],
      }),
    ).toBe(false);
  });

  it("disables side chat when mode is main or server lacks capability", () => {
    expect(
      canDispatchInboxToSideChat({
        inboxDispatchMode: "main",
        supportsSideChats: true,
        coordinatorShell: makeShell({ delegatedFrom: null }),
        runs: [],
      }),
    ).toBe(false);
    expect(
      canDispatchInboxToSideChat({
        inboxDispatchMode: "side-chat",
        supportsSideChats: false,
        coordinatorShell: makeShell({ delegatedFrom: null }),
        runs: [],
      }),
    ).toBe(false);
  });

  it("disables side chat for nested side chats and subagents", () => {
    expect(
      canDispatchInboxToSideChat({
        inboxDispatchMode: "side-chat",
        supportsSideChats: true,
        coordinatorShell: makeShell({ delegatedFrom: null, sideChat: true }),
        runs: [],
      }),
    ).toBe(false);
    expect(
      canDispatchInboxToSideChat({
        inboxDispatchMode: "side-chat",
        supportsSideChats: true,
        coordinatorShell: makeShell({ delegatedFrom: null, relationshipToParent: "subagent" }),
        runs: [],
      }),
    ).toBe(false);
  });

  it("disables side chat while worktree setup is pending", () => {
    const pendingRun = {
      status: "preparing",
      startedAt: null,
      ordinal: 1,
      completedAt: null,
      workspacePreparation: { type: "worktree" },
    } as unknown as OrchestrationV2Run;
    expect(
      canDispatchInboxToSideChat({
        inboxDispatchMode: "side-chat",
        supportsSideChats: true,
        coordinatorShell: makeShell({ delegatedFrom: null, worktreePath: null }),
        runs: [pendingRun],
      }),
    ).toBe(false);
  });
});

describe("buildWorkerLaunchPrepareWorktree", () => {
  it("returns undefined for project-root strategy", () => {
    expect(
      buildWorkerLaunchPrepareWorktree({
        workspaceStrategy: "project-root",
        workspaceRoot: "C:\\repo",
        baseBranch: "main",
        startFromOrigin: true,
      }),
    ).toBeUndefined();
  });

  it("includes explicit baseBranch and startFromOrigin for worktree strategy", () => {
    expect(
      buildWorkerLaunchPrepareWorktree({
        workspaceStrategy: "worktree",
        workspaceRoot: "C:\\repo",
        baseBranch: "origin/main",
        fallbackBaseBranch: "develop",
        startFromOrigin: true,
      }),
    ).toEqual({
      projectCwd: "C:\\repo",
      requireWorktree: true,
      baseBranch: "origin/main",
      startFromOrigin: true,
    });
  });

  it("falls back to fallbackBaseBranch when baseBranch is null or blank", () => {
    expect(
      buildWorkerLaunchPrepareWorktree({
        workspaceStrategy: "worktree",
        workspaceRoot: "C:\\repo",
        baseBranch: "  ",
        fallbackBaseBranch: "main",
        startFromOrigin: false,
      }),
    ).toEqual({
      projectCwd: "C:\\repo",
      requireWorktree: true,
      baseBranch: "main",
    });
  });

  it("omits baseBranch and startFromOrigin when both are empty/false", () => {
    expect(
      buildWorkerLaunchPrepareWorktree({
        workspaceStrategy: "worktree",
        workspaceRoot: "C:\\repo",
        baseBranch: null,
        fallbackBaseBranch: "",
      }),
    ).toEqual({
      projectCwd: "C:\\repo",
      requireWorktree: true,
    });
  });
});
