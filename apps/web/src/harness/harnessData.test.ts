import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { decisionLockIdForMeta, isParsedDecisionActive } from "./coordinatorBridge";
import {
  buildSummaryData,
  classifyWorkerColumn,
  formatRelativeTime,
  getGreeting,
  inferWorkerKindAndPhase,
  isActionableProposedPlan,
  isHarnessThreadSettled,
  workflowInboxEntries,
} from "./harnessData";
import type { HarnessInboxItem, HarnessWorkerCard } from "./types";

function makeWorker(overrides: Partial<HarnessWorkerCard> = {}): HarnessWorkerCard {
  return {
    threadKey: "env:t1",
    ref: {
      environmentId: EnvironmentId.make("env"),
      threadId: ThreadId.make("t1"),
    },
    title: "Backend worker",
    projectId: "p1",
    projectName: "invoice-core",
    branch: "feat/api",
    worktreePath: "/tmp/wt",
    providerName: "claude",
    modelName: "opus",
    runtimeStatus: "running",
    column: "dikerjain",
    isCoordinator: false,
    isSettled: false,
    isFailed: false,
    isStale: false,
    isHandedToCoordinator: false,
    hasParsedNextStep: false,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingApprovalCount: 0,
    pendingQuestionCount: 0,
    runningSubagentCount: 0,
    itemCount: 12,
    linkedPullRequestLabel: null,
    linkedPullRequestUrl: null,
    linkedIssueCount: 0,
    createdAt: "2026-12-29T10:00:00.000Z",
    updatedAt: "2026-12-30T10:00:00.000Z",
    ageHours: 4,
    kind: "kode",
    phase: "bikin",
    statusLabel: "Running",
    decisionPrompt: null,
    decisionOptions: [],
    nextStepLine: "Working",
    ...overrides,
  };
}

describe("classifyWorkerColumn", () => {
  it("prioritizes perlu-dijawab when approvals, questions, plan, or decision tag exist", () => {
    expect(
      classifyWorkerColumn({
        runtimeStatus: "running",
        hasPendingApprovals: true,
        hasPendingUserInput: false,
        hasActionableProposedPlan: false,
        isSettled: false,
        hasDecisionTag: false,
        hasRun: true,
      }),
    ).toBe("perlu-dijawab");

    expect(
      classifyWorkerColumn({
        runtimeStatus: "idle",
        hasPendingApprovals: false,
        hasPendingUserInput: false,
        hasActionableProposedPlan: true,
        isSettled: false,
        hasDecisionTag: false,
        hasRun: true,
      }),
    ).toBe("perlu-dijawab");
  });

  it("classifies antre, dikerjain, and selesai deterministically", () => {
    expect(
      classifyWorkerColumn({
        runtimeStatus: "queued",
        hasPendingApprovals: false,
        hasPendingUserInput: false,
        hasActionableProposedPlan: false,
        isSettled: false,
        hasDecisionTag: false,
        hasRun: false,
      }),
    ).toBe("antre");

    expect(
      classifyWorkerColumn({
        runtimeStatus: "running",
        hasPendingApprovals: false,
        hasPendingUserInput: false,
        hasActionableProposedPlan: false,
        isSettled: false,
        hasDecisionTag: false,
        hasRun: true,
      }),
    ).toBe("dikerjain");

    expect(
      classifyWorkerColumn({
        runtimeStatus: "completed",
        hasPendingApprovals: false,
        hasPendingUserInput: false,
        hasActionableProposedPlan: false,
        isSettled: true,
        hasDecisionTag: false,
        hasRun: true,
      }),
    ).toBe("selesai");

    expect(
      classifyWorkerColumn({
        runtimeStatus: "completed",
        hasPendingApprovals: false,
        hasPendingUserInput: false,
        hasActionableProposedPlan: true,
        isSettled: true,
        hasDecisionTag: true,
        hasRun: true,
      }),
    ).toBe("selesai");

    expect(
      classifyWorkerColumn({
        runtimeStatus: "completed",
        hasPendingApprovals: true,
        hasPendingUserInput: false,
        hasActionableProposedPlan: false,
        isSettled: true,
        hasDecisionTag: false,
        hasRun: true,
      }),
    ).toBe("perlu-dijawab");
  });

  it("places handed-off workers in dikerjain until settled or a new decision arrives", () => {
    expect(
      classifyWorkerColumn({
        runtimeStatus: "idle",
        hasPendingApprovals: false,
        hasPendingUserInput: false,
        hasActionableProposedPlan: false,
        isSettled: false,
        hasDecisionTag: false,
        isHandedToCoordinator: true,
        hasRun: true,
      }),
    ).toBe("dikerjain");

    expect(
      classifyWorkerColumn({
        runtimeStatus: "waiting",
        hasPendingApprovals: false,
        hasPendingUserInput: false,
        hasActionableProposedPlan: false,
        isSettled: false,
        hasDecisionTag: false,
        isHandedToCoordinator: true,
        hasRun: true,
      }),
    ).toBe("dikerjain");

    expect(
      classifyWorkerColumn({
        runtimeStatus: "completed",
        hasPendingApprovals: false,
        hasPendingUserInput: false,
        hasActionableProposedPlan: false,
        isSettled: true,
        hasDecisionTag: false,
        isHandedToCoordinator: true,
        hasRun: true,
      }),
    ).toBe("selesai");

    expect(
      classifyWorkerColumn({
        runtimeStatus: "idle",
        hasPendingApprovals: false,
        hasPendingUserInput: false,
        hasActionableProposedPlan: false,
        isSettled: false,
        hasDecisionTag: true,
        isHandedToCoordinator: true,
        hasRun: true,
      }),
    ).toBe("perlu-dijawab");
  });
});

describe("isParsedDecisionActive", () => {
  it("tracks handled decision locks by message id or manual fallback", () => {
    expect(decisionLockIdForMeta(undefined)).toBe("__manual__");
    expect(decisionLockIdForMeta({ parsedFromMessageId: "msg-1" })).toBe("msg-1");
    expect(isParsedDecisionActive(null, { parsedFromMessageId: "msg-1" })).toBe(false);
    expect(
      isParsedDecisionActive("Ship?", {
        parsedFromMessageId: "msg-1",
        decisionHandledForMessageId: null,
      }),
    ).toBe(true);
    expect(
      isParsedDecisionActive("Ship?", {
        parsedFromMessageId: "msg-1",
        decisionHandledForMessageId: "msg-1",
      }),
    ).toBe(false);
    expect(
      isParsedDecisionActive("Ship?", {
        parsedFromMessageId: null,
        decisionHandledForMessageId: "__manual__",
      }),
    ).toBe(false);
    expect(
      isParsedDecisionActive("Deploy now?", {
        parsedFromMessageId: "msg-2",
        decisionHandledForMessageId: "msg-1",
      }),
    ).toBe(true);
  });
});

describe("inferWorkerKindAndPhase", () => {
  it("infers kind and phase from title/branch and honors overrides", () => {
    expect(inferWorkerKindAndPhase("Review PR auth", "main")).toEqual({
      kind: "review",
      phase: "review",
    });
    expect(inferWorkerKindAndPhase("Research video script", null)).toEqual({
      kind: "konten",
      phase: "riset",
    });
    expect(
      inferWorkerKindAndPhase("Fix bug API", "feat/x", { kind: "tugas", phase: "rilis" }),
    ).toEqual({
      kind: "tugas",
      phase: "rilis",
    });
  });
});

describe("getGreeting and formatRelativeTime", () => {
  it("maps hours to English greetings and concise relative times", () => {
    expect(getGreeting(7)).toBe("Good morning");
    expect(getGreeting(13)).toBe("Good afternoon");
    expect(getGreeting(18)).toBe("Good evening");
    expect(getGreeting(23)).toBe("Late night");

    const now = Date.parse("2026-12-30T12:00:00.000Z");
    expect(formatRelativeTime("2026-12-30T11:59:30.000Z", now)).toBe("just now");
    expect(formatRelativeTime("2026-12-30T11:55:00.000Z", now)).toBe("5m");
    expect(formatRelativeTime("2026-12-30T09:00:00.000Z", now)).toBe("3h");
    expect(formatRelativeTime("2026-12-27T12:00:00.000Z", now)).toBe("3d");
  });
});

describe("buildSummaryData", () => {
  it("aggregates daily points and clickable rankings across 7/14/30 day windows", () => {
    const now = new Date("2026-12-30T12:00:00.000Z");
    const workers = [
      makeWorker({
        threadKey: "env:a",
        title: "API",
        projectName: "invoice-core",
        itemCount: 30,
        ageHours: 50,
        column: "dikerjain",
      }),
      makeWorker({
        threadKey: "env:b",
        title: "Docs",
        projectName: "docs-site",
        itemCount: 10,
        ageHours: 5,
        kind: "konten",
        column: "selesai",
        isSettled: true,
      }),
    ];
    const inbox: HarnessInboxItem[] = [
      {
        id: "i1",
        title: "Deploy decision",
        ask: "Deploy?",
        category: "decision",
        urgency: "urgent",
        status: "done",
        source: "Worker",
        context: "",
        links: [],
        options: [],
        relatedThreadKey: null,
        history: [],
        createdAt: "2026-12-29T08:00:00.000Z",
        updatedAt: "2026-12-30T08:00:00.000Z",
        lastSentAt: null,
      },
    ];
    const summary = buildSummaryData({
      days: 7,
      workers,
      customInbox: inbox,
      pullRequests: [],
      now,
    });
    expect(summary.daily).toHaveLength(7);
    expect(summary.totals.opened).toBe(3);
    expect(summary.totals.completed).toBe(1);
    expect(summary.totals.urgencyUrgent).toBe(1);
    expect(summary.topActiveThreads[0]?.title).toBe("API");
    expect(summary.oldestOpen).toHaveLength(1);
    expect(summary.busiestProjects[0]).toMatchObject({
      title: "invoice-core",
      projectName: "invoice-core",
      metricLabel: "30 items",
    });
  });
});

describe("workflowInboxEntries", () => {
  it("retains questions outside the latest runs, valid links and required reasons", () => {
    const environmentId = EnvironmentId.make("local");
    const [item] = workflowInboxEntries(environmentId, {
      runs: [],
      questions: [
        {
          runId: "run-7",
          name: "review",
          kind: "review",
          thread: null,
          askedAt: "2026-12-30T05:04:03Z",
          request: {
            title: "Continue?",
            data: { body: "Check review results." },
            choices: ["Continue", "Defer"],
            choiceDetails: [{ value: "Defer", description: "Write a reason", requireReason: true }],
            links: [
              { label: "PR", url: "https://example.com/pr" },
              { label: "Blocked", url: "javascript:void(0)" },
            ],
          },
        },
      ],
    });
    expect(item).toMatchObject({
      title: "Continue?",
      category: "review",
      context: "Check review results.",
      links: [{ label: "PR", url: "https://example.com/pr" }],
      options: [
        { key: "a", label: "Continue", requireReason: false },
        { key: "b", label: "Defer", description: "Write a reason", requireReason: true },
      ],
      workflowRun: { environmentId, runId: "run-7", waitName: "review" },
    });
  });
});

describe("isHarnessThreadSettled and isActionableProposedPlan", () => {
  it("respects settledOverride over settledAt", () => {
    expect(isHarnessThreadSettled({ settledAt: null, settledOverride: null })).toBe(false);
    expect(isHarnessThreadSettled({ settledAt: "2026-12-28T03:31:37.972Z" })).toBe(true);
    expect(
      isHarnessThreadSettled({
        settledAt: "2026-12-28T03:31:37.972Z",
        settledOverride: "active",
      }),
    ).toBe(false);
    expect(isHarnessThreadSettled({ settledAt: null, settledOverride: "settled" })).toBe(true);
  });

  it("ignores proposed plans on settled or non-plan threads", () => {
    expect(
      isActionableProposedPlan({
        hasActionableProposedPlan: true,
        interactionMode: "plan",
        settledAt: null,
        settledOverride: null,
      }),
    ).toBe(true);
    expect(
      isActionableProposedPlan({
        hasActionableProposedPlan: true,
        interactionMode: "plan",
        settledAt: "2026-12-28T03:31:37.972Z",
        settledOverride: null,
      }),
    ).toBe(false);
    expect(
      isActionableProposedPlan({
        hasActionableProposedPlan: true,
        interactionMode: "plan",
        settledAt: null,
        settledOverride: "settled",
      }),
    ).toBe(false);
    expect(
      isActionableProposedPlan({
        hasActionableProposedPlan: true,
        interactionMode: "default",
        settledAt: null,
        settledOverride: null,
      }),
    ).toBe(false);
    expect(
      isActionableProposedPlan({
        hasActionableProposedPlan: false,
        interactionMode: "plan",
        settledAt: null,
        settledOverride: null,
      }),
    ).toBe(false);
  });
});
