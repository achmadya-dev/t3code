import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import {
  buildConnectedInboxContextNote,
  buildCoordinatorPolicyInlineSummary,
  buildCoordinatorPolicySyncPrompt,
  buildInboxEnrichPrompt,
  buildInboxOptionPrompt,
  buildIssueDelegatePrompt,
  buildPrDelegatePrompt,
  buildWorkerQuickActionPrompt,
  buildWorkerSpawnBrief,
  parseHarnessInboxBlocks,
  parseWorkerStatusTags,
} from "./coordinatorBridge";
import { DEFAULT_COORDINATOR_SETTINGS } from "./harnessStore";
import type { HarnessInboxItem } from "./types";

describe("parseHarnessInboxBlocks", () => {
  it("parses valid fenced harness-inbox JSON block", () => {
    const sample = `
Here is the research summary:

\`\`\`harness-inbox
{
  "id": "i12",
  "title": "Research AI Harness",
  "ask": "Start research now or draft the script directly?",
  "category": "decision",
  "urgency": "today",
  "context": "There are 3 related issues in the repo.",
  "links": [
    { "label": "Issue #8", "url": "https://github.com/org/repo/issues/8" },
    { "label": "Invalid", "url": "javascript:void(0)" },
    { "label": "Local", "url": "file:///tmp/untrusted" }
  ],
  "options": [
    { "key": "a", "label": "Quick research first" },
    { "key": "b", "label": "Write full script", "description": "Takes longer" }
  ],
  "relatedThread": "env:thread-1"
}
\`\`\`
`;
    const parsed = parseHarnessInboxBlocks(sample);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      id: "i12",
      title: "Research AI Harness",
      category: "decision",
      urgency: "today",
      relatedThreadKey: "env:thread-1",
    });
    expect(parsed[0]?.options).toHaveLength(2);
    expect(parsed[0]?.links).toEqual([
      { label: "Issue #8", url: "https://github.com/org/repo/issues/8" },
    ]);
  });

  it("handles multiple blocks and safely skips malformed JSON", () => {
    const sample = `
\`\`\`harness-inbox
{ invalid json
\`\`\`
\`\`\`harness-inbox
{"id":"i1","title":"Valid 1","category":"unknown","options":[{"label":"Auto-key option"}]}
\`\`\`
\`\`\`harness-inbox
{"id":"i2","title":"Valid 2","urgency":"urgent"}
\`\`\`
`;
    const parsed = parseHarnessInboxBlocks(sample);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.id).toBe("i1");
    expect(parsed[0]?.category).toBeUndefined();
    expect(parsed[0]?.options?.[0]?.key).toBe("a");
    expect(parsed[1]?.id).toBe("i2");
    expect(parsed[1]?.urgency).toBe("urgent");
  });
});

describe("parseWorkerStatusTags", () => {
  it("extracts English and legacy phase, decision, and next step tags", () => {
    const text = `
Summary complete.
PHASE: review
DECISION: Merge PR #42 or wait for QA?
NEXT: Waiting on decision for PR #42
`;
    expect(parseWorkerStatusTags(text)).toEqual({
      phase: "review",
      decision: "Merge PR #42 or wait for QA?",
      nextStep: "Waiting on decision for PR #42",
    });
    expect(parseWorkerStatusTags("PHASE: build\nDECISION: none\nNEXT: run tests")).toEqual({
      phase: "bikin",
      decision: null,
      nextStep: "run tests",
    });
  });

  it("treats empty or 'tidak ada' decision as null", () => {
    expect(parseWorkerStatusTags("DECISION:\nNEXT: check again")).toEqual({
      phase: null,
      decision: null,
      nextStep: "check again",
    });
    expect(
      parseWorkerStatusTags("PHASE: bikin\nDECISION: tidak ada\nNEXT: continue tests"),
    ).toEqual({
      phase: "bikin",
      decision: null,
      nextStep: "continue tests",
    });
  });
});

describe("prompt builders", () => {
  it("formats enrich, option, issue, PR, and worker prompts cleanly", () => {
    expect(
      buildInboxEnrichPrompt({
        id: "i7",
        title: "Check packing button",
        source: "Quick entry",
        context: "From team chat",
        projectName: "invoice-core",
      }),
    ).toContain("[HARNESS_INBOX_ENRICH id=i7]");

    expect(
      buildInboxOptionPrompt(
        {
          id: "i7",
          title: "Packing button",
          ask: "Who handles this?",
          source: "Worker",
          links: [{ label: "FE #10", url: "https://example.com/10" }],
          relatedThreadKey: "env:t1",
        },
        { key: "b", label: "Keep with team" },
      ),
    ).toContain("[Inbox i7] choose: b: Keep with team");

    expect(
      buildIssueDelegatePrompt(
        { repository: "org/app", key: "123", title: "Fix login", url: "https://example.com/123" },
        "Work up to draft PR",
      ),
    ).toContain("[ISSUE org/app#123] Work up to draft PR");

    expect(
      buildPrDelegatePrompt(
        {
          repository: "org/app",
          number: 45,
          title: "Add harness",
          headBranch: "feat/a",
          baseBranch: "main",
        },
        "Review first",
      ),
    ).toContain("[PR org/app#45] Review first");

    expect(
      buildWorkerQuickActionPrompt(
        {
          title: "backend",
          projectName: "invoice-core",
          branch: "feat/x",
          threadKey: "e:t",
          decisionPrompt: "Use new schema?",
        },
        "summarize",
      ),
    ).toContain("summarize the latest status");

    const policyPrompt = buildCoordinatorPolicySyncPrompt({
      alias: "Karina",
      maxWorkers: 8,
      settings: {
        ...DEFAULT_COORDINATOR_SETTINGS,
        responseLanguage: "en",
        delegationMode: "plan-first",
        defaultWorkerModelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5.4",
        },
        customInstructions: "Always run tests before replying.",
      },
    });
    expect(policyPrompt).toContain("[HARNESS_COORDINATOR_POLICY]");
    expect(policyPrompt).toContain("Max concurrent workers: 8");
    expect(policyPrompt).toContain("Response language: English");
    expect(policyPrompt).toContain("Inbox delivery mode: Side chat (/btw, parallel)");
    expect(policyPrompt).toContain("Auto-sync Inbox side chats back to coordinator: On");
    expect(policyPrompt).toContain("Default worker model: codex / gpt-5.4");
    expect(policyPrompt).toContain("Always run tests before replying.");

    const brief = buildWorkerSpawnBrief({
      projectName: "invoice-core",
      workspaceRoot: "/repo/invoice-core",
      coordinatorAlias: "Karina",
      task: "Fix VAT rounding bug",
      sourceLabel: "Issue org/invoice-core#12",
      url: "https://example.com/12",
      workspaceStrategy: "worktree",
      settings: DEFAULT_COORDINATOR_SETTINGS,
    });
    expect(brief).toContain("invoice-core");
    expect(brief).toContain("Fix VAT rounding bug");
    expect(brief).toContain("Issue org/invoice-core#12");
    expect(brief).toContain("https://example.com/12");
    expect(brief).toContain("PUTUSAN");
    expect(brief).toContain("PHASE: bikin | review | rilis | riset");

    expect(
      buildCoordinatorPolicyInlineSummary(8, {
        ...DEFAULT_COORDINATOR_SETTINGS,
        delegationMode: "plan-first",
      }),
    ).toBe("Policy: max 8 active workers · workspace=worktree · mode=plan-first");
  });
});

describe("buildConnectedInboxContextNote", () => {
  const baseItem = (overrides: Partial<HarnessInboxItem>): HarnessInboxItem => ({
    id: "i1",
    title: "Item",
    ask: "Ask",
    category: "decision",
    urgency: "today",
    status: "open",
    source: "Inbox",
    context: "",
    links: [],
    options: [],
    relatedThreadKey: null,
    history: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    lastSentAt: null,
    ...overrides,
  });

  it("returns empty string when no other active items have choices or side chats", () => {
    expect(
      buildConnectedInboxContextNote("i1", [
        baseItem({ id: "i1", chosenOptionKey: "a", chosenOptionLabel: "Self" }),
        baseItem({ id: "i2", status: "done", chosenOptionKey: "b", chosenOptionLabel: "Done" }),
        baseItem({ id: "i3" }),
      ]),
    ).toBe("");
  });

  it("summarizes other unsynced active choices and side chats first", () => {
    const note = buildConnectedInboxContextNote("i-current", [
      baseItem({ id: "i-current", chosenOptionKey: "a", chosenOptionLabel: "Current" }),
      baseItem({
        id: "i-synced",
        title: "Synced choice",
        chosenOptionKey: "c",
        chosenOptionLabel: "Wait",
        sideChatSyncedAt: "2026-01-02T00:00:00.000Z",
        updatedAt: "2026-01-05T00:00:00.000Z",
      }),
      baseItem({
        id: "i-chosen",
        title: "Push frontend",
        chosenOptionKey: "a",
        chosenOptionLabel: "Push fork",
        sideChatEnvironmentId: EnvironmentId.make("local"),
        sideChatThreadId: ThreadId.make("side-1"),
        updatedAt: "2026-01-03T00:00:00.000Z",
      }),
      baseItem({
        id: "i-enrich",
        title: "Investigate bug",
        sideChatEnvironmentId: EnvironmentId.make("local"),
        sideChatThreadId: ThreadId.make("side-2"),
        updatedAt: "2026-01-04T00:00:00.000Z",
      }),
      baseItem({
        id: "i-done",
        title: "Finished task",
        status: "done",
        chosenOptionKey: "a",
        chosenOptionLabel: "Done",
      }),
    ]);

    expect(note).toContain("[Connected Inbox context (other active items)]");
    expect(note).toContain("- [i-enrich] Investigate bug · in progress in side chat: side-2");
    expect(note).toContain("- [i-chosen] Push frontend · chose a: Push fork (side chat: side-1)");
    expect(note).toContain("- [i-synced] Synced choice · chose c: Wait");
    expect(note).not.toContain("i-current");
    expect(note).not.toContain("i-done");
    expect(note.indexOf("i-enrich")).toBeLessThan(note.indexOf("i-synced"));
  });
});
