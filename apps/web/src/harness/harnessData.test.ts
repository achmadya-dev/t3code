import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { describe, expect, it } from "vite-plus/test";

import { decisionLockIdForMeta, isParsedDecisionActive } from "./coordinatorBridge";
import {
  buildSummaryData,
  classifyInboxBucket,
  classifyWorkerColumn,
  computeHarnessFooterCounts,
  filterInboxEntries,
  formatRelativeTime,
  getGreeting,
  inferWorkerKindAndPhase,
  isActionableProposedPlan,
  isHarnessThreadSettled,
  resolveHarnessPullRequestRef,
  workflowInboxEntries,
} from "./harnessData";
import type { HarnessInboxItem, HarnessWorkerCard, UnifiedInboxEntry } from "./types";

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

function makeInboxEntry(overrides: Partial<UnifiedInboxEntry> = {}): UnifiedInboxEntry {
  return {
    key: "custom:i1",
    source: "custom",
    id: "i1",
    title: "Inbox item",
    ask: "Review item",
    category: "todo",
    urgency: "today",
    status: "open",
    originLabel: "Inbox",
    context: "",
    links: [],
    options: [],
    history: [],
    createdAt: "2026-12-30T10:00:00.000Z",
    updatedAt: "2026-12-30T10:00:00.000Z",
    lastSentAt: null,
    ...overrides,
  };
}

describe("classifyInboxBucket", () => {
  it("maps every inbox source into urgent, decisions, review, or tasks", () => {
    expect(classifyInboxBucket({ source: "approval", category: "decision" })).toBe("urgent");
    expect(classifyInboxBucket({ source: "failed", category: "review" })).toBe("urgent");
    expect(classifyInboxBucket({ source: "question", category: "decision" })).toBe("decisions");
    expect(classifyInboxBucket({ source: "workflow", category: "review" })).toBe("decisions");
    expect(
      classifyInboxBucket({ source: "custom", category: "decision", chosenOptionKey: null }),
    ).toBe("decisions");
    expect(
      classifyInboxBucket({ source: "custom", category: "decision", chosenOptionKey: "a" }),
    ).toBe("tasks");
    expect(classifyInboxBucket({ source: "custom", category: "todo" })).toBe("tasks");
    expect(classifyInboxBucket({ source: "custom", category: "info" })).toBe("tasks");
    expect(classifyInboxBucket({ source: "review", category: "review" })).toBe("review");
    expect(classifyInboxBucket({ source: "pr-review", category: "review" })).toBe("review");
  });
});

describe("filterInboxEntries", () => {
  const sampleEntries: UnifiedInboxEntry[] = [
    makeInboxEntry({
      key: "approval:1",
      source: "approval",
      category: "decision",
      title: "Approve migration",
      projectName: "invoice-core",
      originLabel: "invoice-core · Approval",
      branch: "feat/db-migrate",
      context: "Run drizzle migration",
    }),
    makeInboxEntry({
      key: "failed:1",
      source: "failed",
      category: "review",
      title: "Fix flaky CI",
      projectName: "web-app",
      originLabel: "web-app · Failed",
      branch: "fix/ci",
      context: "Timeout in vitest",
    }),
    makeInboxEntry({
      key: "question:1",
      source: "question",
      category: "decision",
      title: "Choose auth flow",
      projectName: "invoice-core",
      originLabel: "invoice-core · Decision",
      linkedIssues: [
        {
          environmentId: EnvironmentId.make("env"),
          projectId: ProjectId.make("p1"),
          tracker: "github",
          host: "github.com",
          scope: "acme/invoice-core",
          key: "42",
          displayKey: "#42",
          title: "OAuth refresh token",
          url: "https://github.com/acme/invoice-core/issues/42",
        },
      ],
    }),
    makeInboxEntry({
      key: "review:1",
      source: "review",
      category: "review",
      title: "Audit dashboard charts",
      projectName: "analytics",
      originLabel: "analytics · Ready for review",
      branch: "feat/charts",
      linkedPullRequest: {
        environmentId: EnvironmentId.make("env"),
        projectId: ProjectId.make("p2"),
        repository: "acme/analytics",
        number: 88,
        url: "https://github.com/acme/analytics/pull/88",
        label: "#88",
      },
    }),
    makeInboxEntry({
      key: "pr-review:1",
      source: "pr-review",
      category: "review",
      title: "Refactor billing webhook",
      projectName: "invoice-core",
      originLabel: "acme/invoice-core#105",
      branch: "feat/webhook → main",
      prMeta: {
        repository: "acme/invoice-core",
        number: 105,
        headBranch: "feat/webhook",
        baseBranch: "main",
        authorLogin: "budi",
        state: "open",
        isDraft: false,
      },
      linkedPullRequest: {
        environmentId: EnvironmentId.make("env"),
        projectId: ProjectId.make("p1"),
        repository: "acme/invoice-core",
        number: 105,
        url: "https://github.com/acme/invoice-core/pull/105",
        label: "#105",
      },
    }),
    makeInboxEntry({
      key: "custom:1",
      source: "custom",
      category: "todo",
      title: "Write release notes",
      projectName: "docs-site",
      originLabel: "Inbox · docs-site",
      context: "Summarize v2 changes",
    }),
  ];

  it("filters by bucket and pr-review source", () => {
    expect(filterInboxEntries(sampleEntries, { filter: "all" })).toHaveLength(6);
    expect(filterInboxEntries(sampleEntries, { filter: "urgent" }).map((e) => e.key)).toEqual([
      "approval:1",
      "failed:1",
    ]);
    expect(filterInboxEntries(sampleEntries, { filter: "decisions" }).map((e) => e.key)).toEqual([
      "question:1",
    ]);
    expect(filterInboxEntries(sampleEntries, { filter: "review" }).map((e) => e.key)).toEqual([
      "review:1",
      "pr-review:1",
    ]);
    expect(filterInboxEntries(sampleEntries, { filter: "pr-review" }).map((e) => e.key)).toEqual([
      "pr-review:1",
    ]);
    expect(filterInboxEntries(sampleEntries, { filter: "tasks" }).map((e) => e.key)).toEqual([
      "custom:1",
    ]);
  });

  it("filters by project and searches across metadata fields", () => {
    expect(
      filterInboxEntries(sampleEntries, { project: "invoice-core" }).map((e) => e.key),
    ).toEqual(["approval:1", "question:1", "pr-review:1"]);

    expect(filterInboxEntries(sampleEntries, { query: "  drizzle " }).map((e) => e.key)).toEqual([
      "approval:1",
    ]);
    expect(filterInboxEntries(sampleEntries, { query: "feat/charts" }).map((e) => e.key)).toEqual([
      "review:1",
    ]);
    expect(filterInboxEntries(sampleEntries, { query: "#88" }).map((e) => e.key)).toEqual([
      "review:1",
    ]);
    expect(filterInboxEntries(sampleEntries, { query: "oauth refresh" }).map((e) => e.key)).toEqual(
      ["question:1"],
    );
    expect(filterInboxEntries(sampleEntries, { query: "budi" }).map((e) => e.key)).toEqual([
      "pr-review:1",
    ]);
    expect(
      filterInboxEntries(sampleEntries, {
        filter: "review",
        project: "invoice-core",
        query: "#105",
      }).map((e) => e.key),
    ).toEqual(["pr-review:1"]);
  });
});

describe("resolveHarnessPullRequestRef", () => {
  it("resolves a PR on a scratch / No project thread to the matching repository project", () => {
    const envId = EnvironmentId.make("env-1");
    const scratchProjectId = ProjectId.make("scratch");
    const repoProjectId = ProjectId.make("repo-kat");
    const projects: EnvironmentProject[] = [
      {
        id: scratchProjectId,
        environmentId: envId,
        title: "No project",
        workspaceRoot: "/scratch",
        repositoryIdentity: null,
        isScratch: true,
        defaultModelSelection: null,
        createdAt: "2026-12-30T00:00:00.000Z" as never,
        updatedAt: "2026-12-30T00:00:00.000Z" as never,
        scripts: [],
      },
      {
        id: repoProjectId,
        environmentId: envId,
        title: "kat-backend-inhouse",
        workspaceRoot: "/repos/kat-backend-inhouse",
        repositoryIdentity: {
          provider: SourceControlProviderKind.make("github"),
          canonicalKey: "github.com/knittotextile/kat-backend-inhouse",
          displayName: "knittotextile/kat-backend-inhouse",
          locator: {
            source: "git-remote",
            remoteName: "origin",
            remoteUrl: "https://github.com/knittotextile/kat-backend-inhouse.git",
          },
        },
        defaultModelSelection: null,
        createdAt: "2026-12-30T00:00:00.000Z" as never,
        updatedAt: "2026-12-30T00:00:00.000Z" as never,
        scripts: [],
      },
    ];

    expect(
      resolveHarnessPullRequestRef({
        projects,
        environmentId: envId,
        threadProjectId: scratchProjectId,
        linkedPr: {
          projectId: scratchProjectId,
          repository: "knittotextile/kat-backend-inhouse",
          number: 156,
          url: "https://github.com/knittotextile/kat-backend-inhouse/pull/156",
        },
      }),
    ).toEqual({
      environmentId: envId,
      projectId: repoProjectId,
      host: "github.com",
      repository: "knittotextile/kat-backend-inhouse",
      number: 156,
      url: "https://github.com/knittotextile/kat-backend-inhouse/pull/156",
      label: "#156",
    });
  });
});

describe("computeHarnessFooterCounts", () => {
  type FooterShell = Parameters<typeof computeHarnessFooterCounts>[0]["shells"][number];
  const envId = EnvironmentId.make("env-1");
  const projectId = ProjectId.make("proj-1");

  function makeShell(id: string, overrides: Partial<FooterShell> = {}): FooterShell {
    const threadId = ThreadId.make(id);
    return {
      archivedAt: null,
      deletedAt: null,
      environmentId: envId,
      handoff: null,
      hasActionableProposedPlan: false,
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      id: threadId,
      interactionMode: "default",
      latestRun: null,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: threadId,
      },
      pendingSubagentRequest: null,
      projectId,
      remoteWorking: false,
      runtime: null,
      settledAt: null,
      settledOverride: null,
      ...overrides,
    };
  }

  it("ignores hidden side chats even when unsettled/failed, waiting, proposing a plan, or working", () => {
    const parentId = ThreadId.make("parent-1");
    const sideChatBase = {
      parentThreadId: parentId,
      relationshipToParent: "fork" as const,
      rootThreadId: parentId,
      sideChat: true,
    };
    const result = computeHarnessFooterCounts({
      shells: [
        makeShell("parent-1"),
        makeShell("side-failed", {
          lineage: sideChatBase,
          latestRun: { status: "failed" } as FooterShell["latestRun"],
        }),
        makeShell("side-plan", {
          lineage: sideChatBase,
          interactionMode: "plan",
          hasActionableProposedPlan: true,
        }),
        makeShell("side-input", {
          lineage: sideChatBase,
          hasPendingUserInput: true,
        }),
        makeShell("side-working", {
          lineage: sideChatBase,
          remoteWorking: true,
        }),
      ],
      delegatedUnderParent: new Set(),
      coordinatorKey: null,
      customItems: [],
      workflowCount: 0,
    });
    expect(result).toEqual({ activeCount: 0, pendingInboxCount: 0 });
  });

  it("counts a subagent approval only once through its listed parent roll-up", () => {
    const parentId = ThreadId.make("parent-1");
    const result = computeHarnessFooterCounts({
      shells: [
        makeShell("parent-1", { pendingSubagentRequest: "approval" }),
        makeShell("sub-1", {
          lineage: {
            parentThreadId: parentId,
            relationshipToParent: "subagent",
            rootThreadId: parentId,
          },
          hasPendingApprovals: true,
          remoteWorking: true,
        }),
      ],
      delegatedUnderParent: new Set(),
      coordinatorKey: null,
      customItems: [],
      workflowCount: 0,
    });
    expect(result).toEqual({ activeCount: 0, pendingInboxCount: 1 });
  });

  it("excludes workflow steps, delegated-under-parent threads, and departed handoff copies", () => {
    const parentId = ThreadId.make("parent-1");
    const continuationId = ThreadId.make("cont-1");
    const result = computeHarnessFooterCounts({
      shells: [
        makeShell("parent-1"),
        makeShell("wf-step", {
          lineage: {
            parentThreadId: parentId,
            relationshipToParent: null,
            rootThreadId: parentId,
            workflowStep: true,
          },
          latestRun: { status: "failed" } as FooterShell["latestRun"],
          remoteWorking: true,
        }),
        makeShell("delegated-1", {
          hasPendingUserInput: true,
          remoteWorking: true,
        }),
        makeShell("departed-1", {
          hasPendingApprovals: true,
          handoff: {
            state: "departed",
            handoffId: "h1" as never,
            environmentId: envId,
            threadId: continuationId,
            label: "remote",
          } as never,
        }),
        makeShell("cont-1"),
      ],
      delegatedUnderParent: new Set([`${envId}\u0000delegated-1`]),
      coordinatorKey: null,
      customItems: [],
      workflowCount: 0,
    });
    expect(result).toEqual({ activeCount: 0, pendingInboxCount: 0 });
  });

  it("counts visible pending items, workflows, undecided decisions, and active workers accurately", () => {
    const result = computeHarnessFooterCounts({
      shells: [
        // Coordinator failed -> NOT counted in pendingInboxCount or activeCount
        makeShell("coord", {
          latestRun: { status: "failed" } as FooterShell["latestRun"],
          remoteWorking: true,
        }),
        // Visible unsettled failed worker -> pendingInboxCount +1
        makeShell("w-failed", {
          latestRun: { status: "failed" } as FooterShell["latestRun"],
        }),
        // Visible settled failed worker -> ignored
        makeShell("w-settled-failed", {
          settledAt: "2026-12-30T10:00:00.000Z",
          latestRun: { status: "failed" } as FooterShell["latestRun"],
        }),
        // Visible actionable proposed plan -> pendingInboxCount +1
        makeShell("w-plan", {
          interactionMode: "plan",
          hasActionableProposedPlan: true,
        }),
        // Settled proposed plan -> ignored
        makeShell("w-settled-plan", {
          interactionMode: "plan",
          hasActionableProposedPlan: true,
          settledAt: "2026-12-30T10:00:00.000Z",
        }),
        // Working non-coordinator worker -> activeCount +1
        makeShell("w-working", {
          remoteWorking: true,
        }),
      ],
      delegatedUnderParent: new Set(),
      coordinatorKey: `${envId}:coord`,
      customItems: [
        // Undecided open decision -> pendingInboxCount +1
        { status: "open", category: "decision" },
        // Chosen decision -> ignored
        { status: "open", category: "decision", chosenOptionKey: "a" },
        // Non-decision task -> ignored
        { status: "open", category: "review" },
        // Done decision -> ignored
        { status: "done", category: "decision" },
      ],
      workflowCount: 1,
    });
    expect(result).toEqual({ activeCount: 1, pendingInboxCount: 4 });
  });
});
